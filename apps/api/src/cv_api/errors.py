"""One HTTP classification for authentication and persistence failures.

The desktop ends a session on 401, so 401 is reserved for a dead session. A valid
session that lacks a permission gets 403 and keeps working. Only an unknown
outcome (lost connection, timeout, busy) is 503, which tells the client that
resending the same idempotency key is safe. A code nobody classified is a
server defect and returns 500, never a reason to sign out or retry blindly.
"""

from __future__ import annotations

from cv_foundation.database import PersistenceError

SESSION_INVALID = frozenset(
    {
        "AUTH_DENIED",
        "AUTH_REQUIRED",
        "AUTH_REVOKED",
        "AUTH_CONTEXT_INVALID",
        "STAFF_SESSION_REQUIRED",
    }
)
UNAVAILABLE = frozenset(
    {
        "AUTH_UNAVAILABLE",
        "AUTH_POLICY_MISMATCH",
        "AUTH_POLICY_OWNER_MISMATCH",
        "AUTH_BUSY",
        "DATABASE_UNAVAILABLE",
        "DATABASE_BUSY",
        "DATABASE_TIMEOUT",
        "DATABASE_ROLE_UNSAFE",
        "DATABASE_CONFIGURATION_REQUIRED",
        "DATABASE_CONFIGURATION_INVALID",
        "DATABASE_MIGRATIONS_REQUIRED",
        "RETRY_TRANSACTION",
    }
)
CONFLICT = frozenset(
    {
        "CONFLICT",
        "CONSTRAINT_REJECTED",
        "REVISION_CONFLICT",
        "IDEMPOTENCY_CONFLICT",
        "STAFF_LIMIT",
        "AUTH_SESSION_LIMIT",
        "USE_LOGOUT",
        "ROLE_COMMAND_RECONCILIATION_REQUIRED",
        # An unfinished AI job already exists for the application.
        "AI_BUSY",
    }
)
INVALID = frozenset(
    {
        "PASSWORD_POLICY",
        "PASSWORD_UNCHANGED",
        "INPUT_INVALID",
        "POLICY_INVALID",
        "REFERENCE_INVALID",
    }
)
FORBIDDEN = frozenset(
    {
        "ACCESS_DENIED",
        "BOOTSTRAP_DENIED",
        "PASSWORD_CHANGE_REQUIRED",
        "CURRENT_PASSWORD_INVALID",
        "PASSWORD_CHANGE_THROTTLED",
    }
)

STATUS_MESSAGES = {
    401: "Phiên đăng nhập không còn hiệu lực. Đăng nhập lại để tiếp tục.",
    403: "Tài khoản hiện tại không có quyền thực hiện thao tác này.",
    404: "Không tìm thấy dữ liệu trong phạm vi được phép.",
    409: "Dữ liệu đã thay đổi hoặc vượt giới hạn cho phép. Tải lại rồi thử lại.",
    422: "Kiểm tra lại các trường đã nhập.",
    500: "Máy chủ gặp lỗi không mong đợi. Thử lại sau hoặc liên hệ quản trị viên.",
    503: "Chưa kết nối được dịch vụ. Kiểm tra kết nối rồi thử lại cùng thao tác.",
}

# Shared plain-language messages used across domain error tables.
UNKNOWN_OUTCOME_MESSAGE = "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng."
IDEMPOTENCY_CONFLICT_MESSAGE = (
    "Lần lưu trước đã được ghi với nội dung khác. Đóng hộp này, tải lại rồi làm lại."
)
ROLE_COMMAND_RECONCILIATION_MESSAGE = (
    "Thao tác này có thể đã được lưu từ trước. Đóng hộp này, tải lại và kiểm tra trước khi làm lại."
)
DATABASE_MIGRATIONS_REQUIRED_MESSAGE = (
    "Dữ liệu chưa được nâng cấp cho bản này. "
    "Đóng ứng dụng rồi mở lại; nếu vẫn lỗi, báo quản trị viên."
)
EDIT_CONFLICT_MESSAGE = "Người khác vừa sửa mục này. Bấm Tải lại để xem bản mới."

