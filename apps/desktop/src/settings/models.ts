// The AI model pack of an installed copy, as the settings screen shows it. The work is done by
// the desktop shell (src-tauri/src/models.rs) and the standalone runtime; this file only calls
// the shell and words what it answers.
import {
  listenJob,
  pickShellFolder,
  shellAvailable,
  shellCaller,
} from "./shell-bridge";
import { ToldEnds, type JobEnd } from "./told-ends";

export type ModelState = "ready" | "missing" | "damaged";

export type ModelItem = {
  role: string;
  file: string;
  bytes: number;
  repo: string;
  revision: string;
  license: string;
  state: ModelState;
  partial_bytes: number;
  modified_ns?: string | null;
};

export type DeviceInUse =
  { backend: "cpu"; name: null } | { backend: "cuda" | "vulkan"; name: string };

/**
 * `busy`: an import or a download started earlier is still running in the shell, `progress`
 * its last reported progress. `last`: how the last job ended, for a screen that was away when
 * it did.
 */
export type ModelsStatus = {
  models: ModelItem[];
  folder: string;
  device: DeviceInUse | null;
  busy?: boolean;
  progress?: ModelsProgress | null;
  last?: ModelsDone | null;
};

/** `stage` "verify": a file already in place is being checked before it is kept. */
export type ModelsProgress = {
  file: string;
  done: number;
  total: number;
  stage?: "verify";
};

export type ModelsDone = JobEnd & {
  ok: boolean;
  code: string | null;
  result: ModelsStatus | null;
};

export type ModelsFound = {
  role: string;
  path: string;
};

export type ScanProgress = {
  place: string;
  folders: number;
  found: number;
};

export type ScanDone = {
  ok: boolean;
  code: string | null;
  result: { found: ModelsFound[]; folders: number } | null;
};

/** The model pack is managed only by an installed copy's own shell. */
export function modelsAvailable(): boolean {
  return shellAvailable();
}

const call = shellCaller({
  unavailable: "MODELS_UNAVAILABLE",
  failed: "MODELS_FAILED",
});

/** The imports and downloads whose end was shown. */
export const toldModelEnds = new ToldEnds();

export const modelsClient = {
  status: (verify = false) => call<ModelsStatus>("models_status", { verify }),
  scan: () => call<null>("models_scan"),
  cancelScan: () => call<null>("models_scan_cancel"),
  importFrom: (folder: string) => call<null>("models_import", { folder }),
  importFiles: (found: readonly ModelsFound[]) => {
    const files: Record<string, string> = {};
    for (const item of found) files[item.role] = item.path;
    return call<null>("models_import_files", { files });
  },
  download: () => call<null>("models_download"),
  cancel: () => call<null>("models_cancel"),
  pickFolder: (title: string) => pickShellFolder(title),
  listen: (
    onProgress: (progress: ModelsProgress) => void,
    onDone: (done: ModelsDone) => void,
  ): Promise<() => void> =>
    listenJob(
      "models",
      (payload) => {
        onProgress(payload as ModelsProgress);
      },
      (payload) => {
        onDone(payload as ModelsDone);
      },
    ),
  listenScan: (
    onProgress: (progress: ScanProgress) => void,
    onDone: (done: ScanDone) => void,
  ): Promise<() => void> =>
    listenJob(
      "models-scan",
      (payload) => {
        onProgress(payload as ScanProgress);
      },
      (payload) => {
        onDone(payload as ScanDone);
      },
    ),
};

const ROLES: Readonly<Record<string, string>> = {
  ai1: "AI đọc CV",
  ai2: "AI đề xuất điểm",
};

const MODEL_NAMES: Readonly<Record<string, string>> = {
  ai1: "Qwen3.5 4B",
  ai2: "LiquidAI d1 3B",
};

export function roleLabel(role: string): string {
  return ROLES[role] ?? role;
}

export function modelDisplayName(role: string): string | null {
  return MODEL_NAMES[role] ?? null;
}

const IMPORT_ERROR_CODES = new Set([
  "MODEL_NOT_AVAILABLE",
  "MODEL_SOURCE_INVALID",
  "MODEL_SOURCE_NOT_FOUND",
  "MODEL_SOURCE_WRONG_SIZE",
  "MODEL_SOURCE_UNREADABLE",
]);

/** Whether this error code tells the person to import a model pack from a folder or USB. */
export function errorSuggestsImport(code: string | null): boolean {
  return code !== null && IMPORT_ERROR_CODES.has(code);
}

/** Bytes as gigabytes with a Vietnamese decimal comma: 2740937888 → "2,74 GB". */
export function gigabytes(bytes: number): string {
  return `${(bytes / 1e9).toFixed(2).replace(".", ",")} GB`;
}

