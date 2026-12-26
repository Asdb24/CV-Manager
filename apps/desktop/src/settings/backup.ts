// Backup and restore of an installed copy, as the settings screen shows them. The work is done
// by the desktop shell (src-tauri/src/backups.rs) and the standalone runtime; this file only
// calls the shell and words what it answers.
import {
  INTERNAL_ERROR_MESSAGE,
  listenJob,
  modelsBusyMessage,
  PAYLOAD_INCOMPLETE_MESSAGE,
  pickShellFolder,
  shellAvailable,
  shellCaller,
} from "./shell-bridge";
import { ToldEnds, type JobEnd } from "./told-ends";

/** A backup just made (the `backup` result line). */
export type BackupResult = {
  folder: string;
  created: string;
  schema: string;
  documents: number;
  bytes: number;
  /** Only this Windows account can open the folder (false on FAT/exFAT and network shares). */
  protected: boolean;
  encrypted: boolean;
  notice: string;
};

/** `stage` is "journal", "database", "documents" or "verify"; any other reads as "backing up". */
export type BackupProgress = {
  stage: string;
  done?: number;
  total?: number;
};

export type BackupDone = JobEnd & {
  ok: boolean;
  code: string | null;
  result: { backup?: BackupResult } | null;
};

/**
 * A backup folder this application made and has not seen deleted. `present` is whether its
 * drive or network share (`root`) answered; `reachable` is whether this backup was found
 * there (false when `root` did not answer, or when another drive now uses that letter).
 */
export type KnownBackup = {
  folder: string;
  created: string;
  present: boolean;
  reachable: boolean;
  root: string;
};

/** The last check of a backup folder: its answer, or its error code. */
export type InspectionRecord = {
  folder: string;
  result?: Inspection;
  code?: string;
};

/**
 * `busy`: a backup started earlier is still running in the shell, `progress` its last stage.
 * `last`: how the last backup ended, for a screen that was away when it did. `checking`: the
 * folder being checked now; `inspection`: the last check.
 */
export type BackupStatus = {
  backups: KnownBackup[];
  busy: boolean;
  progress: BackupProgress | null;
  last: BackupDone | null;
  checking: string | null;
  inspection: InspectionRecord | null;
};

export type Compatibility =
  "same" | "older" | "newer" | "other_installation" | "damaged" | "unsupported";

export type ChangesAfter = {
  erasure: number;
  withdrawal: number;
  policy_revocation: number;
  message_deletion: number;
  announcement_deletion: number;
};

/** One backup found by `backup-inspect`; a damaged one has only its folder and verdict. */
export type FoundBackup = {
  folder: string;
  compatible: Compatibility;
  created?: string;
  schema?: string;
  documents?: number;
  bytes?: number;
  changes_after?: ChangesAfter;
  protected?: boolean;
};

export type Inspection = { backups: FoundBackup[] };

/** Backups are made and restored only by an installed copy's own shell. */
export function backupAvailable(): boolean {
  return shellAvailable();
}

const call = shellCaller({
  unavailable: "BACKUP_UNAVAILABLE",
  failed: "BACKUP_FAILED",
});

/** The backups whose end was shown. */
export const toldBackupEnds = new ToldEnds();

export const backupClient = {
  status: () => call<BackupStatus>("backup_status"),
  inspect: (folder: string, verify: boolean) =>
    call<Inspection>("backup_inspect", { folder, verify }),
  create: (folder: string) => call<null>("backup_create", { folder }),
  cancel: () => call<null>("backup_cancel"),
  /** Asks the shell to confirm, record the request and close the application. */
  restore: (folder: string) => call<unknown>("backup_restore", { folder }),
  pickFolder: (title: string) => pickShellFolder(title),
  listen: (
    onProgress: (progress: BackupProgress) => void,
    onDone: (done: BackupDone) => void,
  ): Promise<() => void> =>
    listenJob(
      "backup",
      (payload) => {
        onProgress(payload as BackupProgress);
      },
      (payload) => {
        onDone(payload as BackupDone);
      },
    ),
};

