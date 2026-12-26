"""Batch screening contracts: runs, items, the board and the intake preview.

The board shows two different things and never one shared number. `ConfirmedScore` is the
newest staff-confirmed assessment on the run's rubric. `AiEstimate` is derived on read from the
newest AI proposal's levels with `cv_foundation.scoring`: it is never stored, never a
recommendation, never in reports or the CSV, and it is null whenever a weighted criterion is
Unknown (Unknown is never 0).

When some weighted criteria are Unknown, `AiPartialEstimate` is the mean on the known ones only
(Unknown is left out of both sums, never 0), and only when they hold at least PARTIAL_MIN_SHARE
of the weight and number at least PARTIAL_MIN_KNOWN. `AiCoverage` says how much the AI knew and
notes mandatory criteria. Both are derived on read like `AiEstimate`, with the same limits: never
stored, never a score or a recommendation, never in reports, the CSV, the PDF or a comparison.
"""

from __future__ import annotations

import unicodedata
from collections.abc import Mapping
from datetime import datetime
from fractions import Fraction
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StrictBool, StrictInt, StrictStr

from cv_foundation.ai_proposal_contracts import AiJobState, AiJobStep
from cv_foundation.application_contracts import ApplicationStage
from cv_foundation.integrity_contracts import IntegritySummary
from cv_foundation.rubric_contracts import Key, LevelNumber, Outcome, RubricDefinition
from cv_foundation.scoring import ScoringError, known_criteria, score
from cv_foundation.settings import ClosedModel

TITLE_CHARACTERS = 120
# The owner's thresholds for a partial AI estimate, kept here only: the known criteria must
# hold at least this share of the rubric's weight, and be at least this many.
PARTIAL_MIN_SHARE = Fraction(1, 2)
PARTIAL_MIN_KNOWN = 2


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
    # Never stored: added to a running job when the board is read (AiJobStep). Null before
    # its first turn, between turns it did not end normally, and for any job not running.
    step: AiJobStep | None = None
    step_started_at: datetime | None = None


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
    recommendation: Outcome
    rubric_version: int
    assessed_at: datetime
    ai_assisted: bool


class IntegrityKey(ClosedModel):
    """The review hints' cache key of a row (cv.integrity_board_v1's entry): the current CV
    and the digest of its ready extraction under the parser definition."""

    document_id: UUID
    result_digest: str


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
    # For the API's review-hint cache only; never copied to a BoardRow. Null without a ready
    # extraction of the current CV.
    integrity_key: IntegrityKey | None = None
    # When the candidate's current privacy scope's consent ends (cv.screening_board_v4);
    # null when absent or not read.
    consent_expires_at: datetime | None = None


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
    """What `cv.screening_board_v4` returns; the API turns it into `ScreeningBoard`."""

    run: ScreeningRun
    rubric: BoardRubric
    items: list[BoardSourceRow]
    ai_ms_per_cv: StrictInt | None
    as_of: datetime
    newer_rubric: NewerRubric | None


class ConfirmedScore(ClosedModel):
    """The newest staff-confirmed assessment revision. `total` is null when a weighted
    criterion is Unknown ("Chưa rõ"), never 0."""

    kind: Literal["staff_confirmed"]
    revision: int
    total: str | None
    exact_total: str | None
    recommendation: Outcome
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


class AiPartialEstimate(ClosedModel):
    """The AI proposal's levels averaged by weight over the criteria it knew, when some
    weighted criteria are Unknown ("Chưa rõ"). Unknown is in neither sum, never 0. Not a score,
    not a total, not confirmed by staff; no recommendation; never stored or exported."""

    kind: Literal["ai_partial_estimate"]
    proposal_id: UUID
    # Rounded half-up once to two decimals; `exact_value` is the unrounded mean.
    value: str
    exact_value: str


class CriterionNote(ClosedModel):
    key: Key
    title: str


class MandatoryBelow(ClosedModel):
    """A mandatory minimum level the AI's proposed level is under. A note for staff only:
    it changes no number and no order."""

    key: Key
    title: str
    level: LevelNumber
    minimum: LevelNumber


