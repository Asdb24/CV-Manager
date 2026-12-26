"""Versioned rubric authoring contracts; no evaluation or model execution."""

from __future__ import annotations

import re
import unicodedata
from datetime import datetime
from decimal import Decimal, localcontext
from fractions import Fraction
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BeforeValidator, Field, StrictBool, StrictInt
from pydantic_core import PydanticCustomError

from cv_foundation.position_contracts import PositionGuard, PositionRead
from cv_foundation.settings import ClosedModel

CALCULATION = "ordinal-1-5-unknown-v1"

# The absolute representation safety ceiling of a decimal. The selected resource policy may
# admit fewer, without rounding or changing the number.
EXACT_DECIMAL_CHARACTERS = 128
# An exact total is the sum of weight x level over weights that sum to 100: at most two
# decimals more than a weight.
EXACT_TOTAL_CHARACTERS = EXACT_DECIMAL_CHARACTERS + 2


def exact_decimal(value: object) -> str:
    if (
        not isinstance(value, str)
        or len(value) > EXACT_DECIMAL_CHARACTERS
        or not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.[0-9]+)?", value)
    ):
        raise PydanticCustomError("exact_decimal_required", "EXACT_DECIMAL_REQUIRED")
    return value


ExactDecimal = Annotated[
    str,
    Field(
        max_length=EXACT_DECIMAL_CHARACTERS,
        pattern=r"^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$",
        strict=True,
    ),
    BeforeValidator(exact_decimal),
]


def definition_text(value: str) -> str:
    text = value.replace("\r\n", "\n")
    if any(unicodedata.category(c) in {"Cc", "Cf", "Cs"} and c not in {"\n", "\t"} for c in text):
        raise PydanticCustomError("definition_text_invalid", "DEFINITION_TEXT_INVALID")
    return unicodedata.normalize("NFC", text.strip())


DefinitionText = Annotated[str, AfterValidator(definition_text)]
Key = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,63}$", strict=True)]
LevelNumber = Annotated[StrictInt, Field(ge=1, le=5)]
Recommendation = Literal["loai", "xem_xet", "tot"]
# What scoring says: a recommendation, or "pending" while a needed criterion is Unknown.
Outcome = Literal["tot", "xem_xet", "loai", "pending"]
MandatoryState = Literal["pass", "fail", "unknown", "not_required"]
QualityField = Literal["criteria", "policy", "definition", "source_ids", "declared_engine"]


class DurationRange(ClosedModel):
    unit: Literal["months"]
    lower: ExactDecimal
    upper: ExactDecimal | None
    lower_closed: StrictBool
    upper_closed: StrictBool


class LevelAnchor(ClosedModel):
    level: LevelNumber
    description: DefinitionText
    duration: DurationRange | None


class MinimumLevel(ClosedModel):
    kind: Literal["minimum_level"]
    level: LevelNumber


class EvidencePresent(ClosedModel):
    kind: Literal["evidence_present"]


class CriterionDefinition(ClosedModel):
    key: Key
    title: DefinitionText
    description: DefinitionText
    feature_kind: Literal["job_requirement"]
    weight: ExactDecimal
    levels: list[LevelAnchor]
    evidence_requirement: DefinitionText
    source_ids: list[UUID]
    mandatory: Annotated[MinimumLevel | EvidencePresent, Field(discriminator="kind")] | None


class PolicyInterval(ClosedModel):
    lower: ExactDecimal
    upper: ExactDecimal
    lower_closed: StrictBool
    upper_closed: StrictBool
    recommendation: Recommendation


class RecommendationPolicy(ClosedModel):
    intervals: list[PolicyInterval]
    mandatory_fail: Literal["loai", "xem_xet"]
    mandatory_unknown: Literal["pending"]
    weighted_unknown: Literal["pending"]
    missing_policy: Literal["pending"]
    # Absent only when reading an earlier unqualified development definition.
    # New approval must explicitly freeze precedence instead of inferring it.
    precedence: (
        Literal["missing_policy_then_unknown_then_mandatory_fail_then_exact_interval"] | None
    ) = None


class DeclaredEngine(ClosedModel):
    profile_reference: DefinitionText
    rating_contract: Literal["ordinal-1-5-unknown-v1"]
    # This is an authoring declaration, never an accepted model/qualification receipt.
    execution_state: Literal["unqualified"]


