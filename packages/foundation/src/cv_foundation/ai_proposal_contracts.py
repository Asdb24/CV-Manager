"""Local AI proposal contracts. A proposal is advice to staff; it never writes an assessment."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictInt, StrictStr, model_validator

from cv_foundation.rubric_contracts import Key, LevelNumber
from cv_foundation.settings import ClosedModel

AiJobState = Literal["queued", "running", "completed", "failed"]
# scored: AI 2 chose a level; no_quotes: no validated quote, AI 2 was not asked;
# low_confidence: AI 2 answered below the configured probability or margin.
AiReason = Literal["scored", "no_quotes", "low_confidence"]
LEVEL_KEYS = ("1", "2", "3", "4", "5")
Probability = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class AiJob(ClosedModel):
    id: UUID
    application_id: UUID
    state: AiJobState
    error_code: str | None
    created_at: datetime
    finished_at: datetime | None


class AiQuote(ClosedModel):
    """A verbatim CV passage; offsets are in the page text after contact/private redaction."""

    page: StrictInt = Field(ge=1)
    start: StrictInt = Field(ge=0)
    end: StrictInt
    text: StrictStr = Field(min_length=1)

    @model_validator(mode="after")
    def _span(self) -> AiQuote:
        if self.end - self.start != len(self.text):
            raise ValueError("AI_QUOTE_SPAN_INVALID")
        return self


class AiCriterionProposal(ClosedModel):
    criterion_key: Key
    # None is "Chưa rõ"; staff still choose cited facts before a level counts.
    level: LevelNumber | None
    reason: AiReason
    probabilities: dict[str, Probability] | None
    quotes: list[AiQuote]
    jd_keywords: list[StrictStr]
    explanation_vi: StrictStr
    # Reviewed facts whose locator overlaps a validated quote on the same page.
    suggested_review_ids: list[UUID]

    @model_validator(mode="after")
    def _consistent(self) -> AiCriterionProposal:
        if (self.reason == "scored") != (self.level is not None):
            raise ValueError("AI_LEVEL_REASON_MISMATCH")
        if self.reason == "no_quotes":
            if self.quotes or self.probabilities is not None:
                raise ValueError("AI_NO_QUOTES_MISMATCH")
        elif not self.quotes or self.probabilities is None:
            raise ValueError("AI_SCORE_WITHOUT_QUOTES")
        elif set(self.probabilities) != set(LEVEL_KEYS):
            raise ValueError("AI_PROBABILITIES_INVALID")
        if len(set(self.suggested_review_ids)) != len(self.suggested_review_ids):
            raise ValueError("AI_SUGGESTION_DUPLICATE")
        return self


class AiProposalDraft(ClosedModel):
    """What one evaluation produced, before the database assigns ids."""

    criteria: list[AiCriterionProposal] = Field(min_length=1)
    summary_vi: StrictStr
    verify_items_vi: list[StrictStr]
    interview_questions_vi: list[StrictStr]
    # AI 1 quotes that were not a verbatim passage of the redacted CV.
    rejected_quotes: StrictInt = Field(ge=0)

    @model_validator(mode="after")
    def _unique_criteria(self) -> AiProposalDraft:
        keys = [criterion.criterion_key for criterion in self.criteria]
        if len(set(keys)) != len(keys):
            raise ValueError("AI_CRITERION_DUPLICATE")
        return self


class AiProposal(AiProposalDraft):
    id: UUID
    job_id: UUID
    application_id: UUID
    rubric_definition_id: UUID
    runtime_tag: StrictStr
    manifest_digest: StrictStr
    created_at: datetime


class AiAssessmentLatest(ClosedModel):
    """The newest job and the newest proposal of an application. While a new job runs, the
    proposal may still be the one an earlier job stored; compare `proposal.job_id`."""

    job: AiJob | None
    proposal: AiProposal | None


# unavailable: AI is off, not qualified or its files are missing (ai_reason says why);
# running: a job is queued or running; failed: the newest job failed (ai_reason is its code).
AiState = Literal["unavailable", "idle", "running", "failed"]


class AiError(ClosedModel):
    """An AI request refusal. `reason` is set for AI_UNAVAILABLE: the readiness code."""

    code: str
    message: str
    field: str | None = None
    reason: str | None = None
