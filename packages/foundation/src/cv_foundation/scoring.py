"""Exact rubric scoring for `ordinal-1-5-unknown-v1`. Pure: no I/O, no floats.

The server is the only place a total or recommendation is computed. Clients send
levels; they never send totals.

Rules (docs/intelligence/RUBRIC_DEFINITIONS.md, docs/process/AI_QUALIFICATION.md):

- Each criterion is rated 1–5 or Unknown (None).
- exact_total = Σ(weight × level) / Σ(weight) over criteria with weight > 0,
  computed with Fraction. Unknown on a positive weight makes the total None;
  a zero-weight criterion never changes the total.
- total = exact_total rounded half-up once to two decimals.
- Mandatory checks are separate from the total.
- Recommendation precedence: missing policy, then Unknown (weighted or
  mandatory), then mandatory failure, then the interval containing the
  unrounded exact total.

`known_criteria` describes what a set of ratings says on the criteria that are known. It is
not a total and not a recommendation: an Unknown ("Chưa rõ") criterion is left out of both the
numerator and the denominator, never counted as 0 or as any other level.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from fractions import Fraction
from typing import Literal

from cv_foundation.rubric_contracts import (
    CALCULATION,
    CriterionDefinition,
    PolicyInterval,
    RubricDefinition,
)

MandatoryState = Literal["pass", "fail", "unknown", "not_required"]
Outcome = Literal["tot", "xem_xet", "loai", "pending"]
PRECEDENCE = "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval"


class ScoringError(ValueError):
    """A stable code: the input cannot be scored under this definition."""


@dataclass(frozen=True)
class ScoreResult:
    exact_total: Fraction | None
    total: Decimal | None
    mandatory: dict[str, MandatoryState]
    recommendation: Outcome
    reasons: list[str] = field(default_factory=list)

    @property
    def exact_total_text(self) -> str | None:
        """Exact total as a decimal string when finite, else numerator/denominator."""
        if self.exact_total is None:
            return None
        return _exact_text(self.exact_total)


def _exact_text(value: Fraction) -> str:
    """Integer arithmetic only; Decimal division would round at its context precision."""
    rest, twos, fives = value.denominator, 0, 0
    while rest % 2 == 0:
        rest, twos = rest // 2, twos + 1
    while rest % 5 == 0:
        rest, fives = rest // 5, fives + 1
    if rest != 1:
        return f"{value.numerator}/{value.denominator}"
    places = max(twos, fives)
    digits = value.numerator * 10**places // value.denominator  # exact: the division is whole
    sign, digits = ("-", -digits) if digits < 0 else ("", digits)
    whole, fraction = divmod(digits, 10**places)
    return f"{sign}{whole}" + (f".{fraction:0{places}d}" if places else "")


def _half_up(value: Fraction) -> Decimal:
    """Round once, half away from zero, to two places, without an intermediate rounding."""
    hundredths = value * 100
    magnitude = (abs(hundredths) * 2 + 1) // 2
    return Decimal(-magnitude if hundredths < 0 else magnitude).scaleb(-2)


def _level(key: str, value: object) -> int | None:
    if value is None:
        return None
    # bool is an int subclass; reject it explicitly, and every non-int.
    if type(value) is not int or not 1 <= value <= 5:
        raise ScoringError(f"LEVEL_INVALID:{key}")
    return value


def _mandatory(criterion: CriterionDefinition, level: int | None, evidence: bool) -> MandatoryState:
    rule = criterion.mandatory
    if rule is None:
        return "not_required"
    if level is None:
        return "unknown"
    if rule.kind == "minimum_level":
        return "pass" if level >= rule.level else "fail"
    return "pass" if evidence else "fail"


def _contains(interval: PolicyInterval, value: Fraction) -> bool:
    lower, upper = Fraction(interval.lower), Fraction(interval.upper)
    above = value >= lower if interval.lower_closed else value > lower
    below = value <= upper if interval.upper_closed else value < upper
    return above and below


def _checked_levels(
    definition: RubricDefinition, ratings: Mapping[str, object]
) -> dict[str, int | None]:
    """The ratings by criterion key, after the checks every reading of them shares."""
    if definition.calculation != CALCULATION:
        raise ScoringError("CALCULATION_UNSUPPORTED")
    keys = [criterion.key for criterion in definition.criteria]
    if not keys or len(set(keys)) != len(keys):
        raise ScoringError("CRITERIA_INVALID")
    if set(ratings) != set(keys):
        missing = sorted(set(keys) - set(ratings))
        extra = sorted(set(ratings) - set(keys))
        raise ScoringError(
            "RATINGS_MISMATCH:" + ",".join([*(f"-{k}" for k in missing), *(f"+{k}" for k in extra)])
        )
    return {key: _level(key, ratings[key]) for key in keys}


def score(
    definition: RubricDefinition,
    ratings: Mapping[str, object],
    evidence: Mapping[str, bool] | None = None,
) -> ScoreResult:
    """Score one complete set of ratings.

    `ratings` must name every criterion exactly once (None means Unknown).
    `evidence[key]` says whether at least one cited CV fact supports the rating;
    it matters only for `evidence_present` mandatory rules.
    """
    levels = _checked_levels(definition, ratings)
    evidence = evidence or {}

    weighted_unknown: list[str] = []
    numerator = Fraction(0)
    denominator = Fraction(0)
    for criterion in definition.criteria:
        weight = Fraction(criterion.weight)
        if weight < 0:
            raise ScoringError(f"WEIGHT_INVALID:{criterion.key}")
        if weight == 0:
            continue
        level = levels[criterion.key]
        if level is None:
            weighted_unknown.append(criterion.key)
            continue
        numerator += weight * level
        denominator += weight
    if denominator == 0 and not weighted_unknown:
        raise ScoringError("WEIGHT_TOTAL_ZERO")

    exact_total = None if weighted_unknown else numerator / denominator
    total = None if exact_total is None else _half_up(exact_total)
    mandatory = {
        criterion.key: _mandatory(
            criterion, levels[criterion.key], bool(evidence.get(criterion.key, False))
        )
        for criterion in definition.criteria
    }

    policy = definition.policy
    reasons: list[str] = []
    recommendation: Outcome
    if policy is None or policy.precedence != PRECEDENCE:
        recommendation = "pending"
        reasons.append("POLICY_MISSING" if policy is None else "POLICY_PRECEDENCE_MISSING")
    elif weighted_unknown or "unknown" in mandatory.values():
        recommendation = "pending"
        reasons.extend(f"WEIGHTED_UNKNOWN:{key}" for key in weighted_unknown)
        reasons.extend(f"MANDATORY_UNKNOWN:{k}" for k, v in mandatory.items() if v == "unknown")
    elif "fail" in mandatory.values():
        recommendation = policy.mandatory_fail
        reasons.extend(f"MANDATORY_FAIL:{k}" for k, v in mandatory.items() if v == "fail")
    elif exact_total is None:  # Unreachable: no weighted Unknown means a total exists.
        raise ScoringError("TOTAL_MISSING")
    else:
        matches = [i for i in policy.intervals if _contains(i, exact_total)]
        if len(matches) != 1:
            # Approved policies cover [1,5] exactly once; anything else is not decidable.
            recommendation = "pending"
            reasons.append("POLICY_INTERVAL_AMBIGUOUS" if matches else "POLICY_INTERVAL_MISSING")
        else:
            recommendation = matches[0].recommendation
    return ScoreResult(exact_total, total, mandatory, recommendation, reasons)


@dataclass(frozen=True)
class KnownCriteria:
    """What a set of ratings says on its known criteria. Not a total, not a recommendation.

    `weighted` holds the criteria with a weight above 0, in rubric order; `known` and
    `unknown` split them. `exact_mean` is Σ(weight × level) / Σ(weight) over `known` only
    (None when nothing is known): an Unknown criterion is in neither sum. The mandatory notes
    change nothing above: `mandatory_unknown` lists every mandatory criterion rated Unknown,
    whatever its weight; `mandatory_below` lists (key, level, minimum) for each
    `minimum_level` rule a known level is under. `evidence_present` rules are not read here.
    """

    weighted: tuple[str, ...]
    known: tuple[str, ...]
    unknown: tuple[str, ...]
    known_weight: Fraction
    total_weight: Fraction
    exact_mean: Fraction | None
    mandatory_unknown: tuple[str, ...]
    mandatory_below: tuple[tuple[str, int, int], ...]

    @property
    def share(self) -> Fraction:
        """The known criteria's part of the total weight, from 0 to 1."""
        return self.known_weight / self.total_weight

    @property
    def share_text(self) -> str:
        return _exact_text(self.share)

    @property
    def exact_mean_text(self) -> str | None:
        return None if self.exact_mean is None else _exact_text(self.exact_mean)

    @property
    def mean(self) -> Decimal | None:
        """`exact_mean` rounded half-up once to two decimals."""
        return None if self.exact_mean is None else _half_up(self.exact_mean)