DEFAULT_POLICY = RecommendationPolicy(
    intervals=[
        PolicyInterval(
            lower="1",
            upper="2.5",
            lower_closed=True,
            upper_closed=False,
            recommendation="loai",
        ),
        PolicyInterval(
            lower="2.5",
            upper="3.75",
            lower_closed=True,
            upper_closed=False,
            recommendation="xem_xet",
        ),
        PolicyInterval(
            lower="3.75",
            upper="5",
            lower_closed=True,
            upper_closed=True,
            recommendation="tot",
        ),
    ],
    mandatory_fail="xem_xet",
    mandatory_unknown="pending",
    weighted_unknown="pending",
    missing_policy="pending",
    precedence="missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
)

DEFAULT_ENGINE = DeclaredEngine(
    profile_reference="Nhân viên chấm; AI chỉ đề xuất, chưa kiểm định",
    rating_contract="ordinal-1-5-unknown-v1",
    execution_state="unqualified",
)


class RubricDefinition(ClosedModel):
    title: DefinitionText
    jd_id: UUID
    calculation: Literal["ordinal-1-5-unknown-v1"]
    unknown: Literal["positive_weight_blocks_total_zero_weight_ignored_mandatory_separate"]
    rounding: Literal["half_up_once_two_decimal_places"]
    criteria: list[CriterionDefinition]
    policy: RecommendationPolicy | None
    declared_engine: DeclaredEngine | None


class RubricWrite(PositionGuard):
    previous_id: UUID | None
    status: Literal["draft", "approved"]
    definition: RubricDefinition
    reviewed_warnings: list[
        Annotated[str, Field(pattern=r"^[A-Z_]+(?::[a-z][a-z0-9_]{0,63})?$", strict=True)]
    ]


class SourceWrite(PositionGuard):
    previous_id: UUID | None
    title: DefinitionText
    content: DefinitionText
    provenance: DefinitionText
    license: DefinitionText
    status: Literal["draft", "approved"]


class QualityIssue(ClosedModel):
    id: str
    code: str
    criterion_key: str | None
    field: QualityField
    severity: Literal["error", "warning"]
    message: str


class RubricQuality(ClosedModel):
    weight_total: str
    issues: list[QualityIssue]
    approval_ready: bool
    execution_ready: Literal[False]


class RubricRecord(ClosedModel):
    id: UUID
    position_id: UUID
    version: int
    previous_id: UUID | None
    status: Literal["draft", "approved"]
    author_id: UUID
    approved_by: UUID | None
    created_at: datetime
    definition_digest: str
    definition: RubricDefinition
    reviewed_warnings: list[str]
    policy_id: UUID | None
    engine_binding_id: None
    execution_state: Literal["unqualified"]
    quality: RubricQuality


class SourceRecord(ClosedModel):
    id: UUID
    position_id: UUID
    version: int
    previous_id: UUID | None
    title: str
    content: str
    provenance: str
    license: str
    status: Literal["draft", "approved"]
    author_id: UUID
    approved_by: UUID | None
    created_at: datetime
    definition_digest: str


def natural_query(value: object) -> int | None:
    if value is None or type(value) is int:
        return value
    if isinstance(value, str) and re.fullmatch(r"[1-9][0-9]*", value):
        return int(value)
    raise PydanticCustomError("integer_query_invalid", "INTEGER_QUERY_INVALID")


NaturalQuery = Annotated[int | None, BeforeValidator(natural_query)]


class RubricQuery(PositionRead):
    after_version: NaturalQuery = Field(default=None, gt=0, le=2147483647)
    limit: NaturalQuery = Field(default=None, gt=0, le=1000)


class RubricBounds(ClosedModel):
    criteria_limit: int
    source_limit: int
    interval_limit: int
    text_characters: int
    decimal_characters: int
    page_size: int
    max_page_size: int


class DefinitionPage(ClosedModel):
    items: list[RubricRecord]
    next_after_version: int | None
    bounds: RubricBounds


class SourcePage(ClosedModel):
    items: list[SourceRecord]
    next_after_version: int | None
    bounds: RubricBounds


