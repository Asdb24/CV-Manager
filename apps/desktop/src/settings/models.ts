// The AI model pack of an installed copy, as the settings screen shows it. The work is done by
// the desktop shell (src-tauri/src/models.rs) and the standalone runtime; this file only calls
// the shell and words what it answers. Type-only imports, so Node runs it in tests.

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
};

/** `busy`: an import or a download started earlier is still running in the shell. */
export type ModelsStatus = {
  models: ModelItem[];
  folder: string;
  busy?: boolean;
};

/** `stage` "verify": a file already in place is being checked before it is kept. */
export type ModelsProgress = {
  file: string;
  done: number;
  total: number;
  stage?: "verify";
};

export type ModelsDone = {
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

/** The model pack is managed only by an installed copy's own shell. */
export function modelsAvailable(): boolean {
  return tauri() !== null;
}

async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const shell = tauri();
  if (!shell) throw new Error("MODELS_UNAVAILABLE");
  try {
    return (await shell.core.invoke(command, args)) as T;
  } catch (error) {
    throw new Error(typeof error === "string" ? error : "MODELS_FAILED");
  }
}

async function listenPair(
  progressEvent: string,
  doneEvent: string,
  onProgress: (payload: unknown) => void,
  onDone: (payload: unknown) => void,
): Promise<() => void> {
  const shell = tauri();
  if (!shell) return () => undefined;
  const stops = await Promise.all([
    shell.event.listen(progressEvent, (event) => {
      onProgress(event.payload);
    }),
    shell.event.listen(doneEvent, (event) => {
      onDone(event.payload);
    }),
  ]);
  return () => {
    stops.forEach((stop) => {
      stop();
    });
  };
}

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
  listen: (
    onProgress: (progress: ModelsProgress) => void,
    onDone: (done: ModelsDone) => void,
  ): Promise<() => void> =>
    listenPair(
      "models-progress",
      "models-done",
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
    listenPair(
      "models-scan-progress",
      "models-scan-done",
      (payload) => {
        onProgress(payload as ScanProgress);
      },
      (payload) => {
        onDone(payload as ScanDone);
      },
    ),
};

const ROLES: Readonly<Record<string, string>> = {
  ai1: "AI 1 · trích dẫn và giải thích (Qwen3.5 4B)",
  ai2: "AI 2 · đề xuất mức 1–5 (LiquidAI d1 3B)",
};

export function roleLabel(role: string): string {
  return ROLES[role] ?? role;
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

// Files a check found damaged. The quick status compares sizes only, so it would call such a
// file ready again; what a check found holds until a download or an import succeeds.
const knownDamaged = new Set<string>();

/** A status as the screen shows it: a file a check found damaged stays damaged. */
export function withKnownDamage(
  status: ModelsStatus,
  verified: boolean,
): ModelsStatus {
  if (verified) {
    knownDamaged.clear();
    for (const item of status.models)
      if (item.state === "damaged") knownDamaged.add(item.file);
    return status;
  }
  return {
    ...status,
    models: status.models.map((item) =>
      item.state === "ready" && knownDamaged.has(item.file)
        ? { ...item, state: "damaged" }
        : item,
    ),
  };
}

/**
 * After a job that succeeded. A download or a pack import checked and replaced every file; an
 * import of files found on the machine replaced only `files`.
 */
export function forgetDamage(files?: readonly string[]): void {
  if (files) for (const file of files) knownDamaged.delete(file);
  else knownDamaged.clear();
}

// The files the running import takes from a scan's results; null for a download or a pack import.
// Kept here, not in the panel: the import goes on when the panel closes, and the panel that
// hears its end must still know which files it covered.
let foundImport: readonly string[] | null = null;

/** Says what the job about to start covers, and answers what was said before. */
export function coverFoundImport(
  files: readonly string[] | null,
): readonly string[] | null {
  const before = foundImport;
  foundImport = files;
  return before;
}

/** After a job that succeeded: AI needs both models, and a file import may bring only one. */
export function doneMessage(status: ModelsStatus | null): string {
  const left = status?.models.filter((item) => item.state !== "ready") ?? [];
  if (left.length === 0)
    return "Đã xong. AI sẵn sàng sau lần kiểm tra tiếp theo của ứng dụng (vài giây).";
  return `Đã đưa vào phần mềm. AI cần đủ hai mô hình, còn thiếu ${String(left.length)}: bấm “Tải về” hoặc nhập từ thư mục.`;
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
    return `Có ${String(damaged.length)} tệp hỏng. Hãy bấm “Tải về” hoặc nhập lại từ USB để thay.`;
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
  MODEL_NOT_AVAILABLE:
    "Hugging Face không cho tải tệp này. Hãy nhập gói mô hình từ USB chuẩn bị trên một máy khác.",
  MODEL_DOWNLOAD_FAILED:
    "Mất kết nối khi tải. Bấm “Tải về” để tải tiếp từ chỗ đã dừng.",
  MODEL_DIGEST_MISMATCH:
    "Tệp nhận được không khớp mã kiểm tra nên đã bị bỏ. Hãy thử lại.",
  MODEL_REDIRECT_REFUSED:
    "Máy chủ chuyển hướng tới một nơi không phải Hugging Face nên ứng dụng dừng tải.",
  MODEL_SOURCE_NOT_FOUND:
    "Thư mục này không có đủ hai tệp mô hình (đúng tên tệp).",
  MODEL_SOURCE_WRONG_SIZE:
    "Tệp mô hình trong thư mục này không đúng kích thước, có thể chưa chép xong.",
  MODEL_FILE_IN_USE:
    "Ứng dụng đang dùng tệp mô hình cũ nên chưa thay được. Hãy thử lại sau ít phút.",
  MODELS_BUSY: "Đang có một lần tải hoặc nhập khác chạy.",
  MODELS_CANCELLED: "Đã dừng. Phần đã tải được giữ lại để lần sau tải tiếp.",
  MODELS_SCAN_BUSY: "Đang quét máy rồi.",
  MODELS_SCAN_CANCELLED: "Đã dừng quét.",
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