const count = new Intl.NumberFormat("vi-VN");

/** A whole number with Vietnamese digit grouping: 1343 → "1.343". */
export function formatCount(value: number): string {
  return count.format(value);
}

/**
 * The stage in words, without its counts: the status region says it once per stage, and the
 * count (progressCount) is shown beside it but never read out after every file.
 */
export function progressLabel(progress: BackupProgress): string {
  switch (progress.stage) {
    case "journal":
      return "Đang đối chiếu nhật ký xóa…";
    case "database":
      return "Đang sao lưu cơ sở dữ liệu…";
    case "documents":
      return "Đang chép tài liệu…";
    case "verify":
      return "Đang đọc lại để kiểm tra…";
    default:
      return "Đang sao lưu…";
  }
}

/** How far a stage that counts files is: "12/340 tệp"; null for a stage that does not. */
export function progressCount(progress: BackupProgress): string | null {
  if (progress.done === undefined || progress.total === undefined) return null;
  return `${count.format(progress.done)}/${count.format(progress.total)} tệp`;
}

/** 0–100 for the bar, when the stage counts something. */
export function progressPercent(progress: BackupProgress): number | null {
  if (progress.done === undefined || progress.total === undefined) return null;
  if (progress.total <= 0) return 100;
  return Math.min(
    100,
    Math.max(0, Math.floor((progress.done / progress.total) * 100)),
  );
}

/** A size in the units a person would use, with a Vietnamese decimal comma. */
export function byteSize(bytes: number): string {
  const one = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });
  if (bytes >= 1e9)
    return `${new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(bytes / 1e9)} GB`;
  if (bytes >= 1e6) return `${one.format(bytes / 1e6)} MB`;
  return `${count.format(Math.max(1, Math.ceil(bytes / 1e3)))} KB`;
}

const COMPATIBILITY: Readonly<Record<Compatibility, string>> = {
  same: "Khôi phục được",
  older: "Khôi phục được, dữ liệu sẽ tự nâng cấp",
  newer: "Do phiên bản mới hơn tạo, phiên bản này không khôi phục được",
  other_installation:
    "Thuộc bản cài khác, chỉ khôi phục được trên đúng máy và tài khoản đã tạo",
  damaged: "Hỏng hoặc thiếu tệp, không khôi phục được",
  unsupported: "Định dạng cơ sở dữ liệu không được phiên bản này hỗ trợ",
};

export function compatibilityLabel(value: Compatibility): string {
  return COMPATIBILITY[value];
}

export function restorable(item: FoundBackup): boolean {
  return item.compatible === "same" || item.compatible === "older";
}

/** What the restore will do again: erasures, withdrawals, revocations and the messages and
 * announcements an administrator deleted after the backup. */
export function changesAfterText(changes: ChangesAfter | undefined): string {
  if (!changes) return "";
  const parts = [
    [changes.erasure, "lần xóa ứng viên"],
    [changes.withdrawal, "lần rút đồng ý"],
    [changes.policy_revocation, "lần thu hồi chính sách"],
    [changes.message_deletion, "lần xóa tin nhắn"],
    [changes.announcement_deletion, "lần xóa thông báo"],
  ] as const;
  const named = parts
    .filter(([n]) => n > 0)
    .map(([n, what]) => `${count.format(n)} ${what}`);
  const last = named.pop();
  if (last === undefined)
    return "Chưa có lần xóa hay rút đồng ý nào sau thời điểm sao lưu.";
  const listed = named.length === 0 ? last : `${named.join(", ")} và ${last}`;
  return `${listed} sau thời điểm này sẽ được làm lại khi khôi phục.`;
}

/** The most recent known backup by creation time, or null when none exists. */
export function latestBackup(
  known: readonly KnownBackup[],
): KnownBackup | null {
  let latest: KnownBackup | null = null;
  let latestAt = -Infinity;
  for (const item of known) {
    const at = Date.parse(item.created);
    if (Number.isFinite(at)) {
      if (at >= latestAt) {
        latest = item;
        latestAt = at;
      }
    } else if (latest === null) {
      latest = item;
    }
  }
  return latest;
}