export function stateLabel(item: ModelItem, found = false): string {
  if (item.state === "ready") return "Đã cài";
  if (item.state === "damaged") return "Tệp hỏng, cần tải hoặc nhập lại";
  if (found) return "Có trên máy, chưa đưa vào phần mềm";
  if (item.partial_bytes > 0)
    return `Tải dở ${String(percent(item.partial_bytes, item.bytes))}%`;
  return "Chưa cài";
}

export function percent(done: number, total: number): number {
  return total > 0
    ? Math.min(100, Math.max(0, Math.floor((done / total) * 100)))
    : 0;
}

// Files a check found damaged, keyed by file name to their modification timestamp. The quick
// status compares sizes only, so it would call an unchanged damaged file ready again; once
// replaced on disk its modification timestamp changes and the file is no longer marked damaged.
const knownDamaged = new Map<string, string | null>();

/** A status as the screen shows it: an unchanged file a check found damaged stays damaged. */
export function withKnownDamage(
  status: ModelsStatus,
  verified: boolean,
): ModelsStatus {
  if (verified) {
    knownDamaged.clear();
    for (const item of status.models) {
      if (item.state === "damaged")
        knownDamaged.set(item.file, item.modified_ns ?? null);
    }
    return status;
  }
  return {
    ...status,
    models: status.models.map((item): ModelItem => {
      if (!knownDamaged.has(item.file)) return item;
      const recorded = knownDamaged.get(item.file) ?? null;
      const current = item.modified_ns ?? null;
      if (item.state === "missing") {
        knownDamaged.delete(item.file);
        return item;
      }
      if (item.state === "ready") {
        if (current === recorded) return { ...item, state: "damaged" };
        knownDamaged.delete(item.file);
        return item;
      }
      if (current !== recorded) knownDamaged.set(item.file, current);
      return item;
    }),
  };
}

// Whether the current or most recent job is an import of files found on the machine (rather
// than a download or a folder import). Kept here, not in the panel: the job goes on when the
// panel closes, and a panel reopened later still needs to word its failure as one of a found
// file.
let lastJobWasFoundImport = false;

/** Records whether the job about to start imports files found on the machine, returning the previous value. */
export function markFoundImport(active: boolean): boolean {
  const before = lastJobWasFoundImport;
  lastJobWasFoundImport = active;
  return before;
}

/** Whether the current or most recent job imported files found on the machine. */
export function wasFoundImport(): boolean {
  return lastJobWasFoundImport;
}

/** What a job's end leaves on the screen: the message, and whether found files were unusable. */
export function doneOutcome(
  done: ModelsDone,
  status: ModelsStatus | null,
  fromFoundImport: boolean,
): { message: string; dropFound: boolean } {
  if (done.ok) return { message: doneMessage(status), dropFound: false };
  const unusable = fromFoundImport ? foundFileMessage(done.code) : null;
  return {
    message: unusable ?? modelMessage(done.code),
    dropFound: unusable !== null,
  };
}

/** After a job that succeeded: AI needs both models, and a file import may bring only one. */
export function doneMessage(status: ModelsStatus | null): string {
  const left = status?.models.filter((item) => item.state !== "ready") ?? [];
  if (left.length === 0)
    return "Đã xong. AI sẵn sàng sau lần kiểm tra tiếp theo của ứng dụng (vài giây).";
  return `Đã đưa vào phần mềm. AI cần đủ hai mô hình, còn thiếu ${String(left.length)}: bấm “Tải AI về” hoặc nhập từ thư mục.`;
}

/**
 * What is being done to which file, without the share: the status region says it once per
 * file and stage, and the share (progressShare) is shown beside it but never read out after
 * every percent.
 */
export function progressLabel(progress: ModelsProgress): string {
  return progress.stage === "verify"
    ? `Đang kiểm tra ${progress.file}…`
    : `Đang nhận tệp ${progress.file}…`;
}

/** How far the current file is: "25%". */
export function progressShare(progress: ModelsProgress): string {
  return `${String(percent(progress.done, progress.total))}%`;
}

/** Which drive is being scanned now, without any folder path. */
export function scanLabel(progress: ScanProgress): string {
  const drive = progress.place.replace(/[\\/]+$/u, "");
  return drive ? `Đang quét ổ ${drive}…` : "Đang quét các ổ đĩa…";
}

/** After a drive scan ends: how many of the models still lacking were found on this machine. */
export function scanMessage(found: number, lacking: number): string {
  if (found <= 0) return "Không thấy mô hình nào trên các ổ đĩa của máy.";
  if (found >= lacking) return "Đã tìm thấy đủ mô hình trên máy.";
  return `Tìm thấy ${String(found)} trong ${String(lacking)} mô hình còn cần. Phần còn lại cần tải về hoặc nhập.`;
}

