"""The rubric assistant's HTTP contracts: ask the local AI for a draft rubric, read the draft.

A draft is advice. The API never stores it; staff put it into the rubric form, edit it and save
or approve it through the rubric routes like any rubric they wrote themselves.
"""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import Field, StrictInt, StrictStr

from cv_foundation.rubric_contracts import RubricDefinition, RubricQuality
from cv_foundation.settings import ClosedModel

# Hard ceilings of the contract; the configured limits (rubric_assistant) are smaller.
REQUIREMENT_CEILING = 4000
SOURCE_CEILING = 64


class RubricDraftRequest(ClosedModel):
    """One turn of the conversation. `previous_draft_id` continues a conversation: the new
    requirement is applied to that draft, which must be this user's, for this position, and
    still in memory."""

    jd_id: UUID
    requirement: StrictStr = Field(min_length=1, max_length=REQUIREMENT_CEILING)
    # Chosen by staff; every criterion of the draft cites them.
    source_ids: list[UUID] = Field(max_length=SOURCE_CEILING)
    previous_draft_id: UUID | None = None


class RubricDraftAccepted(ClosedModel):
    draft_id: UUID


class RubricDraftResult(ClosedModel):
    prompt_version: StrictStr
    # 1 for the first requirement of a conversation.
    turn: StrictInt
    # Normalised: keys from the titles, weights summing to 100, staff's sources, the current
    # rubric's policy and declared engine. Not saved anywhere.
    definition: RubricDefinition
    # rubric_contracts.quality of `definition` with no warning acknowledged: errors block
    # approval until staff fix them, warnings (SEMANTIC_REVIEW) are for staff to review.
    quality: RubricQuality
    notes_vi: StrictStr


RubricDraftPhase = Literal["queued", "running", "completed", "failed", "expired"]


class RubricDraftState(ClosedModel):
    state: RubricDraftPhase
    # Requests the local AI runs before this one (a running batch of CV assessments counts).
    queue_ahead: StrictInt
    result: RubricDraftResult | None
    error_code: StrictStr | None
    message: StrictStr | None


class RubricAssistError(ClosedModel):
    """A refused request. `reason` is set for RUBRIC_ASSIST_UNAVAILABLE: why the assistant
    cannot run now (a readiness code)."""

    code: StrictStr
    message: StrictStr
    reason: StrictStr | None = None