/** The folder that holds a backup folder: where the next backup goes by default. */
export function parentFolder(folder: string): string {
  const trimmed = folder.replace(/[\\/]+$/u, "");
  const cut = trimmed.search(/[\\/][^\\/]+$/u);
  if (cut <= 0) return trimmed;
  const parent = trimmed.slice(0, cut);
  // A drive root keeps its separator: "E:" alone means the current folder of drive E.
  return /^[A-Za-z]:$/u.test(parent) ? `${parent}\\` : parent;
}

/** What a backup's end leaves on the screen: the backup made, or the reason it was not. */
export function doneOutcome(done: BackupDone): {
  made: BackupResult | null;
  message: string;
} {
  const made = done.ok ? (done.result?.backup ?? null) : null;
  return { made, message: made ? "" : backupMessage(done.code) };
}

/** What a check of a backup folder leaves on the screen. */
export function inspectionOutcome(record: InspectionRecord): {
  found: FoundBackup[] | null;
  message: string;
} {
  if (record.result) {
    const found = record.result.backups;
    return {
      found,
      message: found.length === 0 ? backupMessage("BACKUP_NOT_FOUND") : "",
    };
  }
  return { found: null, message: backupMessage(record.code ?? null) };
}

export const REMINDER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Backups made here more than 30 days before `now`, oldest first. */
export function staleBackups(
  known: readonly KnownBackup[],
  now: Date,
  days = REMINDER_DAYS,
): KnownBackup[] {
  const limit = now.getTime() - days * DAY_MS;
  return known
    .map((item) => ({ item, at: Date.parse(item.created) }))
    .filter(({ at }) => Number.isFinite(at) && at < limit)
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);
}

export function reminderText(stale: readonly KnownBackup[]): string {
  if (stale.length === 0) return "";
  return `Có ${count.format(stale.length)} bản sao lưu cũ hơn 30 ngày, chưa mã hóa. Hãy tự xóa bản không cần nữa.`;
}

/** The line under an old backup in the reminder. */
export function staleNote(item: KnownBackup, created: string): string {
  if (item.reachable) return `Tạo lúc ${created}`;
  if (item.present)
    return `Tạo lúc ${created}. Không thấy trên ổ ${item.root}, bỏ qua nếu đã xóa hoặc cắm ổ chứa bản này.`;
  return `Tạo lúc ${created}. Chưa truy cập được ${item.root}, hãy cắm ổ hoặc kết nối lại để kiểm tra.`;
}