def known_criteria(definition: RubricDefinition, ratings: Mapping[str, object]) -> KnownCriteria:
    """Read `ratings` on the criteria they know. The checks and error codes are score()'s:
    every criterion named exactly once, levels 1–5 or None, weights not negative and not all
    zero (WEIGHT_TOTAL_ZERO)."""
    levels = _checked_levels(definition, ratings)
    weighted: list[str] = []
    known: list[str] = []
    unknown: list[str] = []
    known_weight = Fraction(0)
    total_weight = Fraction(0)
    numerator = Fraction(0)
    for criterion in definition.criteria:
        weight = Fraction(criterion.weight)
        if weight < 0:
            raise ScoringError(f"WEIGHT_INVALID:{criterion.key}")
        if weight == 0:
            continue
        weighted.append(criterion.key)
        total_weight += weight
        level = levels[criterion.key]
        if level is None:
            unknown.append(criterion.key)
            continue
        known.append(criterion.key)
        known_weight += weight
        numerator += weight * level
    if total_weight == 0:
        raise ScoringError("WEIGHT_TOTAL_ZERO")
    mandatory_unknown: list[str] = []
    mandatory_below: list[tuple[str, int, int]] = []
    for criterion in definition.criteria:
        rule = criterion.mandatory
        level = levels[criterion.key]
        if rule is None:
            continue
        if level is None:
            mandatory_unknown.append(criterion.key)
        elif rule.kind == "minimum_level" and level < rule.level:
            mandatory_below.append((criterion.key, level, rule.level))
    return KnownCriteria(
        weighted=tuple(weighted),
        known=tuple(known),
        unknown=tuple(unknown),
        known_weight=known_weight,
        total_weight=total_weight,
        exact_mean=numerator / known_weight if known_weight else None,
        mandatory_unknown=tuple(mandatory_unknown),
        mandatory_below=tuple(mandatory_below),
    )
