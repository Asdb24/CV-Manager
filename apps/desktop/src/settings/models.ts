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

export type ModelsStatus = { models: ModelItem[]; folder: string };

export type ModelsProgress = { file: string; done: number; total: number };

export type ModelsDone = {
  ok: boolean;
  code: string | null;
  result: ModelsStatus | null;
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

export const modelsClient = {
  status: (verify = false) => call<ModelsStatus>("models_status", { verify }),
  find: () => call<{ packs: string[] }>("models_find"),
  importFrom: (folder: string) => call<null>("models_import", { folder }),
  download: () => call<null>("models_download"),
  cancel: () => call<null>("models_cancel"),
  async listen(
    onProgress: (progress: ModelsProgress) => void,
    onDone: (done: ModelsDone) => void,
  ): Promise<() => void> {
    const shell = tauri();
    if (!shell) return () => undefined;
    const stops = await Promise.all([
      shell.event.listen("models-progress", (event) => {
        onProgress(event.payload as ModelsProgress);
      }),
      shell.event.listen("models-done", (event) => {
        onDone(event.payload as ModelsDone);
      }),
    ]);
    return () => {
      stops.forEach((stop) => {
        stop();
      });
    };
  },
};

const ROLES: Readonly<Record<string, string>> = {
  ai1: "AI 1 · đọc CV và đề xuất mức (Qwen3.5 4B)",
  ai2: "AI 2 · kiểm tra căn cứ trích dẫn (LiquidAI d1 3B)",
};

export function roleLabel(role: string): string {
  return ROLES[role] ?? role;
}

/** Bytes as gigabytes with a Vietnamese decimal comma: 2740937888 → "2,74 GB". */
export function gigabytes(bytes: number): string {
  return `${(bytes / 1e9).toFixed(2).replace(".", ",")} GB`;
}

export function stateLabel(item: ModelItem): string {
  if (item.state === "ready") return "Đã có";
  if (item.state === "damaged") return "Tệp hỏng, cần tải hoặc nhập lại";
  if (item.partial_bytes > 0)
    return `Tải dở ${String(percent(item.partial_bytes, item.bytes))}%`;
  return "Chưa có";
}

export function percent(done: number, total: number): number {
  return total > 0
    ? Math.min(100, Math.max(0, Math.floor((done / total) * 100)))
    : 0;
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
  MODELS_BUSY: "Đang có một lần tải hoặc nhập khác chạy.",
  MODELS_CANCELLED: "Đã dừng. Phần đã tải được giữ lại để lần sau tải tiếp.",
};

export function modelMessage(code: string | null): string {
  return (
    (code ? MODEL_MESSAGES[code] : undefined) ??
    `Không hoàn tất được (mã ${code ?? "không rõ"}).`
  );
}
