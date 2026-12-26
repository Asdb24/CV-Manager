"""Unit tests for Rubric Health contracts, raw-count analyzer, and CSV invariance."""

from __future__ import annotations

import json
import random
import re
from datetime import UTC, datetime
from fractions import Fraction
from typing import Any
from uuid import UUID, uuid4

import cv_foundation.rubric_health as rubric_health_mod
import pytest
from cv_foundation.report_contracts import (
    AI_DISCLAIMER_VI,
    CriterionHealthRaw,
    ReportRow,
    ReportSummary,
    RubricHealthAggregate,
    RubricHealthQuery,
    RubricHealthReport,
    render_csv,
)
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.rubric_health import MIN_SAMPLE_SIZE, analyze_rubric_health
from cv_foundation.scoring import score
from pydantic import ValidationError

AS_OF = datetime(2026, 12, 18, 9, 0, tzinfo=UTC)
FORBIDDEN_TERMS = (
    "ai_bias",
    "ai_higher_than_staff",
    "ai_lower",
    "ai_higher_count",
    "ai_lower_count",
    "HIGH_OVERRIDE_RATE",
    "override_rate",
)
FORBIDDEN_HINT_RECOMMENDATIONS = (
    "nới luật",
    "nới tiêu chí",
    "bỏ bắt buộc",
    "đổi trọng số",
    "tăng trọng số",
    "giảm trọng số",
    "nên hạ mức tối thiểu",
    "nên ",
    "kiểm tra lại",
    "có thể chưa",
)


def _assert_no_forbidden_hint_phrases(hints: list[str]) -> None:
    for hint in hints:
        lowered = hint.lower()
        for forbidden in FORBIDDEN_HINT_RECOMMENDATIONS:
            assert forbidden not in lowered


def make_criterion(
    *,
    key: str = "python",
    title: str = "Kinh nghiệm Python",
    weight: str = "60",
    mandatory_kind: str | None = None,
    histogram: dict[str, int] | None = None,
    unknown_count: int = 0,
    mandatory_pass_count: int = 0,
    mandatory_fail_count: int = 0,
    mandatory_unknown_count: int = 0,
    ai_compared_count: int = 0,
    ai_confirmed_count: int = 0,
    ai_overridden_count: int = 0,
    ai_overridden_unknown_count: int = 0,
) -> dict[str, Any]:
    hist = histogram or {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0}
    assessed = sum(hist.values()) + unknown_count
    return {
        "criterion_key": key,
        "criterion_title": title,
        "weight": weight,
        "mandatory_kind": mandatory_kind,
        "assessed_count": assessed,
        "level_histogram": hist,
        "unknown_count": unknown_count,
        "mandatory_pass_count": mandatory_pass_count,
        "mandatory_fail_count": mandatory_fail_count,
        "mandatory_unknown_count": mandatory_unknown_count,
        "ai_compared_count": ai_compared_count,
        "ai_confirmed_count": ai_confirmed_count,
        "ai_overridden_count": ai_overridden_count,
        "ai_overridden_unknown_count": ai_overridden_unknown_count,
    }


def make_aggregate(
    criteria: list[dict[str, Any]],
    *,
    applications_count: int | None = None,
    assessed_count: int | None = None,
    ai_assisted_count: int | None = None,
) -> RubricHealthAggregate:
    assessed = assessed_count if assessed_count is not None else criteria[0]["assessed_count"]
    ai_assisted = (
        ai_assisted_count if ai_assisted_count is not None else criteria[0]["ai_compared_count"]
    )
    apps = applications_count if applications_count is not None else assessed
    return RubricHealthAggregate.model_validate(
        {
            "as_of": AS_OF.isoformat(),
            "company_id": str(uuid4()),
            "company_name": "Công ty Mẫu C (hư cấu)",
            "position_id": str(uuid4()),
            "position_title": "Kỹ sư Backend",
            "rubric_definition_id": str(uuid4()),
            "rubric_version": 2,
            "rubric_title": "Bộ tiêu chí Backend v2",
            "rubric_status": "approved",
            "applications_count": apps,
            "assessed_count": assessed,
            "ai_assisted_count": ai_assisted,
            "criteria": criteria,
        }
    )


def test_small_sample_suppresses_all_flags_and_sets_insufficient() -> None:
    # Even with 100% Unknown and 100% mandatory fail, n < 5 suppresses strong warnings.
    for n in (0, 3, 4):
        agg = make_aggregate(
            [
                make_criterion(
                    mandatory_kind="minimum_level",
                    unknown_count=n,
                    mandatory_unknown_count=n,
                )
            ],
            applications_count=n,
            assessed_count=n,
            ai_assisted_count=0,
        )
        report = analyze_rubric_health(agg)
        assert report.min_sample_size == MIN_SAMPLE_SIZE == 5
        assert report.sample_status == "insufficient"
        assert report.ai_disclaimer_vi == AI_DISCLAIMER_VI == "AI chưa được kiểm định độc lập"
        assert report.criteria[0].flags == []
        assert report.criteria[0].hints_vi == []


def test_high_unknown_threshold_exact_fraction_boundary() -> None:
    # 2/5 (40%) -> no flag; 3/5 (60%) -> HIGH_UNKNOWN.
    below = analyze_rubric_health(
        make_aggregate(
            [make_criterion(histogram={"1": 1, "2": 1, "3": 1, "4": 0, "5": 0}, unknown_count=2)]
        )
    )
    assert below.sample_status == "sufficient"
    assert below.criteria[0].flags == []

    at_threshold = analyze_rubric_health(
        make_aggregate(
            [make_criterion(histogram={"1": 1, "2": 0, "3": 1, "4": 0, "5": 0}, unknown_count=3)]
        )
    )
    assert at_threshold.criteria[0].flags == ["HIGH_UNKNOWN"]
    assert at_threshold.criteria[0].hints_vi == ["Mức Chưa rõ ở 3/5 hồ sơ."]
    _assert_no_forbidden_hint_phrases(at_threshold.criteria[0].hints_vi)


