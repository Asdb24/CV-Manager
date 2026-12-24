"""Exact scoring for ordinal-1-5-unknown-v1 (M1-1)."""

from __future__ import annotations

import random
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from cv_api.app import create_app
from cv_foundation.assessment_contracts import EVIDENCE_PER_CRITERION_MAX, RatingInput
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.scoring import PRECEDENCE, ScoringError, known_criteria, score
from cv_foundation.settings import Component, Profile, load_settings
from fastapi.testclient import TestClient
from pydantic import ValidationError

POLICY: dict[str, Any] = {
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
            "upper": "3.75",
            "lower_closed": True,
            "upper_closed": False,
            "recommendation": "xem_xet",
        },
        {
            "lower": "3.75",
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
    "precedence": PRECEDENCE,
}


def criterion(key: str, weight: str, mandatory: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "key": key,
        "title": key,
        "description": key,
        "feature_kind": "job_requirement",
        "weight": weight,
        "levels": [{"level": n, "description": f"mức {n}", "duration": None} for n in range(1, 6)],
        "evidence_requirement": "trích dẫn CV",
        "source_ids": [],
        "mandatory": mandatory,
    }


def rubric(
    criteria: list[dict[str, Any]], policy: dict[str, Any] | None = POLICY
) -> RubricDefinition:
    return RubricDefinition.model_validate(
        {
            "title": "Rubric tổng hợp",
            "jd_id": str(uuid4()),
            "calculation": "ordinal-1-5-unknown-v1",
            "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
            "rounding": "half_up_once_two_decimal_places",
            "criteria": criteria,
            "policy": policy,
            "declared_engine": None,
        }
    )


THIRDS = rubric([criterion("a", "33.33"), criterion("b", "33.33"), criterion("c", "33.34")])
HALVES = rubric([criterion("a", "50"), criterion("b", "50")])
EIGHTHS = rubric([criterion("a", "87.5"), criterion("b", "12.5")])


@pytest.mark.parametrize(
    ("definition", "ratings", "exact", "total", "recommendation"),
    [
        (HALVES, {"a": 5, "b": 5}, "5", "5.00", "tot"),
        (HALVES, {"a": 1, "b": 1}, "1", "1.00", "loai"),
        (HALVES, {"a": 3, "b": 4}, "3.5", "3.50", "xem_xet"),
        (HALVES, {"a": 2, "b": 3}, "2.5", "2.50", "xem_xet"),  # closed lower bound
        (HALVES, {"a": 1, "b": 3}, "2", "2.00", "loai"),
        (HALVES, {"a": 4, "b": 4}, "4", "4.00", "tot"),
        # 3.125 rounds half-up once to 3.13, never banker's 3.12.
        (EIGHTHS, {"a": 3, "b": 4}, "3.125", "3.13", "xem_xet"),
        (EIGHTHS, {"a": 4, "b": 3}, "3.875", "3.88", "tot"),
        (EIGHTHS, {"a": 2, "b": 5}, "2.375", "2.38", "loai"),
        # 33.33/33.33/33.34 weights: exact, not 1/3 floats.
        (THIRDS, {"a": 5, "b": 5, "c": 5}, "5", "5.00", "tot"),
        (THIRDS, {"a": 1, "b": 2, "c": 3}, "2.0001", "2.00", "loai"),
        (THIRDS, {"a": 3, "b": 4, "c": 5}, "4.0001", "4.00", "tot"),
        (THIRDS, {"a": 4, "b": 4, "c": 3}, "3.6666", "3.67", "xem_xet"),
        (THIRDS, {"a": 4, "b": 3, "c": 4}, "3.6667", "3.67", "xem_xet"),
    ],
)
def test_exact_totals_and_intervals(
    definition: RubricDefinition,
    ratings: dict[str, int],
    exact: str,
    total: str,
    recommendation: str,
) -> None:
    result = score(definition, ratings)
    assert result.exact_total == Fraction(exact)
    assert result.total == Decimal(total)
    assert str(result.total) == total
    assert result.recommendation == recommendation


