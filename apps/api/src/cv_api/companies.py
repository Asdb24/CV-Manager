"""Company repository queries inside the existing authenticated transaction owner."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal
from uuid import UUID

from cv_foundation.company_contracts import (
    CompanyArchive,
    CompanyCommandResult,
    CompanyConstraints,
    CompanyCreate,
    CompanyDelete,
    CompanyDeletePreview,
    CompanyDeletePreviewRequest,
    CompanyDeleteResult,
    CompanyDuplicate,
    CompanyErrorRecord,
    CompanyOwnerPage,
    CompanyPage,
    CompanyQuery,
    CompanyRecord,
    CompanyRestoreResult,
    CompanyUpdate,
    validate_values,
)
from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.settings import Resources
from psycopg.types.json import Jsonb

from cv_api.authentication import Authentication
from cv_api.errors import (
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    IDEMPOTENCY_CONFLICT_MESSAGE,
    ROLE_COMMAND_RECONCILIATION_MESSAGE,
    STATUS_MESSAGES,
    UNKNOWN_OUTCOME_MESSAGE,
    classify,
    session_lost,
    unavailable_message,
)
from cv_api.like import like_pattern
from cv_api.time_limits import allow_large_operation

ACTIVE_PAGE_SQL = """SELECT cv.company_record_json(c) FROM cv.company c
 WHERE c.tenant_id=%s AND c.removed_at IS NULL
 AND (%s::uuid IS NULL OR c.id>%s::uuid) ORDER BY c.id LIMIT %s"""
ACTIVE_SEARCH_SQL = """SELECT cv.company_record_json(c) FROM cv.company c
 WHERE c.tenant_id=%s AND c.removed_at IS NULL
 AND (%s::uuid IS NULL OR c.id>%s::uuid)
 AND (c.name_comparison LIKE %s OR c.location_comparison LIKE %s)
 ORDER BY c.id LIMIT %s"""
ALL_PAGE_SQL = """SELECT cv.company_record_json(c) FROM cv.company c
 WHERE c.tenant_id=%s AND (%s::uuid IS NULL OR c.id>%s::uuid)
 ORDER BY c.id LIMIT %s"""
ALL_SEARCH_SQL = """SELECT cv.company_record_json(c) FROM cv.company c
 WHERE c.tenant_id=%s AND (%s::uuid IS NULL OR c.id>%s::uuid)
 AND (c.name_comparison LIKE %s OR c.location_comparison LIKE %s)
 ORDER BY c.id LIMIT %s"""
DUPLICATE_SQL = """SELECT id,name,office_location FROM cv.company
 WHERE tenant_id=%s AND removed_at IS NULL AND id<>%s
 AND name_comparison=cv.company_comparison_v1(%s) ORDER BY id LIMIT %s"""


class CompanyError(RuntimeError):
    def __init__(
        self,
        code: str,
        status: int,
        message: str,
        field: str | None = None,
        action: str | None = None,
    ) -> None:
        super().__init__(code)
        self.status = status
        self.record = CompanyErrorRecord(code=code, message=message, field=field, action=action)


def persistence_error(error: PersistenceError, *, writing: bool = False) -> CompanyError:
    code = str(error)
    if session_lost(error):
        return CompanyError(
            "AUTH_DENIED", 401, STATUS_MESSAGES[401], action="sign_in_or_review_rights"
        )
    if code == "ROLE_COMMAND_RECONCILIATION_REQUIRED":
        return CompanyError(
            code,
            409,
            ROLE_COMMAND_RECONCILIATION_MESSAGE,
            action="reconcile_previous_command",
        )
    if code in {"ACCESS_DENIED", "COMPANY_ACCESS_DENIED"}:
        return CompanyError(
            "COMPANY_ACCESS_DENIED",
            403,
            "Quyền truy cập không còn hợp lệ.",
            action="sign_in_or_review_rights",
        )
    if code == "COMPANY_NOT_FOUND":
        return CompanyError(code, 404, "Không tìm thấy công ty trong phạm vi được phép.")
    if code == "COMPANY_REVISION_CONFLICT":
        return CompanyError(
            code,
            409,
            "Công ty có thay đổi mới. Đọc lại trước khi sửa.",
            action="reload_current_revision",
        )
    if code in {"COMPANY_IDEMPOTENCY_CONFLICT", "IDEMPOTENCY_CONFLICT"}:
        return CompanyError(
            "IDEMPOTENCY_CONFLICT",
            409,
            IDEMPOTENCY_CONFLICT_MESSAGE,
            action="review_operation_content",
        )
    if code == "COMPANY_ARCHIVED":
        return CompanyError(
            code, 409, "Công ty đã được lưu trữ; không thể sửa như bản đang hoạt động."
        )
    if code == "COMPANY_ACTIVE_POSITIONS":
        return CompanyError(
            code,
            409,
            "Công ty còn vị trí đang hoạt động. "
            "Lưu trữ từng vị trí của công ty trước, rồi lưu trữ công ty.",
            action="review_related_positions",
        )
    if code == "COMPANY_CONTENTS_CHANGED":
        return CompanyError(
            code,
            409,
            "Công ty vừa có thêm vị trí hoặc hồ sơ ứng tuyển. Xem lại số liệu rồi xác nhận lại.",
            action="reload_current_revision",
        )
    if code == "COMPANY_PURGE_UNSUPPORTED":
        return CompanyError(
            code,
            409,
            "Công ty có dữ liệu từ bản thử nghiệm cũ nên phiên bản này chưa xóa được. "
            "Hãy lưu trữ công ty và báo người phụ trách ứng dụng.",
        )
    if code == "APPLICATION_LIFECYCLE_CONFLICT":
        return CompanyError("COMPANY_NOT_ARCHIVED", 409, "Chỉ có thể khôi phục công ty đã lưu trữ.")
    if code == "COMPANY_OWNER_INVALID":
        return CompanyError(
            code,
            422,
            "Chọn nhân viên đang hoạt động trong cơ quan hiện tại.",
            field="recruiter_owner_id",
        )
    if code in {"COMPANY_INPUT_INVALID", "REFERENCE_INVALID", "CONSTRAINT_REJECTED"}:
        return CompanyError(
            "COMPANY_INPUT_INVALID", 422, "Kiểm tra các trường công ty.", action="correct_fields"
        )
    status, public = classify(error)
    if status == 503:
        return CompanyError(
            public,
            503,
            unavailable_message(writing),
            action="retry_same_key",
        )
    if status == 409:
        return CompanyError(public, 409, STATUS_MESSAGES[409], action="reload_current_revision")
    return CompanyError(public, status, STATUS_MESSAGES[status])


class Companies:
    def __init__(self, authentication: Authentication, resources: Resources) -> None:
        self.authentication = authentication
        self.resources = resources

    def owners(self, proof: str, after: UUID | None) -> CompanyOwnerPage:
        with self.transaction(proof) as (tx, _):
            row = tx.execute(
                "SELECT cv.company_owners_v2(%s,%s)",
                (after, self.resources.company_page_size),
            ).fetchone()
            if row is None:
                raise CompanyError(
                    "DATABASE_UNAVAILABLE", 503, "Chưa đọc được nhân viên phụ trách."
                )
            result = CompanyOwnerPage.model_validate(
                {**row[0], "max_items": self.resources.company_max_page_size}
            )
        return result

    @contextmanager
    def transaction(
        self, proof: str, *, writing: bool = False
    ) -> Iterator[tuple[Transaction, UUID]]:
        try:
            with self.authentication.staff(proof) as tx:
                revision = tx.execute("SELECT cv.database_ready()").fetchone()
                if revision != (SCHEMA_REVISION,):
                    raise CompanyError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
                    )
                row = tx.execute("SELECT cv.company_authorize_v2()").fetchone()
                if row is None:
                    raise CompanyError("COMPANY_ACCESS_DENIED", 403, "Quyền truy cập không hợp lệ.")
                tenant = UUID(row[0]["tenant_id"])
                yield tx, tenant
        except PersistenceError as error:
            raise persistence_error(error, writing=writing) from None

    def constraints(self) -> CompanyConstraints:
        r = self.resources
        return CompanyConstraints(
            version=r.policy_version,
            name_characters=r.company_name_characters,
            location_characters=r.company_location_characters,
            email_characters=r.company_email_characters,
            phone_characters=r.company_phone_characters,
            page_size=r.company_page_size,
            max_page_size=r.company_max_page_size,
            search_characters=r.company_search_characters,
            duplicate_limit=r.company_duplicate_limit,
        )

    def get(self, proof: str, company: UUID) -> CompanyRecord:
        with self.transaction(proof) as (tx, tenant):
            row = tx.execute(
                "SELECT cv.company_record_json(c) FROM cv.company c "
                "WHERE (c.tenant_id,c.id)=(%s,%s)",
                (tenant, company),
            ).fetchone()
            if row is None:
                raise CompanyError(
                    "COMPANY_NOT_FOUND", 404, "Không tìm thấy công ty trong phạm vi được phép."
                )
            result = CompanyRecord.model_validate(row[0])
        return result

    def restore(
        self, proof: str, key: UUID, company: UUID, body: CompanyArchive
    ) -> CompanyRestoreResult:
        with self.transaction(proof, writing=True) as (tx, _):
            row = tx.execute(
                "SELECT cv.company_restore_v1(%s,%s,%s,%s)",
                (company, body.expected_revision, key, self.resources.company_page_size),
            ).fetchone()
            if row is None:
                raise CompanyError("DATABASE_UNAVAILABLE", 503, UNKNOWN_OUTCOME_MESSAGE)
            return CompanyRestoreResult.model_validate(row[0])

    def delete_preview(self, proof: str, body: CompanyDeletePreviewRequest) -> CompanyDeletePreview:
        with self.transaction(proof) as (tx, _):
            allow_large_operation(tx)
            row = tx.execute(
                "SELECT cv.company_delete_preview_v1(%s)",
                (body.company_ids,),
            ).fetchone()
            if row is None:
                raise CompanyError(
                    "DATABASE_UNAVAILABLE", 503, "Chưa đọc được số liệu xóa công ty."
                )
            return CompanyDeletePreview.model_validate(row[0])

    def delete(
        self, proof: str, key: UUID, company: UUID, body: CompanyDelete
    ) -> CompanyDeleteResult:
        with self.transaction(proof, writing=True) as (tx, _):
            allow_large_operation(tx)
            row = tx.execute(
                "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
                (company, body.expected_revision, body.positions, body.applications, key),
            ).fetchone()
            if row is None:
                raise CompanyError("DATABASE_UNAVAILABLE", 503, UNKNOWN_OUTCOME_MESSAGE)
            return CompanyDeleteResult.model_validate(row[0])

    def query(self, proof: str, query: CompanyQuery) -> CompanyPage:
        limit = query.limit if query.limit is not None else self.resources.company_page_size
        if limit > self.resources.company_max_page_size:
            raise CompanyError(
                "COMPANY_INPUT_INVALID", 422, "Giới hạn trang vượt cấu hình.", field="limit"
            )
        if query.q is not None and len(query.q) > self.resources.company_search_characters:
            raise CompanyError(
                "COMPANY_INPUT_INVALID", 422, "Từ khóa vượt giới hạn cấu hình.", field="q"
            )
        with self.transaction(proof) as (tx, tenant):
            parameters: list[Any] = [tenant, query.after, query.after]
            search = query.q is not None and query.q != ""
            if search:
                normalized = tx.execute(
                    "SELECT cv.company_comparison_v1(%s)", (query.q,)
                ).fetchone()
                if normalized is None:
                    raise CompanyError(
                        "COMPANY_INPUT_INVALID", 422, "Từ khóa không hợp lệ.", field="q"
                    )
                pattern = like_pattern(str(normalized[0]))
                parameters.extend([pattern, pattern])
            parameters.append(limit + 1)
            statement = (
                (ALL_SEARCH_SQL if query.include_archived else ACTIVE_SEARCH_SQL)
                if search
                else (ALL_PAGE_SQL if query.include_archived else ACTIVE_PAGE_SQL)
            )
            records = [
                CompanyRecord.model_validate(row[0])
                for row in tx.execute(statement, parameters).fetchall()
            ]
            items = records[:limit]
            result = CompanyPage(
                items=items,
                next_after=items[-1].id if len(records) > limit else None,
                limit=limit,
                constraints=self.constraints(),
            )
        return result

    def command(
        self,
        op: Literal["create", "update", "archive"],
        proof: str,
        key: UUID,
        body: CompanyCreate | CompanyUpdate | CompanyArchive,
        company: UUID | None = None,
    ) -> CompanyCommandResult:
        if isinstance(body, CompanyCreate):
            try:
                validate_values(body, self.resources)
            except ValueError as error:
                raise CompanyError(
                    "COMPANY_INPUT_INVALID",
                    422,
                    "Kiểm tra định dạng và giới hạn trường công ty.",
                    field=str(error),
                    action="correct_field",
                ) from None
        payload = body.model_dump(mode="json", exclude={"expected_revision"})
        expected = (
            body.expected_revision if isinstance(body, (CompanyUpdate, CompanyArchive)) else None
        )
        bounds = self.resources.model_dump(
            include={
                "company_name_characters",
                "company_location_characters",
                "company_email_characters",
                "company_phone_characters",
            }
        )
        with self.transaction(proof, writing=True) as (tx, tenant):
            row = tx.execute(
                "SELECT cv.company_write_v2(%s,%s,%s,%s,%s,%s)",
                (op, company, expected, key, Jsonb(payload), Jsonb(bounds)),
            ).fetchone()
            if row is None:
                raise CompanyError("DATABASE_UNAVAILABLE", 503, UNKNOWN_OUTCOME_MESSAGE)
            record = CompanyRecord.model_validate(row[0]["company"])
            suggestions = [
                CompanyDuplicate(
                    id=item[0], name=item[1], office_location=item[2], reason="same_normalized_name"
                )
                for item in tx.execute(
                    DUPLICATE_SQL,
                    (tenant, record.id, record.name, self.resources.company_duplicate_limit),
                ).fetchall()
            ]
            result = CompanyCommandResult(
                company=record, duplicate_suggestions=suggestions, replayed=row[0]["replayed"]
            )
        return result