def test_low_discrimination_excludes_unknown_and_never_treats_unknown_as_zero() -> None:
    # 8 assessed: 4 Unknown + 4 scored all at level 3.
    # Scored count is 4 < 5, so LOW_DISCRIMINATION must NOT fire.
    few_scored = analyze_rubric_health(
        make_aggregate(
            [make_criterion(histogram={"1": 0, "2": 0, "3": 4, "4": 0, "5": 0}, unknown_count=4)]
        )
    )
    assert "LOW_DISCRIMINATION" not in few_scored.criteria[0].flags

    # 10 assessed: 5 Unknown + 5 scored all at level 3 -> 5/5 scored >= 80% -> LOW_DISCRIMINATION.
    concentrated = analyze_rubric_health(
        make_aggregate(
            [make_criterion(histogram={"1": 0, "2": 0, "3": 5, "4": 0, "5": 0}, unknown_count=5)]
        )
    )
    assert concentrated.criteria[0].flags == ["LOW_DISCRIMINATION"]
    assert concentrated.criteria[0].hints_vi == ["5/5 hồ sơ có mức điểm cùng ở mức 3."]
    _assert_no_forbidden_hint_phrases(concentrated.criteria[0].hints_vi)

    # 5 scored with 3/5 (60%) at level 3 -> below 4/5 (80%) -> no flag.
    spread = analyze_rubric_health(
        make_aggregate(
            [make_criterion(histogram={"1": 0, "2": 1, "3": 3, "4": 1, "5": 0}, unknown_count=0)]
        )
    )
    assert spread.criteria[0].flags == []


def test_frequent_mandatory_fail_hint_is_strictly_descriptive() -> None:
    below = analyze_rubric_health(
        make_aggregate(
            [
                make_criterion(
                    mandatory_kind="minimum_level",
                    histogram={"1": 3, "2": 3, "3": 2, "4": 1, "5": 1},
                    mandatory_pass_count=4,
                    mandatory_fail_count=6,
                )
            ]
        )
    )
    assert below.criteria[0].flags == []

    at_threshold = analyze_rubric_health(
        make_aggregate(
            [
                make_criterion(
                    mandatory_kind="minimum_level",
                    histogram={"1": 4, "2": 3, "3": 1, "4": 1, "5": 1},
                    mandatory_pass_count=3,
                    mandatory_fail_count=7,
                )
            ]
        )
    )
    assert at_threshold.criteria[0].flags == ["FREQUENT_MANDATORY_FAIL"]
    assert at_threshold.criteria[0].hints_vi == ["Tiêu chí bắt buộc chưa đạt ở 7/10 hồ sơ."]
    _assert_no_forbidden_hint_phrases(at_threshold.criteria[0].hints_vi)


def test_ai_overrides_report_raw_counts_only_with_zero_accuracy_or_bias_fields() -> None:
    # 10/10 overrides (including 4 involving Unknown) must NEVER trigger any AI accuracy/override
    # flag or bias metric.
    agg = make_aggregate(
        [
            make_criterion(
                histogram={"1": 2, "2": 2, "3": 2, "4": 2, "5": 1},
                unknown_count=1,
                ai_compared_count=10,
                ai_confirmed_count=0,
                ai_overridden_count=10,
                ai_overridden_unknown_count=4,
            )
        ]
    )
    report = analyze_rubric_health(agg)
    row = report.criteria[0]
    assert row.flags == []
    assert row.hints_vi == []
    assert (row.ai_compared_count, row.ai_confirmed_count, row.ai_overridden_count) == (10, 0, 10)
    assert row.ai_overridden_unknown_count == 4
    dumped = json.dumps(report.model_dump(mode="json"), ensure_ascii=False)
    for term in FORBIDDEN_TERMS:
        assert term not in dumped


def test_contracts_reject_inconsistent_counts_and_unknown_as_zero() -> None:
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_HISTOGRAM_INVALID"):
        CriterionHealthRaw.model_validate(
            make_criterion(histogram={"0": 1, "1": 1, "2": 0, "3": 0, "4": 0, "5": 0})
        )
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_HISTOGRAM_INVALID"):
        CriterionHealthRaw.model_validate(
            make_criterion(histogram={"1": 1, "2": 0, "3": 0, "4": 0})
        )
    bad_total = make_criterion(histogram={"1": 1, "2": 0, "3": 0, "4": 0, "5": 0}, unknown_count=1)
    bad_total["assessed_count"] = 5
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_COUNTS_INCONSISTENT"):
        CriterionHealthRaw.model_validate(bad_total)
    bad_ai = make_criterion(
        histogram={"1": 1, "2": 1, "3": 0, "4": 0, "5": 0},
        ai_compared_count=2,
        ai_confirmed_count=1,
        ai_overridden_count=0,
    )
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_AI_COUNTS_INCONSISTENT"):
        CriterionHealthRaw.model_validate(bad_ai)
    ai_eq_assessed = CriterionHealthRaw.model_validate(
        make_criterion(
            histogram={"1": 2, "2": 1, "3": 1, "4": 1, "5": 0},
            ai_compared_count=5,
            ai_confirmed_count=5,
            ai_overridden_count=0,
        )
    )
    assert ai_eq_assessed.ai_compared_count == ai_eq_assessed.assessed_count == 5
    bad_ai_gt_assessed = make_criterion(
        histogram={"1": 2, "2": 1, "3": 1, "4": 1, "5": 0},
        ai_compared_count=6,
        ai_confirmed_count=6,
        ai_overridden_count=0,
    )
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_AI_COUNTS_INCONSISTENT"):
        CriterionHealthRaw.model_validate(bad_ai_gt_assessed)
    bad_ai_unknown = make_criterion(
        histogram={"1": 1, "2": 1, "3": 0, "4": 0, "5": 0},
        ai_compared_count=2,
        ai_confirmed_count=1,
        ai_overridden_count=1,
        ai_overridden_unknown_count=2,
    )
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_AI_COUNTS_INCONSISTENT"):
        CriterionHealthRaw.model_validate(bad_ai_unknown)
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_MANDATORY_COUNTS_INCONSISTENT"):
        CriterionHealthRaw.model_validate(
            make_criterion(
                histogram={"1": 1, "2": 0, "3": 0, "4": 0, "5": 0},
                mandatory_kind=None,
                mandatory_pass_count=1,
            )
        )
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_MANDATORY_COUNTS_INCONSISTENT"):
        CriterionHealthRaw.model_validate(
            make_criterion(
                histogram={"1": 1, "2": 0, "3": 0, "4": 0, "5": 0},
                mandatory_kind="evidence_present",
                mandatory_pass_count=0,
                mandatory_fail_count=0,
                mandatory_unknown_count=0,
            )
        )