export const BACKUP_MESSAGES: Readonly<Record<string, string>> = {
  BACKUP_BUSY:
    "Đang có một lần sao lưu hoặc khôi phục khác chạy. Hãy chờ nó xong.",
  BACKUP_DESTINATION_INVALID:
    "Không ghi được vào thư mục này. Chọn thư mục có quyền ghi và nhập đủ đường dẫn.",
  BACKUP_DESTINATION_INSIDE_DATA:
    "Không lưu vào thư mục cài hoặc thư mục dữ liệu ứng dụng. Chọn thư mục trên ổ khác.",
  BACKUP_DESTINATION_ACL_UNSUPPORTED:
    "Ổ đĩa đích không hỗ trợ phân quyền ghi cho tài khoản này. Chọn ổ đĩa khác.",
  BACKUP_NO_ROOM:
    "Ổ đĩa đích không đủ chỗ trống để sao lưu. Giải phóng dung lượng hoặc chọn ổ khác.",
  BACKUP_DUMP_FAILED: "Không sao lưu được cơ sở dữ liệu. Hãy thử lại.",
  BACKUP_STORAGE_BUSY:
    "Kho tài liệu đang bận nên chưa sao lưu được. Hãy thử lại sau ít phút.",
  BACKUP_DOCUMENT_MISSING:
    "Thiếu tệp hồ sơ trong kho tài liệu nên chưa sao lưu được. Xem nhật ký để kiểm tra.",
  BACKUP_DOCUMENT_DAMAGED:
    "Có tệp hồ sơ không khớp mã kiểm tra nên chưa sao lưu được. Xem nhật ký để kiểm tra.",
  BACKUP_WRITE_VERIFY_FAILED:
    "Bản sao lưu vừa ghi đọc lại không khớp, ổ đích có thể lỗi. Hãy thử ổ đĩa khác.",
  BACKUP_NOT_FOUND: "Không tìm thấy bản sao lưu trong thư mục này.",
  BACKUP_SOURCE_INVALID:
    "Hãy gõ đủ đường dẫn thư mục chứa bản sao lưu, ví dụ E:\\Sao lưu CV Manager.",
  BACKUP_SOURCE_UNREADABLE:
    "Không đọc được bản sao lưu do ổ đĩa bị rút ra hoặc lỗi đọc. Cắm lại ổ rồi kiểm tra lại.",
  BACKUP_CHECK_BUSY:
    "Đang kiểm tra một bản sao lưu khác. Hãy chờ lần kiểm tra đó xong.",
  BACKUP_UNSUPPORTED_FORMAT:
    "Bản sao lưu có định dạng mà phiên bản này không đọc được.",
  BACKUP_DAMAGED:
    "Bản sao lưu bị hỏng hoặc thiếu tệp. Hãy chọn bản sao lưu khác.",
  BACKUP_NEWER_THAN_APPLICATION:
    "Bản sao lưu tạo từ phiên bản ứng dụng mới hơn. Cài phiên bản đó rồi khôi phục.",
  BACKUP_FROM_OTHER_INSTALLATION:
    "Bản sao lưu thuộc máy hoặc tài khoản khác. Chỉ khôi phục được trên chính máy đã tạo.",
  BACKUP_CANCELLED: "Đã dừng sao lưu, chưa tạo bản sao lưu nào.",
  BACKUP_UNAVAILABLE:
    "Chưa dùng được sao lưu lúc này. Hãy đóng và mở lại ứng dụng.",
  BACKUP_FAILED: "Không hoàn tất được. Chi tiết trong nhật ký.",
  BACKUP_FORBIDDEN: "Chỉ cửa sổ chính của ứng dụng được sao lưu.",
  NOT_PREPARED: "Hãy mở ứng dụng một lần cho xong rồi sao lưu.",
  DATABASE_STOPPED:
    "Cơ sở dữ liệu đã dừng. Đóng rồi mở lại ứng dụng và thử lại.",
  RESTORE_PENDING:
    "Đang có lần khôi phục chưa xong. Đóng rồi mở lại ứng dụng để hoàn tất rồi sao lưu.",
  RESTORE_CANCELLED: "Đã hủy khôi phục.",
  RESTORE_NO_ROOM:
    "Ổ chứa dữ liệu không đủ chỗ trống để khôi phục. Hãy giải phóng thêm dung lượng.",
  RESTORE_COPY_FAILED:
    "Không chép được tệp sao lưu do lỗi đọc hoặc ổ dữ liệu đầy. Kiểm tra hai ổ rồi thử lại.",
  RESTORE_DOCUMENTS_INCOMPLETE:
    "Bản sao lưu thiếu tệp hồ sơ đi kèm cơ sở dữ liệu. Hãy chọn bản sao lưu khác.",
  RESTORE_FAILED: "Không khôi phục được. Xem chi tiết trong nhật ký.",
  CLUSTER_VERSION_UNSUPPORTED:
    "Phiên bản PostgreSQL của bản sao lưu không tương thích. Cài đúng phiên bản ứng dụng.",
  MODELS_BUSY: modelsBusyMessage("khôi phục"),
  ERASURE_JOURNAL_BUSY:
    "Nhật ký xóa dữ liệu đang bận. Hãy thử lại sau ít giây.",
  ERASURE_JOURNAL_DAMAGED:
    "Nhật ký xóa dữ liệu bị hỏng. Không chép đè tệp này và liên hệ người hỗ trợ.",
  ERASURE_JOURNAL_UNWRITABLE:
    "Không ghi được nhật ký xóa dữ liệu. Kiểm tra dung lượng ổ đĩa và quyền ghi.",
  PAYLOAD_INCOMPLETE: PAYLOAD_INCOMPLETE_MESSAGE,
  POSTGRESQL_TOOL_MISSING:
    "Bản cài thiếu công cụ sao lưu của PostgreSQL. Hãy cài lại ứng dụng.",
  PATH_NOT_SUPPORTED_BY_POSTGRESQL:
    "Đường dẫn thư mục cài hoặc dữ liệu có ký tự không hỗ trợ. Cài lại vào thư mục không dấu.",
  CONFIGURATION_INVALID:
    "Cấu hình của ứng dụng không đọc được. Hãy đóng và mở lại ứng dụng.",
  DOCUMENT_STORAGE_ROOT_UNAVAILABLE:
    "Không mở được kho tài liệu. Đóng rồi mở lại ứng dụng.",
  ERASURE_REPLAY_FAILED:
    "Không áp lại được các lần xóa và rút đồng ý đã ghi. Xem chi tiết trong nhật ký.",
  SECRETS_REJECTED:
    "Cơ sở dữ liệu từ chối khóa dữ liệu. Đóng mở lại ứng dụng hoặc xem hướng dẫn mục 8.",
  SECRETS_MISSING:
    "Thiếu khóa dữ liệu. Đóng mở lại ứng dụng hoặc xem hướng dẫn mục 8.",
  SECRETS_UNREADABLE:
    "Không đọc được khóa dữ liệu. Đóng mở lại ứng dụng hoặc xem hướng dẫn mục 8.",
  CLUSTER_CONNECTION_FAILED:
    "Không kết nối được cơ sở dữ liệu. Đóng rồi mở lại ứng dụng và thử lại.",
  CLUSTER_START_FAILED:
    "Không khởi động được cơ sở dữ liệu. Đóng rồi mở lại ứng dụng.",
  CLUSTER_DAMAGED:
    "Cơ sở dữ liệu có thể đã hỏng. Xem hướng dẫn vận hành mục 8 để xử lý.",
  CLUSTER_STATE_UNREADABLE:
    "Không đọc được trạng thái cơ sở dữ liệu. Đóng rồi mở lại ứng dụng.",
  INTERNAL_ERROR: INTERNAL_ERROR_MESSAGE,
  DATA_DIRECTORY_UNAVAILABLE:
    "Không ghi được vào thư mục dữ liệu. Kiểm tra dung lượng ổ đĩa và quyền ghi.",
};

export function backupMessage(code: string | null): string {
  return (
    (code ? BACKUP_MESSAGES[code] : undefined) ??
    `Không hoàn tất được (mã ${code ?? "không rõ"}). Chi tiết trong nhật ký.`
  );
}

export const RESTORE_ACCOUNT_CHANGES_WARNING =
  "Khóa tài khoản, đổi hay đặt lại mật khẩu sau lúc sao lưu sẽ mất, cần làm lại.";

/** Detailed backup and restore notes shown inside the "Chi tiết" fold. */
export const BACKUP_DETAILS: readonly string[] = [
  "Bản sao lưu không được mã hóa: ai mở được thư mục là đọc được hồ sơ, CV và mật khẩu đã băm.",
  "Khôi phục thay toàn bộ dữ liệu hiện tại bằng dữ liệu lúc sao lưu, rồi mọi người phải đăng nhập lại.",
  RESTORE_ACCOUNT_CHANGES_WARNING,
  "Bản sao lưu cũ vẫn chứa dữ liệu của người đã bị xóa. Hãy tự xóa bản không cần nữa.",
];
