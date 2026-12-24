"""Strict scoring: few or skill-only citations cannot carry a high level."""

import unicodedata
from uuid import uuid4

import pytest
from cv_foundation.assessment_contracts import (
    EXPERIENCE_KINDS,
    EvidenceFact,
    EvidencePolicy,
    level_cap,
)

POLICY = EvidencePolicy(
    skill_only_max_level=2,
    levels_by_citations=[3, 4, 5],
    experience_kinds=list(EXPERIENCE_KINDS),
)


def fact(
    kind: str | None, quote: str | None, *, value: str | None = None, alias: str | None = None
) -> EvidenceFact:
    return EvidenceFact(
        review_id=uuid4(),
        document_id=uuid4(),
        item=1,
        decision="confirmed" if value is None else "corrected",
        value=value,
        kind=kind,
        alias=alias,
        quote=quote,
        page=1,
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
    cited = [fact(kind, f"line {index}") for index, kind in enumerate(kinds)]
    assert level_cap(cited, POLICY) == cap


def test_the_same_line_of_two_uploads_is_one_piece_of_evidence() -> None:
    line = "Kế toán  kho tại Công ty Minh An"
    again = unicodedata.normalize("NFD", "kế toán kho tại Công ty Minh An ")
    twice = [fact("work_period", line), fact("work_period", again)]
    assert level_cap(twice, POLICY) == 3
    # Two skills read from one line, and a line read as a skill too, are different facts.
    assert level_cap([*twice, fact("skill", line)], POLICY) == 4
    assert (
        level_cap([twice[0], fact("skill", line), fact("skill", line, alias="excel")], POLICY) == 5
    )
    # A corrected value is what the fact says now.
    assert level_cap([twice[0], fact("work_period", line, value="3 năm")], POLICY) == 4
    # Extractions no longer stored cannot be compared: each stands for itself.
    assert level_cap([fact("job_text", None), fact("job_text", None)], POLICY) == 4


def test_configuration_rejects_decreasing_levels() -> None:
    import json
    from pathlib import Path

    from cv_foundation.settings import Settings
    from pydantic import ValidationError

    raw = json.loads(Path("infra/config/test.json").read_bytes())
    raw["resources"]["assessment_levels_by_citations"] = [4, 3]
    with pytest.raises(ValidationError, match="ASSESSMENT_EVIDENCE_LEVELS_INVALID"):
        Settings.model_validate(raw)