def test_existing_report_csv_export_bytes_unchanged() -> None:
    """Rule 5: existing report CSV output must not change by a single byte."""
    company_id = UUID("11111111-1111-1111-1111-111111111111")
    position_id = UUID("22222222-2222-2222-2222-222222222222")
    app_id = UUID("33333333-3333-3333-3333-333333333333")
    cand_id = UUID("44444444-4444-4444-4444-444444444444")
    summary = ReportSummary.model_validate(
        {
            "as_of": AS_OF.isoformat(),
            "filter": {
                "company_id": str(company_id),
                "company_name": "Công ty Mẫu C (hư cấu)",
                "position_id": str(position_id),
                "position_title": "Kỹ sư Backend",
            },
            "applications": 1,
            "locked_by_consent": 0,
            "stages": {
                "received": 1,
                "evaluating": 0,
                "interview": 0,
                "hired": 0,
                "not_continuing": 0,
            },
            "assessments": {"scored": 1, "total_unknown": 0, "not_assessed": 0, "ai_assisted": 0},
            "recommendations": {"tot": 1, "xem_xet": 0, "loai": 0, "pending": 0},
            "mandatory": {"passed": 1, "failed": 0, "unknown": 0, "not_required": 0},
            "ai_jobs": {"none": 1, "queued": 0, "running": 0, "completed": 0, "failed": 0},
            "rubric_versions": [1],
        }
    )
    row = ReportRow.model_validate(
        {
            "application_id": str(app_id),
            "application_revision": 1,
            "candidate_id": str(cand_id),
            "candidate_name": "Nguyễn Văn Mẫu (hư cấu)",
            "company_id": str(company_id),
            "company_name": "Công ty Mẫu C (hư cấu)",
            "position_id": str(position_id),
            "position_title": "Kỹ sư Backend",
            "stage": "received",
            "stage_label": "Đã nhận",
            "rubric_version": 1,
            "score_group": "scored",
            "assessment": {
                "revision": 1,
                "total": "4.00",
                "exact_total": "4",
                "recommendation": "tot",
                "mandatory": "pass",
                "rubric_version": 1,
                "assessed_at": AS_OF.isoformat(),
                "ai_assisted": False,
            },
            "ai_job_state": None,
        }
    )
    expected = (
        "\ufeff"
        "Báo cáo,Hồ sơ ứng tuyển và tổng điểm đã chấm\r\n"
        "Bộ lọc,Công ty: Công ty Mẫu C (hư cấu); Vị trí: Kỹ sư Backend\r\n"
        "Thời điểm số liệu,2026-12-18T09:00:00+00:00\r\n"
        "Phiên bản bộ tiêu chí,1\r\n"
        "Thứ tự,Sắp xếp theo tổng điểm đã chấm, từ cao đến thấp; "
        "nhóm “Chưa đủ dữ liệu” xếp cuối\r\n"
        "Số hồ sơ,1\r\n"
        'Ghi chú,"Chỉ tính bản đánh giá do nhân viên xác nhận; đề xuất AI không được tính là '
        'điểm. “Chưa xác định” nghĩa là chưa có tổng điểm, không phải 0."\r\n'
        "\r\n"
        "Ứng viên,Công ty,Vị trí,Giai đoạn,Nhóm,Tổng điểm đã chấm,Tổng điểm chính xác,"
        "Khuyến nghị,Tiêu chí bắt buộc,Phiên bản bộ tiêu chí,Lần đánh giá,Thời điểm đánh giá,"
        "Có tham khảo đề xuất AI,Trạng thái AI,Mã hồ sơ ứng tuyển\r\n"
        "Nguyễn Văn Mẫu (hư cấu),Công ty Mẫu C (hư cấu),Kỹ sư Backend,Đã nhận,"
        "Đã có tổng điểm,4.00,4,Tuyển,Đạt,1,1,2026-12-18T09:00:00+00:00,Không,Chưa chạy,"
        "33333333-3333-3333-3333-333333333333\r\n"
    ).encode("utf-8")
    # Note: csv.writer quotes cells containing commas (such as the Thứ tự value).
    expected = expected.replace(
        b"Th\xe1\xbb\xa9 t\xe1\xbb\xb1,S\xe1\xba\xafp x\xe1\xba\xbfp theo t\xe1\xbb\x95ng "
        b"\xc4\x91i\xe1\xbb\x83m \xc4\x91\xc3\xa3 ch\xe1\xba\xa5m, t\xe1\xbb\xab cao "
        b"\xc4\x91\xe1\xba\xbfn th\xe1\xba\xa5p; nh\xc3\xb3m \xe2\x80\x9cCh\xc6\xb0a "
        b"\xc4\x91\xe1\xbb\xa7 d\xe1\xbb\xaf li\xe1\xbb\x87u\xe2\x80\x9d x\xe1\xba\xbfp "
        b"cu\xe1\xbb\x91i\r\n",
        b'Th\xe1\xbb\xa9 t\xe1\xbb\xb1,"S\xe1\xba\xafp x\xe1\xba\xbfp theo t\xe1\xbb\x95ng '
        b"\xc4\x91i\xe1\xbb\x83m \xc4\x91\xc3\xa3 ch\xe1\xba\xa5m, t\xe1\xbb\xab cao "
        b"\xc4\x91\xe1\xba\xbfn th\xe1\xba\xa5p; nh\xc3\xb3m \xe2\x80\x9cCh\xc6\xb0a "
        b"\xc4\x91\xe1\xbb\xa7 d\xe1\xbb\xaf li\xe1\xbb\x87u\xe2\x80\x9d x\xe1\xba\xbfp "
        b'cu\xe1\xbb\x91i"\r\n',
    )
    assert render_csv(summary, "total_desc", [row]) == expected