class RubricResult(ClosedModel):
    position_revision: int
    rubric: RubricRecord | None
    source: SourceRecord | None
    replayed: bool


class RubricErrorRecord(ClosedModel):
    code: str
    message: str
    field: (
        Literal[
            "definition", "criteria", "policy", "source_ids", "declared_engine", "expected_revision"
        ]
        | None
    ) = None
    quality: RubricQuality | None = None


def text_identity(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


def quality(definition: RubricDefinition, reviewed: list[str]) -> RubricQuality:
    issues: list[QualityIssue] = []

    def add(
        code: str, field: QualityField, message: str, key: str | None = None, warning: bool = False
    ) -> None:
        issues.append(
            QualityIssue(
                id=code + (":" + key if key else ""),
                code=code,
                criterion_key=key,
                field=field,
                severity="warning" if warning else "error",
                message=message,
            )
        )

    if not definition.title.strip() or not definition.criteria:
        add("DEFINITION_INCOMPLETE", "definition", "Nhập tên và ít nhất một tiêu chí.")
    keys = [criterion.key for criterion in definition.criteria]
    if len(keys) != len(set(keys)):
        add("DUPLICATE_CRITERION", "criteria", "Mã tiêu chí phải duy nhất.")
    total = sum((Fraction(c.weight) for c in definition.criteria), Fraction())
    if total != 100:
        add(
            "WEIGHT_TOTAL_INVALID",
            "criteria",
            "Tổng trọng số phải đúng 100; hệ thống không tự điều chỉnh.",
        )
    protected = (
        "giới tính",
        "tôn giáo",
        "chủng tộc",
        "tình trạng hôn nhân",
        "pregnancy",
        "ethnicity",
        "religion",
        "marital status",
        "gender",
        "select by race",
        "candidate race",
        "candidate age",
        "date of birth",
        "tuổi ứng viên",
        "ngày sinh",
        "sexual orientation",
        "disability status",
    )
    for criterion in definition.criteria:
        key = criterion.key
        if Fraction(criterion.weight) > 100:
            add("WEIGHT_INVALID", "criteria", "Trọng số phải trong khoảng 0 đến 100.", key)
        if not criterion.title.strip() or not criterion.description.strip():
            add("CRITERION_INCOMPLETE", "criteria", "Nhập tên và nội dung tiêu chí.", key)
        feature_text = text_identity(criterion.title + " " + criterion.description)
        if any(term in feature_text for term in protected):
            add(
                "PROTECTED_FEATURE",
                "criteria",
                "Không dùng thuộc tính được bảo vệ làm tiêu chí tuyển dụng.",
                key,
            )
        if sorted(a.level for a in criterion.levels) != [1, 2, 3, 4, 5]:
            add("LEVELS_INCOMPLETE", "criteria", "Cần đúng năm mô tả mức 1 đến 5.", key)
        descriptions = [text_identity(a.description) for a in criterion.levels]
        if any(not description for description in descriptions):
            add("LEVEL_DESCRIPTION_MISSING", "criteria", "Mỗi mức cần mô tả cụ thể.", key)
        if len(descriptions) != len(set(descriptions)):
            add(
                "DUPLICATE_LEVEL_DESCRIPTION",
                "criteria",
                "Các mức có mô tả trùng; sửa nội dung để phân biệt.",
                key,
            )
        if not criterion.evidence_requirement.strip():
            add(
                "EVIDENCE_UNDEFINED",
                "criteria",
                "Nêu bằng chứng cần có và cách xử lý thiếu bằng chứng.",
                key,
            )
        if not criterion.source_ids or len(criterion.source_ids) != len(set(criterion.source_ids)):
            add(
                "SOURCE_REFERENCE_REQUIRED",
                "source_ids",
                "Chọn ít nhất một nguồn đã duyệt cho tiêu chí. Vị trí chưa có nguồn thì thêm và "
                "duyệt nguồn trước.",
                key,
            )
        ranges = [a.duration for a in sorted(criterion.levels, key=lambda a: a.level)]
        if any(r is not None for r in ranges):
            if any(r is None for r in ranges):
                add(
                    "DURATION_INCOMPLETE",
                    "criteria",
                    "Các mức thời lượng phải khai báo cùng đơn vị và ranh giới.",
                    key,
                )
            else:
                previous: DurationRange | None = None
                for current in ranges:
                    if current is None:
                        continue
                    if (
                        current.upper is not None
                        and Fraction(current.lower) >= Fraction(current.upper)
                    ) or (current.upper is None and current.upper_closed):
                        add(
                            "DURATION_RANGE_INVALID",
                            "criteria",
                            "Khoảng thời lượng không hợp lệ.",
                            key,
                        )
                    if previous is not None:
                        if (
                            previous.upper is None
                            or Fraction(previous.upper) > Fraction(current.lower)
                            or (
                                Fraction(previous.upper) == Fraction(current.lower)
                                and previous.upper_closed
                                and current.lower_closed
                            )
                        ):
                            add(
                                "DURATION_OVERLAP",
                                "criteria",
                                "Các mức thời lượng chồng lấn tại ranh giới.",
                                key,
                            )
                        elif Fraction(previous.upper) != Fraction(current.lower) or not (
                            previous.upper_closed or current.lower_closed
                        ):
                            add(
                                "DURATION_GAP",
                                "criteria",
                                "Có khoảng thời lượng chưa mô tả; cần tác giả xem xét.",
                                key,
                                True,
                            )
                    previous = current
        add(
            "SEMANTIC_REVIEW",
            "criteria",
            "Tác giả cần kiểm tra mức mô tả, tính liên quan công việc "
            "và quy tắc thay thế thuộc tính được bảo vệ.",
            key,
            True,
        )
    policy = definition.policy
    if policy is None or not policy.intervals:
        add(
            "POLICY_MISSING",
            "policy",
            "Thêm các khoảng điểm ở phần Chính sách khuyến nghị: phủ đủ từ 1 đến 5, "
            "có đủ Tuyển, Xem xét và Loại.",
        )
    else:
        intervals = policy.intervals
        if policy.precedence is None:
            add(
                "POLICY_PRECEDENCE_MISSING",
                "policy",
                "Khai báo thứ tự xử lý khi thiếu chính sách, kết quả chưa xác định, "
                "điều kiện bắt buộc và khoảng điểm.",
            )
        valid = (
            Fraction(intervals[0].lower) == 1
            and intervals[0].lower_closed
            and Fraction(intervals[-1].upper) == 5
            and intervals[-1].upper_closed
        )
        for index, interval in enumerate(intervals):
            lower, upper = Fraction(interval.lower), Fraction(interval.upper)
            valid = valid and 1 <= lower < upper <= 5
            if index:
                previous_interval = intervals[index - 1]
                valid = (
                    valid
                    and Fraction(previous_interval.upper) == lower
                    and previous_interval.upper_closed != interval.lower_closed
                )
        if not valid:
            add(
                "POLICY_COVERAGE_INVALID",
                "policy",
                "Các khoảng phải phủ đúng từ 1 đến 5, không chồng lấn hoặc bỏ trống ranh giới.",
            )
        if {interval.recommendation for interval in intervals} != {"loai", "xem_xet", "tot"}:
            add(
                "POLICY_LABELS_INCOMPLETE",
                "policy",
                "Khai báo đủ ba khuyến nghị: Tuyển, Xem xét và Loại.",
            )
    if (
        definition.declared_engine is None
        or not definition.declared_engine.profile_reference.strip()
    ):
        add(
            "ENGINE_REFERENCE_MISSING",
            "declared_engine",
            "Bộ tiêu chí chưa ghi cách chấm điểm. Soạn bản mới trong ứng dụng; ứng dụng tự điền.",
        )
    issues = list({issue.id: issue for issue in issues}.values())
    warning_ids = {issue.id for issue in issues if issue.severity == "warning"}
    acknowledged = len(reviewed) == len(set(reviewed)) and set(reviewed) == warning_ids
    ready = not any(issue.severity == "error" for issue in issues) and acknowledged
    # Exact decimals are bounded above; Decimal is used solely to render a rational sum.
    with localcontext() as context:
        context.prec = len(str(abs(total.numerator))) + len(str(total.denominator)) + 2
        rendered = format(Decimal(total.numerator) / Decimal(total.denominator), "f")
    return RubricQuality(
        weight_total=rendered, issues=issues, approval_ready=ready, execution_ready=False
    )
