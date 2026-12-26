"""Authenticated immutable rubric and job-source authoring."""

from __future__ import annotations

from typing import Literal, cast
from uuid import UUID

from cv_foundation.database import Transaction
from cv_foundation.rubric_contracts import (
    DefinitionPage,
    RubricBounds,
    RubricErrorRecord,
    RubricQuality,
    RubricQuery,
    RubricRecord,
    RubricResult,
    RubricWrite,
    SourcePage,
    SourceRecord,
    SourceWrite,
    quality,
)
from cv_foundation.settings import Resources
from psycopg.types.json import Jsonb

from cv_api.errors import IDEMPOTENCY_CONFLICT_MESSAGE, UNKNOWN_OUTCOME_MESSAGE
from cv_api.positions import PositionError, Positions


class RubricError(RuntimeError):
    def __init__(
        self,
        code: str,
        status: int,
        message: str,
        field: Literal[
            "definition", "criteria", "policy", "source_ids", "declared_engine", "expected_revision"
        ]
        | None = None,
        report: RubricQuality | None = None,
    ) -> None:
        super().__init__(code)
        self.status = status
        self.record = RubricErrorRecord(code=code, message=message, field=field, quality=report)


def validate_authoring(
    body: RubricWrite | SourceWrite, resources: Resources
) -> RubricQuality | None:
    r = resources
    if isinstance(body, SourceWrite):
        authored = [body.title, body.content, body.provenance, body.license]
    else:
        authored = [body.definition.title]
        if body.definition.declared_engine is not None:
            authored.append(body.definition.declared_engine.profile_reference)
        for criterion in body.definition.criteria:
            authored.extend(
                [criterion.title, criterion.description, criterion.evidence_requirement]
            )
            authored.extend(anchor.description for anchor in criterion.levels)
    # Apply the text cap to authored text only. UUIDs, decimal representations,
    # fixed protocol strings and reviewed warning identifiers have distinct contracts.
    if any(len(text) > r.rubric_text_characters for text in authored):
        raise RubricError(
            "RUBRIC_LIMIT_EXCEEDED", 422, "Nội dung vượt giới hạn đã cấu hình.", "definition"
        )
    if isinstance(body, SourceWrite):
        if any(
            not text.strip() for text in [body.title, body.content, body.provenance, body.license]
        ):
            raise RubricError(
                "SOURCE_INCOMPLETE",
                422,
                "Nhập nội dung, xuất xứ và giấy phép của nguồn.",
                "source_ids",
            )
        return None
    d = body.definition
    numbers = [criterion.weight for criterion in d.criteria]
    for criterion in d.criteria:
        for anchor in criterion.levels:
            if anchor.duration is not None:
                numbers.append(anchor.duration.lower)
                if anchor.duration.upper is not None:
                    numbers.append(anchor.duration.upper)
    if d.policy is not None:
        for interval in d.policy.intervals:
            numbers.extend([interval.lower, interval.upper])
    if any(len(number) > r.rubric_decimal_characters for number in numbers):
        raise RubricError(
            "RUBRIC_LIMIT_EXCEEDED",
            422,
            "Biểu diễn số vượt giới hạn cấu hình; hệ thống không tự làm tròn.",
            "definition",
        )
    if (
        len(d.criteria) > r.rubric_criteria_limit
        or any(len(c.source_ids) > r.rubric_source_limit or len(c.levels) > 5 for c in d.criteria)
        or (d.policy is not None and len(d.policy.intervals) > r.rubric_interval_limit)
    ):
        raise RubricError(
            "RUBRIC_LIMIT_EXCEEDED",
            422,
            "Số tiêu chí, mức hoặc nguồn vượt giới hạn cấu hình.",
            "criteria",
        )
    report = quality(d, body.reviewed_warnings)
    if body.status == "approved" and not report.approval_ready:
        raise RubricError(
            "RUBRIC_APPROVAL_INCOMPLETE",
            422,
            "Chưa thể duyệt. Kiểm tra tiêu chí, chính sách và xác nhận cảnh báo.",
            "definition",
            report,
        )
    return report