def test_exact_threshold_boundaries_and_sample_size_matrix() -> None:
    """Exhaustive boundary verification: N=0..4 suppressed; exact fractions at N>=5."""
    # N=0..4 suppressed even under 100% unknown / 100% concentrated / 100% mandatory fail.
    for n in (0, 1, 2, 3, 4):
        agg_fail = make_aggregate(
            [
                make_criterion(
                    mandatory_kind="minimum_level",
                    histogram={"1": n, "2": 0, "3": 0, "4": 0, "5": 0},
                    mandatory_fail_count=n,
                )
            ],
            applications_count=n,
            assessed_count=n,
            ai_assisted_count=0,
        )
        rep = analyze_rubric_health(agg_fail)
        assert rep.sample_status == "insufficient"
        assert rep.criteria[0].flags == []
        assert rep.criteria[0].hints_vi == []

    # HIGH_UNKNOWN boundary: 59/100 OFF, 60/100 ON, 4/7 OFF, 5/7 ON.
    for unknown, total, expected_flag in (
        (2, 5, False),
        (3, 5, True),
        (4, 7, False),
        (5, 7, True),
        (59, 100, False),
        (60, 100, True),
    ):
        scored = total - unknown
        # Spread scored evenly across levels 1..5 so LOW_DISCRIMINATION never fires.
        base, rem = divmod(scored, 5)
        hist = {str(lvl): base + (1 if lvl <= rem else 0) for lvl in range(1, 6)}
        rep = analyze_rubric_health(
            make_aggregate([make_criterion(histogram=hist, unknown_count=unknown)])
        )
        assert rep.sample_status == "sufficient"
        assert ("HIGH_UNKNOWN" in rep.criteria[0].flags) is expected_flag
        if expected_flag:
            assert rep.criteria[0].hints_vi == [f"Mức Chưa rõ ở {unknown}/{total} hồ sơ."]
            _assert_no_forbidden_hint_phrases(rep.criteria[0].hints_vi)

    # LOW_DISCRIMINATION boundary: 3/5 OFF, 4/5 ON; 4/6 OFF, 5/6 ON; 79/100 OFF, 80/100 ON.
    for dom, scored, expected_flag in (
        (3, 5, False),
        (4, 5, True),
        (4, 6, False),
        (5, 6, True),
        (79, 100, False),
        (80, 100, True),
    ):
        other = scored - dom
        hist = {"1": other, "2": 0, "3": 0, "4": dom, "5": 0}
        rep = analyze_rubric_health(make_aggregate([make_criterion(histogram=hist)]))
        assert ("LOW_DISCRIMINATION" in rep.criteria[0].flags) is expected_flag
        if expected_flag:
            assert rep.criteria[0].hints_vi == [f"{dom}/{scored} hồ sơ có mức điểm cùng ở mức 4."]
            _assert_no_forbidden_hint_phrases(rep.criteria[0].hints_vi)

    # FREQUENT_MANDATORY_FAIL boundary: 3/5 OFF, 4/5 ON; 4/7 OFF, 5/7 ON; 69/100 OFF, 70/100 ON.
    for fails, total, expected_flag in (
        (3, 5, False),
        (4, 5, True),
        (4, 7, False),
        (5, 7, True),
        (69, 100, False),
        (70, 100, True),
    ):
        passes = total - fails
        hist = {
            "1": fails // 2,
            "2": fails - fails // 2,
            "3": passes // 2,
            "4": passes - passes // 2,
            "5": 0,
        }
        for kind in ("minimum_level", "evidence_present"):
            rep = analyze_rubric_health(
                make_aggregate(
                    [
                        make_criterion(
                            mandatory_kind=kind,
                            histogram=hist,
                            mandatory_pass_count=passes,
                            mandatory_fail_count=fails,
                        )
                    ]
                )
            )
            assert ("FREQUENT_MANDATORY_FAIL" in rep.criteria[0].flags) is expected_flag
            if expected_flag:
                assert rep.criteria[0].hints_vi == [
                    f"Tiêu chí bắt buộc chưa đạt ở {fails}/{total} hồ sơ."
                ]
                _assert_no_forbidden_hint_phrases(rep.criteria[0].hints_vi)


def test_all_unknown_zero_scored_and_combined_flags_no_zero_division() -> None:
    """N=10 with 100% Unknown (scored_count=0) must not ZeroDivisionError or fire LOW_DISCRIM."""
    all_unknown = analyze_rubric_health(
        make_aggregate(
            [
                make_criterion(
                    mandatory_kind="minimum_level",
                    histogram={"1": 0, "2": 0, "3": 0, "4": 0, "5": 0},
                    unknown_count=10,
                    mandatory_unknown_count=10,
                )
            ]
        )
    )
    assert all_unknown.sample_status == "sufficient"
    assert all_unknown.criteria[0].flags == ["HIGH_UNKNOWN"]
    assert all_unknown.criteria[0].hints_vi == ["Mức Chưa rõ ở 10/10 hồ sơ."]
    _assert_no_forbidden_hint_phrases(all_unknown.criteria[0].hints_vi)

    # Combined HIGH_UNKNOWN (9/15 = 60%) + LOW_DISCRIMINATION (5/6 = 83.3% scored at level 5).
    both_unknown_and_low = analyze_rubric_health(
        make_aggregate(
            [make_criterion(histogram={"1": 0, "2": 0, "3": 1, "4": 0, "5": 5}, unknown_count=9)]
        )
    )
    assert both_unknown_and_low.criteria[0].flags == ["HIGH_UNKNOWN", "LOW_DISCRIMINATION"]
    assert both_unknown_and_low.criteria[0].hints_vi == [
        "Mức Chưa rõ ở 9/15 hồ sơ.",
        "5/6 hồ sơ có mức điểm cùng ở mức 5.",
    ]
    _assert_no_forbidden_hint_phrases(both_unknown_and_low.criteria[0].hints_vi)

    # Combined LOW_DISCRIMINATION (10/10 at level 1) + FREQUENT_MANDATORY_FAIL (10/10 fail).
    both_low_and_fail = analyze_rubric_health(
        make_aggregate(
            [
                make_criterion(
                    mandatory_kind="minimum_level",
                    histogram={"1": 10, "2": 0, "3": 0, "4": 0, "5": 0},
                    mandatory_fail_count=10,
                )
            ]
        )
    )
    assert both_low_and_fail.criteria[0].flags == [
        "LOW_DISCRIMINATION",
        "FREQUENT_MANDATORY_FAIL",
    ]
    assert both_low_and_fail.criteria[0].hints_vi == [
        "10/10 hồ sơ có mức điểm cùng ở mức 1.",
        "Tiêu chí bắt buộc chưa đạt ở 10/10 hồ sơ.",
    ]
    _assert_no_forbidden_hint_phrases(both_low_and_fail.criteria[0].hints_vi)


def test_hint_edge_cases_equal_dominant_tie_and_all_three_flags_exact() -> None:
    """Equal-count ties stay below 80%; combined 3-flag output matches all 3 hints verbatim."""
    for hist in (
        {"1": 0, "2": 5, "3": 0, "4": 5, "5": 0},
        {"1": 10, "2": 0, "3": 0, "4": 0, "5": 10},
    ):
        tied = analyze_rubric_health(make_aggregate([make_criterion(histogram=hist)]))
        assert tied.criteria[0].flags == []
        assert tied.criteria[0].hints_vi == []

    # 4/5 at level 1 vs 1/5 at level 2 -> LOW_DISCRIMINATION at level 1.
    edge_low = analyze_rubric_health(
        make_aggregate([make_criterion(histogram={"1": 4, "2": 1, "3": 0, "4": 0, "5": 0})])
    )
    assert edge_low.criteria[0].flags == ["LOW_DISCRIMINATION"]
    assert edge_low.criteria[0].hints_vi == ["4/5 hồ sơ có mức điểm cùng ở mức 1."]
    _assert_no_forbidden_hint_phrases(edge_low.criteria[0].hints_vi)

    # All 3 flags at once: 12/20 Unknown (60%), 8/8 scored at level 1 (100%), 14/20 fail (70%).
    all_three = analyze_rubric_health(
        make_aggregate(
            [
                make_criterion(
                    mandatory_kind="evidence_present",
                    histogram={"1": 8, "2": 0, "3": 0, "4": 0, "5": 0},
                    unknown_count=12,
                    mandatory_pass_count=0,
                    mandatory_fail_count=14,
                    mandatory_unknown_count=6,
                )
            ]
        )
    )
    assert all_three.criteria[0].flags == [
        "HIGH_UNKNOWN",
        "LOW_DISCRIMINATION",
        "FREQUENT_MANDATORY_FAIL",
    ]
    assert all_three.criteria[0].hints_vi == [
        "Mức Chưa rõ ở 12/20 hồ sơ.",
        "8/8 hồ sơ có mức điểm cùng ở mức 1.",
        "Tiêu chí bắt buộc chưa đạt ở 14/20 hồ sơ.",
    ]
    _assert_no_forbidden_hint_phrases(all_three.criteria[0].hints_vi)


