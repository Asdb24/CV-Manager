"""HTTP status for authentication/persistence failures.

401 makes the desktop discard its session, so it must only mean a dead session.
"""

import pytest
from cv_api.authentication import AuthenticationError
from cv_api.errors import classify, session_lost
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
    ):
        error = SimpleNamespace(sqlstate=sqlstate, diag=SimpleNamespace(message_primary=code))
        assert str(_safe_error(error)) == code  # type: ignore[arg-type]
    assert message(403, "STAFF_SELF_ACCESS_DENIED") == (
        "Không thể làm thao tác này với chính tài khoản của bạn."
    )
