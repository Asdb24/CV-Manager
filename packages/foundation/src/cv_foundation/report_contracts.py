"""Staff report contracts (REP-001) and the CSV export format (REP-002, CSV part).

A score in a report is only the newest staff-confirmed assessment revision. AI
proposals never count. A null total ("Chưa rõ") is never 0: such rows form their
own group, "Chưa đủ dữ liệu", after every scored row.
"""

from __future__ import annotations

import csv
import io
from collections.abc import Iterable
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BeforeValidator, Field, StrictStr, model_validator

from cv_foundation.ai_proposal_contracts import AiJobState
from cv_foundation.application_contracts import ApplicationStage
from cv_foundation.rubric_contracts import EXACT_TOTAL_CHARACTERS, MandatoryState, Outcome
from cv_foundation.settings import ClosedModel

ReportSort = Literal["total_desc", "total_asc"]
ScoreGroup = Literal["scored", "insufficient"]
Count = Annotated[int, Field(strict=True, ge=0)]
# The exact total of the last row on a page, as the server printed it.
CursorTotal = Annotated[
    StrictStr, Field(pattern=r"^[0-9]+(\.[0-9]+)?$", max_length=EXACT_TOTAL_CHARACTERS)
]


def query_integer(value: object) -> object:
    if isinstance(value, str) and value.isascii() and value.isdecimal():
        return value
    if type(value) is int:
        return value
    raise ValueError("REPORT_QUERY_INTEGER_REQUIRED")


QueryInteger = Annotated[int, BeforeValidator(query_integer), Field(gt=0, le=2147483647)]


class ReportFilter(ClosedModel):
    """Closed query: the tenant always comes from the session, never the caller."""

    company_id: UUID | None = None
    position_id: UUID | None = None


class ReportRowsQuery(ReportFilter):
    sort: ReportSort = "total_desc"
    after_total: CursorTotal | None = None
    after_id: UUID | None = None
    limit: QueryInteger | None = None

    @model_validator(mode="after")
    def cursor(self) -> ReportRowsQuery:
        if self.after_total is not None and self.after_id is None:
            raise ValueError("REPORT_CURSOR_INCOMPLETE")
        return self


class ReportCsvQuery(ReportFilter):
    sort: ReportSort = "total_desc"


class ReportFilterRecord(ClosedModel):
    company_id: UUID | None
    company_name: str | None
    position_id: UUID | None
    position_title: str | None


class StageCounts(ClosedModel):
    received: Count
    evaluating: Count
    interview: Count
    hired: Count
    not_continuing: Count


class AssessmentCounts(ClosedModel):
    # The newest revision has a confirmed total.
    scored: Count
    # The newest revision exists but a weighted criterion is "Chưa rõ": no total.
    total_unknown: Count
    not_assessed: Count
    # Newest revisions scored against an AI proposal (staff still confirmed every level).
    ai_assisted: Count


class RecommendationCounts(ClosedModel):
    tot: Count
    xem_xet: Count
    loai: Count
    pending: Count


class MandatoryCounts(ClosedModel):
    passed: Count
    failed: Count
    unknown: Count
    not_required: Count


class AiJobCounts(ClosedModel):
    none: Count
    queued: Count
    running: Count
    completed: Count
    failed: Count


class ReportSummary(ClosedModel):
    """Counts of one snapshot. Every group states its denominator explicitly."""

    as_of: datetime
    filter: ReportFilterRecord
    applications: Count
    # Non-removed applications in live positions hidden only because consent expired.
    locked_by_consent: Count
    stages: StageCounts
    assessments: AssessmentCounts
    recommendations: RecommendationCounts
    mandatory: MandatoryCounts
    ai_jobs: AiJobCounts
    rubric_versions: list[int]

    @model_validator(mode="after")
    def denominators(self) -> ReportSummary:
        total = self.applications
        assessed = self.assessments.scored + self.assessments.total_unknown
        if (
            sum(self.stages.model_dump().values()) != total
            or assessed + self.assessments.not_assessed != total
            or sum(self.recommendations.model_dump().values()) != assessed
            or sum(self.mandatory.model_dump().values()) != assessed
            or sum(self.ai_jobs.model_dump().values()) != total
            or self.assessments.ai_assisted > assessed
        ):
            raise ValueError("REPORT_COUNTS_INCONSISTENT")
        return self


class ReportAssessment(ClosedModel):
    revision: int
    total: str | None
    exact_total: str | None
    recommendation: Outcome
    mandatory: MandatoryState
    rubric_version: int | None
    assessed_at: datetime
    ai_assisted: bool

    @model_validator(mode="after")
    def unknown_is_null(self) -> ReportAssessment:
        if (self.total is None) != (self.exact_total is None):
            raise ValueError("REPORT_TOTAL_INCONSISTENT")
        return self


