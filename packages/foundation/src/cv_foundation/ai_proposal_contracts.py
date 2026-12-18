"""Local AI proposal contracts. A proposal is advice to staff; it never writes an assessment."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictInt, StrictStr, model_validator

from cv_foundation.rubric_contracts import Key, LevelNumber
from cv_foundation.settings import ClosedModel

AiJobState = Literal["queued", "running", "completed", "failed"]
# Where a running job is in its batch, as the local AI pipeline tells it: "quotes" while AI 1
# looks for verbatim quotes in its CV, "quotes_done" once that turn kept a quote and the job
# waits for AI 2, "levels" while AI 2 proposes its levels, "levels_done" once that turn ended
# and the job waits for the batch's outcomes to be recorded. Memory only, never stored.
AiJobStep = Literal["quotes", "quotes_done", "levels", "levels_done"]
# scored: AI 2 chose a level; no_quotes: no validated quote, AI 2 was not asked;
# low_confidence: AI 2 answered below the configured probability or margin; declared_only:
# AI 2 chose a level above DECLARED_LEVEL_CAP while every validated quote only lists the skill,
# so the proposal holds the cap instead (AI_CV_Intelligence_PRD_Chi_Tiet.md, 10.5).
AiReason = Literal["scored", "no_quotes", "low_confidence", "declared_only"]
# What the CV shows for a criterion (AI_CV_Intelligence_PRD_Chi_Tiet.md, 9.2). AI 1 says MATCH,
# PARTIAL or NOT_SHOWN; the worker sets UNKNOWN when that cannot be checked against the CV (a
# claimed passage that is not in it, or a status the validated quotes contradict). NOT_SHOWN
# means the CV does not show it, never that the candidate lacks it (9.3).
AiStatus = Literal["MATCH", "PARTIAL", "NOT_SHOWN", "UNKNOWN"]
# How a quote supports its criterion (8.2): DECLARED only names the skill (a skills line),
# CONTEXTUAL applies it in a role or project, SUPPORTED points to a product, repository,
# document or result the reader could look up. Nothing is verified outside the CV, so there is
# no EXTERNALLY_VERIFIED; SUPPORTED is AI 1's reading of the CV, not a proof.
AiEvidenceKind = Literal["DECLARED", "CONTEXTUAL", "SUPPORTED"]
# The highest level proposed for a criterion whose validated quotes are all DECLARED: a listed
# keyword, however often repeated, is weak evidence (8.2 level 1-2, 10.5, test case T03).
DECLARED_LEVEL_CAP = 2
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
    kind: AiEvidenceKind

    @model_validator(mode="after")
    def _span(self) -> AiQuote:
        if self.end - self.start != len(self.text):
            raise ValueError("AI_QUOTE_SPAN_INVALID")
        return self


class AiCriterionProposal(ClosedModel):
    """One criterion's explanation card (AI_CV_Intelligence_PRD_Chi_Tiet.md, 13.6): the
    evidence (quotes), the reason (explanation_vi) and what the criterion names that the CV
    does not show yet, such as time, role, scale or results (missing_vi, empty when the CV
    shows all of it)."""

    criterion_key: Key
    # None is "Chưa rõ"; staff still choose cited facts before a level counts.
    level: LevelNumber | None
    reason: AiReason
    status: AiStatus
    probabilities: dict[str, Probability] | None
    quotes: list[AiQuote]
    jd_keywords: list[StrictStr]
    explanation_vi: StrictStr
    missing_vi: StrictStr
    # Reviewed facts whose locator overlaps a validated quote on the same page.
    suggested_review_ids: list[UUID]

    @model_validator(mode="after")
    def _consistent(self) -> AiCriterionProposal:
        if (self.reason in ("scored", "declared_only")) != (self.level is not None):
            raise ValueError("AI_LEVEL_REASON_MISMATCH")
        if self.reason == "no_quotes":
            if self.quotes or self.probabilities is not None:
                raise ValueError("AI_NO_QUOTES_MISMATCH")
        elif not self.quotes or self.probabilities is None:
            raise ValueError("AI_SCORE_WITHOUT_QUOTES")
        elif set(self.probabilities) != set(LEVEL_KEYS):
            raise ValueError("AI_PROBABILITIES_INVALID")
        declared = bool(self.quotes) and all(q.kind == "DECLARED" for q in self.quotes)
        if (self.reason == "declared_only" and not declared) or (
            declared and self.level is not None and self.level > DECLARED_LEVEL_CAP
        ):
            raise ValueError("AI_DECLARED_LEVEL_INVALID")
        if (self.status == "NOT_SHOWN" and self.quotes) or (
            self.status in ("MATCH", "PARTIAL") and not self.quotes
        ):
            raise ValueError("AI_STATUS_QUOTES_MISMATCH")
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


# Where a proposal's source upload stands now. current: it is still the newest CV staff can
# open, the one a new job would read; replaced: a newer upload exists, so the quotes belong to
# the earlier version; unavailable: it can no longer be opened (removed, quarantined or erased).
AiSourceState = Literal["current", "replaced", "unavailable"]


class AiProposalSource(ClosedModel):
    """The CV upload AI 1 read, fixed when the job was queued. Quote offsets belong to it, so a
    citation opens this document (`PdfRecord.id`), never a newer upload."""

    document_id: UUID
    version_number: StrictInt = Field(ge=1)
    state: AiSourceState


class AiProposal(AiProposalDraft):
    id: UUID
    job_id: UUID
    application_id: UUID
    rubric_definition_id: UUID
    runtime_tag: StrictStr
    manifest_digest: StrictStr
    source: AiProposalSource
    created_at: datetime


class AiAssessmentLatest(ClosedModel):
    """The newest job and the newest proposal of an application on the rubric it is pinned
    to. While a new job runs, the proposal may still be the one an earlier job stored; compare
    `proposal.job_id`.

    `busy` is a queued or running job on another rubric (a screening run rescoring the
    application on a newer one): no other job can start until it ends, and its result is an
    estimate on that run's board, never a proposal here."""

    job: AiJob | None
    proposal: AiProposal | None
    busy: AiJob | None = None


# unavailable: AI is off, not qualified or its files are missing (ai_reason says why);
# running: a job is queued or running (also one a screening run queued on another rubric);
# failed: the newest job failed (ai_reason is its code).
AiState = Literal["unavailable", "idle", "running", "failed"]


class AiError(ClosedModel):
    """An AI request refusal. `reason` is set for AI_UNAVAILABLE: the readiness code."""

    code: str
    message: str
    field: str | None = None
    reason: str | None = None
