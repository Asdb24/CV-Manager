"""HTTP status for authentication/persistence failures.

401 makes the desktop discard its session, so it must only mean a dead session.
"""

import pytest
from cv_api.authentication import AuthenticationError
from cv_api.errors import (
    APPLICATION_ACCESS_DENIED,
    APPLICATION_LIFECYCLE_CONFLICT,
    SCREENING_NOT_FOUND,
    STATUS_MESSAGES,
    classify,
    refusal_code,
    session_lost,
)
from cv_foundation.database import PersistenceError


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        # SQLSTATE 42501 split by the guarded function's own reason.
        (PersistenceError("ACCESS_DENIED", "AUTH_REVOKED"), (401, "AUTH_DENIED")),
        (PersistenceError("ACCESS_DENIED", "AUTH_REQUIRED"), (401, "AUTH_DENIED")),
        (PersistenceError("ACCESS_DENIED", "AUTH_CONTEXT_INVALID"), (401, "AUTH_DENIED")),
        (PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"), (403, "ACCESS_DENIED")),
        (PersistenceError("ACCESS_DENIED", "BOOTSTRAP_CLOSED"), (403, "ACCESS_DENIED")),
        (PersistenceError("ACCESS_DENIED", "POLICY_AUTH_REVOKED"), (403, "ACCESS_DENIED")),
        # No project reason: a permission refusal, never a logout.
        (PersistenceError("ACCESS_DENIED"), (403, "ACCESS_DENIED")),
        (AuthenticationError("ACCESS_DENIED"), (403, "ACCESS_DENIED")),
        (AuthenticationError("BOOTSTRAP_DENIED"), (403, "BOOTSTRAP_DENIED")),
        (AuthenticationError("AUTH_DENIED"), (401, "AUTH_DENIED")),
        # 23514 reasons that the client can act on.
        (PersistenceError("CONSTRAINT_REJECTED", "STAFF_LIMIT"), (409, "STAFF_LIMIT")),
        (PersistenceError("CONSTRAINT_REJECTED", "INPUT_INVALID"), (422, "INPUT_INVALID")),
        (
            PersistenceError("CONSTRAINT_REJECTED", "IDEMPOTENCY_CONFLICT"),
            (409, "IDEMPOTENCY_CONFLICT"),
        ),
        (PersistenceError("CONSTRAINT_REJECTED"), (409, "CONSTRAINT_REJECTED")),
        (PersistenceError("CONFLICT"), (409, "CONFLICT")),
        (AuthenticationError("PASSWORD_POLICY"), (422, "PASSWORD_POLICY")),
        (PersistenceError("DATABASE_UNAVAILABLE"), (503, "DATABASE_UNAVAILABLE")),
        (PersistenceError("DATABASE_ROLE_UNSAFE"), (503, "DATABASE_ROLE_UNSAFE")),
        (AuthenticationError("AUTH_BUSY"), (503, "AUTH_BUSY")),
        # Domain codes keep their meaning if one escapes a domain wrapper.
        (PersistenceError("COMPANY_NOT_FOUND"), (404, "COMPANY_NOT_FOUND")),
        (PersistenceError("CANDIDATE_POLICY_INVALID"), (422, "CANDIDATE_POLICY_INVALID")),
        (PersistenceError("APPLICATION_DUPLICATE"), (409, "APPLICATION_DUPLICATE")),
        (PersistenceError("CANDIDATE_ACCESS_DENIED"), (403, "CANDIDATE_ACCESS_DENIED")),
        # A server defect is not reported as an authentication failure.
        (PersistenceError("TRANSACTION_CLOSED"), (500, "INTERNAL_ERROR")),
        (PersistenceError("TRANSACTION_STATEMENT_DENIED"), (500, "INTERNAL_ERROR")),
        (PersistenceError("COMPANY_CONFIGURATION_INVALID"), (500, "INTERNAL_ERROR")),
        (PersistenceError("DATABASE_MIGRATIONS_REQUIRED"), (503, "DATABASE_MIGRATIONS_REQUIRED")),
        (PersistenceError("REVISION_CONFLICT"), (409, "REVISION_CONFLICT")),
        # 0062: staff password reset and sessions.
        (PersistenceError("STAFF_INPUT_INVALID"), (422, "STAFF_INPUT_INVALID")),
        (PersistenceError("STAFF_NOT_FOUND"), (404, "STAFF_NOT_FOUND")),
        (PersistenceError("STAFF_SELF_ACCESS_DENIED"), (403, "STAFF_SELF_ACCESS_DENIED")),
        (AuthenticationError("STAFF_SELF_ACCESS_DENIED"), (403, "STAFF_SELF_ACCESS_DENIED")),
        # 0064: mandatory and self-service password change.
        (PersistenceError("PASSWORD_CHANGE_REQUIRED"), (403, "PASSWORD_CHANGE_REQUIRED")),
        (AuthenticationError("PASSWORD_CHANGE_REQUIRED"), (403, "PASSWORD_CHANGE_REQUIRED")),
        (AuthenticationError("CURRENT_PASSWORD_INVALID"), (403, "CURRENT_PASSWORD_INVALID")),
        (AuthenticationError("PASSWORD_CHANGE_THROTTLED"), (403, "PASSWORD_CHANGE_THROTTLED")),
        (AuthenticationError("PASSWORD_UNCHANGED"), (422, "PASSWORD_UNCHANGED")),
    ],
)
def test_failure_status(error: Exception, expected: tuple[int, str]) -> None:
    assert classify(error) == expected


