// How the staff account screen words names, passwords and sessions. Pure (no React, no CSS),
// so Node runs it in tests.
import { passwordPolicyText, type PasswordLimits } from "../companies/access";
import { formatTimestamp } from "../format";

export const DISPLAY_NAME_MAX = 80;

export type SessionState = "active" | "expired" | "ended";
export type SessionEndReason =
  | "logout"
  | "revoked"
  | "password_reset"
  | "password_change"
  | "account_changed"
  | "replaced"
  | "restore";
export type SessionView = {
  state: SessionState;
  end_reason: SessionEndReason | null;
  current: boolean;
};

export const PASSWORD_POLICY_REFUSAL =
  "Mật khẩu chưa đúng quy định. Kiểm tra độ dài và bỏ ký tự điều khiển.";

export const STAFF_FORBIDDEN_TEXT =
  "Bạn chưa có quyền thực hiện thao tác này. Liên hệ quản trị viên.";

export const SESSION_EXPIRED_TEXT =
  "Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.";

/** The name a person is shown by: their display name when set, else their login name. */
export function staffLabel(person: {
  display_name?: string | null;
  login_name: string;
}): string {
  const name = person.display_name?.trim();
  return name ? name : person.login_name;
}

export type StaffStatus = {
  label: string;
  variant: "destructive" | "success" | "secondary";
  detail: string | null;
};

/** How a staff account's sign-in status is shown in the directory table. */
export function staffStatus(row: {
  active: boolean;
  signed_in: boolean;
  last_sign_in_at: string | null;
}): StaffStatus {
  if (!row.active) {
    return { label: "Đã vô hiệu hóa", variant: "destructive", detail: null };
  }
  if (row.signed_in) {
    return {
      label: "Đang đăng nhập",
      variant: "success",
      detail: row.last_sign_in_at
        ? `Từ ${formatTimestamp(row.last_sign_in_at)}`
        : null,
    };
  }
  if (row.last_sign_in_at) {
    return {
      label: "Đã đăng xuất",
      variant: "secondary",
      detail: `Lần gần nhất ${formatTimestamp(row.last_sign_in_at)}`,
    };
  }
  return {
    label: "Chưa đăng nhập",
    variant: "secondary",
    detail: "Không có lần nào trong 7 ngày qua",
  };
}

// Control, format, surrogate, private-use, unassigned, line and paragraph separator
// characters, and more than 4 combining marks in a row, as the server refuses.
const REFUSED =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]|[\p{Mn}\p{Me}]{5}/u;
export const DISPLAY_NAME_PROBLEM =
  "Tên hiển thị tối đa 80 ký tự, một dòng, không có ký tự ẩn.";

/** The display name the server would store for `raw`: NFC and trimmed; empty means none. */
export function displayNameDraft(raw: string): {
  value: string | null;
  problem: string | null;
} {
  const text = raw.isWellFormed() ? raw.normalize("NFC").trim() : raw;
  if (text === "") return { value: null, problem: null };
  if (
    !text.isWellFormed() ||
    Array.from(text).length > DISPLAY_NAME_MAX ||
    REFUSED.test(text)
  )
    return { value: null, problem: DISPLAY_NAME_PROBLEM };
  return { value: text, problem: null };
}

/** Why a new password cannot be sent yet, counted as account creation counts it. */
export function passwordProblem(
  password: string,
  repeat: string,
  limits: PasswordLimits,
): string | null {
  const count = Array.from(password).length;
  if (
    !password.isWellFormed() ||
    count < limits.password_min_characters ||
    count > limits.password_max_characters
  )
    return passwordPolicyText(limits);
  if (password !== repeat) return "Hai mật khẩu chưa khớp.";
  return null;
}

const END_REASONS: Record<SessionEndReason, string> = {
  logout: "Đăng xuất",
  revoked: "Quản trị viên đăng xuất",
  password_reset: "Đặt lại mật khẩu",
  password_change: "Đổi mật khẩu",
  account_changed: "Đổi vai trò hoặc trạng thái",
  replaced: "Thay bằng lần đăng nhập mới",
  restore: "Khôi phục bản sao lưu",
};

export function endReasonLabel(reason: SessionEndReason | null): string {
  return reason ? END_REASONS[reason] : "Không ghi lý do";
}

export function sessionStateLabel(session: SessionView): string {
  if (session.current) return "Lần đăng nhập bạn đang dùng";
  if (session.state === "active") return "Đang mở";
  if (session.state === "expired") return "Đã hết hạn";
  return `Đã kết thúc · ${endReasonLabel(session.end_reason)}`;
}