def test_unrounded_total_decides_the_interval() -> None:
    # 3.7499 rounds to 3.75 for display but stays below the closed 3.75 bound.
    near = rubric([criterion("a", "74.99"), criterion("b", "25.01")])
    below = score(near, {"a": 4, "b": 3})
    assert below.exact_total == Fraction("3.7499")
    assert below.total == Decimal("3.75")
    assert below.recommendation == "xem_xet"


def test_open_upper_bound_excludes_the_bound() -> None:
    policy = {
        **POLICY,
        "intervals": [
            {
                "lower": "1",
                "upper": "3",
                "lower_closed": True,
                "upper_closed": False,
                "recommendation": "loai",
            },
            {
                "lower": "3",
                "upper": "5",
                "lower_closed": True,
                "upper_closed": True,
                "recommendation": "tot",
            },
        ],
    }
    result = score(rubric([criterion("a", "100")], policy), {"a": 3})
    assert result.recommendation == "tot"


def test_weighted_unknown_blocks_total_and_is_pending() -> None:
    result = score(HALVES, {"a": 5, "b": None})
    assert result.exact_total is None and result.total is None
    assert result.recommendation == "pending"
    assert result.reasons == ["WEIGHTED_UNKNOWN:b"]


def test_zero_weight_unknown_is_ignored() -> None:
    definition = rubric([criterion("a", "100"), criterion("b", "0")])
    result = score(definition, {"a": 4, "b": None})
    assert result.total == Decimal("4.00") and result.recommendation == "tot"


def test_zero_weight_level_never_changes_total() -> None:
    definition = rubric([criterion("a", "100"), criterion("b", "0")])
    assert score(definition, {"a": 2, "b": 5}).total == score(definition, {"a": 2, "b": 1}).total


def test_mandatory_minimum_level_fail_uses_policy_outcome() -> None:
    definition = rubric(
        [criterion("a", "50", {"kind": "minimum_level", "level": 3}), criterion("b", "50")]
    )
    result = score(definition, {"a": 2, "b": 5})
    assert result.total == Decimal("3.50")
    assert result.mandatory == {"a": "fail", "b": "not_required"}
    assert result.recommendation == "loai"
    assert result.reasons == ["MANDATORY_FAIL:a"]


def test_mandatory_pass_falls_through_to_interval() -> None:
    definition = rubric(
        [criterion("a", "50", {"kind": "minimum_level", "level": 3}), criterion("b", "50")]
    )
    assert score(definition, {"a": 3, "b": 5}).recommendation == "tot"


def test_mandatory_unknown_on_zero_weight_is_still_pending() -> None:
    definition = rubric(
        [criterion("a", "100"), criterion("b", "0", {"kind": "minimum_level", "level": 2})]
    )
    result = score(definition, {"a": 5, "b": None})
    assert result.total == Decimal("5.00")
    assert result.recommendation == "pending"
    assert result.reasons == ["MANDATORY_UNKNOWN:b"]


def test_evidence_present_mandatory_needs_cited_fact() -> None:
    definition = rubric([criterion("a", "100", {"kind": "evidence_present"})])
    assert score(definition, {"a": 5}).recommendation == "loai"
    assert score(definition, {"a": 5}, {"a": True}).recommendation == "tot"


def test_unknown_precedes_mandatory_failure() -> None:
    definition = rubric(
        [criterion("a", "50", {"kind": "minimum_level", "level": 4}), criterion("b", "50")]
    )
    assert score(definition, {"a": 1, "b": None}).recommendation == "pending"


def test_missing_policy_is_pending_with_total() -> None:
    result = score(rubric([criterion("a", "100")], None), {"a": 4})
    assert result.total == Decimal("4.00")
    assert result.recommendation == "pending" and result.reasons == ["POLICY_MISSING"]


