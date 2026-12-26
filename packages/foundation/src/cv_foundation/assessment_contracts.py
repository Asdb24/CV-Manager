"""Staff assessment contracts. Totals and recommendations are server-computed only."""

from __future__ import annotations

import unicodedata
from collections.abc import Sequence
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StrictBool, StrictInt, model_validator

from cv_foundation.ai_proposal_contracts import AiJob, AiProposal, AiState
from cv_foundation.rubric_contracts import (
    EvidencePresent,
    Key,
    LevelAnchor,
    LevelNumber,
    MandatoryState,
    MinimumLevel,
    Outcome,
    text_identity,
)
from cv_foundation.settings import ClosedModel

RatingSource = Literal["staff", "ai_confirmed", "ai_overridden"]


# Extraction kinds that describe work actually done, as opposed to a listed skill or degree.
EXPERIENCE_KINDS = ("quantity", "work_period", "job_text")
# Maximum reviewed CV facts a single criterion rating may cite.
EVIDENCE_PER_CRITERION_MAX = 20
EvidenceIds = Annotated[list[UUID], Field(max_length=EVIDENCE_PER_CRITERION_MAX)]


def _nfc_text(value: str) -> str:
    return unicodedata.normalize("NFC", value)


NfcText = Annotated[str, AfterValidator(_nfc_text)]


class EvidencePolicy(ClosedModel):
    """How far cited facts can carry a level; values come from configuration."""

    skill_only_max_level: int
    levels_by_citations: list[int]
    experience_kinds: list[str]


def level_cap(cited: Sequence[EvidenceFact], policy: EvidencePolicy) -> int:
    """Highest level the cited facts support. With no citation (the staff attestation for a
    CV without reviewable facts) nothing caps the level beyond the 1-5 scale."""
    if not cited:
        return 5
    levels = policy.levels_by_citations
    # The same line in two uploads of a CV, or twice in one, is one piece of evidence.
    distinct = {fact.statement() for fact in cited}
    cap = levels[min(len(distinct), len(levels)) - 1]
    if not any(fact.kind in policy.experience_kinds for fact in cited):
        cap = min(cap, policy.skill_only_max_level)
    return cap


class RatingInput(ClosedModel):
    criterion_key: Key
    # None is "Chưa rõ" (Unknown); it is never treated as 0.
    level: LevelNumber | None
    # Staff attest that the CV contains evidence for this rating.
    evidence_confirmed: StrictBool = False
    # Reviewed CV facts (fact review ids) the rating rests on. When the candidate has any
    # usable reviewed fact, a 1-5 level must cite at least one.
    evidence: EvidenceIds = Field(default_factory=list)
    # Why the rater left the AI level. Required exactly when a proposal is given and this
    # level differs from it; the database derives the rating's source and enforces this.
    override_reason: NfcText | None = None

    @model_validator(mode="after")
    def _cited_means_confirmed(self) -> RatingInput:
        if self.evidence and not self.evidence_confirmed:
            raise ValueError("EVIDENCE_REQUIRES_CONFIRMATION")
        if len(set(self.evidence)) != len(self.evidence):
            raise ValueError("EVIDENCE_DUPLICATE")
        return self


class AssessmentWrite(ClosedModel):
    # 0 creates the first assessment; otherwise the revision being replaced.
    expected_revision: Annotated[StrictInt, Field(ge=0, le=2**31 - 2)]
    ratings: Annotated[list[RatingInput], Field(min_length=1, max_length=64)]
    # Required when expected_revision > 0; its length limit comes from configuration.
    reason: NfcText | None = None
    # The AI proposal the rater scored against, if any; it decides each rating's source.
    ai_proposal_id: UUID | None = None


class EvidenceFact(ClosedModel):
    """A reviewed CV fact as cited: the staff decision, the original quote and its page."""

    review_id: UUID
    document_id: UUID
    item: int
    decision: Literal["confirmed", "corrected"]
    # The corrected value when staff corrected the extraction.
    value: str | None
    # From the extraction; null only if that extraction is no longer stored.
    kind: str | None
    # The normalized skill name, so two skills quoted from one line stay distinct.
    alias: str | None
    quote: str | None
    page: int | None

    def statement(self) -> tuple[str | None, str | None, str]:
        """What the fact says, whichever upload or line it was read from. One whose text is no
        longer stored cannot be compared and stands for itself."""
        text = self.value if self.value is not None else self.quote
        return self.kind, self.alias, str(self.review_id) if text is None else text_identity(text)


class RatingRecord(ClosedModel):
    criterion_key: str
    level: int | None
    source: RatingSource
    evidence_confirmed: bool
    evidence: list[EvidenceFact]
    # Set exactly when source is ai_overridden.
    override_reason: str | None


class AssessmentRecord(ClosedModel):
    id: UUID
    application_id: UUID
    revision: int
    previous_id: UUID | None
    rubric_definition_id: UUID
    # Exact decimal, or numerator/denominator when the average does not terminate.
    exact_total: str | None
    # Rounded half-up once to two decimals; null when a weighted rating is Unknown.
    total: str | None
    recommendation: Outcome
    mandatory: dict[str, MandatoryState]
    reasons: list[str]
    actor_id: UUID
    # Null only if the account no longer exists; history keeps the id either way.
    actor_login_name: str | None
    reason: str | None
    created_at: datetime
    # The AI proposal this revision was scored against; null for a staff-only revision.
    ai_proposal_id: UUID | None
    ratings: list[RatingRecord]


class AssessmentResult(ClosedModel):
    assessment: AssessmentRecord
    replayed: bool


class CriterionView(ClosedModel):
    key: str
    title: str
    description: str
    weight: str
    levels: list[LevelAnchor]
    mandatory: Annotated[MinimumLevel | EvidencePresent, Field(discriminator="kind")] | None


class AssessmentContext(ClosedModel):
    application_id: UUID
    # An archived application keeps its history but takes no new assessment.
    archived: bool
    # Null with a reason code when the application has no approved pinned rubric.
    rubric_id: UUID | None
    rubric_version: int | None
    unavailable_reason: Literal["RUBRIC_NOT_PINNED", "RUBRIC_NOT_APPROVED"] | None
    criteria: list[CriterionView]
    current_revision: int
    history: list[AssessmentRecord]
    # Reviewed facts of this candidate that a rating may cite.
    facts: list[EvidenceFact]
    # Reviewable facts in the candidate's extracted CVs, those removed or invalidated since
    # left out. Above 0, a level must cite a reviewed fact; only at 0 (nothing extracted) does
    # the staff attestation apply.
    reviewable_facts: int
    # The level ceiling each set of cited facts allows; the server enforces the same rule.
    evidence_policy: EvidencePolicy
    reason_characters: int
    ai: AiState
    # The readiness code when unavailable, the job's error code when failed, else null.
    ai_reason: str | None
    # The newest AI job and proposal; a proposal is advice and never an assessment.
    job: AiJob | None
    proposal: AiProposal | None