def test_draft_empty_criteria_and_20_criteria_unicode_metachars() -> None:
    """Draft rubric with 0 criteria and 20-criterion Unicode/SQL-metacharacter rubric."""
    draft_empty = RubricHealthAggregate.model_validate(
        {
            "as_of": AS_OF.isoformat(),
            "company_id": str(uuid4()),
            "company_name": "Công ty Nháp (hư cấu)",
            "position_id": str(uuid4()),
            "position_title": "Vị trí Nháp",
            "rubric_definition_id": str(uuid4()),
            "rubric_version": 1,
            "rubric_title": "",
            "rubric_status": "draft",
            "applications_count": 0,
            "assessed_count": 0,
            "ai_assisted_count": 0,
            "criteria": [],
        }
    )
    draft_report = analyze_rubric_health(draft_empty)
    assert draft_report.rubric_status == "draft"
    assert draft_report.sample_status == "insufficient"
    assert draft_report.criteria == []

    # 20 criteria with special Vietnamese text & SQL metacharacters in titles.
    criteria = [
        make_criterion(
            key=f"crit_{idx:02d}",
            title=f"Tiêu chí #{idx} — 'SQL'; DROP TABLE cv.application; -- 100% \"trích dẫn\"",
            weight="5",
            histogram={"1": 1, "2": 1, "3": 1, "4": 1, "5": 1},
            unknown_count=0,
            ai_compared_count=5,
            ai_confirmed_count=3,
            ai_overridden_count=2,
            ai_overridden_unknown_count=1,
        )
        for idx in range(20)
    ]
    report = analyze_rubric_health(make_aggregate(criteria))
    assert len(report.criteria) == 20
    assert [c.criterion_key for c in report.criteria] == [f"crit_{i:02d}" for i in range(20)]
    dumped = json.dumps(report.model_dump(mode="json"), ensure_ascii=False)
    for term in FORBIDDEN_TERMS:
        assert term not in dumped


def test_mandatory_counts_match_scoring_py_across_all_rules() -> None:
    """Verify rubric health mandatory counts match cv_foundation.scoring.score() verbatim."""
    jd_id = uuid4()
    levels_def = [{"level": n, "description": f"Mức {n}", "duration": None} for n in range(1, 6)]
    defn = RubricDefinition.model_validate(
        {
            "title": "Bộ tiêu chí đối chiếu scoring.py",
            "jd_id": str(jd_id),
            "calculation": "ordinal-1-5-unknown-v1",
            "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
            "rounding": "half_up_once_two_decimal_places",
            "criteria": [
                {
                    "key": "min_lvl",
                    "title": "Bắt buộc tối thiểu mức 3",
                    "description": "Kỹ năng cốt lõi",
                    "feature_kind": "job_requirement",
                    "weight": "50",
                    "levels": levels_def,
                    "evidence_requirement": "Bằng chứng dự án",
                    "source_ids": [],
                    "mandatory": {"kind": "minimum_level", "level": 3},
                },
                {
                    "key": "ev_req",
                    "title": "Bắt buộc có bằng chứng",
                    "description": "Bằng chứng xác thực",
                    "feature_kind": "job_requirement",
                    "weight": "30",
                    "levels": levels_def,
                    "evidence_requirement": "Trích dẫn CV",
                    "source_ids": [],
                    "mandatory": {"kind": "evidence_present"},
                },
                {
                    "key": "opt",
                    "title": "Không bắt buộc",
                    "description": "Điểm cộng",
                    "feature_kind": "job_requirement",
                    "weight": "20",
                    "levels": levels_def,
                    "evidence_requirement": "Ghi nhận nếu có",
                    "source_ids": [],
                    "mandatory": None,
                },
            ],
            "policy": {
                "intervals": [
                    {
                        "lower": "1",
                        "upper": "2.5",
                        "lower_closed": True,
                        "upper_closed": False,
                        "recommendation": "loai",
                    },
                    {
                        "lower": "2.5",
                        "upper": "4",
                        "lower_closed": True,
                        "upper_closed": False,
                        "recommendation": "xem_xet",
                    },
                    {
                        "lower": "4",
                        "upper": "5",
                        "lower_closed": True,
                        "upper_closed": True,
                        "recommendation": "tot",
                    },
                ],
                "mandatory_fail": "loai",
                "mandatory_unknown": "pending",
                "weighted_unknown": "pending",
                "missing_policy": "pending",
                "precedence": "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
            },
            "declared_engine": None,
        }
    )

    samples: list[tuple[dict[str, int | None], dict[str, bool]]] = [
        ({"min_lvl": 1, "ev_req": 4, "opt": 3}, {"min_lvl": True, "ev_req": True, "opt": True}),
        ({"min_lvl": 2, "ev_req": 3, "opt": 2}, {"min_lvl": True, "ev_req": False, "opt": True}),
        ({"min_lvl": 2, "ev_req": None, "opt": None}, {"min_lvl": True, "ev_req": False}),
        ({"min_lvl": 1, "ev_req": 2, "opt": 5}, {"min_lvl": True, "ev_req": False, "opt": True}),
        ({"min_lvl": 1, "ev_req": 5, "opt": 4}, {"min_lvl": True, "ev_req": True, "opt": True}),
        ({"min_lvl": 2, "ev_req": 1, "opt": 1}, {"min_lvl": True, "ev_req": False, "opt": True}),
        ({"min_lvl": 1, "ev_req": 2, "opt": 2}, {"min_lvl": True, "ev_req": False, "opt": True}),
        ({"min_lvl": 2, "ev_req": 3, "opt": 3}, {"min_lvl": True, "ev_req": False, "opt": True}),
        ({"min_lvl": 3, "ev_req": 4, "opt": 4}, {"min_lvl": True, "ev_req": True, "opt": True}),
        ({"min_lvl": None, "ev_req": 2, "opt": 5}, {"min_lvl": False, "ev_req": False}),
    ]

    criteria_payload: list[dict[str, Any]] = []
    for crit in defn.criteria:
        hist = {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0}
        unknown = m_pass = m_fail = m_unk = 0
        for ratings, ev in samples:
            scored = score(defn, ratings, ev)
            lvl = ratings[crit.key]
            if lvl is None:
                unknown += 1
            else:
                hist[str(lvl)] += 1
            m_state = scored.mandatory[crit.key]
            if m_state == "pass":
                m_pass += 1
            elif m_state == "fail":
                m_fail += 1
            elif m_state == "unknown":
                m_unk += 1
        criteria_payload.append(
            make_criterion(
                key=crit.key,
                title=crit.title,
                weight=crit.weight,
                mandatory_kind=crit.mandatory.kind if crit.mandatory else None,
                histogram=hist,
                unknown_count=unknown,
                mandatory_pass_count=m_pass,
                mandatory_fail_count=m_fail,
                mandatory_unknown_count=m_unk,
            )
        )

    report = analyze_rubric_health(make_aggregate(criteria_payload))
    by_key = {c.criterion_key: c for c in report.criteria}
    # min_lvl: levels 1,2,2,1,1,2,1,2 (8 fail), 3 (1 pass), None (1 unknown) -> 8/10 >= 7/10
    assert (
        by_key["min_lvl"].mandatory_pass_count,
        by_key["min_lvl"].mandatory_fail_count,
        by_key["min_lvl"].mandatory_unknown_count,
    ) == (1, 8, 1)
    assert by_key["min_lvl"].flags == ["FREQUENT_MANDATORY_FAIL"]
    assert by_key["min_lvl"].hints_vi == ["Tiêu chí bắt buộc chưa đạt ở 8/10 hồ sơ."]
    for crit_row in report.criteria:
        _assert_no_forbidden_hint_phrases(crit_row.hints_vi)
    # ev_req: 3 pass (evidence=True), 6 fail (level!=None, evidence=False), 1 unknown (level=None)
    assert (
        by_key["ev_req"].mandatory_pass_count,
        by_key["ev_req"].mandatory_fail_count,
        by_key["ev_req"].mandatory_unknown_count,
    ) == (3, 6, 1)
    assert "FREQUENT_MANDATORY_FAIL" not in by_key["ev_req"].flags
    # opt: mandatory=None -> all 0, never flagged
    assert (
        by_key["opt"].mandatory_pass_count,
        by_key["opt"].mandatory_fail_count,
        by_key["opt"].mandatory_unknown_count,
    ) == (0, 0, 0)
    assert "FREQUENT_MANDATORY_FAIL" not in by_key["opt"].flags