/** After a check of every file (`status(true)`): what it found, in a sentence. */
export function verifiedMessage(status: ModelsStatus): string {
  const damaged = status.models.filter((item) => item.state === "damaged");
  if (damaged.length > 0)
    return `Có ${String(damaged.length)} tệp hỏng. Hãy bấm “Tải AI về” hoặc nhập lại từ USB để thay.`;
  if (status.models.every((item) => item.state === "ready"))
    return "Các tệp mô hình nguyên vẹn, khớp mã kiểm tra.";
  return "Còn thiếu tệp mô hình.";
}

/** What is still to fetch: the size of every model not ready, minus what is downloaded. */
export function remainingBytes(status: ModelsStatus): number {
  return status.models
    .filter((item) => item.state !== "ready")
    .reduce((sum, item) => sum + item.bytes - item.partial_bytes, 0);
}

export const MODEL_MESSAGES: Readonly<Record<string, string>> = {
  MODEL_DISK_FULL:
    "Ổ đĩa không đủ chỗ cho mô hình. Hãy giải phóng thêm dung lượng rồi thử lại.",
  MODEL_WRITE_FAILED:
    "Không ghi được tệp mô hình vào thư mục dữ liệu của ứng dụng. Hãy kiểm tra ổ đĩa rồi thử lại.",
  MODEL_NOT_AVAILABLE:
    "Hugging Face không cho tải tệp này. Hãy nhập gói mô hình từ USB chuẩn bị trên một máy khác.",
  MODEL_DOWNLOAD_FAILED:
    "Mất kết nối khi tải. Bấm “Tải AI về” để tải tiếp từ chỗ đã dừng.",
  MODEL_DIGEST_MISMATCH:
    "Tệp nhận được không khớp mã kiểm tra nên đã bị bỏ. Hãy thử lại.",
  MODEL_REDIRECT_REFUSED:
    "Máy chủ chuyển hướng tới một nơi không phải Hugging Face nên ứng dụng dừng tải.",
  MODEL_SOURCE_INVALID:
    "Hãy gõ đủ đường dẫn thư mục chứa gói mô hình, ví dụ E:\\CV-Manager-models.",
  MODEL_SOURCE_NOT_FOUND:
    "Thư mục này không có đủ hai tệp mô hình (đúng tên tệp).",
  MODEL_SOURCE_WRONG_SIZE:
    "Tệp mô hình trong thư mục này không đúng kích thước, có thể chưa chép xong.",
  MODEL_SOURCE_UNREADABLE:
    "Không đọc hết được tệp mô hình nguồn: ổ USB bị rút ra, ổ đĩa lỗi hoặc chương trình khác đang giữ tệp. Hãy kiểm tra rồi thử lại.",
  MODEL_FILE_IN_USE:
    "Tệp mô hình đang được ứng dụng hoặc chương trình khác giữ nên chưa kiểm tra hay thay được. Hãy thử lại sau ít phút.",
  MODELS_BUSY: "Đang có một lần tải hoặc nhập khác chạy.",
  MODELS_CANCELLED: "Đã dừng. Phần đã tải được giữ lại để lần sau tải tiếp.",
  MODELS_SCAN_BUSY: "Đang quét máy rồi.",
  MODELS_SCAN_CANCELLED: "Đã dừng quét.",
  MODELS_FORBIDDEN: "Chỉ cửa sổ chính của ứng dụng quản lý được gói AI.",
  MODELS_UNAVAILABLE:
    "Chưa quản lý được gói AI lúc này. Hãy đóng và mở lại ứng dụng.",
  MODELS_FAILED: "Không hoàn tất được. Chi tiết trong nhật ký.",
  PAYLOAD_INCOMPLETE: "Bản cài thiếu tệp. Hãy cài lại ứng dụng.",
  INTERNAL_ERROR:
    "Có lỗi không lường trước. Chi tiết trong tệp logs\\standalone-error.log của thư mục dữ liệu.",
};

/** Why files found on this machine could not be taken; null when the general message fits. */
export function foundFileMessage(code: string | null): string | null {
  if (code === "MODEL_DIGEST_MISMATCH")
    return "Tệp tìm thấy không khớp mã kiểm tra nên không dùng được. Hãy tải về.";
  if (code === "MODEL_SOURCE_NOT_FOUND" || code === "MODEL_SOURCE_WRONG_SIZE")
    return "Tệp tìm thấy đã bị chuyển chỗ, xóa hoặc thay đổi. Hãy quét lại hoặc tải về.";
  return null;
}

export function modelMessage(code: string | null): string {
  return (
    (code ? MODEL_MESSAGES[code] : undefined) ??
    `Không hoàn tất được (mã ${code ?? "không rõ"}).`
  );
}
