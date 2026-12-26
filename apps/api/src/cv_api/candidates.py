"""Candidate commands complete only after fresh database final authorization."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal, cast, get_args
from uuid import UUID

from cv_foundation.candidate_contracts import (
    CandidateConsentRenew,
    CandidateConstraints,
    CandidateCreate,
    CandidateDuplicates,
    CandidateEdit,
    CandidateErrorRecord,
    CandidateField,
    CandidateFieldError,
    CandidateGuard,
    CandidateHistoryPage,
    CandidateHistoryQuery,
    CandidateMetadata,
    CandidateMetadataQuery,
    CandidatePage,
    CandidateQuery,
    CandidateRecord,
    CandidateRestoreResult,
    CandidateResult,
    candidate_constraints,
)
from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.settings import Resources
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from cv_api.authentication import Authentication
from cv_api.errors import (
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    EDIT_CONFLICT_MESSAGE,
    IDEMPOTENCY_CONFLICT_MESSAGE,
    ROLE_COMMAND_RECONCILIATION_MESSAGE,
    STATUS_MESSAGES,
    classify,
    session_lost,
    unavailable_message,
)

# Unavailable states that a client retry cannot resolve.
NOT_RETRYABLE = frozenset({"CANDIDATE_CONFIGURATION_INVALID", "DATABASE_MIGRATIONS_REQUIRED"})


class CandidateError(RuntimeError):
    def __init__(self, code: str, status: int, message: str, field: str | None = None) -> None:
        super().__init__(code)
        self.status = status
        safe = cast(CandidateField, field) if field in get_args(CandidateField) else None
        self.record = CandidateErrorRecord(
            code=code,
            message=message,
            field=safe,
            action="reload_current_revision"
            if code == "CANDIDATE_REVISION_CONFLICT"
            else "retry_same_command"
            if status == 503 and code not in NOT_RETRYABLE
            else None,
            errors=[CandidateFieldError(field=safe, code="VALUE_INVALID", message=message)]
            if safe is not None and status == 422
            else [],
        )


def persistence_error(error: PersistenceError, *, writing: bool = False) -> CandidateError:
    code = str(error)
    if session_lost(error):
        return CandidateError("AUTH_DENIED", 401, STATUS_MESSAGES[401])
    if code == "ROLE_COMMAND_RECONCILIATION_REQUIRED":
        return CandidateError(code, 409, ROLE_COMMAND_RECONCILIATION_MESSAGE)
    if code in {"ACCESS_DENIED", "COMPANY_ACCESS_DENIED", "CANDIDATE_ACCESS_DENIED"}:
        return CandidateError("CANDIDATE_ACCESS_DENIED", 403, "Quyền hoặc đồng ý đã hết hiệu lực.")
    if code == "CANDIDATE_NOT_FOUND":
        return CandidateError(code, 404, "Không tìm thấy ứng viên trong phạm vi được phép.")
    if code in {"CANDIDATE_IDEMPOTENCY_CONFLICT", "IDEMPOTENCY_CONFLICT"}:
        return CandidateError("IDEMPOTENCY_CONFLICT", 409, IDEMPOTENCY_CONFLICT_MESSAGE)
    if code in {"CANDIDATE_REVISION_CONFLICT", "REVISION_CONFLICT"}:
        return CandidateError("CANDIDATE_REVISION_CONFLICT", 409, EDIT_CONFLICT_MESSAGE)
    if code == "CANDIDATE_LIFECYCLE_CONFLICT":
        return CandidateError(code, 409, "Trạng thái hiện tại không cho phép thao tác này.")
    if code in {"CANDIDATE_INPUT_INVALID", "CONSTRAINT_REJECTED", "REFERENCE_INVALID"}:
        return CandidateError("CANDIDATE_INPUT_INVALID", 422, "Kiểm tra thông tin ứng viên.")
    if code == "CANDIDATE_POLICY_INVALID":
        return CandidateError(code, 422, "Chọn chính sách và thời hạn còn hiệu lực.")
    if code == "CANDIDATE_CONSENT_WITHDRAWN":
        return CandidateError(code, 409, "Ứng viên đã rút lại đồng ý nên không gia hạn được.")
    if code == "CANDIDATE_RENEWAL_END_INVALID":
        return CandidateError(
            code,
            422,
            "Chọn thời điểm muộn hơn hạn hiện tại và trong thời hạn tối đa của chính sách.",
            "consent_expires_at",
        )
    if code == "CANDIDATE_RENEWAL_CONTACT_MISMATCH":
        return CandidateError(
            code,
            422,
            "Email hoặc số điện thoại không khớp với hồ sơ này. "
            "Kiểm tra lại đúng ứng viên đã đồng ý.",
            "contact",
        )
    if code == "CANDIDATE_CONFIGURATION_INVALID":
        # Unavailable until an operator configures limits; resending cannot help.
        return CandidateError(
            code, 503, "Cấu hình giới hạn ứng viên chưa phù hợp. Liên hệ quản trị viên."
        )
    status, public = classify(error)
    if status == 503:
        return CandidateError(public, 503, unavailable_message(writing))
    return CandidateError(public, status, STATUS_MESSAGES[status])


class Candidates:
    def __init__(self, authentication: Authentication, resources: Resources) -> None:
        self.authentication = authentication
        try:
            self.constraints = candidate_constraints(resources)
        except ValidationError:
            raise CandidateError(
                "CANDIDATE_CONFIGURATION_INVALID", 503, "Thiếu cấu hình giới hạn ứng viên."
            ) from None

    @contextmanager
    def transaction(self, proof: str, *, writing: bool = False) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise CandidateError(
                        "DATABASE_MIGRATIONS_REQUIRED", 503, DATABASE_MIGRATIONS_REQUIRED_MESSAGE
                    )
                installed = self.value(tx, "SELECT cv.candidate_installed_limits()", ())
                if (
                    not isinstance(installed, dict)
                    or set(installed) != {"revision", "definition"}
                    or type(installed["revision"]) is not int
                    or installed["revision"] < 1
                    or installed["definition"] != self.constraints.model_dump()
                ):
                    raise CandidateError(
                        "CANDIDATE_CONFIGURATION_INVALID",
                        503,
                        "Cấu hình giới hạn ứng viên chưa phù hợp.",
                    )
                yield tx
        except PersistenceError as error:
            raise persistence_error(error, writing=writing) from None

    def limit(self, value: int | None) -> int:
        value = self.constraints.page_size if value is None else value
        if value > self.constraints.max_page_size:
            raise CandidateError(
                "CANDIDATE_INPUT_INVALID", 422, "Giới hạn trang vượt cấu hình.", "limit"
            )
        return value

    @staticmethod
    def value(tx: Transaction, statement: str, parameters: tuple[Any, ...]) -> Any:
        row = tx.execute(statement, parameters).fetchone()
        if row is None:
            raise CandidateError("DATABASE_UNAVAILABLE", 503, "Chưa đọc được kết quả ứng viên.")
        return row[0]

    def _effective_constraints(self, tx: Transaction) -> CandidateConstraints:
        limits = self.value(tx, "SELECT cv.staff_candidate_limits_v1()", ())
        if not isinstance(limits, dict):
            return self.constraints
        values = self.constraints.model_dump()
        for key in ("max_page_size", "duplicate_limit", "search_characters"):
            value = limits.get(key)
            if type(value) is int:
                values[key] = value
        values["page_size"] = min(values["page_size"], values["max_page_size"])
        values["duplicate_limit"] = min(values["duplicate_limit"], values["max_page_size"])
        return CandidateConstraints.model_validate(values)

    def query(self, proof: str, query: CandidateQuery) -> CandidatePage:
        requested = self.limit(query.limit) if query.limit is not None else None
        if query.q is not None and len(query.q) > self.constraints.search_characters:
            raise CandidateError("CANDIDATE_INPUT_INVALID", 422, "Từ khóa vượt giới hạn.", "q")
        with self.transaction(proof) as tx:
            effective = self._effective_constraints(tx)
            limit = effective.page_size if requested is None else requested
            result = self.value(
                tx,
                "SELECT cv.candidate_page_v2(%s,%s,%s,%s,%s)",
                (
                    query.after,
                    query.q,
                    query.include_archived,
                    limit,
                    Jsonb(self.constraints.model_dump()),
                ),
            )
            page = CandidatePage.model_validate({**result, "constraints": effective.model_dump()})
        return page

    def get(self, proof: str, candidate: UUID) -> CandidateRecord:
        with self.transaction(proof) as tx:
            result = CandidateRecord.model_validate(
                self.value(tx, "SELECT cv.candidate_get_v2(%s)", (candidate,))
            )
        return result

    def history(
        self, proof: str, candidate: UUID, query: CandidateHistoryQuery
    ) -> CandidateHistoryPage:
        requested = self.limit(query.limit) if query.limit is not None else None
        with self.transaction(proof) as tx:
            effective = self._effective_constraints(tx)
            limit = effective.page_size if requested is None else requested
            result = CandidateHistoryPage.model_validate(
                self.value(
                    tx,
                    "SELECT cv.candidate_history_v2(%s,%s,%s)",
                    (candidate, query.after_revision, limit),
                )
            )
        return result

    def duplicates(self, proof: str, candidate: UUID) -> CandidateDuplicates:
        with self.transaction(proof) as tx:
            effective = self._effective_constraints(tx)
            result = CandidateDuplicates.model_validate(
                self.value(
                    tx,
                    "SELECT cv.candidate_duplicates_v2(%s,%s)",
                    (candidate, effective.duplicate_limit),
                )
            )
        return result

    def metadata(self, proof: str, query: CandidateMetadataQuery) -> CandidateMetadata:
        limit = self.limit(query.limit)
        with self.transaction(proof) as tx:
            value = self.value(
                tx,
                "SELECT cv.candidate_metadata_v2(%s,%s)",
                (query.after, limit),
            )
            effective = self._effective_constraints(tx)
            result = CandidateMetadata.model_validate(
                {
                    **value,
                    "constraints": effective.model_dump(),
                }
            )
        return result

    def check_fields(self, body: CandidateCreate | CandidateEdit | CandidateGuard) -> None:
        contact_cap = max(self.constraints.email_characters, self.constraints.phone_characters)
        for name, cap in (
            ("display_name", self.constraints.name_characters),
            ("email", self.constraints.email_characters),
            ("phone", self.constraints.phone_characters),
            ("contact", contact_cap),
            ("source_description", self.constraints.source_characters),
            ("correction_reason", self.constraints.reason_characters),
            ("reason", self.constraints.reason_characters),
        ):
            value = getattr(body, name, None)
            if value is not None and (not value.strip() or len(value) > cap):
                raise CandidateError(
                    "CANDIDATE_INPUT_INVALID", 422, "Kiểm tra giới hạn trường.", name
                )
        phone = getattr(body, "phone", None)
        if phone is not None and not any(character.isdecimal() for character in phone):
            raise CandidateError(
                "CANDIDATE_INPUT_INVALID",
                422,
                "Số điện thoại phải có chữ số. Chưa có số thì để trống ô này.",
                "phone",
            )

    def command(
        self,
        op: Literal["create", "edit", "archive", "restore", "withdraw"],
        proof: str,
        key: UUID,
        body: CandidateCreate | CandidateEdit | CandidateGuard,
        candidate: UUID | None = None,
    ) -> CandidateResult:
        bounds = self.constraints.model_dump()
        self.check_fields(body)
        payload = body.model_dump(mode="json", exclude={"expected_revision"})
        model = CandidateRestoreResult if op == "restore" else CandidateResult
        with self.transaction(proof, writing=True) as tx:
            result = model.model_validate(
                self.value(
                    tx,
                    "SELECT cv.candidate_write_v2(%s,%s,%s,%s,%s,%s)",
                    (
                        op,
                        candidate,
                        getattr(body, "expected_revision", None),
                        key,
                        Jsonb(payload),
                        Jsonb(bounds),
                    ),
                )
            )
        return result

    def renew(
        self, proof: str, key: UUID, candidate: UUID, body: CandidateConsentRenew
    ) -> CandidateResult:
        self.check_fields(body)
        with self.transaction(proof, writing=True) as tx:
            result = CandidateResult.model_validate(
                self.value(
                    tx,
                    "SELECT cv.candidate_consent_renew_v1(%s,%s,%s,%s,%s,%s,%s,%s)",
                    (
                        candidate,
                        body.expected_revision,
                        key,
                        body.consent_confirmed,
                        body.consent_expires_at,
                        body.reason,
                        body.contact,
                        Jsonb(self.constraints.model_dump()),
                    ),
                )
            )
        return result

    def restore(
        self, proof: str, key: UUID, candidate: UUID, body: CandidateGuard
    ) -> CandidateRestoreResult:
        return cast(CandidateRestoreResult, self.command("restore", proof, key, body, candidate))
