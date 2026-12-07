"""Batch screening contracts: runs, items, the board and the intake preview.

The board shows two different things and never one shared number. `ConfirmedScore` is the
newest staff-confirmed assessment on the run's rubric. `AiEstimate` is derived on read from the
newest AI proposal's levels with `cv_foundation.scoring`: it is never stored, never a
recommendation, never in reports or the CSV, and it is null whenever a weighted criterion is
Unknown (Unknown is never 0).
"""

from __future__ import annotations

import unicodedata
from collections.abc import Mapping
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StrictInt, StrictStr

from cv_foundation.ai_proposal_contracts import AiJobState
from cv_foundation.application_contracts import ApplicationStage
from cv_foundation.integrity_contracts import IntegritySummary
from cv_foundation.report_contracts import Recommendation
from cv_foundation.rubric_contracts import Key, LevelNumber, RubricDefinition
from cv_foundation.scoring import ScoringError, score
from cv_foundation.settings import ClosedModel

TITLE_CHARACTERS = 120


def screening_title(value: str) -> str:
    """NFC, trimmed, one line of at most TITLE_CHARACTERS, no control or format characters."""
    text = unicodedata.normalize("NFC", value).strip()
    if not 1 <= len(text) <= TITLE_CHARACTERS or any(
        unicodedata.category(c) in {"Cc", "Cf", "Cs"} for c in text
    ):
        raise ValueError("SCREENING_TITLE_INVALID")
    return text


ScreeningTitle = Annotated[StrictStr, AfterValidator(screening_title)]


class ScreeningRunCreate(ClosedModel):
    position_id: UUID
    title: ScreeningTitle


class ScreeningRunQuery(ClosedModel):
    position_id: UUID


class ScreeningRunSource(ClosedModel):
    """The run a rescore run was copied from."""

    id: UUID
    title: str
    rubric_version: int


class ScreeningRun(ClosedModel):
    """A run holds no personal data: position, approved rubric, a staff title, its author."""

    id: UUID
    position_id: UUID
    position_title: str
    # The position's company, for the way back to the position page.
    company_id: UUID
    rubric_definition_id: UUID
    rubric_version: int
    title: str
    created_by: UUID
    created_at: datetime
    # A rescore run: the run on an older rubric it was copied from.
    source: ScreeningRunSource | None = None


class ScreeningRunResult(ClosedModel):
    run: ScreeningRun
    replayed: bool


class ScreeningRunList(ClosedModel):
    items: list[ScreeningRun]


class ScreeningRescore(ClosedModel):
    title: ScreeningTitle


class ScreeningRescoreResult(ClosedModel):
    """A run on the position's newer rubric with the source run's applications. `created` is
    false when the run had already been rescored on that rubric: that run is returned."""

    run: ScreeningRun
    created: bool
    replayed: bool
    # Applications the rescore run holds, and source items it does not (no longer visible).
    items: StrictInt
    skipped: StrictInt


class ScreeningItemAdd(ClosedModel):
    application_id: UUID


class ScreeningItem(ClosedModel):
    run_id: UUID
    application_id: UUID
    added_by: UUID
    added_at: datetime


class ScreeningItemResult(ClosedModel):
    item: ScreeningItem
    # False when the application was already in the run.
    added: bool
    replayed: bool


# --- Board -------------------------------------------------------------------------------

UploadState = Literal["none", "receiving", "held", "ready"]
# The CV a proposal read, against the newest one staff can open (cv.ai_proposal_source_v1).
ProposalSourceState = Literal["current", "replaced", "unavailable"]
ExtractionState = Literal["pending", "running", "complete", "partial", "unreadable", "failed"]


class ScreeningDocument(ClosedModel):
    """The newest CV upload staff can open, and its extraction; `receiving` while bytes are
    still arriving and nothing is viewable yet, `held` while a stored CV waits for or failed
    the security check."""

    upload: UploadState
    document_id: UUID | None
    version_number: int | None
    extraction: ExtractionState | None
    extraction_error: str | None


class ScreeningAiJob(ClosedModel):
    id: UUID
    state: AiJobState
    # AI_INTERRUPTED when the app closed while the job was queued or running.
    error_code: str | None
    created_at: datetime
    # The CV the job reads, fixed when it was queued.
    source_document_id: UUID | None
    started_at: datetime | None
    finished_at: datetime | None