class ReportRow(ClosedModel):
    application_id: UUID
    application_revision: int
    candidate_id: UUID
    candidate_name: str | None
    company_id: UUID
    company_name: str
    position_id: UUID
    position_title: str
    stage: ApplicationStage
    stage_label: str
    rubric_version: int | None
    score_group: ScoreGroup
    assessment: ReportAssessment | None
    ai_job_state: AiJobState | None

    @model_validator(mode="after")
    def group(self) -> ReportRow:
        scored = self.assessment is not None and self.assessment.total is not None
        if scored != (self.score_group == "scored"):
            raise ValueError("REPORT_GROUP_INCONSISTENT")
        return self


class ReportCursor(ClosedModel):
    total: str | None
    id: UUID


class ReportConstraints(ClosedModel):
    page_size: int
    max_page_size: int


class ReportPage(ClosedModel):
    items: list[ReportRow]
    limit: int
    sort: ReportSort
    as_of: datetime
    next_after: ReportCursor | None
    constraints: ReportConstraints


class ReportErrorRecord(ClosedModel):
    code: str
    message: str
    field: str | None = None


# --- CSV ---------------------------------------------------------------------------------

STAGE_LABELS: dict[str, str] = {
    "received": "Đã nhận",
    "evaluating": "Đang đánh giá",
    "interview": "Phỏng vấn",
    "hired": "Đã tuyển",
    "not_continuing": "Không tiếp tục",
}
RECOMMENDATION_LABELS: dict[str, str] = {
    "tot": "Tuyển",
    "xem_xet": "Xem xét",
    "loai": "Loại",
    "pending": "Chờ bổ sung",
}
MANDATORY_LABELS: dict[str, str] = {
    "pass": "Đạt",
    "fail": "Chưa đạt",
    "unknown": "Chưa rõ",
    "not_required": "Không có yêu cầu bắt buộc",
}
AI_JOB_LABELS: dict[str | None, str] = {
    None: "Chưa chạy",
    "queued": "Đang chờ",
    "running": "Đang chạy",
    "completed": "Đã có đề xuất",
    "failed": "Lỗi",
}
SORT_LABELS: dict[str, str] = {
    "total_desc": "Sắp xếp theo tổng điểm đã chấm, từ cao đến thấp",
    "total_asc": "Sắp xếp theo tổng điểm đã chấm, từ thấp đến cao",
}
CSV_COLUMNS = (
    "Ứng viên",
    "Công ty",
    "Vị trí",
    "Giai đoạn",
    "Nhóm",
    "Tổng điểm đã chấm",
    "Tổng điểm chính xác",
    "Khuyến nghị",
    "Tiêu chí bắt buộc",
    "Phiên bản bộ tiêu chí",
    "Lần đánh giá",
    "Thời điểm đánh giá",
    "Có tham khảo đề xuất AI",
    "Trạng thái AI",
    "Mã hồ sơ ứng tuyển",
)
NOT_DETERMINED = "Chưa xác định"
INSUFFICIENT = "Chưa đủ dữ liệu"
# A spreadsheet treats a cell starting with one of these as a formula (CSV injection).
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def csv_cell(value: object) -> str:
    """One safe cell: formula-looking text is prefixed with an apostrophe."""
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(FORMULA_PREFIXES) else text


def _timestamp(value: datetime) -> str:
    return value.isoformat(timespec="seconds")


def _filter_text(record: ReportFilterRecord) -> str:
    company = record.company_name or "Tất cả công ty"
    position = record.position_title or "Tất cả vị trí"
    return f"Công ty: {company}; Vị trí: {position}"


def csv_row(row: ReportRow) -> list[str]:
    a = row.assessment
    values: list[object] = [
        row.candidate_name or NOT_DETERMINED,
        row.company_name,
        row.position_title,
        STAGE_LABELS[row.stage],
        "Đã có tổng điểm" if row.score_group == "scored" else INSUFFICIENT,
        a.total if a is not None and a.total is not None else NOT_DETERMINED,
        a.exact_total if a is not None and a.exact_total is not None else "",
        RECOMMENDATION_LABELS[a.recommendation] if a is not None else "Chưa đánh giá",
        MANDATORY_LABELS[a.mandatory] if a is not None else "",
        (a.rubric_version if a is not None else row.rubric_version) or "",
        a.revision if a is not None else "",
        _timestamp(a.assessed_at) if a is not None else "",
        ("Có" if a.ai_assisted else "Không") if a is not None else "",
        AI_JOB_LABELS[row.ai_job_state],
        row.application_id,
    ]
    return [csv_cell(value) for value in values]


def render_csv(summary: ReportSummary, sort: ReportSort, rows: Iterable[ReportRow]) -> bytes:
    """UTF-8 with BOM, CRLF lines, a provenance block, a blank line, then the table."""
    items = list(rows)
    versions = ", ".join(str(v) for v in summary.rubric_versions) or NOT_DETERMINED
    provenance: list[tuple[str, object]] = [
        ("Báo cáo", "Hồ sơ ứng tuyển và tổng điểm đã chấm"),
        ("Bộ lọc", _filter_text(summary.filter)),
        ("Thời điểm số liệu", _timestamp(summary.as_of)),
        ("Phiên bản bộ tiêu chí", versions),
        ("Thứ tự", SORT_LABELS[sort] + f"; nhóm “{INSUFFICIENT}” xếp cuối"),
        ("Số hồ sơ", len(items)),
        (
            "Ghi chú",
            "Chỉ tính bản đánh giá do nhân viên xác nhận; đề xuất AI không được tính là điểm. "
            f"“{NOT_DETERMINED}” nghĩa là chưa có tổng điểm, không phải 0.",
        ),
    ]
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    for label, value in provenance:
        writer.writerow([csv_cell(label), csv_cell(value)])
    writer.writerow([])
    writer.writerow([csv_cell(column) for column in CSV_COLUMNS])
    for row in items:
        writer.writerow(csv_row(row))
    return ("﻿" + buffer.getvalue()).encode("utf-8")


