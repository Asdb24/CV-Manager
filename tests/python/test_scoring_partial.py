"""The mean on known criteria, checked on random rubrics and ratings.

An Unknown ("Chưa rõ") criterion is left out of both sums: the mean is the weighted mean of
the known levels alone, lies in [1, 5], and does not move whichever Unknown criteria there are.
"""

from __future__ import annotations

import random
from decimal import Decimal
from fractions import Fraction

from cv_foundation.scoring import known_criteria
from test_scoring_engine import criterion, rubric


def test_the_mean_is_taken_over_the_known_criteria_only() -> None:
    generator = random.Random(20261213)  # noqa: S311 - reproducible test data, not security
    for _ in range(1000):
        count = generator.randint(1, 6)
        cents = [generator.choice([0, generator.randint(1, 4000)]) for _ in range(count)]
        if not any(cents):
            cents[0] = 100
        definition = rubric(
            [criterion(f"k{i}", str(Decimal(c) / 100)) for i, c in enumerate(cents)]
        )
        levels: list[int | None] = [generator.choice([None, 1, 2, 3, 4, 5]) for _ in range(count)]
        ratings = {f"k{i}": level for i, level in enumerate(levels)}
        known = known_criteria(definition, ratings)

        weights = [Fraction(c, 100) for c in cents]
        pairs = [(w, lv) for w, lv in zip(weights, levels, strict=True) if w > 0 and lv]
        if not pairs:
            assert known.exact_mean is None and known.known == ()
            continue
        expected = sum((w * lv for w, lv in pairs), Fraction(0)) / sum(w for w, _ in pairs)
        assert known.exact_mean == expected
        assert 1 <= expected <= 5
        assert known.known_weight == sum(w for w, _ in pairs)
        assert known.total_weight == sum(weights)
        assert 0 < known.share <= 1

        # More Unknown criteria, of any weight, never move the mean: Unknown counts as no
        # level at all. They only lower the known share of the weight.
        extra = [generator.randint(1, 4000) for _ in range(generator.randint(1, 3))]
        wider = rubric(
            [
                *(criterion(f"k{i}", str(Decimal(c) / 100)) for i, c in enumerate(cents)),
                *(criterion(f"u{i}", str(Decimal(c) / 100)) for i, c in enumerate(extra)),
            ]
        )
        more = known_criteria(wider, {**ratings, **{f"u{i}": None for i in range(len(extra))}})
        assert more.exact_mean == expected
        assert more.known == known.known
        assert more.share < known.share
