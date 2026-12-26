"""Position commands share the existing authenticated whole-transaction owner."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal, cast, get_args
from uuid import UUID

from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.position_contracts import (
    JDCreate,
    JDPage,
    JDPageQuery,
    JDRecord,
    PositionConstraints,
    PositionCreate,
    PositionEdit,
    PositionErrorRecord,
    PositionField,
    PositionFieldError,
    PositionGuard,
    PositionListPage,
    PositionListRecord,
    PositionPage,
    PositionQuery,
    PositionRecord,
    PositionRestoreResult,
    PositionResult,
)
from cv_foundation.settings import Resources
from psycopg.types.json import Jsonb

from cv_api.authentication import Authentication
from cv_api.errors import (
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    EDIT_CONFLICT_MESSAGE,
    IDEMPOTENCY_CONFLICT_MESSAGE,
    ROLE_COMMAND_RECONCILIATION_MESSAGE,
    STATUS_MESSAGES,
    UNKNOWN_OUTCOME_MESSAGE,
    classify,
    session_lost,
    unavailable_message,
)
from cv_api.like import like_pattern

# Without a company: every company's positions, searchable by company name too.
POSITIONS_PAGE_SQL = """SELECT cv.position_record_json(p),
 jsonb_build_object('company_name',c.name,'company_archived_at',c.removed_at)
 FROM cv.position p
 JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
 WHERE p.tenant_id=%(tenant)s
 AND (%(company)s::uuid IS NULL OR p.company_id=%(company)s::uuid)
 AND (%(archived)s::boolean OR (p.removed_at IS NULL
  AND (%(company)s::uuid IS NOT NULL OR c.removed_at IS NULL)))
 AND (%(after)s::uuid IS NULL OR p.id>%(after)s::uuid)
 AND (%(pattern)s::text IS NULL OR p.title_comparison LIKE %(pattern)s::text
  OR (%(company)s::uuid IS NULL AND c.name_comparison LIKE %(pattern)s::text))
 ORDER BY p.id LIMIT %(rows)s"""
JD_PAGE_SQL = """SELECT cv.jd_record_json(j) FROM cv.jd_version j
 WHERE j.tenant_id=%s AND j.position_id=%s
 AND (%s::integer IS NULL OR j.version>%s::integer) ORDER BY j.version LIMIT %s"""


class PositionError(RuntimeError):
    def __init__(self, code: str, status: int, message: str, field: str | None = None) -> None:
        super().__init__(code)
        self.status = status
        safe_field = cast(PositionField, field) if field in get_args(PositionField) else None
        errors = (
            [PositionFieldError(field=safe_field, code="VALUE_INVALID", message=message)]
            if status == 422 and safe_field is not None
            else []
        )
        self.record = PositionErrorRecord(
            code=code, message=message, field=safe_field, errors=errors
        )


def persistence_error(error: PersistenceError, *, writing: bool = False) -> PositionError:
    code = str(error)
    if session_lost(error):
        return PositionError("AUTH_DENIED", 401, STATUS_MESSAGES[401])
    if code == "ROLE_COMMAND_RECONCILIATION_REQUIRED":
        return PositionError(code, 409, ROLE_COMMAND_RECONCILIATION_MESSAGE)
    if code in {"ACCESS_DENIED", "COMPANY_ACCESS_DENIED"}:
        return PositionError("POSITION_ACCESS_DENIED", 403, "Quyền truy cập không còn hợp lệ.")
    if code in {"POSITION_NOT_FOUND", "POSITION_PARENT_NOT_FOUND"}:
        return PositionError(code, 404, "Không tìm thấy bản ghi trong phạm vi được phép.")
    if code in {"POSITION_IDEMPOTENCY_CONFLICT", "IDEMPOTENCY_CONFLICT"}:
        return PositionError("IDEMPOTENCY_CONFLICT", 409, IDEMPOTENCY_CONFLICT_MESSAGE)
    if code in {"POSITION_REVISION_CONFLICT", "JD_LINEAGE_CONFLICT"}:
        return PositionError(code, 409, EDIT_CONFLICT_MESSAGE)
    if code in {"POSITION_ARCHIVED", "POSITION_PARENT_ARCHIVED"}:
        return PositionError(
            code, 409, "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới."
        )
    if code in {"POSITION_INPUT_INVALID", "REFERENCE_INVALID", "CONSTRAINT_REJECTED"}:
        return PositionError("POSITION_INPUT_INVALID", 422, "Kiểm tra nội dung vị trí và JD.")
    if code == "APPLICATION_LIFECYCLE_CONFLICT":
        return PositionError(
            "POSITION_NOT_ARCHIVED", 409, "Chỉ có thể khôi phục vị trí đã lưu trữ."
        )
    if code.startswith("RUBRIC_"):
        # Rubric routes share this transaction owner; rubrics.py maps these codes.
        return PositionError(code, 422, "Kiểm tra nội dung bộ tiêu chí.")
    status, public = classify(error)
    if status == 503:
        return PositionError(public, 503, unavailable_message(writing))
    return PositionError(public, status, STATUS_MESSAGES[status])


class Positions:
    def __init__(self, authentication: Authentication, resources: Resources) -> None:
        self.authentication = authentication
        self.resources = resources

    @contextmanager
    def transaction(
        self, proof: str, *, writing: bool = False
    ) -> Iterator[tuple[Transaction, UUID]]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise PositionError(
                        "DATABASE_MIGRATIONS_REQUIRED", 503, DATABASE_MIGRATIONS_REQUIRED_MESSAGE
                    )
                row = tx.execute("SELECT cv.staff_require_v2(%s)", ("position.read",)).fetchone()
                if row is None:
                    raise PositionError(
                        "POSITION_ACCESS_DENIED", 403, "Quyền truy cập không hợp lệ."
                    )
                yield tx, UUID(row[0]["tenant_id"])
        except PersistenceError as error:
            raise persistence_error(error, writing=writing) from None

    @staticmethod
    def parent(tx: Transaction, tenant: UUID, company: UUID) -> None:
        if (
            tx.execute(
                "SELECT id FROM cv.company WHERE (tenant_id,id)=(%s,%s)", (tenant, company)
            ).fetchone()
            is None
        ):
            raise PositionError(
                "POSITION_PARENT_NOT_FOUND", 404, "Không tìm thấy công ty trong phạm vi được phép."
            )

    @staticmethod
    def record(tx: Transaction, tenant: UUID, company: UUID, position: UUID) -> PositionRecord:
        row = tx.execute(
            "SELECT cv.position_record_json(p) FROM cv.position p "
            "WHERE (tenant_id,company_id,id)=(%s,%s,%s)",
            (tenant, company, position),
        ).fetchone()
        if row is None:
            raise PositionError(
                "POSITION_NOT_FOUND", 404, "Không tìm thấy vị trí trong phạm vi được phép."
            )
        return PositionRecord.model_validate(row[0])

    def get(self, proof: str, company: UUID, position: UUID) -> PositionRecord:
        with self.transaction(proof) as (tx, tenant):
            self.parent(tx, tenant, company)
            result = self.record(tx, tenant, company, position)
        return result

    def restore(
        self, proof: str, key: UUID, company: UUID, position: UUID, body: PositionGuard
    ) -> PositionRestoreResult:
        with self.transaction(proof, writing=True) as (tx, _):
            row = tx.execute(
                "SELECT cv.position_restore_v1(%s,%s,%s,%s,%s)",
                (company, position, body.expected_revision, key, self.resources.position_page_size),
            ).fetchone()
            if row is None:
                raise PositionError("DATABASE_UNAVAILABLE", 503, UNKNOWN_OUTCOME_MESSAGE)
            return PositionRestoreResult.model_validate(row[0])

    def limit(self, requested: int | None) -> int:
        limit = requested if requested is not None else self.resources.position_page_size
        if limit > self.resources.position_max_page_size:
            raise PositionError(
                "POSITION_INPUT_INVALID", 422, "Giới hạn trang vượt cấu hình.", "limit"
            )
        return limit

    def constraints(self) -> PositionConstraints:
        r = self.resources
        return PositionConstraints(
            version=r.policy_version,
            title_characters=r.position_title_characters,
            jd_content_characters=r.jd_content_characters,
            jd_source_characters=r.jd_source_characters,
            rubric_text_characters=r.rubric_text_characters,
            page_size=r.position_page_size,
            max_page_size=r.position_max_page_size,
            search_characters=r.position_search_characters,
        )

    def _validate_query(self, query: PositionQuery) -> int:
        limit = self.limit(query.limit)
        if query.q is not None and len(query.q) > self.resources.position_search_characters:
            raise PositionError(
                "POSITION_INPUT_INVALID", 422, "Từ khóa vượt giới hạn cấu hình.", "q"
            )
        return limit

    def _query_rows(
        self,
        tx: Transaction,
        tenant: UUID,
        company: UUID | None,
        query: PositionQuery,
        limit: int,
    ) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        pattern: str | None = None
        if query.q is not None and query.q != "":
            normalized = tx.execute("SELECT cv.company_comparison_v1(%s)", (query.q,)).fetchone()
            if normalized is None:
                raise PositionError("POSITION_INPUT_INVALID", 422, "Từ khóa không hợp lệ.", "q")
            pattern = like_pattern(str(normalized[0]))
        return [
            (row[0], row[1])
            for row in tx.execute(
                POSITIONS_PAGE_SQL,
                {
                    "tenant": tenant,
                    "company": company,
                    "archived": query.include_archived,
                    "after": query.after,
                    "pattern": pattern,
                    "rows": limit + 1,
                },
            ).fetchall()
        ]

    def query(self, proof: str, company: UUID, query: PositionQuery) -> PositionPage:
        limit = self._validate_query(query)
        with self.transaction(proof) as (tx, tenant):
            self.parent(tx, tenant, company)
            rows = [
                PositionRecord.model_validate(record)
                for record, _ in self._query_rows(tx, tenant, company, query, limit)
            ]
            items = rows[:limit]
            result = PositionPage(
                items=items,
                next_after=items[-1].id if len(rows) > limit else None,
                limit=limit,
                constraints=self.constraints(),
            )
        return result

    def query_all(self, proof: str, query: PositionQuery) -> PositionListPage:
        limit = self._validate_query(query)
        with self.transaction(proof) as (tx, tenant):
            rows = [
                PositionListRecord.model_validate({**record, **company})
                for record, company in self._query_rows(tx, tenant, None, query, limit)
            ]
            items = rows[:limit]
            result = PositionListPage(
                items=items,
                next_after=items[-1].id if len(rows) > limit else None,
                limit=limit,
                constraints=self.constraints(),
            )
        return result

    def jds(self, proof: str, company: UUID, position: UUID, query: JDPageQuery) -> JDPage:
        limit = self.limit(query.limit)
        with self.transaction(proof) as (tx, tenant):
            self.record(tx, tenant, company, position)
            rows = [
                JDRecord.model_validate(row[0])
                for row in tx.execute(
                    JD_PAGE_SQL,
                    (tenant, position, query.after_version, query.after_version, limit + 1),
                ).fetchall()
            ]
            items = rows[:limit]
            result = JDPage(
                items=items,
                next_after_version=items[-1].version if len(rows) > limit else None,
                limit=limit,
            )
        return result

    def jd(self, proof: str, company: UUID, position: UUID, jd: UUID) -> JDRecord:
        with self.transaction(proof) as (tx, tenant):
            self.record(tx, tenant, company, position)
            row = tx.execute(
                "SELECT cv.jd_record_json(j) FROM cv.jd_version j "
                "WHERE (tenant_id,position_id,id)=(%s,%s,%s)",
                (tenant, position, jd),
            ).fetchone()
            if row is None:
                raise PositionError(
                    "JD_NOT_FOUND", 404, "Không tìm thấy JD trong phạm vi được phép."
                )
            result = JDRecord.model_validate(row[0])
        return result

    def command(
        self,
        op: Literal["create", "edit", "archive", "jd"],
        proof: str,
        key: UUID,
        company: UUID,
        body: PositionCreate | PositionEdit | PositionGuard | JDCreate,
        position: UUID | None = None,
    ) -> PositionResult:
        for field, bound in (
            ("title", self.resources.position_title_characters),
            ("content", self.resources.jd_content_characters),
            ("source", self.resources.jd_source_characters),
        ):
            value = getattr(body, field, None)
            if value is not None and (not value.strip() or len(value) > bound):
                raise PositionError(
                    "POSITION_INPUT_INVALID", 422, "Kiểm tra nội dung và giới hạn trường.", field
                )
        payload = body.model_dump(mode="json", exclude={"expected_revision"})
        expected = getattr(body, "expected_revision", None)
        bounds = self.resources.model_dump(
            include={"position_title_characters", "jd_content_characters", "jd_source_characters"}
        )
        with self.transaction(proof, writing=True) as (tx, _):
            row = tx.execute(
                "SELECT cv.position_write_v2(%s,%s,%s,%s,%s,%s,%s)",
                (
                    op,
                    company,
                    position,
                    expected,
                    key,
                    Jsonb(payload),
                    Jsonb(bounds),
                ),
            ).fetchone()
            if row is None:
                raise PositionError("DATABASE_UNAVAILABLE", 503, UNKNOWN_OUTCOME_MESSAGE)
            result = PositionResult.model_validate(row[0])
        return result
