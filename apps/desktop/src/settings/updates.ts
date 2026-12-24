// The update of an installed copy, as the notice and the settings screen word it. The work is
// done by the desktop shell (src-tauri/src/updates.rs).
import { byteSize } from "./backup";
import { listenShell, shellAvailable, shellCaller } from "./shell-bridge";

export type UpdatePhase =
  "none" | "offered" | "downloading" | "ready" | "installing";

export type UpdateState = {
  phase: UpdatePhase;
  /** The version the phase is about; null for "none". */
  version: string | null;
  done: number | null;
  total: number | null;
  /** Why the last download or installation came to nothing. */
  code: string | null;
};

export type UpdateStatus = {
  current: string;
  /** Look for a new version after sign-in. */
  automatic: boolean;
  update: UpdateState;
};

/** Only an installed copy can be updated. */
export function updatesAvailable(): boolean {
  return shellAvailable();
}

const call = shellCaller({
  unavailable: "UPDATE_UNAVAILABLE",
  failed: "UPDATE_FAILED",
});

export const updateClient = {
  status: () => call<UpdateStatus>("update_status"),
  setAutomatic: (automatic: boolean) =>
    call<null>("update_automatic", { automatic }),
  check: () => call<null>("update_check"),
  download: () => call<null>("update_download"),
  cancel: () => call<null>("update_cancel"),
  install: () => call<null>("update_install"),
  listen: (onState: (state: UpdateState) => void) =>
    listenShell("update-state", (payload) => {
      onState(payload as UpdateState);
    }),
};

export function updatePercent(state: UpdateState): number | null {
  if (state.done === null || !state.total) return null;
  return Math.min(100, Math.floor((state.done / state.total) * 100));
}

export function updateTitle(state: UpdateState): string {
  const version = state.version ?? "";
  switch (state.phase) {
    case "none":
      return "";
    case "offered":
      return `Có phiên bản mới ${version}`;
    case "downloading":
      return `Đang tải phiên bản ${version}…`;
    case "ready":
      return `Đã tải xong phiên bản ${version}`;
    case "installing":
      return `Đang cài phiên bản ${version}…`;
  }
}

export function updateText(state: UpdateState, current: string): string {
  switch (state.phase) {
    case "offered":
      return `Bạn đang dùng phiên bản ${current}. Dữ liệu được giữ nguyên khi cập nhật.`;
    case "downloading": {
      const size =
        state.done !== null && state.total
          ? ` ${byteSize(state.done)} trên ${byteSize(state.total)}.`
          : "";
      return `Bạn vẫn làm việc bình thường trong lúc tải.${size}`;
    }
    case "ready":
      return "Hãy lưu nội dung đang soạn trước. Ứng dụng sẽ đóng, cài phiên bản mới rồi tự mở lại.";
    case "none":
    case "installing":
      return "";
  }
}

const UPDATE_MESSAGES: Readonly<Record<string, string>> = {
  UPDATE_CHECK_FAILED:
    "Chưa kiểm tra được phiên bản mới. Hãy kiểm tra kết nối Internet rồi thử lại.",
  UPDATE_DOWNLOAD_FAILED:
    "Chưa tải được phiên bản mới. Hãy kiểm tra kết nối Internet rồi thử lại.",
  UPDATE_SIGNATURE_INVALID:
    "Tệp tải về không đúng chữ ký của nhà phát hành nên đã bị bỏ. Ứng dụng không bị thay đổi.",
  UPDATE_CANCELLED: "Đã dừng tải.",
  UPDATE_BUSY: "Đang có một lần cập nhật khác. Hãy chờ nó xong.",
  UPDATE_NOT_READY: "Chưa tải xong phiên bản mới. Hãy tải lại.",
  UPDATE_INSTALL_FAILED:
    "Chưa chạy được bộ cài. Hãy kiểm tra ổ đĩa hệ thống còn chỗ trống và phần mềm diệt virus không chặn, rồi thử lại.",
  UPDATE_PREFERENCE_NOT_SAVED:
    "Chưa lưu được lựa chọn này. Hãy kiểm tra dung lượng ổ đĩa rồi thử lại.",
  UPDATE_UNAVAILABLE: "Bản cài này không tự cập nhật được.",
  BACKUP_BUSY: "Đang sao lưu dữ liệu. Hãy chờ xong rồi cập nhật.",
  MODELS_BUSY:
    "Đang tải hoặc nhập mô hình AI. Hãy chờ xong hoặc bấm “Dừng” ở phần Mô hình AI rồi cập nhật.",
};

export function updateMessage(code: string): string {
  return UPDATE_MESSAGES[code] ?? `Chưa cập nhật được (mã ${code}).`;
}