def test_contracts_reject_forbidden_extra_fields_and_aggregate_mismatches() -> None:
    """Closed models forbid stray/AI-bias fields, booleans as ints, and cross-field drift."""
    with pytest.raises(ValidationError):
        RubricHealthQuery.model_validate(
            {"rubric_definition_id": str(uuid4()), "tenant_id": str(uuid4())}
        )
    for forbidden in ("ai_bias", "ai_higher_than_staff", "override_rate"):
        raw = make_criterion()
        raw[forbidden] = 0
        with pytest.raises(ValidationError):
            CriterionHealthRaw.model_validate(raw)

    # Boolean is a Python int subclass and must be rejected by strict Count.
    bool_crit = make_criterion(histogram={"1": 1, "2": 0, "3": 0, "4": 0, "5": 0})
    bool_crit["unknown_count"] = True
    with pytest.raises(ValidationError):
        CriterionHealthRaw.model_validate(bool_crit)

    # Aggregate mismatches: ai_assisted > assessed, or criterion count != aggregate count.
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_COUNTS_INCONSISTENT"):
        make_aggregate(
            [make_criterion(histogram={"1": 2, "2": 0, "3": 0, "4": 0, "5": 0})],
            assessed_count=2,
            ai_assisted_count=3,
        )
    with pytest.raises(ValidationError, match="RUBRIC_HEALTH_COUNTS_INCONSISTENT"):
        make_aggregate(
            [
                make_criterion(key="a", histogram={"1": 2, "2": 0, "3": 0, "4": 0, "5": 0}),
                make_criterion(key="b", histogram={"1": 1, "2": 0, "3": 0, "4": 0, "5": 0}),
            ],
            assessed_count=2,
            ai_assisted_count=0,
        )
    with pytest.raises(ValidationError):
        RubricHealthReport.model_validate(
            {
                **analyze_rubric_health(make_aggregate([make_criterion()])).model_dump(),
                "ai_disclaimer_vi": "AI đã kiểm định",
            }
        )


