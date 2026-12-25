"""Private application and operational restoration contracts."""

import unicodedata
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BeforeValidator, Field, StrictStr

from cv_foundation.settings import ClosedModel

ApplicationStage = Literal["received", "evaluating", "interview", "hired", "not_continuing"]
Revision = Annotated[int, Field(strict=True, gt=0, le=2147483647)]


def query_integer(value: object) -> object:
    if isinstance(value, str) and value.isascii() and value.isdecimal():
        return value
    if type(value) is int:
        return value
    raise ValueError("APPLICATION_QUERY_INTEGER_REQUIRED")


QueryInteger = Annotated[int, BeforeValidator(query_integer), Field(gt=0, le=2147483647)]


class ApplicationRead(ClosedModel):
    """Closed query with no caller-selected authority."""


class ApplicationCreate(ClosedModel):
    candidate_id: UUID
    position_id: UUID


def _stage_reason(value: str) -> str:
    # Keep control characters intact so Applications._move refuses control-only input
    # before trimming whitespace; keep "" distinct from None so SQL preserves
    # STAGE_REASON_REQUIRED versus APPLICATION_INPUT_INVALID.
    if any(unicodedata.category(character) in {"Cc", "Cf", "Cs"} for character in value):
        return unicodedata.normalize("NFC", value)
    return unicodedata.normalize("NFC", value).strip()


StageReason = Annotated[StrictStr, AfterValidator(_stage_reason)]


class ApplicationMove(ClosedModel):
    expected_revision: Revision
    target_stage: ApplicationStage
    reason: StageReason | None = None


class ApplicationQuery(ApplicationRead):
    after: UUID | None = None
    candidate_id: UUID | None = None
    position_id: UUID | None = None
    stage: ApplicationStage | None = None
    limit: QueryInteger | None = None


class ApplicationHistoryQuery(ApplicationRead):
    after_revision: QueryInteger | None = None
    limit: QueryInteger | None = None


class ApplicationRecord(ClosedModel):
    id: UUID
    scope_id: UUID
    candidate_id: UUID
    company_id: UUID
    company_name: str
    position_id: UUID
    position_title: str
    jd_id: UUID | None
    jd_version: int | None
    rubric_definition_id: UUID | None
    rubric_version: int | None
    stage: ApplicationStage
    stage_label: str
    revision: int
    score: None


class ApplicationStageEvent(ClosedModel):
    id: UUID
    from_stage: ApplicationStage | None
    to_stage: ApplicationStage
    expected_revision: int | None
    revision: int
    actor_id: UUID
    actor_login_name: str
    reason: str | None
    created_at: datetime


class ApplicationResult(ClosedModel):
    application: ApplicationRecord
    event: ApplicationStageEvent
    replayed: bool


class ApplicationConstraints(ClosedModel):
    page_size: int
    max_page_size: int
    reason_characters: int


class ApplicationPage(ClosedModel):
    items: list[ApplicationRecord]
    next_after: UUID | None
    limit: int
    constraints: ApplicationConstraints


class ApplicationHistoryPage(ClosedModel):
    items: list[ApplicationStageEvent]
    next_after_revision: int | None
    limit: int


class ApplicationErrorRecord(ClosedModel):
    code: str
    message: str
    field: str | None = None


class RestoreSummary(ClosedModel):
    history_retained: Literal[True]
    restored_revision: int
    archived_related_kind: Literal["position", "application"]
    archived_related_ids: list[UUID]
    archived_related_has_more: bool