class ScreeningProposalSource(ClosedModel):
    id: UUID
    job_id: UUID
    created_at: datetime
    source_state: ProposalSourceState
    levels: dict[Key, LevelNumber | None]


class ConfirmedSource(ClosedModel):
    revision: int
    total: str | None
    exact_total: str | None
    recommendation: Recommendation
    rubric_version: int
    assessed_at: datetime
    ai_assisted: bool


class BoardSourceRow(ClosedModel):
    application_id: UUID
    application_revision: int
    candidate_id: UUID
    candidate_name: str | None
    stage: ApplicationStage
    added_at: datetime
    rubric_definition_id: UUID | None
    rubric_version: int | None
    document: ScreeningDocument
    ai_job: ScreeningAiJob | None
    # For an application pinned to another rubric: its newest job on that rubric.
    pinned_job: ScreeningAiJob | None
    # The newest job and proposal on the run's rubric, whatever the application is pinned to.
    ai_proposal: ScreeningProposalSource | None
    assessment: ConfirmedSource | None


class BoardRubric(ClosedModel):
    id: UUID
    version: int
    definition: RubricDefinition


class NewerRubric(ClosedModel):
    """The position's current approved rubric when it is newer than the run's: the run can be
    rescored on it. `rescore_run_id` is that rescore when it already exists."""

    rubric_definition_id: UUID
    rubric_version: int
    rescore_run_id: UUID | None


class ScreeningBoardSource(ClosedModel):
    """What `cv.screening_board_v2` returns; the API turns it into `ScreeningBoard`."""

    run: ScreeningRun
    rubric: BoardRubric
    items: list[BoardSourceRow]
    ai_median_ms: StrictInt | None
    as_of: datetime
    newer_rubric: NewerRubric | None


class ConfirmedScore(ClosedModel):
    """The newest staff-confirmed assessment revision. `total` is null when a weighted
    criterion is Unknown ("Chưa rõ"), never 0."""

    kind: Literal["staff_confirmed"]
    revision: int
    total: str | None
    exact_total: str | None
    recommendation: Recommendation
    rubric_version: int
    assessed_at: datetime
    ai_assisted: bool


class AiEstimate(ClosedModel):
    """What the AI proposal's levels would total on the run's rubric. Not a score and not
    confirmed by staff; it carries no recommendation and is never stored or exported."""

    kind: Literal["ai_estimate"]
    proposal_id: UUID
    total: str
    exact_total: str


class AiProposalRef(ClosedModel):
    id: UUID
    job_id: UUID
    created_at: datetime
    source_state: ProposalSourceState
    # False when a newer AI job exists for the application (queued, running or failed).
    from_latest_job: bool


class BoardRow(ClosedModel):
    application_id: UUID
    application_revision: int
    candidate_id: UUID
    candidate_name: str | None
    stage: ApplicationStage
    added_at: datetime
    rubric_version: int | None
    # False when the application is pinned to another rubric than the run's: staff score it
    # on its own rubric, so the run's AI proposal for it is an estimate only.
    rubric_matches_run: bool
    document: ScreeningDocument
    # The newest AI job and proposal on the run's rubric.
    ai_job: ScreeningAiJob | None
    ai_proposal: AiProposalRef | None
    # The newest staff-confirmed assessment, only when it is on the run's rubric.
    confirmed: ConfirmedScore | None
    # Only while nothing is confirmed on the run's rubric, and only from the newest job's
    # proposal on the current CV: a confirmed row or a stale proposal never shows an AI number.
    ai_estimate: AiEstimate | None
    # How many review hints the current CV's extraction has, and of which kinds. Null when
    # there are none, none are derived yet, or the CV is not read. Never ranks the row.
    integrity: IntegritySummary | None = None
    # A staff-confirmed assessment on another rubric (the application's own, older than the
    # run's). Shown as a note only: it never ranks the row next to scores on the run's rubric.
    confirmed_elsewhere: ConfirmedScore | None = None
    # For an application pinned to another rubric: its newest AI job on that rubric, whose
    # proposal staff score with on the review screen. Never an estimate on this board.
    pinned_job: ScreeningAiJob | None = None


class ScreeningBoard(ClosedModel):
    run: ScreeningRun
    items: list[BoardRow]
    # Median run time of recent finished AI jobs, for the ETA; null before the first one.
    ai_median_ms: StrictInt | None
    as_of: datetime
    newer_rubric: NewerRubric | None = None


