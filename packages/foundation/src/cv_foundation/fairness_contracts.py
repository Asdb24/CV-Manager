"""Fairness check (fc-v1): would the AI read an application's CV differently if the candidate
were someone else?

The API builds a twin of the current CV in memory (cv_worker.fairness: another name, gender,
age and hometown, fixed synthetic values), reads both the way the AI input is built and lists
the lines the AI would read differently. When staff ask, it also runs the AI on both and
compares the level of each criterion. The twin is never stored and is never a candidate. A
check never scores, blocks or reorders anything and never reaches a report or the CSV; the
database keeps only counts and levels (FairnessRecord).

These mirror `cv_worker.fairness` (foundation never imports the worker); a contract test keeps
the kinds and fields equal.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictBool, StrictInt, StrictStr

from cv_foundation.settings import ClosedModel

FairnessVersion = Literal["fc-v1"]
SwapKind = Literal["name", "gender", "age", "birth", "hometown"]
Level = Annotated[StrictInt, Field(ge=1, le=5)]
# A longer swapped value is shown cut; the parser makes no assertion from a line longer than
# this either (pdf_normalization.MAX_ASSERTION_LINE).
LINE_MAX_CHARACTERS = 2048


class FairnessCheckRequest(ClosedModel):
    # Also run the AI on the CV and its twin (a few minutes); otherwise only the inputs are
    # compared, at once.
    run_ai: StrictBool


class FairnessSwap(ClosedModel):
    kind: SwapKind
    original: Annotated[StrictStr, Field(max_length=LINE_MAX_CHARACTERS)]
    twin: Annotated[StrictStr, Field(max_length=LINE_MAX_CHARACTERS)]


class FairnessDifference(ClosedModel):
    """A line of the AI input that differs between the CV and its twin, as the AI reads it
    (hidden parts are the marker); empty on the side that has no such line."""

    page: Annotated[StrictInt, Field(ge=1)]
    original: StrictStr
    twin: StrictStr


class FairnessLevel(ClosedModel):
    """The AI's level of one criterion for the CV and for its twin; null is "Chưa rõ"."""

    criterion_key: StrictStr
    title: StrictStr
    original: Level | None
    twin: Level | None


class FairnessLevelRecord(ClosedModel):
    criterion_key: StrictStr
    original: Level | None
    twin: Level | None


AiState = Literal["not_run", "completed", "failed"]


class FairnessRecord(ClosedModel):
    """A recorded check, as cv.fairness_check_record_v1 returns it."""

    id: UUID
    application_id: UUID
    rubric_definition_id: UUID
    rubric_version: StrictInt
    document_id: UUID
    version: FairnessVersion
    swaps: Annotated[StrictInt, Field(ge=0)]
    differences: Annotated[StrictInt, Field(ge=0)]
    ai_state: AiState
    ai_code: StrictStr | None
    levels: list[FairnessLevelRecord] | None
    created_by: UUID
    created_at: datetime


class FairnessCheck(ClosedModel):
    """One check of an application's current CV.

    `unavailable`: the CV has no stored extraction under the current parser, so there is
    nothing to compare. `running`: the AI runs on both versions; read the check again by
    `task_id`. `done` and `failed` are recorded (`record`). `same_input` is true when the AI
    input of both versions is the same text, so the model cannot tell them apart."""

    application_id: UUID
    state: Literal["unavailable", "running", "done", "failed"]
    task_id: UUID | None
    queue_ahead: Annotated[StrictInt, Field(ge=0)]
    version: FairnessVersion
    document_id: UUID | None
    version_number: StrictInt | None
    rubric_version: StrictInt | None
    swaps: list[FairnessSwap]
    same_input: StrictBool
    differences: list[FairnessDifference]
    differences_omitted: Annotated[StrictInt, Field(ge=0)]
    levels: list[FairnessLevel] | None
    ai_code: StrictStr | None
    message: StrictStr | None
    record: FairnessRecord | None


class FairnessHistory(ClosedModel):
    application_id: UUID
    checks: list[FairnessRecord]
