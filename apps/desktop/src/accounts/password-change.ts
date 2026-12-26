// Pure password change validation, error wording and transport (no React/CSS, runnable in Node tests).
import type {
  MemorySessionState,
  SessionIdentity,
} from "@cv/api-client/session";
import {
  DEFAULT_PASSWORD_LIMITS,
  passwordPolicyText,
  type PasswordLimits,
} from "../companies/access";
import {
  PASSWORD_POLICY_REFUSAL,
  SESSION_EXPIRED_TEXT,
  passwordProblem,
} from "./view";

export { DEFAULT_PASSWORD_LIMITS };
export const PASSWORD_CHANGE_PROMPT =
  "Quản trị viên đã đặt lại mật khẩu. Đặt mật khẩu mới để tiếp tục.";
export const PASSWORD_CHANGE_SUCCESS =
  "Đã đổi mật khẩu. Các phiên đăng nhập khác đã kết thúc.";
export const PASSWORD_CHANGE_UNCERTAIN =
  "Chưa xác nhận được kết quả. Nhập lại đúng mật khẩu vừa gõ để kiểm tra.";
export const PASSWORD_CHANGE_RETAINED_CONFLICT =
  "Mật khẩu mới đã có hiệu lực. Đăng nhập bằng mật khẩu vừa đặt.";

export function shouldAcceptMandatoryCompletion(
  submittedSessionId: string | null,
  liveSessionId: string | null,
): boolean {
  return (
    submittedSessionId !== null &&
    liveSessionId !== null &&
    submittedSessionId === liveSessionId
  );
}

export function didMandatoryChangeComplete(
  previous: { sessionId: string | undefined; required: boolean },
  current: { sessionId: string | undefined; required: boolean },
): boolean {
  return Boolean(
    previous.sessionId &&
    current.sessionId &&
    previous.sessionId === current.sessionId &&
    previous.required &&
    !current.required,
  );
}

export type PasswordChangeOutcome =
  | { kind: "changed"; identity: SessionIdentity }
  | { kind: "rejected"; status: number; code: string | null; message: string }
  | { kind: "uncertain"; message: string };

const CONTROL_CHAR = /\p{Cc}/u;

function safeCode(error: unknown): string | null {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : null;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]*$/u.test(code)
    ? code
    : null;
}

export function passwordChangeProblem(
  current: string,
  next: string,
  repeat: string,
  limits: PasswordLimits = DEFAULT_PASSWORD_LIMITS,
): string | null {
  if (!current) return "Nhập mật khẩu hiện tại.";
  if (!current.isWellFormed() || Array.from(current).length > 1024)
    return "Mật khẩu hiện tại không hợp lệ.";
  const policyProblem = passwordProblem(next, next, limits);
  if (policyProblem) return policyProblem;
  if (CONTROL_CHAR.test(next)) return passwordPolicyText(limits, true);
  if (next === current) return "Mật khẩu mới phải khác mật khẩu hiện tại.";
  return passwordProblem(next, repeat, limits);
}

const ERROR_BY_CODE: Readonly<Record<string, string>> = {
  CURRENT_PASSWORD_INVALID: "Mật khẩu hiện tại chưa đúng.",
  PASSWORD_CHANGE_THROTTLED:
    "Bạn đã thử đổi mật khẩu quá nhiều lần. Chờ một phút rồi thử lại.",
  PASSWORD_UNCHANGED: "Mật khẩu mới phải khác mật khẩu hiện tại.",
  PASSWORD_POLICY: PASSWORD_POLICY_REFUSAL,
  IDEMPOTENCY_CONFLICT:
    "Yêu cầu đổi mật khẩu bị xung đột. Thử lại để tiếp tục.",
  INPUT_INVALID: "Kiểm tra lại mật khẩu đã nhập rồi thử lại.",
};

export function passwordChangeErrorText(
  status: number | null,
  code: string | null,
  retainedKey = false,
): string {
  if (retainedKey && code === "IDEMPOTENCY_CONFLICT")
    return PASSWORD_CHANGE_RETAINED_CONFLICT;
  if (code && code in ERROR_BY_CODE) return ERROR_BY_CODE[code] ?? "";
  if (status === 429) return ERROR_BY_CODE.PASSWORD_CHANGE_THROTTLED ?? "";
  if (status === 422) return ERROR_BY_CODE.PASSWORD_POLICY ?? "";
  if (status === 401) return SESSION_EXPIRED_TEXT;
  if (status === null || status >= 500) return PASSWORD_CHANGE_UNCERTAIN;
  return "Chưa đổi được mật khẩu. Kiểm tra lại thông tin rồi thử lại.";
}

export async function submitPasswordChange(
  session: MemorySessionState,
  currentPassword: string,
  newPassword: string,
  key: string = crypto.randomUUID(),
  retainedKey = false,
): Promise<PasswordChangeOutcome> {
  const ticket = session.ticket();
  const reject = (
    status: number,
    code: string | null,
  ): PasswordChangeOutcome => ({
    kind: "rejected",
    status,
    code,
    message: passwordChangeErrorText(status, code, retainedKey),
  });
  try {
    const result = await session.client().POST("/auth/v1/password", {
      params: { header: { "Idempotency-Key": key } },
      body: { current_password: currentPassword, new_password: newPassword },
    });
    if (!session.isCurrent(ticket)) return reject(401, null);
    if (result.response.ok && result.data) {
      if (!session.updateIdentity(ticket, result.data))
        return reject(401, null);
      return { kind: "changed", identity: result.data };
    }
    const { status } = result.response;
    if (status >= 400 && status < 500)
      return reject(status, safeCode(result.error));
    return {
      kind: "uncertain",
      message: passwordChangeErrorText(status, null, retainedKey),
    };
  } catch {
    if (!session.isCurrent(ticket)) return reject(401, null);
    return {
      kind: "uncertain",
      message: passwordChangeErrorText(null, null, retainedKey),
    };
  }
}
