"""Strict scoring: few or skill-only citations cannot carry a high level."""

import pytest
from cv_foundation.assessment_contracts import EXPERIENCE_KINDS, EvidencePolicy, level_cap

POLICY = EvidencePolicy(
    skill_only_max_level=2,
    levels_by_citations=[3, 4, 5],
    experience_kinds=list(EXPERIENCE_KINDS),
)


@pytest.mark.parametrize(
    ("kinds", "cap"),
    [
        # The staff attestation for a CV without reviewable facts is not capped.
        ([], 5),
        # A skill or degree line alone never proves experience.
        (["skill"], 2),
        (["skill", "education", "skill"], 2),
        ([None], 2),
        # Experience facts raise the ceiling with each citation, up to the scale.
        (["quantity"], 3),
        (["skill", "work_period"], 4),
        (["job_text", "quantity", "skill"], 5),
        (["quantity"] * 7, 5),
    ],
)
def test_level_cap(kinds: list[str | None], cap: int) -> None:
    assert level_cap(kinds, POLICY) == cap


def test_configuration_rejects_decreasing_levels() -> None:
    import json
    from pathlib import Path

    from cv_foundation.settings import Settings
    from pydantic import ValidationError

    raw = json.loads(Path("infra/config/test.json").read_bytes())
    raw["resources"]["assessment_levels_by_citations"] = [4, 3]
    with pytest.raises(ValidationError, match="ASSESSMENT_EVIDENCE_LEVELS_INVALID"):
        Settings.model_validate(raw)
