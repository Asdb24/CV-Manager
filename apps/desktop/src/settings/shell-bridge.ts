// The calls to the desktop shell (src-tauri) and the events it sends, for the settings screens
// of an installed copy. Each area names its own codes: one when there is no shell to ask, one
// for a failure the shell gave no code for.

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

/** Only an installed copy's own window has the shell. */
export function shellAvailable(): boolean {
  return tauri() !== null;
}

export type ShellCall = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export function shellCaller(codes: {
  unavailable: string;
  failed: string;
}): ShellCall {
  return async <T>(command: string, args?: Record<string, unknown>) => {
    const shell = tauri();
    if (!shell) throw new Error(codes.unavailable);
    try {
      return (await shell.core.invoke(command, args)) as T;
    } catch (error) {
      throw new Error(typeof error === "string" ? error : codes.failed);
    }
  };
}

/** Hears one event of the shell. */
export async function listenShell(
  name: string,
  handler: (payload: unknown) => void,
): Promise<() => void> {
  const shell = tauri();
  if (!shell) return () => undefined;
  return shell.event.listen(name, (event) => {
    handler(event.payload);
  });
}

/** Hears one background job of the shell (jobs.rs): `<area>-progress` and `<area>-done`. */
export async function listenJob(
  area: string,
  onProgress: (payload: unknown) => void,
  onDone: (payload: unknown) => void,
): Promise<() => void> {
  const stops = await Promise.all([
    listenShell(`${area}-progress`, onProgress),
    listenShell(`${area}-done`, onDone),
  ]);
  return () => {
    stops.forEach((stop) => {
      stop();
    });
  };
}

const callFolder = shellCaller({
  unavailable: "FOLDER_UNAVAILABLE",
  failed: "FOLDER_FAILED",
});

export const FOLDER_PICK_ERROR =
  "Chưa mở được cửa sổ chọn thư mục. Bạn có thể gõ đường dẫn trực tiếp.";

export const INTERNAL_ERROR_MESSAGE =
  "Có lỗi hệ thống. Xem chi tiết trong logs\\standalone-error.log.";

export const PAYLOAD_INCOMPLETE_MESSAGE =
  "Bản cài thiếu tệp. Hãy cài lại ứng dụng.";

export function modelsBusyMessage(nextAction: string): string {
  return `Đang tải hoặc nhập mô hình AI. Chờ xong hoặc bấm “Dừng” ở mục Mô hình AI rồi ${nextAction}.`;
}

/** Opens the Windows folder chooser on the main window; returns null when cancelled. */
export async function pickShellFolder(title: string): Promise<string | null> {
  const picked = await callFolder<string | null>("pick_folder", { title });
  if (typeof picked !== "string") return null;
  const trimmed = picked.trim();
  return trimmed === "" ? null : trimmed;
}