# --- Rubric health (Sub-Plan C, raw counts only) -----------------------------------------

HISTOGRAM_LEVELS = ("1", "2", "3", "4", "5")
AI_DISCLAIMER_VI: Literal["AI chưa được kiểm định độc lập"] = "AI chưa được kiểm định độc lập"
RubricSampleStatus = Literal["insufficient", "sufficient"]
RubricHealthFlag = Literal["HIGH_UNKNOWN", "LOW_DISCRIMINATION", "FREQUENT_MANDATORY_FAIL"]
CriterionMandatoryKind = Literal["minimum_level", "evidence_present"]
RubricStatus = Literal["draft", "approved"]


class RubricHealthQuery(ClosedModel):
    """Closed query for one rubric definition in the caller's tenant."""

    rubric_definition_id: UUID


class CriterionHealthRaw(ClosedModel):
    """Raw integer counts for one criterion across latest confirmed assessments."""

    criterion_key: str
    criterion_title: str
    weight: str
    mandatory_kind: CriterionMandatoryKind | None
    assessed_count: Count
    level_histogram: dict[str, Count]
    unknown_count: Count
    mandatory_pass_count: Count
    mandatory_fail_count: Count
    mandatory_unknown_count: Count
    ai_compared_count: Count
    ai_confirmed_count: Count
    ai_overridden_count: Count
    ai_overridden_unknown_count: Count

    @model_validator(mode="after")
    def counts_consistent(self) -> CriterionHealthRaw:
        if tuple(sorted(self.level_histogram.keys())) != HISTOGRAM_LEVELS:
            raise ValueError("RUBRIC_HEALTH_HISTOGRAM_INVALID")
        if sum(self.level_histogram.values()) + self.unknown_count != self.assessed_count:
            raise ValueError("RUBRIC_HEALTH_COUNTS_INCONSISTENT")
        if (
            self.ai_confirmed_count + self.ai_overridden_count != self.ai_compared_count
            or self.ai_compared_count > self.assessed_count
            or self.ai_overridden_unknown_count > self.ai_overridden_count
        ):
            raise ValueError("RUBRIC_HEALTH_AI_COUNTS_INCONSISTENT")
        mandatory_total = (
            self.mandatory_pass_count + self.mandatory_fail_count + self.mandatory_unknown_count
        )
        if self.mandatory_kind is None:
            if mandatory_total != 0:
                raise ValueError("RUBRIC_HEALTH_MANDATORY_COUNTS_INCONSISTENT")
        elif mandatory_total != self.assessed_count:
            raise ValueError("RUBRIC_HEALTH_MANDATORY_COUNTS_INCONSISTENT")
        return self


class RubricHealthAggregate(ClosedModel):
    """Direct payload returned by cv.rubric_health_v1."""

    as_of: datetime
    company_id: UUID
    company_name: str
    position_id: UUID
    position_title: str
    rubric_definition_id: UUID
    rubric_version: int
    rubric_title: str
    rubric_status: RubricStatus
    applications_count: Count
    assessed_count: Count
    ai_assisted_count: Count
    criteria: list[CriterionHealthRaw]

    @model_validator(mode="after")
    def aggregate_consistent(self) -> RubricHealthAggregate:
        if self.ai_assisted_count > self.assessed_count:
            raise ValueError("RUBRIC_HEALTH_COUNTS_INCONSISTENT")
        if any(
            row.assessed_count != self.assessed_count
            or row.ai_compared_count != self.ai_assisted_count
            for row in self.criteria
        ):
            raise ValueError("RUBRIC_HEALTH_COUNTS_INCONSISTENT")
        return self


class CriterionHealthRow(CriterionHealthRaw):
    """Per-criterion raw counts plus purely descriptive observations."""

    flags: list[RubricHealthFlag]
    hints_vi: list[str]


class RubricHealthReport(ClosedModel):
    """Staff-facing rubric health summary (raw counts, no AI accuracy metrics)."""

    as_of: datetime
    company_id: UUID
    company_name: str
    position_id: UUID
    position_title: str
    rubric_definition_id: UUID
    rubric_version: int
    rubric_title: str
    rubric_status: RubricStatus
    applications_count: Count
    assessed_count: Count
    ai_assisted_count: Count
    min_sample_size: int
    sample_status: RubricSampleStatus
    ai_disclaimer_vi: Literal["AI chưa được kiểm định độc lập"] = AI_DISCLAIMER_VI
    criteria: list[CriterionHealthRow]
