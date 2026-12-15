// Backup and restore of an installed copy, as the settings screen shows them. The work is done
// by the desktop shell (src-tauri/src/backups.rs) and the standalone runtime; this file only
// calls the shell and words what it answers. Type-only imports, so Node runs it in tests.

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

export type BackupDone = {
  ok: boolean;
  code: string | null;
  result: { backup?: BackupResult } | null;
};

/**
 * A backup folder this application made and has not seen deleted. `reachable` is false while
 * its drive or network share (`root`) does not answer, for example an unplugged USB drive.
 */
export type KnownBackup = {
  folder: string;
  created: string;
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

type TauriCore = {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
};
type TauriEvent = {
  listen: (
    name: string,
    handler: (event: { payload: unknown }) => void,
  ) => Promise<() => void>;
};
type TauriGlobal = { core?: TauriCore; event?: TauriEvent };

function tauri(): Required<TauriGlobal> | null {
  const global = (globalThis as { __TAURI__?: TauriGlobal }).__TAURI__;
  return global?.core && global.event
    ? { core: global.core, event: global.event }
    : null;
}

/** Backups are made and restored only by an installed copy's own shell. */
export function backupAvailable(): boolean {
  return tauri() !== null;
}

async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const shell = tauri();
  if (!shell) throw new Error("BACKUP_UNAVAILABLE");
  try {
    return (await shell.core.invoke(command, args)) as T;
  } catch (error) {
    throw new Error(typeof error === "string" ? error : "BACKUP_FAILED");
  }
}

export const backupClient = {
  status: () => call<BackupStatus>("backup_status"),
  inspect: (folder: string, verify: boolean) =>
    call<Inspection>("backup_inspect", { folder, verify }),
  create: (folder: string) => call<null>("backup_create", { folder }),
  cancel: () => call<null>("backup_cancel"),
  /** Asks the shell to confirm, record the request and close the application. */
  restore: (folder: string) => call<unknown>("backup_restore", { folder }),
  async listen(
    onProgress: (progress: BackupProgress) => void,
    onDone: (done: BackupDone) => void,
  ): Promise<() => void> {
    const shell = tauri();
    if (!shell) return () => undefined;
    const stops = await Promise.all([
      shell.event.listen("backup-progress", (event) => {
        onProgress(event.payload as BackupProgress);
      }),
      shell.event.listen("backup-done", (event) => {
        onDone(event.payload as BackupDone);
      }),
    ]);
    return () => {
      stops.forEach((stop) => {
        stop();
      });
    };
  },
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
  older: "Khôi phục được; dữ liệu được nâng lên phiên bản này khi khôi phục",
  newer: "Do phiên bản mới hơn tạo, phiên bản này không khôi phục được",
  other_installation:
    "Của một bản cài khác; chỉ khôi phục được trên đúng máy và tài khoản đã tạo nó",
  damaged: "Hỏng hoặc thiếu tệp, không khôi phục được",
  unsupported: "Định dạng mà phiên bản này không đọc được",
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
    return "Sau thời điểm này chưa có lần xóa ứng viên, rút đồng ý, thu hồi chính sách, xóa tin nhắn hay xóa thông báo nào.";
  const listed = named.length === 0 ? last : `${named.join(", ")} và ${last}`;
  return `${listed} sau thời điểm này sẽ được làm lại khi khôi phục.`;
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
      message:
        found.length === 0
          ? "Không tìm thấy bản sao lưu trong thư mục này."
          : "",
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
  const which =
    stale.length === 1
      ? "Có 1 bản sao lưu do ứng dụng này tạo đã cũ hơn 30 ngày."
      : `Có ${count.format(stale.length)} bản sao lưu do ứng dụng này tạo đã cũ hơn 30 ngày.`;
  return `${which} Bản sao lưu chứa dữ liệu cá nhân chưa mã hóa, kể cả của người đã yêu cầu xóa sau đó. Nếu không còn cần, hãy tự xóa các thư mục dưới đây; ứng dụng không tự xóa bản sao lưu.`;
}

/** The line under an old backup in the reminder. */
export function staleNote(item: KnownBackup, created: string): string {
  return item.reachable
    ? `Tạo lúc ${created}`
    : `Tạo lúc ${created}. Chưa truy cập được ${item.root}: hãy cắm ổ hoặc kết nối lại thư mục chia sẻ đó để kiểm tra hoặc xóa bản này.`;
}