/** Whether a row offers "Đăng xuất lần này": a live session that is not the caller's own. */
export function revocable(session: SessionView): boolean {
  return session.state === "active" && !session.current;
}

export function resetDoneText(label: string): string {
  return `Đã đặt lại mật khẩu và đăng xuất ${label}.`;
}

export function revokedText(count: number, label: string): string {
  return count === 0
    ? "Người này không có lần đăng nhập nào đang mở."
    : `Đã đăng xuất ${String(count)} lần đăng nhập của ${label}.`;
}

/** The sentence for a refused reset, session revoke or account save. */
export function staffRefusalText(
  status: number,
  code: string | null,
  action: "reset" | "revoke" | "save",
): string | null {
  if (code === "STAFF_SELF_ACCESS_DENIED")
    return "Không thể làm thao tác này với chính tài khoản của bạn.";
  if (code === "STAFF_NOT_FOUND")
    return "Không tìm thấy tài khoản này. Tải lại danh sách.";
  if (action === "reset" && code === "REVISION_CONFLICT")
    return "Tài khoản đã thay đổi. Tải lại danh sách rồi mở lại hộp thoại.";
  if (action === "reset" && (code === "PASSWORD_POLICY" || status === 422))
    return PASSWORD_POLICY_REFUSAL;
  if (action === "save" && code === "PASSWORD_POLICY")
    return PASSWORD_POLICY_REFUSAL;
  if (
    action === "save" &&
    (code === "STAFF_INPUT_INVALID" || code === "INPUT_INVALID")
  )
    return "Kiểm tra lại tên hiển thị và các trường trong biểu mẫu rồi thử lại.";
  return null;
}

/** Why the session list of an account could not be read. */
export function sessionsReadProblem(
  status: number | null,
  code: string | null,
): string {
  if (status === 404 || code === "STAFF_NOT_FOUND")
    return "Không tìm thấy tài khoản này. Tải lại danh sách.";
  if (status === 403) return STAFF_FORBIDDEN_TEXT;
  if (status === 401) return SESSION_EXPIRED_TEXT;
  return "Chưa tải được danh sách. Kiểm tra kết nối rồi bấm Tải lại.";
}

/** What a single "Đăng xuất lần này" left on the screen, by the answer it got (null: none). */
export function revokeOneText(status: number | null): {
  text: string;
  alert: boolean;
} {
  if (status !== null && status >= 200 && status < 300)
    return { text: "Đã đăng xuất.", alert: false };
  if (status === 403)
    return {
      text: "Bạn chưa có quyền đăng xuất lần đăng nhập này.",
      alert: true,
    };
  if (status === null || status >= 500)
    return {
      text: "Chưa xác nhận được kết quả. Bấm Tải lại để kiểm tra.",
      alert: true,
    };
  return {
    text: "Chưa đăng xuất được. Chọn “Tải lại” rồi thử lại.",
    alert: true,
  };
}

/** The sentence under an unconfirmed "Đăng xuất khỏi mọi nơi". */
export const REVOKE_ALL_UNCERTAIN =
  "Chưa xác nhận được kết quả đăng xuất. Bấm “Thử lại thao tác” hoặc “Tải lại”.";

/** Labels and status copy for the sessions dialog, defined once. */
export const SESSIONS_DIALOG_TEXT = {
  loading: "Đang tải các lần đăng nhập…",
  pendingAll: "Đang chờ kết quả đăng xuất",
  signingOut: "Đang đăng xuất…",
  signOutOne: "Đăng xuất lần này",
  signOutAll: "Đăng xuất khỏi mọi nơi",
  empty: "Không có lần đăng nhập nào đang mở hoặc vừa kết thúc trong 7 ngày.",
  tableLabel: "Danh sách các lần đăng nhập, có thể cuộn ngang",
  tableCaption:
    "Lần đăng nhập đang mở trước, sau đó các lần kết thúc trong 7 ngày qua",
} as const;

/** What the reset dialog says before the administrator sets a password. */
export function resetWarnings(role: "admin" | "recruiter"): string[] {
  const warnings = [
    "Người này sẽ bị đăng xuất ngay. Báo mật khẩu mới cho họ, ứng dụng không hiện lại.",
    "Lần đăng nhập tới, người này bắt buộc đổi mật khẩu mới.",
  ];
  if (role === "admin")
    warnings.push(
      "Đây là quản trị viên. Chỉ đặt lại khi họ không đăng nhập được và báo cho họ.",
    );
  return warnings;
}