def test_policy_without_frozen_precedence_is_pending() -> None:
    policy = {**POLICY, "precedence": None}
    result = score(rubric([criterion("a", "100")], policy), {"a": 4})
    assert result.recommendation == "pending"
    assert result.reasons == ["POLICY_PRECEDENCE_MISSING"]


@pytest.mark.parametrize("value", [0, 6, -1, 2.0, 3.5, True, False, "3", float("nan")])
def test_invalid_levels_are_rejected(value: object) -> None:
    with pytest.raises(ScoringError, match="^LEVEL_INVALID:a$"):
        score(HALVES, {"a": value, "b": 3})


def test_missing_and_extra_ratings_are_rejected() -> None:
    with pytest.raises(ScoringError, match="RATINGS_MISMATCH"):
        score(HALVES, {"a": 3})
    with pytest.raises(ScoringError, match="RATINGS_MISMATCH"):
        score(HALVES, {"a": 3, "b": 3, "c": 3})


def test_exact_total_text_is_decimal_or_fraction() -> None:
    assert score(EIGHTHS, {"a": 3, "b": 4}).exact_total_text == "3.125"
    one_third = rubric([criterion("a", "1"), criterion("b", "1"), criterion("c", "1")])
    assert score(one_third, {"a": 1, "b": 1, "c": 2}).exact_total_text == "4/3"


def reference(weights: list[Fraction], levels: list[int]) -> tuple[Fraction, Decimal]:
    total = sum((w * level for w, level in zip(weights, levels, strict=True)), Fraction(0))
    exact = total / sum(weights, Fraction(0))
    # Integer half-up, independent of any Decimal context precision (totals are positive).
    hundredths = (exact.numerator * 200 + exact.denominator) // (2 * exact.denominator)
    return exact, Decimal(hundredths).scaleb(-2)


def test_one_thousand_random_rating_sets_match_independent_fraction_arithmetic() -> None:
    generator = random.Random(20261119)  # noqa: S311 - reproducible test data, not security
    for _ in range(1000):
        count = generator.randint(1, 6)
        cents = [generator.randint(1, 4000) for _ in range(count)]
        weights = [Fraction(c, 100) for c in cents]
        definition = rubric(
            [criterion(f"k{i}", str(Decimal(c) / 100)) for i, c in enumerate(cents)]
        )
        levels = [generator.randint(1, 5) for _ in range(count)]
        result = score(definition, {f"k{i}": level for i, level in enumerate(levels)})
        exact, rounded = reference(weights, levels)
        assert result.exact_total == exact
        assert result.total == rounded


def test_weights_longer_than_decimal_precision_stay_exact() -> None:
    # 28 digits is the default Decimal precision; rubric weights may carry far more.
    third = "33." + "3" * 40
    last = "33." + "3" * 39 + "4"
    definition = rubric([criterion("a", third), criterion("b", third), criterion("c", last)])
    result = score(definition, {"a": 1, "b": 2, "c": 4})
    exact = (Fraction(third) * 3 + Fraction(last) * 4) / 100
    assert result.exact_total == exact
    assert result.exact_total_text is not None
    assert Fraction(result.exact_total_text) == exact
    assert result.total == Decimal("2.33")


def test_long_weights_round_half_up_exactly_once() -> None:
    # Exactly 2.125 must round up; a value a hair below it must round down.
    tie = rubric([criterion("a", "87.5"), criterion("b", "12.5")])
    assert score(tie, {"a": 2, "b": 3}).total == Decimal("2.13")
    below = "12.4" + "9" * 30
    above = "87.5" + "0" * 29 + "1"
    assert Fraction(below) + Fraction(above) == 100
    near = rubric([criterion("a", above), criterion("b", below)])
    result = score(near, {"a": 2, "b": 3})
    assert result.exact_total == 2 + Fraction(below) / 100
    assert result.total == Decimal("2.12")


# --- Known criteria (the partial AI estimate's arithmetic) ---------------------------------

