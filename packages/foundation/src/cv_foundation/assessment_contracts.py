"""Staff assessment contracts. Totals and recommendations are server-computed only."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictBool, StrictInt

from cv_foundation.rubric_contracts import (
    EvidencePresent,
    Key,
    LevelAnchor,
    LevelNumber,
    MinimumLevel,
)
from cv_foundation.settings import ClosedModel

Outcome = Literal["tot", "xem_xet", "loai", "pending"]
MandatoryState = Literal["pass", "fail", "unknown", "not_required"]
RatingSource = Literal["staff", "ai_confirmed", "ai_overridden"]


class RatingInput(ClosedModel):
    criterion_key: Key
    # None is "Chưa rõ" (Unknown); it is never treated as 0.
    level: LevelNumber | None
    # Staff attest that the CV contains evidence for this rating.
    evidence_confirmed: StrictBool = False


class AssessmentWrite(ClosedModel):
    # 0 creates the first assessment; otherwise the revision being replaced.
    expected_revision: Annotated[StrictInt, Field(ge=0, le=2**31 - 2)]
    ratings: Annotated[list[RatingInput], Field(min_length=1, max_length=64)]
    # Required when expected_revision > 0; its length limit comes from configuration.
    reason: str | None = None


class RatingRecord(ClosedModel):
    criterion_key: str
    level: int | None
    source: RatingSource
    evidence_confirmed: bool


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
    reason_characters: int
    ai: Literal["unavailable"]