class AiCoverage(ClosedModel):
    """How much of the run's rubric the AI proposal knew: `known` of the `weighted` criteria
    (weight above 0), holding `known_weight_percent` (rounded down) and exactly `exact_share`
    of the weight. Titles are the run's rubric's."""

    known: StrictInt
    weighted: StrictInt
    known_weight_percent: StrictInt
    exact_share: str
    unknown: list[CriterionNote]
    mandatory_unknown: list[CriterionNote]
    mandatory_below: list[MandatoryBelow]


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
    # Under the same conditions as ai_estimate, while some weighted criterion is Unknown: the
    # mean on the known criteria, only past the PARTIAL_MIN_* thresholds. Never with
    # ai_estimate.
    ai_partial_estimate: AiPartialEstimate | None = None
    # Under the same conditions: how much of the rubric the proposal knew, on every such row.
    ai_coverage: AiCoverage | None = None
    # How many review hints the current CV's extraction has, and of which kinds. Null when
    # there are none, none are derived yet, or the CV is not read. Never ranks the row.
    integrity: IntegritySummary | None = None
    # A staff-confirmed assessment on another rubric (the application's own, older than the
    # run's). Shown as a note only: it never ranks the row next to scores on the run's rubric.
    confirmed_elsewhere: ConfirmedScore | None = None
    # For an application pinned to another rubric: its newest AI job on that rubric, whose
    # proposal staff score with on the review screen. Never an estimate on this board.
    pinned_job: ScreeningAiJob | None = None
    # When the candidate's current privacy scope's consent ends; null when absent or not read.
    consent_expires_at: datetime | None = None


class PartialEstimateRule(ClosedModel):
    """PARTIAL_MIN_KNOWN and PARTIAL_MIN_SHARE as the board applies them, so the desktop says
    the rule the server uses: a partial estimate needs at least `min_known` known criteria
    holding at least `min_share` (exact, as "1/2") of the weight, `min_weight_percent` rounded
    up."""

    min_known: StrictInt
    min_share: str
    min_weight_percent: StrictInt