@pytest.mark.parametrize(
    ("error", "lost"),
    [
        (PersistenceError("ACCESS_DENIED", "AUTH_REVOKED"), True),
        (PersistenceError("ACCESS_DENIED", "AUTH_REQUIRED"), True),
        (AuthenticationError("AUTH_DENIED"), True),
        (PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"), False),
        (PersistenceError("ACCESS_DENIED"), False),
        (PersistenceError("COMPANY_ACCESS_DENIED"), False),
        (PersistenceError("DATABASE_UNAVAILABLE"), False),
        # Refusing an administrator's action on their own account keeps them signed in.
        (PersistenceError("STAFF_SELF_ACCESS_DENIED"), False),
        (AuthenticationError("STAFF_SELF_ACCESS_DENIED"), False),
        # Password change refusals never discard the active session.
        (PersistenceError("PASSWORD_CHANGE_REQUIRED"), False),
        (AuthenticationError("PASSWORD_CHANGE_REQUIRED"), False),
        (AuthenticationError("CURRENT_PASSWORD_INVALID"), False),
        (AuthenticationError("PASSWORD_CHANGE_THROTTLED"), False),
        (AuthenticationError("PASSWORD_UNCHANGED"), False),
    ],
)
def test_session_lost(error: Exception, lost: bool) -> None:
    assert session_lost(error) is lost


def test_detail_never_carries_database_prose() -> None:
    from cv_foundation.database import SAFE_DETAIL

    assert SAFE_DETAIL.fullmatch("AUTH_REVOKED")
    assert not SAFE_DETAIL.fullmatch('duplicate key value violates unique constraint "x"')
    assert not SAFE_DETAIL.fullmatch("permission denied for table staff_user")


@pytest.mark.parametrize(
    ("sqlstate", "code"),
    [
        # Unknown outcome or server unavailable: the client may resend the same key.
        (None, "DATABASE_UNAVAILABLE"),
        ("08006", "DATABASE_UNAVAILABLE"),
        ("53300", "DATABASE_UNAVAILABLE"),
        ("57P01", "DATABASE_UNAVAILABLE"),
        ("58030", "DATABASE_UNAVAILABLE"),
        # A defect in SQL or data never asks the user to retry forever.
        ("42702", "DATABASE_DEFECT"),
        ("42883", "DATABASE_DEFECT"),
        ("22P02", "DATABASE_DEFECT"),
        ("P0001", "DATABASE_DEFECT"),
    ],
)
def test_unclassified_sqlstate_is_retryable_only_when_availability_failed(
    sqlstate: str | None, code: str
) -> None:
    from cv_foundation.database import _unclassified

    assert _unclassified(sqlstate) == code
    expected = (503, code) if code == "DATABASE_UNAVAILABLE" else (500, "INTERNAL_ERROR")
    assert classify(PersistenceError(code)) == expected


def test_staff_codes_come_from_their_sqlstates() -> None:
    from types import SimpleNamespace

    from cv_api.errors import message
    from cv_foundation.database import _safe_error

    for sqlstate, code in (
        ("P1981", "STAFF_INPUT_INVALID"),
        ("P1982", "STAFF_NOT_FOUND"),
        ("P1983", "STAFF_SELF_ACCESS_DENIED"),
        ("P1984", "PASSWORD_CHANGE_REQUIRED"),
    ):
        error = SimpleNamespace(sqlstate=sqlstate, diag=SimpleNamespace(message_primary=code))
        assert str(_safe_error(error)) == code  # type: ignore[arg-type]
    assert message(403, "STAFF_SELF_ACCESS_DENIED") == (
        "Không thể làm thao tác này với chính tài khoản của bạn."
    )
    assert message(403, "PASSWORD_CHANGE_REQUIRED") == (
        "Bạn cần đổi mật khẩu mới trước khi tiếp tục sử dụng ứng dụng."
    )
    assert message(403, "CURRENT_PASSWORD_INVALID") == (
        "Mật khẩu hiện tại không đúng. Kiểm tra lại rồi thử lại."
    )
    assert message(403, "PASSWORD_CHANGE_THROTTLED") == (
        "Bạn đã nhập sai mật khẩu quá nhiều lần. Chờ một phút rồi thử lại."
    )
    assert message(422, "PASSWORD_UNCHANGED") == "Mật khẩu mới phải khác mật khẩu hiện tại."


def test_documents_staff_passthrough_preserves_password_change_required() -> None:
    from collections.abc import Iterator
    from contextlib import contextmanager
    from types import SimpleNamespace
    from typing import Any

    from cv_api.documents import DocumentError, Documents

    def make_documents(error: AuthenticationError, *, registered: bool) -> Documents:
        @contextmanager
        def failing_staff(_proof: str) -> Iterator[Any]:
            raise error
            yield  # pragma: no cover

        stub_auth: Any = SimpleNamespace(staff=failing_staff)
        stub_files: Any = SimpleNamespace(root_binding=lambda: "0" * 64)
        stub_policy: Any = SimpleNamespace()
        docs = Documents(stub_auth, stub_files, stub_policy, max_bytes=1024, realm="local")
        docs._root_registered = registered
        return docs

    # Both before and after root registration, PASSWORD_CHANGE_REQUIRED is re-raised verbatim
    # so the API returns 403 PASSWORD_CHANGE_REQUIRED instead of DocumentError("STORAGE_DENIED").
    for registered in (False, True):
        docs = make_documents(
            AuthenticationError("PASSWORD_CHANGE_REQUIRED"), registered=registered
        )
        with pytest.raises(AuthenticationError) as raised:
            with docs._staff("synthetic-token"):
                pass
        assert str(raised.value) == "PASSWORD_CHANGE_REQUIRED"
        assert docs._root_registered is registered

    # Control: other 403 AuthenticationError codes still map to DocumentError("STORAGE_DENIED"),
    # and session-loss AuthenticationError codes still map to DocumentError("AUTH_DENIED").
    denied_docs = make_documents(AuthenticationError("ACCESS_DENIED"), registered=True)
    with pytest.raises(DocumentError) as denied:
        with denied_docs._staff("synthetic-token"):
            pass
    assert str(denied.value) == "STORAGE_DENIED"

    lost_docs = make_documents(AuthenticationError("AUTH_DENIED"), registered=True)
    with pytest.raises(DocumentError) as lost:
        with lost_docs._staff("synthetic-token"):
            pass
    assert str(lost.value) == "AUTH_DENIED"


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (PersistenceError("ACCESS_DENIED", "SCOPE_DENIED"), "APPLICATION_ACCESS_DENIED"),
        (PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"), "ACCESS_DENIED"),
        (PersistenceError("ACCESS_DENIED"), "ACCESS_DENIED"),
        (PersistenceError("APPLICATION_NOT_FOUND"), "APPLICATION_NOT_FOUND"),
    ],
)
def test_refusal_code_maps_only_scope_denied_to_application_access_denied(
    error: PersistenceError, expected: str
) -> None:
    assert refusal_code(error) == expected