class Rubrics:
    def __init__(self, positions: Positions) -> None:
        self.positions = positions
        self.resources = positions.resources

    def bounds(self) -> RubricBounds:
        r = self.resources
        return RubricBounds(
            criteria_limit=r.rubric_criteria_limit,
            source_limit=r.rubric_source_limit,
            interval_limit=r.rubric_interval_limit,
            text_characters=r.rubric_text_characters,
            decimal_characters=r.rubric_decimal_characters,
            page_size=r.position_page_size,
            max_page_size=r.position_max_page_size,
        )

    def validate(self, body: RubricWrite | SourceWrite) -> RubricQuality | None:
        return validate_authoring(body, self.resources)

    @staticmethod
    def source_record(
        tx: Transaction, tenant: UUID, position: UUID, identity: UUID
    ) -> SourceRecord:
        row = tx.execute(
            "SELECT to_jsonb(s)-'tenant_id' FROM cv.job_source_version s "
            "WHERE (tenant_id,position_id,id)=(%s,%s,%s)",
            (tenant, position, identity),
        ).fetchone()
        if row is None:
            raise RubricError(
                "SOURCE_NOT_FOUND", 404, "Không tìm thấy nguồn trong phạm vi được phép."
            )
        return SourceRecord.model_validate(row[0])

    @staticmethod
    def rubric_record(
        tx: Transaction, tenant: UUID, position: UUID, identity: UUID
    ) -> RubricRecord:
        row = tx.execute(
            "SELECT to_jsonb(r)-'tenant_id'-'jd_id' FROM cv.rubric_definition r "
            "WHERE (tenant_id,position_id,id)=(%s,%s,%s)",
            (tenant, position, identity),
        ).fetchone()
        if row is None:
            raise RubricError(
                "RUBRIC_NOT_FOUND", 404, "Không tìm thấy bộ tiêu chí trong phạm vi được phép."
            )
        from cv_foundation.rubric_contracts import RubricDefinition

        raw = row[0]
        definition = RubricDefinition.model_validate(raw["definition"])
        raw.update(
            engine_binding_id=None,
            execution_state="unqualified",
            quality=quality(definition, raw["reviewed_warnings"]),
        )
        return RubricRecord.model_validate(raw)

    def get(self, proof: str, company: UUID, position: UUID, identity: UUID) -> RubricRecord:
        with self.positions.transaction(proof) as (tx, tenant):
            self.positions.record(tx, tenant, company, position)
            result = self.rubric_record(tx, tenant, position, identity)
        return result

    def page(
        self,
        kind: Literal["source", "definition"],
        proof: str,
        company: UUID,
        position: UUID,
        query: RubricQuery,
    ) -> SourcePage | DefinitionPage:
        limit = self.positions.limit(query.limit)
        with self.positions.transaction(proof) as (tx, tenant):
            self.positions.record(tx, tenant, company, position)
            # Table choices are source constants. No transport fragment reaches SQL.
            statement = (
                "SELECT id,version FROM cv.job_source_version "
                "WHERE tenant_id=%s AND position_id=%s "
                "AND (%s::integer IS NULL OR version>%s::integer) ORDER BY version LIMIT %s"
                if kind == "source"
                else "SELECT id,version FROM cv.rubric_definition "
                "WHERE tenant_id=%s AND position_id=%s "
                "AND (%s::integer IS NULL OR version>%s::integer) ORDER BY version LIMIT %s"
            )
            rows = tx.execute(
                statement, (tenant, position, query.after_version, query.after_version, limit + 1)
            ).fetchall()
            after = rows[limit - 1][1] if len(rows) > limit else None
            if kind == "source":
                result: SourcePage | DefinitionPage = SourcePage(
                    items=[
                        self.source_record(tx, tenant, position, row[0]) for row in rows[:limit]
                    ],
                    next_after_version=after,
                    bounds=self.bounds(),
                )
            else:
                result = DefinitionPage(
                    items=[
                        self.rubric_record(tx, tenant, position, row[0]) for row in rows[:limit]
                    ],
                    next_after_version=after,
                    bounds=self.bounds(),
                )
        return result

    def write(
        self,
        kind: Literal["source", "definition"],
        proof: str,
        key: UUID,
        company: UUID,
        position: UUID,
        body: RubricWrite | SourceWrite,
    ) -> RubricResult:
        # Authenticate before interpreting job scope or exposing quality diagnostics.
        try:
            with self.positions.transaction(proof, writing=True) as (tx, tenant):
                self.positions.record(tx, tenant, company, position)
                self.validate(body)
                payload = body.model_dump(mode="json", exclude={"expected_revision"})
                row = tx.execute(
                    "SELECT cv.rubric_write_v2(%s,%s,%s,%s,%s,%s)",
                    (
                        kind,
                        company,
                        position,
                        body.expected_revision,
                        key,
                        Jsonb(payload),
                    ),
                ).fetchone()
                if row is None:
                    raise RubricError("RUBRIC_UNAVAILABLE", 503, UNKNOWN_OUTCOME_MESSAGE)
                raw = row[0]
                result = RubricResult(
                    position_revision=raw["position_revision"],
                    replayed=raw["replayed"],
                    rubric=self.rubric_record(tx, tenant, position, raw["result_id"])
                    if kind == "definition"
                    else None,
                    source=self.source_record(tx, tenant, position, raw["result_id"])
                    if kind == "source"
                    else None,
                )
            return result
        except PositionError as error:
            messages = {
                "RUBRIC_INPUT_INVALID": (422, "Kiểm tra nội dung bộ tiêu chí.", "definition"),
                "RUBRIC_APPROVAL_INCOMPLETE": (
                    422,
                    "Định nghĩa chưa đủ điều kiện duyệt.",
                    "definition",
                ),
                "RUBRIC_LINEAGE_CONFLICT": (
                    409,
                    "Bộ tiêu chí đã có phiên bản mới. Đọc lại để áp dụng có chủ ý.",
                    "expected_revision",
                ),
                "RUBRIC_REFERENCE_INVALID": (
                    422,
                    "Nguồn hoặc JD thiếu, chưa duyệt, không thuộc vị trí này "
                    "hoặc không phải JD đang dùng.",
                    "source_ids",
                ),
                "RUBRIC_IDEMPOTENCY_CONFLICT": (
                    409,
                    IDEMPOTENCY_CONFLICT_MESSAGE,
                    None,
                ),
                "RUBRIC_ENGINE_UNQUALIFIED": (
                    409,
                    "Bộ máy chấm khai báo chưa được kiểm định. "
                    "Lưu bộ tiêu chí không kèm bộ máy chấm.",
                    "declared_engine",
                ),
            }
            if str(error) in messages:
                status, message, field = messages[str(error)]
                safe_field = cast(
                    Literal[
                        "definition",
                        "criteria",
                        "policy",
                        "source_ids",
                        "declared_engine",
                        "expected_revision",
                    ]
                    | None,
                    field,
                )
                raise RubricError(str(error), status, message, safe_field) from None
            raise