QUARTERS = rubric(
    [
        criterion("a", "30", {"kind": "minimum_level", "level": 3}),
        criterion("b", "25"),
        criterion("c", "25", {"kind": "evidence_present"}),
        criterion("d", "20"),
    ]
)


def test_known_criteria_leave_unknown_out_of_both_sums() -> None:
    known = known_criteria(QUARTERS, {"a": None, "b": 5, "c": 4, "d": 1})
    # (25×5 + 25×4 + 20×1) / 70, not the 245/100 a 0 for "a" would give.
    assert known.exact_mean == Fraction(245, 70) == Fraction(7, 2)
    assert known.exact_mean_text == "3.5" and known.mean == Decimal("3.50")
    assert known.weighted == ("a", "b", "c", "d")
    assert (known.known, known.unknown) == (("b", "c", "d"), ("a",))
    assert (known.known_weight, known.total_weight) == (Fraction(70), Fraction(100))
    assert known.share == Fraction(7, 10) and known.share_text == "0.7"
    assert known.mandatory_unknown == ("a",)
    assert known.mandatory_below == ()


def test_known_criteria_skip_zero_weights() -> None:
    definition = rubric([criterion("a", "100"), criterion("b", "0"), criterion("c", "50")])
    known = known_criteria(definition, {"a": 2, "b": 5, "c": None})
    assert known.weighted == ("a", "c")
    assert (known.known, known.unknown) == (("a",), ("c",))
    assert known.exact_mean == 2 and known.share == Fraction(2, 3)
    assert known.share_text == "2/3"


def test_nothing_known_has_no_mean() -> None:
    known = known_criteria(HALVES, {"a": None, "b": None})
    assert known.exact_mean is None and known.mean is None and known.exact_mean_text is None
    assert known.known == () and known.share == 0


def test_known_criteria_refuse_what_score_refuses() -> None:
    with pytest.raises(ScoringError, match="RATINGS_MISMATCH"):
        known_criteria(HALVES, {"a": 3})
    with pytest.raises(ScoringError, match="RATINGS_MISMATCH"):
        known_criteria(HALVES, {"a": 3, "b": 3, "c": 3})
    for value in (True, 6, 0, 2.0):
        with pytest.raises(ScoringError, match="^LEVEL_INVALID:a$"):
            known_criteria(HALVES, {"a": value, "b": None})
    zero = rubric([criterion("a", "0"), criterion("b", "0")])
    with pytest.raises(ScoringError, match="^WEIGHT_TOTAL_ZERO$"):
        known_criteria(zero, {"a": 3, "b": None})
    with pytest.raises(ScoringError, match="^WEIGHT_TOTAL_ZERO$"):
        score(zero, {"a": 3, "b": 3})
    unsupported = HALVES.model_construct(**{**dict(HALVES), "calculation": "other"})
    with pytest.raises(ScoringError, match="^CALCULATION_UNSUPPORTED$"):
        known_criteria(unsupported, {"a": 3, "b": 3})
    twice = HALVES.model_construct(**{**dict(HALVES), "criteria": [*HALVES.criteria] * 2})
    with pytest.raises(ScoringError, match="^CRITERIA_INVALID$"):
        known_criteria(twice, {"a": 3, "b": 3})


def test_mandatory_unknown_counts_zero_weights_too() -> None:
    definition = rubric(
        [criterion("a", "100"), criterion("b", "0", {"kind": "minimum_level", "level": 2})]
    )
    known = known_criteria(definition, {"a": 4, "b": None})
    assert known.mandatory_unknown == ("b",)
    assert known.unknown == () and known.exact_mean == 4


def test_mandatory_below_reads_minimum_levels_only() -> None:
    known = known_criteria(QUARTERS, {"a": 2, "b": 5, "c": 1, "d": None})
    # "c" has an evidence_present rule: the board cannot judge evidence, so it is no note.
    assert known.mandatory_below == (("a", 2, 3),)
    assert known.mandatory_unknown == ()
    assert known_criteria(QUARTERS, {"a": 3, "b": 5, "c": 1, "d": None}).mandatory_below == ()