export const BACKUP_MESSAGES: Readonly<Record<string, string>> = {
  BACKUP_BUSY:
    "Đang có một lần sao lưu hoặc khôi phục khác chạy. Hãy chờ nó xong.",
  BACKUP_DESTINATION_INVALID:
    "Không ghi được vào thư mục đã chọn. Hãy chọn một thư mục có sẵn mà tài khoản này ghi được, và gõ đủ đường dẫn, ví dụ E:\\Sao lưu CV Manager.",
  BACKUP_DESTINATION_INSIDE_DATA:
    "Không lưu bản sao vào thư mục dữ liệu hay thư mục cài của ứng dụng. Hãy chọn thư mục khác, tốt nhất là trên ổ đĩa khác.",
  BACKUP_DESTINATION_ACL_UNSUPPORTED:
    "Ổ đĩa đích không giữ được quyền chỉ cho tài khoản này mà vẫn cho chính nó ghi. Bản dở đã bị xóa; hãy chọn ổ đĩa khác.",
  BACKUP_NO_ROOM:
    "Ổ đĩa đích không đủ chỗ trống để sao lưu. Hãy giải phóng dung lượng hoặc chọn ổ đĩa khác.",
  BACKUP_DUMP_FAILED:
    "Không sao lưu được cơ sở dữ liệu. Dữ liệu hiện tại không bị thay đổi; hãy thử lại.",
  BACKUP_STORAGE_BUSY:
    "Kho tài liệu đang bận nên chưa sao lưu được. Hãy thử lại sau ít phút.",
  BACKUP_DOCUMENT_MISSING:
    "Thiếu một tệp hồ sơ trong kho tài liệu nên chưa sao lưu được. Kho tài liệu có thể đã hỏng; hãy xem nhật ký.",
  BACKUP_DOCUMENT_DAMAGED:
    "Một tệp hồ sơ trong kho tài liệu không khớp mã kiểm tra nên chưa sao lưu được. Kho tài liệu có thể đã hỏng; hãy xem nhật ký.",
  BACKUP_WRITE_VERIFY_FAILED:
    "Bản sao lưu vừa ghi đọc lại không khớp (ổ đĩa đích có thể lỗi). Bản này đã bị bỏ; hãy thử ổ đĩa khác.",
  BACKUP_NOT_FOUND: "Không tìm thấy bản sao lưu trong thư mục này.",
  BACKUP_SOURCE_INVALID:
    "Hãy gõ đủ đường dẫn thư mục chứa bản sao lưu, ví dụ E:\\Sao lưu CV Manager.",
  BACKUP_CHECK_BUSY:
    "Đang kiểm tra một bản sao lưu khác. Hãy chờ lần kiểm tra đó xong.",
  BACKUP_UNSUPPORTED_FORMAT:
    "Bản sao lưu có định dạng mà phiên bản này không đọc được.",
  BACKUP_DAMAGED:
    "Bản sao lưu bị hỏng hoặc thiếu tệp (không khớp mã kiểm tra). Dữ liệu hiện tại không bị thay đổi.",
  BACKUP_NEWER_THAN_APPLICATION:
    "Bản sao lưu do một phiên bản mới hơn của ứng dụng tạo. Hãy cài phiên bản đó rồi khôi phục. Dữ liệu hiện tại không bị thay đổi.",
  BACKUP_FROM_OTHER_INSTALLATION:
    "Bản sao lưu thuộc một bản cài khác (máy, tài khoản Windows hay thư mục dữ liệu khác). Phiên bản này chỉ khôi phục tại chỗ.",
  BACKUP_CANCELLED:
    "Đã dừng sao lưu. Không có bản sao lưu nào được tạo; thư mục dở có đuôi .partial sẽ được xóa ở lần sao lưu sau vào cùng chỗ.",
  BACKUP_UNAVAILABLE:
    "Chưa dùng được sao lưu lúc này. Hãy đóng và mở lại ứng dụng.",
  BACKUP_FAILED: "Không hoàn tất được. Chi tiết trong nhật ký.",
  BACKUP_FORBIDDEN: "Chỉ cửa sổ chính của ứng dụng được sao lưu.",
  NOT_PREPARED: "Hãy mở ứng dụng một lần cho xong rồi sao lưu.",
  DATABASE_STOPPED:
    "Cơ sở dữ liệu của ứng dụng đã dừng. Hãy đóng và mở lại ứng dụng rồi sao lưu.",
  RESTORE_PENDING:
    "Đang có một lần khôi phục chưa xong. Hãy đóng rồi mở lại ứng dụng để nó hoàn tất hoặc hoàn tác, rồi sao lưu.",
  RESTORE_CANCELLED: "Chưa khôi phục. Dữ liệu hiện tại không thay đổi.",
  RESTORE_NO_ROOM:
    "Ổ chứa dữ liệu không đủ chỗ để khôi phục (cần giữ cả bản hiện tại cho tới khi khôi phục xong). Hãy giải phóng thêm dung lượng.",
  RESTORE_COPY_FAILED:
    "Không chép được tệp từ bản sao lưu: ổ chứa bản sao lưu bị rút ra hoặc đọc lỗi, hoặc ổ dữ liệu đầy hay không ghi được. Dữ liệu hiện tại được giữ nguyên; hãy kiểm tra hai ổ đĩa rồi thử lại.",
  RESTORE_DOCUMENTS_INCOMPLETE:
    "Bản sao lưu thiếu tệp hồ sơ mà cơ sở dữ liệu của nó cần. Dữ liệu hiện tại được giữ nguyên.",
  RESTORE_FAILED:
    "Không khôi phục được. Dữ liệu hiện tại được giữ nguyên. Chi tiết trong nhật ký.",
  CLUSTER_VERSION_UNSUPPORTED:
    "Bản sao lưu dùng một phiên bản PostgreSQL mà bản cài này không chạy được.",
  MODELS_BUSY:
    "Đang tải hoặc nhập mô hình AI. Hãy chờ xong hoặc bấm “Dừng” ở phần Mô hình AI rồi khôi phục.",
  ERASURE_JOURNAL_BUSY:
    "Nhật ký xóa dữ liệu đang được ghi bởi một tiến trình khác. Hãy thử lại.",
  ERASURE_JOURNAL_DAMAGED:
    "Nhật ký xóa dữ liệu (erasure-journal.jsonl) bị hỏng và không dựng lại được. Đừng chép đè tệp này; hãy liên hệ người hỗ trợ.",
  ERASURE_JOURNAL_UNWRITABLE:
    "Không ghi được nhật ký xóa dữ liệu trong thư mục dữ liệu. Hãy kiểm tra dung lượng ổ đĩa và quyền ghi.",
  PAYLOAD_INCOMPLETE: "Bản cài thiếu tệp. Hãy cài lại ứng dụng.",
  POSTGRESQL_TOOL_MISSING:
    "Bản cài thiếu công cụ sao lưu của PostgreSQL. Hãy cài lại ứng dụng.",
  PATH_NOT_SUPPORTED_BY_POSTGRESQL:
    "Đường dẫn thư mục dữ liệu có ký tự mà cơ sở dữ liệu không đọc được trên máy này.",
  CONFIGURATION_INVALID:
    "Cấu hình của ứng dụng không đọc được. Hãy đóng và mở lại ứng dụng.",
  DOCUMENT_STORAGE_ROOT_UNAVAILABLE:
    "Không mở được kho tài liệu trong thư mục dữ liệu. Hãy đóng và mở lại ứng dụng.",
  ERASURE_REPLAY_FAILED:
    "Không áp lại được các lần xóa hay rút đồng ý đã ghi trong nhật ký. Chi tiết trong nhật ký.",
  SECRETS_REJECTED:
    "Cơ sở dữ liệu không chấp nhận khóa của dữ liệu. Hãy đóng và mở lại ứng dụng; nếu vẫn lỗi, xem hướng dẫn vận hành mục 8.",
  SECRETS_MISSING:
    "Không mở được khóa của dữ liệu. Hãy đóng và mở lại ứng dụng; nếu vẫn lỗi, xem hướng dẫn vận hành mục 8.",
  SECRETS_UNREADABLE:
    "Không mở được khóa của dữ liệu. Hãy đóng và mở lại ứng dụng; nếu vẫn lỗi, xem hướng dẫn vận hành mục 8.",
  CLUSTER_CONNECTION_FAILED:
    "Không kết nối được cơ sở dữ liệu của ứng dụng. Hãy đóng và mở lại ứng dụng rồi thử lại.",
  CLUSTER_START_FAILED:
    "Cơ sở dữ liệu của ứng dụng không khởi động được. Hãy đóng và mở lại ứng dụng.",
  CLUSTER_DAMAGED:
    "Cơ sở dữ liệu của ứng dụng có thể đã hỏng. Xem hướng dẫn vận hành mục 8, phần khi cơ sở dữ liệu hỏng hẳn.",
  CLUSTER_STATE_UNREADABLE:
    "Không đọc được trạng thái cơ sở dữ liệu của ứng dụng. Hãy đóng và mở lại ứng dụng.",
  INTERNAL_ERROR:
    "Có lỗi không lường trước. Chi tiết trong tệp logs\\standalone-error.log của thư mục dữ liệu.",
  DATA_DIRECTORY_UNAVAILABLE:
    "Không ghi được vào thư mục dữ liệu của ứng dụng. Hãy kiểm tra dung lượng ổ đĩa và quyền ghi.",
};

export function backupMessage(code: string | null): string {
  return (
    (code ? BACKUP_MESSAGES[code] : undefined) ??
    `Không hoàn tất được (mã ${code ?? "không rõ"}). Chi tiết trong nhật ký.`
  );
}
