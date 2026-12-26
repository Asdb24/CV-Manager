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
        (PersistenceError("RETRY_TRANSACTION"), (503, "RETRY_TRANSACTION")),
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
        # The person's consent ended between the read and its commit.
        (PersistenceError("CANDIDATE_ACCESS_DENIED"), "APPLICATION_ACCESS_DENIED"),
        (PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"), "ACCESS_DENIED"),
        (PersistenceError("ACCESS_DENIED"), "ACCESS_DENIED"),
        (PersistenceError("APPLICATION_NOT_FOUND"), "APPLICATION_NOT_FOUND"),
    ],
)
def test_refusal_code_tells_a_closed_person_from_a_missing_permission(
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
    from cv_api.reports import REPORT_ERRORS, ReportError, Reports
    from cv_api.screening import SCREENING_ERRORS, Screening, ScreeningError

    assert ASSESSMENT_ERRORS["SCREENING_NOT_FOUND"] == (*SCREENING_NOT_FOUND, None)
    assert SCREENING_ERRORS["SCREENING_NOT_FOUND"] == (*SCREENING_NOT_FOUND, None)
    assert ASSESSMENT_ERRORS["APPLICATION_ACCESS_DENIED"] == (*APPLICATION_ACCESS_DENIED, None)
    assert SCREENING_ERRORS["APPLICATION_ACCESS_DENIED"] == (*APPLICATION_ACCESS_DENIED, None)
    assert APPLICATION_ERRORS["APPLICATION_ACCESS_DENIED"] == (*APPLICATION_ACCESS_DENIED, None)
    assert REPORT_ERRORS["APPLICATION_ACCESS_DENIED"] == (*APPLICATION_ACCESS_DENIED, None)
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
            with Screening(auth, resources).transaction("synthetic-token"):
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

        with pytest.raises(ReportError) as report_err:
            with Reports(auth, resources).transaction("synthetic-token"):
                pass
        assert (
            report_err.value.status,
            report_err.value.record.code,
            report_err.value.record.message,
        ) == (403, expected_code, expected_message)

    with pytest.raises(ReportError) as report_candidate_err:
        with Reports(
            failing_auth(PersistenceError("CANDIDATE_ACCESS_DENIED")), resources
        ).transaction("synthetic-token"):
            pass
    assert (
        report_candidate_err.value.status,
        report_candidate_err.value.record.code,
        report_candidate_err.value.record.message,
    ) == (403, "APPLICATION_ACCESS_DENIED", APPLICATION_ACCESS_DENIED[1])


def test_candidate_retry_transaction_maps_to_retryable_503() -> None:
    from cv_api.candidates import persistence_error as candidate_persistence_error
    from cv_api.errors import STATUS_MESSAGES, UNKNOWN_OUTCOME_MESSAGE

    mapped_read = candidate_persistence_error(PersistenceError("RETRY_TRANSACTION"))
    assert mapped_read.status == 503
    assert mapped_read.record.code == "RETRY_TRANSACTION"
    assert mapped_read.record.action == "retry_same_command"
    assert mapped_read.record.message == STATUS_MESSAGES[503]

    mapped_write = candidate_persistence_error(PersistenceError("RETRY_TRANSACTION"), writing=True)
    assert mapped_write.status == 503
    assert mapped_write.record.code == "RETRY_TRANSACTION"
    assert mapped_write.record.action == "retry_same_command"
    assert mapped_write.record.message == UNKNOWN_OUTCOME_MESSAGE


def test_retry_transaction_maps_to_retryable_503_across_domains() -> None:
    from collections.abc import Iterator
    from contextlib import contextmanager
    from types import SimpleNamespace
    from typing import Any

    from cv_api import (
        applications,
        assessments,
        companies,
        documents,
        errors,
        pdf_routes,
        positions,
        reports,
        screening,
    )

    err = PersistenceError("RETRY_TRANSACTION")
    company_write = companies.persistence_error(err, writing=True)
    assert (
        company_write.status,
        company_write.record.code,
        company_write.record.message,
        company_write.record.action,
    ) == (503, "RETRY_TRANSACTION", errors.UNKNOWN_OUTCOME_MESSAGE, "retry_same_key")

    position_write = positions.persistence_error(err, writing=True)
    assert (
        position_write.status,
        position_write.record.code,
        position_write.record.message,
    ) == (503, "RETRY_TRANSACTION", errors.UNKNOWN_OUTCOME_MESSAGE)

    assessment_write = assessments.persistence_error(err, writing=True)
    assert (
        assessment_write.status,
        assessment_write.record["code"],
        assessment_write.record["message"],
    ) == (503, "RETRY_TRANSACTION", errors.UNKNOWN_OUTCOME_MESSAGE)

    @contextmanager
    def deadlocking_staff(_proof: str) -> Iterator[Any]:
        raise err
        yield  # pragma: no cover

    auth: Any = SimpleNamespace(staff=deadlocking_staff)
    resources: Any = SimpleNamespace(
        max_pdf_pages=100,
        max_text_characters=100_000,
        application_page_size=25,
        application_max_page_size=100,
        application_reason_characters=500,
    )

    with pytest.raises(applications.ApplicationError) as app_err:
        with applications.Applications(auth, resources).transaction("tok", writing=True):
            pass
    assert (
        app_err.value.status,
        app_err.value.record.code,
        app_err.value.record.message,
    ) == (503, "RETRY_TRANSACTION", errors.UNKNOWN_OUTCOME_MESSAGE)

    with pytest.raises(screening.ScreeningError) as scr_err:
        with screening.Screening(auth, resources).transaction("tok", writing=True):
            pass
    assert (
        scr_err.value.status,
        scr_err.value.record.code,
        scr_err.value.record.message,
    ) == (503, "RETRY_TRANSACTION", errors.UNKNOWN_OUTCOME_MESSAGE)

    with pytest.raises(reports.ReportError) as rep_err:
        with reports.Reports(auth, resources).transaction("tok"):
            pass
    assert (
        rep_err.value.status,
        rep_err.value.record.code,
        rep_err.value.record.message,
    ) == (503, "RETRY_TRANSACTION", errors.STATUS_MESSAGES[503])

    stub_files: Any = SimpleNamespace(root_binding=lambda: "0" * 64)
    stub_policy: Any = SimpleNamespace()
    docs = documents.Documents(auth, stub_files, stub_policy, max_bytes=1024, realm="local")
    docs._root_registered = True
    with pytest.raises(documents.DocumentError) as doc_err:
        with docs._staff("tok"):
            pass
    assert str(doc_err.value) == "DATABASE_UNAVAILABLE"
    assert pdf_routes._ERRORS["DATABASE_UNAVAILABLE"][0] == 503


def test_documents_maps_role_command_reconciliation_required_to_409() -> None:
    from collections.abc import Iterator
    from contextlib import contextmanager
    from types import SimpleNamespace
    from typing import Any

    from cv_api import documents, errors, pdf_routes

    @contextmanager
    def reconciling_staff(_proof: str) -> Iterator[Any]:
        raise PersistenceError("ROLE_COMMAND_RECONCILIATION_REQUIRED")
        yield  # pragma: no cover

    auth: Any = SimpleNamespace(staff=reconciling_staff)
    stub_files: Any = SimpleNamespace(root_binding=lambda: "0" * 64)
    stub_policy: Any = SimpleNamespace()
    docs = documents.Documents(auth, stub_files, stub_policy, max_bytes=1024, realm="local")
    docs._root_registered = True
    with pytest.raises(documents.DocumentError) as doc_err:
        with docs._staff("tok"):
            pass
    assert str(doc_err.value) == "ROLE_COMMAND_RECONCILIATION_REQUIRED"
    assert pdf_routes._ERRORS["ROLE_COMMAND_RECONCILIATION_REQUIRED"] == (
        409,
        errors.ROLE_COMMAND_RECONCILIATION_MESSAGE,
    )


def test_n2_plain_language_shared_messages_and_terminology() -> None:
    from collections.abc import Iterator
    from contextlib import contextmanager
    from types import SimpleNamespace
    from typing import Any
    from uuid import uuid4

    from cv_api import (
        applications,
        assessments,
        candidates,
        companies,
        erasure,
        errors,
        integrity,
        pdf_routes,
        positions,
        reports,
        screening,
        support,
    )

    # 1. Single-source constants and errors.message() codes.
    assert (
        errors.UNKNOWN_OUTCOME_MESSAGE
        == "Chưa biết đã lưu được chưa. Hãy gửi lại; ứng dụng không lưu trùng."
    )
    assert "Bấm Thử lại" not in errors.UNKNOWN_OUTCOME_MESSAGE
    assert errors.unavailable_message(False) == errors.STATUS_MESSAGES[503]
    assert errors.unavailable_message(True) == errors.UNKNOWN_OUTCOME_MESSAGE
    assert (
        errors.IDEMPOTENCY_CONFLICT_MESSAGE
        == "Lần lưu trước đã được ghi với nội dung khác. Đóng hộp này, tải lại rồi làm lại."
    )
    assert (
        errors.ROLE_COMMAND_RECONCILIATION_MESSAGE == "Thao tác này có thể đã được lưu từ trước. "
        "Đóng hộp này, tải lại và kiểm tra trước khi làm lại."
    )
    assert (
        errors.DATABASE_MIGRATIONS_REQUIRED_MESSAGE == "Dữ liệu chưa được nâng cấp cho bản này. "
        "Đóng ứng dụng rồi mở lại; nếu vẫn lỗi, báo quản trị viên."
    )
    assert errors.EDIT_CONFLICT_MESSAGE == "Người khác vừa sửa mục này. Bấm Tải lại để xem bản mới."
    assert errors.message(409, "IDEMPOTENCY_CONFLICT") == errors.IDEMPOTENCY_CONFLICT_MESSAGE
    assert (
        errors.message(409, "ROLE_COMMAND_RECONCILIATION_REQUIRED")
        == errors.ROLE_COMMAND_RECONCILIATION_MESSAGE
    )
    assert (
        errors.message(503, "DATABASE_MIGRATIONS_REQUIRED")
        == errors.DATABASE_MIGRATIONS_REQUIRED_MESSAGE
    )

    # 2. Shared conflict, reconciliation, and edit-conflict sentences across domain mappers.
    assert applications.APPLICATION_ERRORS["IDEMPOTENCY_CONFLICT"][:2] == (
        409,
        errors.IDEMPOTENCY_CONFLICT_MESSAGE,
    )
    assert applications.APPLICATION_ERRORS["ROLE_COMMAND_RECONCILIATION_REQUIRED"][:2] == (
        409,
        errors.ROLE_COMMAND_RECONCILIATION_MESSAGE,
    )
    assert applications.APPLICATION_ERRORS["APPLICATION_REVISION_CONFLICT"][:2] == (
        409,
        errors.EDIT_CONFLICT_MESSAGE,
    )
    assert assessments.ERRORS["IDEMPOTENCY_CONFLICT"][:2] == (
        409,
        errors.IDEMPOTENCY_CONFLICT_MESSAGE,
    )
    assert assessments.ERRORS["ROLE_COMMAND_RECONCILIATION_REQUIRED"][:2] == (
        409,
        errors.ROLE_COMMAND_RECONCILIATION_MESSAGE,
    )
    assert screening.SCREENING_ERRORS["IDEMPOTENCY_CONFLICT"][:2] == (
        409,
        errors.IDEMPOTENCY_CONFLICT_MESSAGE,
    )
    assert screening.SCREENING_ERRORS["ROLE_COMMAND_RECONCILIATION_REQUIRED"][:2] == (
        409,
        errors.ROLE_COMMAND_RECONCILIATION_MESSAGE,
    )
    assert pdf_routes._ERRORS["IDEMPOTENCY_CONFLICT"] == (
        409,
        errors.IDEMPOTENCY_CONFLICT_MESSAGE,
    )
    assert pdf_routes._ERRORS["DATABASE_MIGRATIONS_REQUIRED"] == (
        503,
        errors.DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    )
    assert support.ERRORS["IDEMPOTENCY_CONFLICT"] == (409, errors.IDEMPOTENCY_CONFLICT_MESSAGE)

    # 3. Persistence mappers preserve HTTP statuses, codes, actions, and plain-language messages.
    for mapper in (
        candidates.persistence_error,
        companies.persistence_error,
        positions.persistence_error,
    ):
        err_503_read = mapper(PersistenceError("DATABASE_UNAVAILABLE"))
        assert (err_503_read.status, err_503_read.record.code, err_503_read.record.message) == (
            503,
            "DATABASE_UNAVAILABLE",
            errors.STATUS_MESSAGES[503],
        )
        err_503_write = mapper(PersistenceError("DATABASE_UNAVAILABLE"), writing=True)
        assert (
            err_503_write.status,
            err_503_write.record.code,
            err_503_write.record.message,
        ) == (
            503,
            "DATABASE_UNAVAILABLE",
            errors.UNKNOWN_OUTCOME_MESSAGE,
        )
        err_idem = mapper(PersistenceError("IDEMPOTENCY_CONFLICT"))
        assert (err_idem.status, err_idem.record.code, err_idem.record.message) == (
            409,
            "IDEMPOTENCY_CONFLICT",
            errors.IDEMPOTENCY_CONFLICT_MESSAGE,
        )
        err_reconcile = mapper(PersistenceError("ROLE_COMMAND_RECONCILIATION_REQUIRED"))
        assert (
            err_reconcile.status,
            err_reconcile.record.code,
            err_reconcile.record.message,
        ) == (
            409,
            "ROLE_COMMAND_RECONCILIATION_REQUIRED",
            errors.ROLE_COMMAND_RECONCILIATION_MESSAGE,
        )

    cand_conflict = candidates.persistence_error(PersistenceError("CANDIDATE_REVISION_CONFLICT"))
    assert cand_conflict.record.message == errors.EDIT_CONFLICT_MESSAGE
    pos_conflict = positions.persistence_error(PersistenceError("POSITION_REVISION_CONFLICT"))
    assert pos_conflict.record.message == errors.EDIT_CONFLICT_MESSAGE
    jd_conflict = positions.persistence_error(PersistenceError("JD_LINEAGE_CONFLICT"))
    assert jd_conflict.record.message == errors.EDIT_CONFLICT_MESSAGE

    assess_503_read = assessments.persistence_error(PersistenceError("DATABASE_UNAVAILABLE"))
    assert (
        assess_503_read.status,
        assess_503_read.record["code"],
        assess_503_read.record["message"],
    ) == (
        503,
        "DATABASE_UNAVAILABLE",
        errors.STATUS_MESSAGES[503],
    )
    assess_503_write = assessments.persistence_error(
        PersistenceError("DATABASE_UNAVAILABLE"), writing=True
    )
    assert (
        assess_503_write.status,
        assess_503_write.record["code"],
        assess_503_write.record["message"],
    ) == (
        503,
        "DATABASE_UNAVAILABLE",
        errors.UNKNOWN_OUTCOME_MESSAGE,
    )

    # 4. Migration-mismatch transactions return 503 with the single shared message.
    class _StaleSchemaTx:
        def execute(self, _sql: str, _params: Any = None) -> Any:
            return SimpleNamespace(fetchone=lambda: ("0000_outdated",))

    @contextmanager
    def stale_schema_staff(_proof: str) -> Iterator[Any]:
        yield _StaleSchemaTx()

    stale_auth: Any = SimpleNamespace(staff=stale_schema_staff)
    resources: Any = SimpleNamespace(
        policy_version="v1",
        max_pdf_pages=100,
        max_text_characters=100_000,
        application_page_size=25,
        application_max_page_size=100,
        application_reason_characters=500,
        assessment_skill_only_max_level=2,
        assessment_levels_by_citations=[3, 4, 5],
        candidate_name_characters=120,
        candidate_email_characters=160,
        candidate_phone_characters=40,
        candidate_source_characters=500,
        candidate_reason_characters=500,
        candidate_page_size=25,
        candidate_max_page_size=100,
        candidate_search_characters=120,
        candidate_duplicate_limit=10,
        company_page_size=25,
        company_max_page_size=100,
        position_page_size=25,
        position_max_page_size=100,
    )
    screening_settings: Any = SimpleNamespace(max_files_per_batch=100)
    expected_mig = (
        503,
        "DATABASE_MIGRATIONS_REQUIRED",
        errors.DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    )

    with pytest.raises(applications.ApplicationError) as app_mig:
        with applications.Applications(stale_auth, resources).transaction("tok"):
            pass
    assert (
        app_mig.value.status,
        app_mig.value.record.code,
        app_mig.value.record.message,
    ) == expected_mig

    with pytest.raises(assessments.AssessmentError) as assess_mig:
        with assessments.Assessments(stale_auth, resources).transaction("tok"):
            pass
    assert (
        assess_mig.value.status,
        assess_mig.value.record["code"],
        assess_mig.value.record["message"],
    ) == expected_mig

    with pytest.raises(candidates.CandidateError) as cand_mig:
        with candidates.Candidates(stale_auth, resources).transaction("tok"):
            pass
    assert (
        cand_mig.value.status,
        cand_mig.value.record.code,
        cand_mig.value.record.message,
    ) == expected_mig

    with pytest.raises(companies.CompanyError) as comp_mig:
        with companies.Companies(stale_auth, resources).transaction("tok"):
            pass
    assert (
        comp_mig.value.status,
        comp_mig.value.record.code,
        comp_mig.value.record.message,
    ) == expected_mig

    with pytest.raises(positions.PositionError) as pos_mig:
        with positions.Positions(stale_auth, resources).transaction("tok"):
            pass
    assert (
        pos_mig.value.status,
        pos_mig.value.record.code,
        pos_mig.value.record.message,
    ) == expected_mig

    with pytest.raises(screening.ScreeningError) as scr_mig:
        with screening.Screening(stale_auth, resources, screening_settings).transaction("tok"):
            pass
    assert (
        scr_mig.value.status,
        scr_mig.value.record.code,
        scr_mig.value.record.message,
    ) == expected_mig

    with pytest.raises(reports.ReportError) as rep_mig:
        with reports.Reports(stale_auth, resources).transaction("tok"):
            pass
    assert (
        rep_mig.value.status,
        rep_mig.value.record.code,
        rep_mig.value.record.message,
    ) == expected_mig

    integrity_svcs: tuple[erasure.Erasure | integrity.IntegritySignals | support.Support, ...] = (
        erasure.Erasure(stale_auth, None),
        integrity.IntegritySignals(stale_auth, resources),
        support.Support(stale_auth),
    )
    for svc in integrity_svcs:
        with pytest.raises(integrity.IntegrityError) as int_mig:
            with svc.transaction("tok"):
                pass
        assert (
            int_mig.value.status,
            int_mig.value.record["code"],
            int_mig.value.record["message"],
        ) == expected_mig

    # 5. Terminology: 'bộ tiêu chí' (never 'rubric') and 'thông tin trong CV'/'bằng chứng'.
    rubric_req_msg = assessments.ERRORS["ASSESSMENT_RUBRIC_REQUIRED"][1]
    assert "rubric" not in rubric_req_msg.lower()
    assert "bộ tiêu chí" in rubric_req_msg
    rubric_bad_msg = positions.persistence_error(PersistenceError("RUBRIC_BAD")).record.message
    assert "bộ tiêu chí" in rubric_bad_msg
    assert "rubric" not in rubric_bad_msg.lower()
    for key in (
        "ASSESSMENT_EVIDENCE_REQUIRED",
        "ASSESSMENT_LEVEL_ABOVE_EVIDENCE",
        "ASSESSMENT_EVIDENCE_INVALID",
    ):
        msg = assessments.ERRORS[key][1]
        assert "dữ kiện" not in msg.lower()
        assert "căn cứ" not in msg.lower()
    assert "dữ kiện" not in assessments.EVIDENCE_LIMIT_MESSAGE.lower()
    assert "căn cứ" not in assessments.EVIDENCE_LIMIT_MESSAGE.lower()
    assert "bằng chứng" in assessments.EVIDENCE_LIMIT_MESSAGE
    assert pdf_routes._ERRORS["FACT_EXTRACTION_REQUIRED"] == (
        409,
        "CV chưa được đọc. Hãy đọc CV trước.",
    )
    assert "dữ kiện" not in pdf_routes._ERRORS["FACT_NOT_FOUND"][1].lower()
    assert "dữ kiện" not in pdf_routes._ERRORS["FACT_REVISION_CONFLICT"][1].lower()
    assert "trích xuất" not in pdf_routes._ERRORS["PDF_EXTRACTION_BUSY"][1].lower()
    assert "trích xuất" not in pdf_routes._ERRORS["PDF_EXTRACTION_UNAVAILABLE"][1].lower()

    # 6. Applications.value() 503 uses read vs write wording.
    empty_tx: Any = SimpleNamespace(execute=lambda _s, _p: SimpleNamespace(fetchone=lambda: None))
    with pytest.raises(applications.ApplicationError) as empty_app_read:
        applications.Applications.value(empty_tx, "SELECT 1", (uuid4(),))
    assert (empty_app_read.value.status, empty_app_read.value.record.message) == (
        503,
        errors.STATUS_MESSAGES[503],
    )
    with pytest.raises(applications.ApplicationError) as empty_app_write:
        applications.Applications.value(empty_tx, "SELECT 1", (uuid4(),), writing=True)
    assert (empty_app_write.value.status, empty_app_write.value.record.message) == (
        503,
        errors.UNKNOWN_OUTCOME_MESSAGE,
    )


def test_503_distinguishes_reads_from_writes_across_domains() -> None:
    """Plain reads get STATUS_MESSAGES[503]; uncertain writes get UNKNOWN_OUTCOME_MESSAGE."""
    from collections.abc import Iterator
    from contextlib import contextmanager
    from types import SimpleNamespace
    from typing import Any
    from uuid import uuid4

    from cv_api import (
        applications,
        assessments,
        candidates,
        companies,
        errors,
        positions,
        rubrics,
        screening,
    )
    from cv_foundation.application_contracts import ApplicationCreate, ApplicationQuery
    from cv_foundation.assessment_contracts import AssessmentWrite, RatingInput
    from cv_foundation.candidate_contracts import CandidateGuard, CandidateQuery
    from cv_foundation.company_contracts import CompanyArchive, CompanyQuery
    from cv_foundation.position_contracts import PositionGuard, PositionQuery
    from cv_foundation.rubric_contracts import SourceWrite
    from cv_foundation.screening_contracts import ScreeningRunCreate

    class _UnavailableTx:
        def execute(self, _sql: str, _params: Any = None) -> Any:
            raise PersistenceError("DATABASE_UNAVAILABLE")

    @contextmanager
    def unavailable_staff(_proof: str) -> Iterator[Any]:
        yield _UnavailableTx()

    auth: Any = SimpleNamespace(staff=unavailable_staff)
    resources: Any = SimpleNamespace(
        policy_version="v1",
        max_pdf_pages=100,
        max_text_characters=100_000,
        application_page_size=25,
        application_max_page_size=100,
        application_reason_characters=500,
        assessment_skill_only_max_level=2,
        assessment_levels_by_citations=[3, 4, 5],
        candidate_name_characters=120,
        candidate_email_characters=160,
        candidate_phone_characters=40,
        candidate_source_characters=500,
        candidate_reason_characters=500,
        candidate_page_size=25,
        candidate_max_page_size=100,
        candidate_search_characters=120,
        candidate_duplicate_limit=10,
        company_name_characters=200,
        company_location_characters=200,
        company_email_characters=160,
        company_phone_characters=40,
        company_page_size=25,
        company_max_page_size=100,
        company_search_characters=120,
        company_duplicate_limit=10,
        position_title_characters=200,
        jd_content_characters=8000,
        jd_source_characters=200,
        position_page_size=25,
        position_max_page_size=100,
        position_search_characters=120,
        rubric_criteria_limit=20,
        rubric_source_limit=10,
        rubric_interval_limit=10,
        rubric_text_characters=2000,
        rubric_decimal_characters=12,
    )
    screening_settings: Any = SimpleNamespace(max_files_per_batch=100)
    expected_read = (503, "DATABASE_UNAVAILABLE", errors.STATUS_MESSAGES[503])
    expected_write = (503, "DATABASE_UNAVAILABLE", errors.UNKNOWN_OUTCOME_MESSAGE)

    # Candidates: read vs write
    cand_svc = candidates.Candidates(auth, resources)
    with pytest.raises(candidates.CandidateError) as cand_read:
        cand_svc.query("tok", CandidateQuery())
    assert (
        cand_read.value.status,
        cand_read.value.record.code,
        cand_read.value.record.message,
    ) == expected_read
    with pytest.raises(candidates.CandidateError) as cand_write:
        cand_svc.command(
            "archive",
            "tok",
            uuid4(),
            CandidateGuard(expected_revision=1, reason="Lý do mẫu."),
            uuid4(),
        )
    assert (
        cand_write.value.status,
        cand_write.value.record.code,
        cand_write.value.record.message,
    ) == expected_write

    # Companies: read vs write
    comp_svc = companies.Companies(auth, resources)
    with pytest.raises(companies.CompanyError) as comp_read:
        comp_svc.query("tok", CompanyQuery())
    assert (
        comp_read.value.status,
        comp_read.value.record.code,
        comp_read.value.record.message,
    ) == expected_read
    with pytest.raises(companies.CompanyError) as comp_write:
        comp_svc.restore("tok", uuid4(), uuid4(), CompanyArchive(expected_revision=1))
    assert (
        comp_write.value.status,
        comp_write.value.record.code,
        comp_write.value.record.message,
    ) == expected_write

    # Positions & Rubrics: read vs write
    pos_svc = positions.Positions(auth, resources)
    with pytest.raises(positions.PositionError) as pos_read:
        pos_svc.query("tok", uuid4(), PositionQuery())
    assert (
        pos_read.value.status,
        pos_read.value.record.code,
        pos_read.value.record.message,
    ) == expected_read
    with pytest.raises(positions.PositionError) as pos_write:
        pos_svc.restore("tok", uuid4(), uuid4(), uuid4(), PositionGuard(expected_revision=1))
    assert (
        pos_write.value.status,
        pos_write.value.record.code,
        pos_write.value.record.message,
    ) == expected_write
    rubric_svc = rubrics.Rubrics(pos_svc)
    with pytest.raises(positions.PositionError) as rub_read:
        rubric_svc.get("tok", uuid4(), uuid4(), uuid4())
    assert (
        rub_read.value.status,
        rub_read.value.record.code,
        rub_read.value.record.message,
    ) == expected_read
    with pytest.raises(positions.PositionError) as rub_write:
        rubric_svc.write(
            "source",
            "tok",
            uuid4(),
            uuid4(),
            uuid4(),
            SourceWrite(
                expected_revision=1,
                previous_id=None,
                title="Nguồn mẫu",
                content="Nội dung nguồn mẫu.",
                provenance="Nội bộ",
                license="Nội bộ",
                status="draft",
            ),
        )
    assert (
        rub_write.value.status,
        rub_write.value.record.code,
        rub_write.value.record.message,
    ) == expected_write

    # Applications: read vs write
    app_svc = applications.Applications(auth, resources)
    with pytest.raises(applications.ApplicationError) as app_read:
        app_svc.query("tok", ApplicationQuery())
    assert (
        app_read.value.status,
        app_read.value.record.code,
        app_read.value.record.message,
    ) == expected_read
    with pytest.raises(applications.ApplicationError) as app_write:
        app_svc.create("tok", uuid4(), ApplicationCreate(candidate_id=uuid4(), position_id=uuid4()))
    assert (
        app_write.value.status,
        app_write.value.record.code,
        app_write.value.record.message,
    ) == expected_write

    # Assessments: read vs write
    assess_svc = assessments.Assessments(auth, resources)
    with pytest.raises(assessments.AssessmentError) as assess_read:
        assess_svc.context("tok", uuid4())
    assert (
        assess_read.value.status,
        assess_read.value.record["code"],
        assess_read.value.record["message"],
    ) == expected_read
    with pytest.raises(assessments.AssessmentError) as assess_write:
        assess_svc.write(
            "tok",
            uuid4(),
            uuid4(),
            AssessmentWrite(
                expected_revision=0,
                ratings=[RatingInput(criterion_key="python", level=None)],
            ),
        )
    assert (
        assess_write.value.status,
        assess_write.value.record["code"],
        assess_write.value.record["message"],
    ) == expected_write

    # Screening: read vs write
    scr_svc = screening.Screening(auth, resources, screening_settings)
    with pytest.raises(screening.ScreeningError) as scr_read:
        scr_svc.list_runs("tok", uuid4())
    assert (
        scr_read.value.status,
        scr_read.value.record.code,
        scr_read.value.record.message,
    ) == expected_read
    with pytest.raises(screening.ScreeningError) as scr_write:
        scr_svc.create_run(
            "tok", uuid4(), ScreeningRunCreate(position_id=uuid4(), title="Lượt mẫu")
        )
    assert (
        scr_write.value.status,
        scr_write.value.record.code,
        scr_write.value.record.message,
    ) == expected_write