def test_score_is_unchanged_by_the_shared_checks() -> None:
    """score() after `_checked_levels` was split out, against totals worked out by hand on the
    rubrics above (the parametrized cases keep their own expectations too)."""
    cases: list[tuple[RubricDefinition, dict[str, int | None], str | None, str]] = [
        (HALVES, {"a": 3, "b": 4}, "3.5", "xem_xet"),
        (EIGHTHS, {"a": 3, "b": 4}, "3.125", "xem_xet"),
        (THIRDS, {"a": 4, "b": 3, "c": 4}, "3.6667", "xem_xet"),
        (HALVES, {"a": 5, "b": None}, None, "pending"),
        # A minimum level failed (and no cited evidence for "c"): the policy's mandatory_fail.
        (QUARTERS, {"a": 2, "b": 5, "c": 5, "d": 5}, "4.1", "loai"),
    ]
    for definition, ratings, exact, recommendation in cases:
        result = score(definition, ratings)
        assert result.exact_total == (None if exact is None else Fraction(exact))
        assert result.recommendation == recommendation
        known = known_criteria(definition, ratings)
        if not known.unknown:
            # With nothing Unknown the mean on the known criteria is the exact total.
            assert known.exact_mean == result.exact_total


def test_rating_input_enforces_evidence_per_criterion_max() -> None:
    accepted = RatingInput.model_validate(
        {
            "criterion_key": "practice",
            "level": 4,
            "evidence_confirmed": True,
            "evidence": [str(uuid4()) for _ in range(EVIDENCE_PER_CRITERION_MAX)],
        }
    )
    assert len(accepted.evidence) == EVIDENCE_PER_CRITERION_MAX

    with pytest.raises(ValidationError) as exc_info:
        RatingInput.model_validate(
            {
                "criterion_key": "practice",
                "level": 4,
                "evidence_confirmed": True,
                "evidence": [str(uuid4()) for _ in range(EVIDENCE_PER_CRITERION_MAX + 1)],
            }
        )
    assert any(
        err["type"] == "too_long" and err["loc"] == ("evidence",) for err in exc_info.value.errors()
    )


def test_write_assessment_422_explains_evidence_limit() -> None:
    root = Path(__file__).resolve().parents[2]
    config = load_settings(root / "infra/config/test.json", Profile.TEST, Component.API)
    cited = [str(uuid4()) for _ in range(EVIDENCE_PER_CRITERION_MAX + 1)]
    expected_message = (
        f"Mỗi tiêu chí chỉ chọn tối đa {EVIDENCE_PER_CRITERION_MAX} dữ kiện làm căn cứ."
    )
    with TestClient(create_app(config)) as client:
        response = client.post(
            f"/staff/v1/applications/{uuid4()}/assessments",
            headers={
                "Authorization": "Bearer synthetic-untrusted",
                "Idempotency-Key": str(uuid4()),
            },
            json={
                "expected_revision": 0,
                "ratings": [
                    {
                        "criterion_key": "practice",
                        "level": 3,
                        "evidence_confirmed": True,
                        "evidence": cited,
                    }
                ],
            },
        )
        assert response.status_code == 422
        body = response.json()
        assert body == {"code": "ASSESSMENT_INPUT_INVALID", "message": expected_message}
        assert str(EVIDENCE_PER_CRITERION_MAX) in body["message"]
        assert all(review_id not in response.text for review_id in cited)

        # Unrelated validation errors on writeAssessment keep the generic safe message.
        other = client.post(
            f"/staff/v1/applications/{uuid4()}/assessments",
            headers={
                "Authorization": "Bearer synthetic-untrusted",
                "Idempotency-Key": str(uuid4()),
            },
            json={
                "expected_revision": 0,
                "ratings": [{"criterion_key": "practice", "level": 6}],
            },
        )
        assert other.status_code == 422
        assert other.json()["code"] == "INPUT_INVALID"