def partial_rule() -> PartialEstimateRule:
    share = PARTIAL_MIN_SHARE
    return PartialEstimateRule(
        min_known=PARTIAL_MIN_KNOWN,
        min_share=str(share),
        # Rounded up: the words never promise an estimate below the threshold.
        min_weight_percent=-(-share.numerator * 100 // share.denominator),
    )


class ScreeningBoard(ClosedModel):
    run: ScreeningRun
    items: list[BoardRow]
    # The AI's recent pace, for the time left; null before the first finished CV.
    ai_ms_per_cv: StrictInt | None
    as_of: datetime
    # The thresholds of `BoardRow.ai_partial_estimate`; the same on every board.
    partial_rule: PartialEstimateRule
    newer_rubric: NewerRubric | None = None


class ScreeningItemJobs(ClosedModel):
    """What the intake needs of one row of the board: whether the application is pinned to
    the run's rubric, its newest AI job on that rubric and, when pinned to another one, its
    newest job there. No name, no contact, no estimate."""

    application_id: UUID
    rubric_matches_run: StrictBool
    ai_job: ScreeningAiJob | None
    pinned_job: ScreeningAiJob | None


class ScreeningItemState(ClosedModel):
    """One application of a run (`cv.screening_item_state_v1`). `item` is null when the
    application is not in the run or the caller may not read it now, as a row missing from
    the board."""

    run_id: UUID
    item: ScreeningItemJobs | None
    as_of: datetime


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


def ai_reading(
    definition: RubricDefinition, proposal: ScreeningProposalSource | None
) -> tuple[AiEstimate | None, AiPartialEstimate | None, AiCoverage | None]:
    """The full estimate, the partial one and the coverage of a proposal on the run's rubric.

    The coverage is there whenever the levels can be read; the partial estimate only when the
    full one is not, some weighted criterion is Unknown, at least PARTIAL_MIN_KNOWN criteria
    are known and they hold at least PARTIAL_MIN_SHARE of the weight. All three are None when
    there is no proposal or its levels cannot be scored."""
    if proposal is None:
        return None, None, None
    ratings = {c.key: proposal.levels.get(c.key) for c in definition.criteria}
    estimate = ai_estimate(definition, proposal)
    try:
        known = known_criteria(definition, ratings)
    except ScoringError:
        return None, None, None
    titles = {c.key: c.title for c in definition.criteria}
    coverage = AiCoverage(
        known=len(known.known),
        weighted=len(known.weighted),
        # Rounded down: 49.9% never shows as 50.
        known_weight_percent=known.known_weight * 100 // known.total_weight,
        exact_share=known.share_text,
        unknown=[CriterionNote(key=k, title=titles[k]) for k in known.unknown],
        mandatory_unknown=[CriterionNote(key=k, title=titles[k]) for k in known.mandatory_unknown],
        mandatory_below=[
            MandatoryBelow(key=k, title=titles[k], level=level, minimum=minimum)
            for k, level, minimum in known.mandatory_below
        ],
    )
    partial = None
    if (
        estimate is None
        and known.unknown
        and len(known.known) >= PARTIAL_MIN_KNOWN
        and known.share >= PARTIAL_MIN_SHARE
        and known.mean is not None
        and known.exact_mean_text is not None
    ):
        partial = AiPartialEstimate(
            kind="ai_partial_estimate",
            proposal_id=proposal.id,
            value=f"{known.mean:.2f}",
            exact_value=known.exact_mean_text,
        )
    return estimate, partial, coverage


# Extraction states whose stored result the integrity signals are read from. An unreadable
# CV (every page withheld, e.g. for text the parser could not trust) is stored too, and is
# just the case whose pages a staff member should look at.
_READ = frozenset({"complete", "partial", "unreadable"})


def board(
    source: ScreeningBoardSource,
    summaries: Mapping[UUID, IntegritySummary] | None = None,
) -> ScreeningBoard:
    """Separate a staff-confirmed score from an AI estimate; never both on one row. A row
    has at most one of the full and the partial AI estimate.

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
        estimate, partial, coverage = (
            (None, None, None)
            if confirmed is not None or not fresh
            else ai_reading(source.rubric.definition, proposal)
        )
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
                ai_estimate=estimate,
                ai_partial_estimate=partial,
                ai_coverage=coverage,
                integrity=summary,
                confirmed_elsewhere=None if matches else assessed,
                pinned_job=None if matches else item.pinned_job,
                consent_expires_at=item.consent_expires_at,
            )
        )
    return ScreeningBoard(
        run=source.run,
        items=rows,
        ai_ms_per_cv=source.ai_ms_per_cv,
        as_of=source.as_of,
        partial_rule=partial_rule(),
        newer_rubric=source.newer_rubric,
    )


def running_job_ids(board_: ScreeningBoard) -> list[UUID]:
    """The running AI jobs of a board's rows, the run's and the pinned rubric's."""
    jobs = (job for row in board_.items for job in (row.ai_job, row.pinned_job))
    return [job.id for job in jobs if job is not None and job.state == "running"]


def with_steps(
    board_: ScreeningBoard, steps: Mapping[UUID, tuple[AiJobStep, datetime]]
) -> ScreeningBoard:
    """The board with each running job's step added (AiJobStep). Nothing else of a row, and
    no row's place, changes."""

    def step(job: ScreeningAiJob | None) -> ScreeningAiJob | None:
        if job is None or job.state != "running" or job.id not in steps:
            return job
        name, since = steps[job.id]
        return job.model_copy(update={"step": name, "step_started_at": since})

    if not steps:
        return board_
    items = [
        row.model_copy(update={"ai_job": step(row.ai_job), "pinned_job": step(row.pinned_job)})
        for row in board_.items
    ]
    return board_.model_copy(update={"items": items})