def test_existing_report_csv_invariance_with_special_chars_formulas_and_unknowns() -> None:
    """Rule 5 stress test: CSV with commas, quotes, newlines, formulas, Unknowns, both sorts."""
    company_id = UUID("11111111-1111-1111-1111-111111111111")
    position_id = UUID("22222222-2222-2222-2222-222222222222")
    app1 = UUID("33333333-3333-3333-3333-333333333333")
    app2 = UUID("55555555-5555-5555-5555-555555555555")
    cand1 = UUID("44444444-4444-4444-4444-444444444444")
    cand2 = UUID("66666666-6666-6666-6666-666666666666")
    summary = ReportSummary.model_validate(
        {
            "as_of": AS_OF.isoformat(),
            "filter": {
                "company_id": str(company_id),
                "company_name": 'Công ty "A, B" (hư cấu)',
                "position_id": str(position_id),
                "position_title": "Kỹ sư, Nhóm Backend",
            },
            "applications": 2,
            "locked_by_consent": 0,
            "stages": {
                "received": 1,
                "evaluating": 1,
                "interview": 0,
                "hired": 0,
                "not_continuing": 0,
            },
            "assessments": {"scored": 1, "total_unknown": 1, "not_assessed": 0, "ai_assisted": 1},
            "recommendations": {"tot": 0, "xem_xet": 1, "loai": 0, "pending": 1},
            "mandatory": {"passed": 1, "failed": 0, "unknown": 1, "not_required": 0},
            "ai_jobs": {"none": 1, "queued": 0, "running": 0, "completed": 1, "failed": 0},
            "rubric_versions": [1, 2],
        }
    )
    rows_list = [
        ReportRow.model_validate(
            {
                "application_id": str(app1),
                "application_revision": 2,
                "candidate_id": str(cand1),
                "candidate_name": '=SUM(A1),"Nguyễn, Văn A"\nDòng 2',
                "company_id": str(company_id),
                "company_name": 'Công ty "A, B" (hư cấu)',
                "position_id": str(position_id),
                "position_title": "Kỹ sư, Nhóm Backend",
                "stage": "evaluating",
                "stage_label": "Đang đánh giá",
                "rubric_version": 2,
                "score_group": "scored",
                "assessment": {
                    "revision": 2,
                    "total": "3.67",
                    "exact_total": "11/3",
                    "recommendation": "xem_xet",
                    "mandatory": "pass",
                    "rubric_version": 2,
                    "assessed_at": AS_OF.isoformat(),
                    "ai_assisted": True,
                },
                "ai_job_state": "completed",
            }
        ),
        ReportRow.model_validate(
            {
                "application_id": str(app2),
                "application_revision": 1,
                "candidate_id": str(cand2),
                "candidate_name": "@Trần, Thị B",
                "company_id": str(company_id),
                "company_name": 'Công ty "A, B" (hư cấu)',
                "position_id": str(position_id),
                "position_title": "Kỹ sư, Nhóm Backend",
                "stage": "received",
                "stage_label": "Đã nhận",
                "rubric_version": 1,
                "score_group": "insufficient",
                "assessment": {
                    "revision": 1,
                    "total": None,
                    "exact_total": None,
                    "recommendation": "pending",
                    "mandatory": "unknown",
                    "rubric_version": 1,
                    "assessed_at": AS_OF.isoformat(),
                    "ai_assisted": False,
                },
                "ai_job_state": None,
            }
        ),
    ]
    out_asc = render_csv(summary, "total_asc", rows_list)
    assert out_asc.startswith(b"\xef\xbb\xbf")
    text = out_asc.decode("utf-8-sig")
    assert '"\'=SUM(A1),""Nguyễn, Văn A""\nDòng 2"' in text
    assert '"\'@Trần, Thị B"' in text
    assert "11/3" in text
    assert "Chưa đủ dữ liệu,Chưa xác định,,Chờ bổ sung,Chưa rõ" in text
    assert "từ thấp đến cao" in text
    # Exact idempotent repeatability across repeated calls.
    assert render_csv(summary, "total_asc", rows_list) == out_asc


HINT_PATTERNS = (
    re.compile(r"^Mức Chưa rõ ở \d+/\d+ hồ sơ\.$"),
    re.compile(r"^\d+/\d+ hồ sơ có mức điểm cùng ở mức [1-5]\.$"),
    re.compile(r"^Tiêu chí bắt buộc chưa đạt ở \d+/\d+ hồ sơ\.$"),
)


def _split_count(rng: random.Random, total: int, buckets: int) -> list[int]:
    if total == 0:
        return [0] * buckets
    cuts = sorted(rng.randint(0, total) for _ in range(buckets - 1))
    bounds = [0, *cuts, total]
    return [bounds[i + 1] - bounds[i] for i in range(buckets)]