class ScreeningErrorRecord(ClosedModel):
    code: str
    message: str
    field: str | None = None


# --- Intake preview ----------------------------------------------------------------------


class IntakeContact(ClosedModel):
    kind: Literal["email", "phone"]
    value: str


class IntakeLimits(ClosedModel):
    """The largest PDF an upload accepts: larger files are refused before anything is
    stored, as the CV upload list refuses them."""

    max_bytes: int


class IntakePreview(ClosedModel):
    """Read from the PDF in memory only: nothing is stored or logged."""

    display_name: str | None
    contacts: list[IntakeContact] = Field(max_length=20)


# --- Derivation --------------------------------------------------------------------------


def ai_estimate(
    definition: RubricDefinition, proposal: ScreeningProposalSource | None
) -> AiEstimate | None:
    """The proposal's levels scored on the run's rubric; None when any weighted criterion is
    Unknown (or missing from the proposal) or the levels cannot be scored."""
    if proposal is None:
        return None
    ratings = {c.key: proposal.levels.get(c.key) for c in definition.criteria}
    try:
        result = score(definition, ratings)
    except ScoringError:
        return None
    if result.total is None or result.exact_total_text is None:
        return None
    return AiEstimate(
        kind="ai_estimate",
        proposal_id=proposal.id,
        total=f"{result.total:.2f}",
        exact_total=result.exact_total_text,
    )


# Extraction states whose stored result the integrity signals are read from. An unreadable
# CV (every page withheld, e.g. for text the parser could not trust) is stored too, and is
# just the case whose pages a staff member should look at.
_READ = frozenset({"complete", "partial", "unreadable"})


def board(
    source: ScreeningBoardSource, summaries: Mapping[UUID, IntegritySummary] | None = None
) -> ScreeningBoard:
    """Separate a staff-confirmed score from an AI estimate; never both on one row.

    Only a score on the run's rubric counts as confirmed: one on the application's older rubric
    is `confirmed_elsewhere`, and the row ranks by its AI estimate on the run's rubric like any
    unconfirmed row.

    `summaries` (by application) are attached only to a row whose shown CV is the one they were
    derived from and has been read; they never change the order or anything else of a row."""
    rows: list[BoardRow] = []
    for item in source.items:
        summary = (summaries or {}).get(item.application_id)
        if summary is not None and (
            summary.document_id != item.document.document_id
            or item.document.extraction not in _READ
        ):
            summary = None
        matches = item.rubric_definition_id == source.rubric.id
        assessed = None
        if item.assessment is not None:
            a = item.assessment
            assessed = ConfirmedScore(
                kind="staff_confirmed",
                revision=a.revision,
                total=a.total,
                exact_total=a.exact_total,
                recommendation=a.recommendation,
                rubric_version=a.rubric_version,
                assessed_at=a.assessed_at,
                ai_assisted=a.ai_assisted,
            )
        # A score on another rubric never sits among the run's scores.
        confirmed = assessed if matches else None
        proposal = item.ai_proposal
        latest = proposal is not None and (item.ai_job is None or item.ai_job.id == proposal.job_id)
        # Only a proposal from the newest job on the current CV may rank the row.
        fresh = proposal is not None and latest and proposal.source_state == "current"
        rows.append(
            BoardRow(
                application_id=item.application_id,
                application_revision=item.application_revision,
                candidate_id=item.candidate_id,
                candidate_name=item.candidate_name,
                stage=item.stage,
                added_at=item.added_at,
                rubric_version=item.rubric_version,
                rubric_matches_run=matches,
                document=item.document,
                ai_job=item.ai_job,
                ai_proposal=None
                if proposal is None
                else AiProposalRef(
                    id=proposal.id,
                    job_id=proposal.job_id,
                    created_at=proposal.created_at,
                    source_state=proposal.source_state,
                    from_latest_job=latest,
                ),
                confirmed=confirmed,
                ai_estimate=None
                if confirmed is not None or not fresh
                else ai_estimate(source.rubric.definition, proposal),
                integrity=summary,
                confirmed_elsewhere=None if matches else assessed,
                pinned_job=None if matches else item.pinned_job,
            )
        )
    return ScreeningBoard(
        run=source.run,
        items=rows,
        ai_median_ms=source.ai_median_ms,
        as_of=source.as_of,
        newer_rubric=source.newer_rubric,
    )