# Codes whose meaning the status message would misstate.
CODE_MESSAGES = {
    "AUTH_SESSION_LIMIT": "Tài khoản đã mở đủ số phiên cho phép. Đăng xuất ở thiết bị khác "
    "hoặc chờ phiên cũ hết hạn rồi đăng nhập lại.",
    "STAFF_SELF_ACCESS_DENIED": "Không thể làm thao tác này với chính tài khoản của bạn.",
    "PASSWORD_CHANGE_REQUIRED": "Bạn cần đổi mật khẩu mới trước khi tiếp tục sử dụng ứng dụng.",
    "CURRENT_PASSWORD_INVALID": "Mật khẩu hiện tại không đúng. Kiểm tra lại rồi thử lại.",
    "PASSWORD_CHANGE_THROTTLED": (
        "Bạn đã nhập sai mật khẩu quá nhiều lần. Chờ một phút rồi thử lại."
    ),
    "PASSWORD_UNCHANGED": "Mật khẩu mới phải khác mật khẩu hiện tại.",
    "IDEMPOTENCY_CONFLICT": IDEMPOTENCY_CONFLICT_MESSAGE,
    "ROLE_COMMAND_RECONCILIATION_REQUIRED": ROLE_COMMAND_RECONCILIATION_MESSAGE,
    "DATABASE_MIGRATIONS_REQUIRED": DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
}

# Refusals shared by more than one domain error table.
SCREENING_NOT_FOUND: tuple[int, str] = (
    404,
    "Vị trí hoặc công ty của lượt sàng lọc đã lưu trữ, hoặc đường dẫn không đúng. "
    "Khôi phục vị trí (và công ty) rồi thử lại.",
)
APPLICATION_ACCESS_DENIED: tuple[int, str] = (
    403,
    "Ứng viên đã gỡ khỏi danh sách, hoặc đồng ý xử lý dữ liệu đã hết hạn hay đã rút lại. "
    "Mở hồ sơ ứng viên để kiểm tra.",
)
APPLICATION_LIFECYCLE_CONFLICT: tuple[int, str] = (
    409,
    "Vị trí, công ty hoặc ứng viên đã lưu trữ. Khôi phục rồi thử lại.",
)


def message(status: int, code: str) -> str:
    return CODE_MESSAGES.get(code, STATUS_MESSAGES[status])


def unavailable_message(writing: bool) -> str:
    """Return the 503 message: an uncertain write warns against duplicates; a read does not."""
    return UNKNOWN_OUTCOME_MESSAGE if writing else STATUS_MESSAGES[503]


def refusal_code(error: PersistenceError) -> str:
    """The code of a refusal by an application's readers. The person's data may no longer be read:
    raised under 42501 (`detail='SCOPE_DENIED'`), or at commit as CANDIDATE_ACCESS_DENIED. Neither
    says anything about the permission of who asks."""
    if error.detail == "SCOPE_DENIED" or str(error) == "CANDIDATE_ACCESS_DENIED":
        return "APPLICATION_ACCESS_DENIED"
    return str(error)


def session_lost(exc: Exception) -> bool:
    """True when the failure proves the caller's session is absent or dead."""
    code = str(exc)
    if isinstance(exc, PersistenceError) and code == "ACCESS_DENIED":
        return exc.detail in SESSION_INVALID
    return code in SESSION_INVALID


def classify(exc: Exception) -> tuple[int, str]:
    """Return the HTTP status and public code for a safe failure code."""
    code = str(exc)
    detail = exc.detail if isinstance(exc, PersistenceError) else None
    if code == "ACCESS_DENIED" and detail is not None:
        # SQLSTATE 42501 covers both a dead session and a missing permission.
        return (401, "AUTH_DENIED") if detail in SESSION_INVALID else (403, "ACCESS_DENIED")
    if code == "CONSTRAINT_REJECTED" and detail in CONFLICT | INVALID:
        code = detail or code
    if code in SESSION_INVALID:
        return 401, code
    if code in UNAVAILABLE:
        return 503, code
    if code in CONFLICT:
        return 409, code
    if code in INVALID:
        return 422, code
    if code in FORBIDDEN or code.endswith("_ACCESS_DENIED"):
        return 403, code
    # Domain codes from the shared SQLSTATE table that escaped a domain mapper.
    if code.endswith("_NOT_FOUND"):
        return 404, code
    if code.endswith(("_CONFLICT", "_DUPLICATE")):
        return 409, code
    if code.endswith(("_INPUT_INVALID", "_POLICY_INVALID")):
        return 422, code
    # Misconfiguration and unclassified codes are server defects.
    return 500, "INTERNAL_ERROR"