def test_super_hard_seeded_property_fuzz_invariants() -> None:
    """Deterministic seeded property/fuzz suite across 300 synthetic combinations."""
    rng = random.Random(20261221)  # noqa: S311 - deterministic synthetic fuzz seed
    boundary_ns = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 50, 100]
    seen_flags: set[str] = set()
    insufficient_cases = 0
    sufficient_cases = 0

    for case_idx in range(300):
        n = boundary_ns[case_idx] if case_idx < len(boundary_ns) else rng.randint(0, 120)
        mode = case_idx % 6
        if mode == 0:
            # Extreme all-unknown (scored == 0)
            unknown = n
            levels = [0, 0, 0, 0, 0]
        elif mode == 1 and n > 0:
            # Concentrated spike at one level with optional small unknown
            unknown = rng.randint(0, min(n, max(0, n // 2)))
            scored = n - unknown
            spike_lvl = rng.randint(0, 4)
            other = rng.randint(0, scored // 4) if scored > 0 else 0
            levels = [0, 0, 0, 0, 0]
            levels[spike_lvl] = scored - other
            if other > 0:
                levels[(spike_lvl + 1) % 5] = other
        elif mode == 2 and n >= 2:
            # Exact two-level tie
            unknown = rng.randint(0, n - 2)
            scored = n - unknown
            half = scored // 2
            rem = scored - 2 * half
            l1, l2 = sorted(rng.sample(range(5), 2))
            levels = [0, 0, 0, 0, 0]
            levels[l1] = half
            levels[l2] = half
            if rem:
                other_lvl = next(i for i in range(5) if i not in (l1, l2))
                levels[other_lvl] = rem
        else:
            parts = _split_count(rng, n, 6)
            levels = parts[:5]
            unknown = parts[5]

        hist = {str(i + 1): levels[i] for i in range(5)}
        scored = sum(levels)
        assert scored + unknown == n

        mandatory_kind = rng.choice([None, "minimum_level", "evidence_present"])
        if mandatory_kind is None:
            m_pass = m_fail = m_unk = 0
        else:
            m_pass, m_fail, m_unk = _split_count(rng, n, 3)

        ai_compared = rng.randint(0, n)
        ai_overridden = rng.randint(0, ai_compared)
        ai_confirmed = ai_compared - ai_overridden
        ai_overridden_unknown = rng.randint(0, ai_overridden)

        crit = make_criterion(
            key=f"fuzz_{case_idx:03d}",
            title=f"Tiêu chí fuzz {case_idx}",
            weight="100",
            mandatory_kind=mandatory_kind,
            histogram=hist,
            unknown_count=unknown,
            mandatory_pass_count=m_pass,
            mandatory_fail_count=m_fail,
            mandatory_unknown_count=m_unk,
            ai_compared_count=ai_compared,
            ai_confirmed_count=ai_confirmed,
            ai_overridden_count=ai_overridden,
            ai_overridden_unknown_count=ai_overridden_unknown,
        )
        apps = n + rng.randint(0, 10)
        agg = make_aggregate(
            [crit],
            applications_count=apps,
            assessed_count=n,
            ai_assisted_count=ai_compared,
        )
        report = analyze_rubric_health(agg)
        [row] = report.criteria

        assert report.min_sample_size == MIN_SAMPLE_SIZE == 5
        assert report.ai_disclaimer_vi == AI_DISCLAIMER_VI == "AI chưa được kiểm định độc lập"
        assert row.assessed_count == n
        assert row.level_histogram == hist
        assert row.unknown_count == unknown
        assert row.ai_compared_count == ai_compared
        assert row.ai_confirmed_count == ai_confirmed
        assert row.ai_overridden_count == ai_overridden
        assert row.ai_overridden_unknown_count == ai_overridden_unknown

        if n < 5:
            insufficient_cases += 1
            assert report.sample_status == "insufficient"
            assert row.flags == []
            assert row.hints_vi == []
        else:
            sufficient_cases += 1
            assert report.sample_status == "sufficient"
            expected_flags: list[str] = []
            expected_hints: list[str] = []
            if Fraction(unknown, n) >= Fraction(3, 5):
                expected_flags.append("HIGH_UNKNOWN")
                expected_hints.append(f"Mức Chưa rõ ở {unknown}/{n} hồ sơ.")
            if scored >= 5:
                dom_lvl = max(("1", "2", "3", "4", "5"), key=lambda lvl: (hist[lvl], -int(lvl)))
                dom_cnt = hist[dom_lvl]
                if Fraction(dom_cnt, scored) >= Fraction(4, 5):
                    expected_flags.append("LOW_DISCRIMINATION")
                    expected_hints.append(
                        f"{dom_cnt}/{scored} hồ sơ có mức điểm cùng ở mức {dom_lvl}."
                    )
            if mandatory_kind is not None and Fraction(m_fail, n) >= Fraction(7, 10):
                expected_flags.append("FREQUENT_MANDATORY_FAIL")
                expected_hints.append(f"Tiêu chí bắt buộc chưa đạt ở {m_fail}/{n} hồ sơ.")

            assert row.flags == expected_flags
            assert row.hints_vi == expected_hints
            seen_flags.update(row.flags)
            for hint in row.hints_vi:
                assert any(pat.match(hint) for pat in HINT_PATTERNS), hint
                assert "%" not in hint
            _assert_no_forbidden_hint_phrases(row.hints_vi)

        dumped = json.dumps(report.model_dump(mode="json"), ensure_ascii=False)
        for term in FORBIDDEN_TERMS:
            assert term not in dumped

    assert insufficient_cases >= 5
    assert sufficient_cases >= 200
    assert seen_flags == {"HIGH_UNKNOWN", "LOW_DISCRIMINATION", "FREQUENT_MANDATORY_FAIL"}


def test_super_hard_seeded_invalid_mutations_and_dominant_tie_breaking(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Seeded contract violation fuzzing + exact tie-breaking across all 10 level pairs."""
    rng = random.Random(20261222)  # noqa: S311 - deterministic synthetic fuzz seed
    for _ in range(60):
        n = rng.randint(1, 50)
        parts = _split_count(rng, n, 6)
        hist = {str(i + 1): parts[i] for i in range(5)}
        unknown = parts[5]
        mandatory_kind = rng.choice(["minimum_level", "evidence_present"])
        m_pass, m_fail, m_unk = _split_count(rng, n, 3)
        ai_compared = rng.randint(0, n)
        ai_overridden = rng.randint(0, ai_compared)
        ai_confirmed = ai_compared - ai_overridden
        ai_overridden_unknown = rng.randint(0, ai_overridden)

        base = make_criterion(
            mandatory_kind=mandatory_kind,
            histogram=hist,
            unknown_count=unknown,
            mandatory_pass_count=m_pass,
            mandatory_fail_count=m_fail,
            mandatory_unknown_count=m_unk,
            ai_compared_count=ai_compared,
            ai_confirmed_count=ai_confirmed,
            ai_overridden_count=ai_overridden,
            ai_overridden_unknown_count=ai_overridden_unknown,
        )
        # Sanity: unmutated base is valid
        CriterionHealthRaw.model_validate(base)

        # 1) ai_compared > n rejected
        bad_ai_gt = {
            **base,
            "ai_compared_count": n + 1,
            "ai_confirmed_count": n + 1 - ai_overridden,
        }
        with pytest.raises(ValidationError, match="RUBRIC_HEALTH_AI_COUNTS_INCONSISTENT"):
            CriterionHealthRaw.model_validate(bad_ai_gt)

        # 2) ai_overridden_unknown > ai_overridden rejected
        bad_ovr_unk = {**base, "ai_overridden_unknown_count": ai_overridden + 1}
        with pytest.raises(ValidationError, match="RUBRIC_HEALTH_AI_COUNTS_INCONSISTENT"):
            CriterionHealthRaw.model_validate(bad_ovr_unk)

        # 3) sum(hist) + unknown != n rejected
        bad_sum = {**base, "assessed_count": n + 1}
        with pytest.raises(ValidationError, match="RUBRIC_HEALTH_COUNTS_INCONSISTENT"):
            CriterionHealthRaw.model_validate(bad_sum)

        # 4) mandatory counts != n rejected
        bad_mand = {**base, "mandatory_pass_count": m_pass + 1}
        with pytest.raises(ValidationError, match="RUBRIC_HEALTH_MANDATORY_COUNTS_INCONSISTENT"):
            CriterionHealthRaw.model_validate(bad_mand)

        # 5) ai_confirmed + ai_overridden != ai_compared rejected
        bad_ai_sum = {**base, "ai_confirmed_count": ai_confirmed + 1}
        with pytest.raises(ValidationError, match="RUBRIC_HEALTH_AI_COUNTS_INCONSISTENT"):
            CriterionHealthRaw.model_validate(bad_ai_sum)

    # Exact tie-breaking across all 10 pairs (l1 < l2):
    # At production threshold (4/5), equal two-way ties (50%/50%) never trigger LOW_DISCRIMINATION.
    pairs = [(l1, l2) for l1 in range(1, 6) for l2 in range(l1 + 1, 6)]
    assert len(pairs) == 10
    for l1, l2 in pairs:
        hist = {str(lvl): (5 if lvl in (l1, l2) else 0) for lvl in range(1, 6)}
        rep = analyze_rubric_health(make_aggregate([make_criterion(histogram=hist)]))
        assert rep.criteria[0].flags == []
        assert rep.criteria[0].hints_vi == []

    # Under a lowered threshold (1/2), equal two-way ties deterministically pick the LOWER level l1.
    monkeypatch.setattr(rubric_health_mod, "LOW_DISCRIMINATION_THRESHOLD", Fraction(1, 2))
    for l1, l2 in pairs:
        hist = {str(lvl): (5 if lvl in (l1, l2) else 0) for lvl in range(1, 6)}
        rep = analyze_rubric_health(make_aggregate([make_criterion(histogram=hist)]))
        assert rep.criteria[0].flags == ["LOW_DISCRIMINATION"]
        assert rep.criteria[0].hints_vi == [f"5/10 hồ sơ có mức điểm cùng ở mức {l1}."]
        _assert_no_forbidden_hint_phrases(rep.criteria[0].hints_vi)