def test_shared_refusal_messages_and_scope_denied_handlers() -> None:
    from collections.abc import Iterator
    from contextlib import contextmanager
    from types import SimpleNamespace
    from typing import Any

    from cv_api.applications import APPLICATION_ERRORS, ApplicationError, Applications
    from cv_api.assessments import ERRORS as ASSESSMENT_ERRORS
    from cv_api.assessments import persistence_error
    from cv_api.fairness import ERRORS as FAIRNESS_ERRORS
    from cv_api.integrity import ERRORS as INTEGRITY_ERRORS
    from cv_api.integrity import IntegrityError, IntegritySignals
    from cv_api.screening import SCREENING_ERRORS, Screening, ScreeningError

    assert ASSESSMENT_ERRORS["SCREENING_NOT_FOUND"] == (*SCREENING_NOT_FOUND, None)
    assert SCREENING_ERRORS["SCREENING_NOT_FOUND"] == (*SCREENING_NOT_FOUND, None)
    assert ASSESSMENT_ERRORS["APPLICATION_ACCESS_DENIED"] == (*APPLICATION_ACCESS_DENIED, None)
    assert SCREENING_ERRORS["APPLICATION_ACCESS_DENIED"] == (*APPLICATION_ACCESS_DENIED, None)
    assert APPLICATION_ERRORS["APPLICATION_ACCESS_DENIED"] == (*APPLICATION_ACCESS_DENIED, None)
    assert INTEGRITY_ERRORS["APPLICATION_ACCESS_DENIED"] == APPLICATION_ACCESS_DENIED
    assert FAIRNESS_ERRORS["APPLICATION_ACCESS_DENIED"] == APPLICATION_ACCESS_DENIED
    assert ASSESSMENT_ERRORS["APPLICATION_LIFECYCLE_CONFLICT"] == (
        *APPLICATION_LIFECYCLE_CONFLICT,
        None,
    )
    assert SCREENING_ERRORS["APPLICATION_LIFECYCLE_CONFLICT"] == (
        *APPLICATION_LIFECYCLE_CONFLICT,
        None,
    )
    assert APPLICATION_ERRORS["APPLICATION_LIFECYCLE_CONFLICT"] == (
        *APPLICATION_LIFECYCLE_CONFLICT,
        None,
    )
    assert FAIRNESS_ERRORS["APPLICATION_LIFECYCLE_CONFLICT"] == APPLICATION_LIFECYCLE_CONFLICT

    scoped = persistence_error(PersistenceError("ACCESS_DENIED", "SCOPE_DENIED"))
    assert (scoped.status, scoped.record["code"], scoped.record["message"]) == (
        403,
        "APPLICATION_ACCESS_DENIED",
        APPLICATION_ACCESS_DENIED[1],
    )
    forbidden = persistence_error(PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"))
    assert (forbidden.status, forbidden.record["code"], forbidden.record["message"]) == (
        403,
        "ACCESS_DENIED",
        STATUS_MESSAGES[403],
    )

    def failing_auth(error: PersistenceError) -> Any:
        @contextmanager
        def staff(_proof: str) -> Iterator[Any]:
            raise error
            yield  # pragma: no cover

        return SimpleNamespace(staff=staff)

    resources: Any = SimpleNamespace(
        max_pdf_pages=100,
        max_text_characters=100_000,
        application_page_size=25,
        application_max_page_size=100,
        application_reason_characters=500,
    )
    screening_settings: Any = SimpleNamespace(max_files_per_batch=100)

    for error, expected_code, expected_message in (
        (
            PersistenceError("ACCESS_DENIED", "SCOPE_DENIED"),
            "APPLICATION_ACCESS_DENIED",
            APPLICATION_ACCESS_DENIED[1],
        ),
        (
            PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"),
            "ACCESS_DENIED",
            STATUS_MESSAGES[403],
        ),
    ):
        auth = failing_auth(error)
        with pytest.raises(ScreeningError) as screening_err:
            with Screening(auth, resources, screening_settings).transaction("synthetic-token"):
                pass
        assert (
            screening_err.value.status,
            screening_err.value.record.code,
            screening_err.value.record.message,
        ) == (403, expected_code, expected_message)

        with pytest.raises(IntegrityError) as integrity_err:
            with IntegritySignals(auth, resources).transaction("synthetic-token"):
                pass
        assert (
            integrity_err.value.status,
            integrity_err.value.record["code"],
            integrity_err.value.record["message"],
        ) == (403, expected_code, expected_message)

        with pytest.raises(ApplicationError) as app_err:
            with Applications(auth, resources).transaction("synthetic-token"):
                pass
        assert (
            app_err.value.status,
            app_err.value.record.code,
            app_err.value.record.message,
        ) == (403, expected_code, expected_message)


def test_candidate_retry_transaction_maps_to_retryable_503() -> None:
    from cv_api.candidates import persistence_error as candidate_persistence_error

    mapped = candidate_persistence_error(PersistenceError("RETRY_TRANSACTION"))
    assert mapped.status == 503
    assert mapped.record.code == "RETRY_TRANSACTION"
    assert mapped.record.action == "retry_same_command"
    assert mapped.record.message == "Chưa xác nhận hoàn tất. Thử lại cùng nội dung và khóa."
