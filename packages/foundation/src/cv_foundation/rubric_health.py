"""Pure deterministic rubric health analyzer (Sub-Plan C, raw counts only).

Rules:
- Zero AI accuracy metrics, zero AI directional bias, zero override percentage flags.
- "Chưa rõ" (unknown_count) is always separate from level_histogram (levels 1-5 only),
  never treated as 0, and never included in averages or scored-level concentration.
- When assessed_count < MIN_SAMPLE_SIZE (5), sample_status is "insufficient" and all
  diagnostic flags/hints are suppressed.
- Hints are strictly descriptive: never recommend relaxing mandatory rules or changing
  weights, and never mutate rubric definitions.
"""

from __future__ import annotations

from fractions import Fraction

from cv_foundation.report_contracts import (
    AI_DISCLAIMER_VI,
    HISTOGRAM_LEVELS,
    CriterionHealthRaw,
    CriterionHealthRow,
    RubricHealthAggregate,
    RubricHealthFlag,
    RubricHealthReport,
    RubricSampleStatus,
)

MIN_SAMPLE_SIZE = 5
HIGH_UNKNOWN_THRESHOLD = Fraction(3, 5)
LOW_DISCRIMINATION_THRESHOLD = Fraction(4, 5)
FREQUENT_MANDATORY_FAIL_THRESHOLD = Fraction(7, 10)


def _describe_criterion(
    raw: CriterionHealthRaw,
    *,
    sufficient: bool,
) -> CriterionHealthRow:
    flags: list[RubricHealthFlag] = []
    hints: list[str] = []
    if sufficient:
        n = raw.assessed_count
        if Fraction(raw.unknown_count, n) >= HIGH_UNKNOWN_THRESHOLD:
            flags.append("HIGH_UNKNOWN")
            hints.append(f"Mức Chưa rõ ở {raw.unknown_count}/{n} hồ sơ.")
        scored_count = sum(raw.level_histogram[level] for level in HISTOGRAM_LEVELS)
        if scored_count >= MIN_SAMPLE_SIZE:
            dominant_level = max(
                HISTOGRAM_LEVELS,
                key=lambda level: (raw.level_histogram[level], -int(level)),
            )
            dominant_count = raw.level_histogram[dominant_level]
            if Fraction(dominant_count, scored_count) >= LOW_DISCRIMINATION_THRESHOLD:
                flags.append("LOW_DISCRIMINATION")
                hints.append(
                    f"{dominant_count}/{scored_count} hồ sơ có mức điểm cùng ở mức "
                    f"{dominant_level}."
                )
        if (
            raw.mandatory_kind is not None
            and Fraction(raw.mandatory_fail_count, n) >= FREQUENT_MANDATORY_FAIL_THRESHOLD
        ):
            flags.append("FREQUENT_MANDATORY_FAIL")
            hints.append(f"Tiêu chí bắt buộc chưa đạt ở {raw.mandatory_fail_count}/{n} hồ sơ.")
    return CriterionHealthRow(
        **raw.model_dump(),
        flags=flags,
        hints_vi=hints,
    )


def analyze_rubric_health(aggregate: RubricHealthAggregate) -> RubricHealthReport:
    """Attach sample-size status and purely descriptive observations to raw SQL counts."""
    sufficient = aggregate.assessed_count >= MIN_SAMPLE_SIZE
    sample_status: RubricSampleStatus = "sufficient" if sufficient else "insufficient"
    rows = [
        _describe_criterion(criterion, sufficient=sufficient) for criterion in aggregate.criteria
    ]
    return RubricHealthReport(
        as_of=aggregate.as_of,
        company_id=aggregate.company_id,
        company_name=aggregate.company_name,
        position_id=aggregate.position_id,
        position_title=aggregate.position_title,
        rubric_definition_id=aggregate.rubric_definition_id,
        rubric_version=aggregate.rubric_version,
        rubric_title=aggregate.rubric_title,
        rubric_status=aggregate.rubric_status,
        applications_count=aggregate.applications_count,
        assessed_count=aggregate.assessed_count,
        ai_assisted_count=aggregate.ai_assisted_count,
        min_sample_size=MIN_SAMPLE_SIZE,
        sample_status=sample_status,
        ai_disclaimer_vi=AI_DISCLAIMER_VI,
        criteria=rows,
    )
