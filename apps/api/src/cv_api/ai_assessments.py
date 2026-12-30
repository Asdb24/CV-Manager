"""Local AI proposals: queue a job, run it on one background thread, read the result.

A staff request queues the job and, in the same transaction, reads what AI 1 may see (the JD,
the rubric and the candidate's extracted CV with contact and private spans redacted). That input
stays in this process's memory; the job row only says what is to be done. One daemon thread
(AiJobRunner) runs the jobs this process queued, in queue order (screening.ai_queue_order:
"arrival" takes them oldest first; "keyword" takes each cohort of waiting jobs in full, a
screening run's jobs ordered by keyword match with its rubric and JD, see ai_queue_order): it
claims up to local_ai.batch_max_jobs of them, evaluates them as one batch (AI 1 loaded once
for all, then AI 2, one model at a time) and stores each proposal or failure code as soon as
it is final: after the AI 1 stage for a job that failed there or kept no validated quote, after
the AI 2 stage for the rest. A proposal is advice: nothing here writes cv.assessment.

A claimed job may wait several model runs for its turn. Right before each of its model turns,
and again before every request of a turn, the runner asks the database whether the job is still
running and live for it (one short transaction each; its time counts against the job's budget). A
job withdrawn (application, candidate, position or company archived, CV removed, or consent ended),
erased with its privacy scope, or settled meanwhile is dropped then: its input leaves memory at
once (no error or outcome kept afterwards refers to it), nothing of it reaches a model, and a
withdrawn job is recorded as failed (`AI_JOB_WITHDRAWN`).

The runner has no staff session. Its authority over a job is a random secret drawn when the job
is queued and held only in this process's memory; the job row stores its SHA-256. A restarted
API has lost every input and secret it held, so at startup each unfinished job of an earlier
process is failed AI_INTERRUPTED.

The same thread runs model tasks (ModelTask: the rubric assistant's drafts), which share the one
model slot with the jobs. A task runs between two batches, never inside one: the runner looks at
the tasks before it claims a batch, so while a task waits no new batch is claimed, and a task
queued during a batch waits for that batch to end. Each staff user has at most one open task.
A task lives only in this process's memory: its result is kept for `task_ttl_s`, and a restarted
API knows none of them (the rubric assistant reports AI_INTERRUPTED for an id it does not know).
"""

from __future__ import annotations

import hashlib
import itertools
import logging
import secrets
import threading
import time
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, Protocol
from uuid import UUID, uuid4

from cv_foundation.ai_proposal_contracts import AiAssessmentLatest, AiJob, AiJobStep
from cv_foundation.database import PersistenceError, Transaction
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.safe_logging import describe
from cv_foundation.settings import AiQueueOrder, LocalAISettings, Resources, Settings
from cv_worker.cv_names import cv_names
from cv_worker.keyword_rank import KeywordProfile
from cv_worker.local_ai.ai1 import (
    OUTPUT_INVALID,
    CriterionBrief,
    EvaluationInput,
    ReviewedFact,
)
from cv_worker.local_ai.backends import gpu_backends, manifest_provenance
from cv_worker.local_ai.citations import (
    HIDDEN_KINDS,
    Locator,
    Span,
    first_text_page,
    hidden_spans,
    redact_pages,
    redacted_span,
)
from cv_worker.local_ai.devices import Provenance
from cv_worker.local_ai.manifest import LocalAIManifest, LocalAIReadiness, VerificationState
from cv_worker.local_ai.pipeline import (
    DeadlineClient,
    Done,
    Lease,
    Outcome,
    StepTold,
    evaluate_leased,
)
from cv_worker.local_ai.supervisor import (
    GPU_REDO,
    INTERRUPTED,
    GpuBackend,
    Launcher,
    LocalAIError,
    LocalAIPaths,
    ModelClient,
    ModelRole,
    Preflight,
    Supervisor,
    pinned_preflight,
    popen_launcher,
)
from cv_worker.pdf_extract import definition_digest, parser_definition
from cv_worker.pdf_normalization import Extraction
from cv_worker.person_names import NAME_WORDS, name_spans, recorded_names
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from cv_api.ai_queue_order import GroupKey, Queued, cohort_order
from cv_api.assessments import AssessmentError, Assessments, fail
from cv_api.authentication import Authentication, AuthenticationError
from cv_api.page_texts import page_texts, withheld_spans

logger = logging.getLogger(__name__)

# Job failure codes set by the API itself (the model codes come from LocalAIError).
CV_TEXT_MISSING = "AI_CV_TEXT_MISSING"
CV_TEXT_INVALID = "AI_CV_TEXT_INVALID"
INPUT_INVALID = "AI_INPUT_INVALID"
RUNNER_FAILED = "AI_RUNNER_FAILED"
# A job that left the runner's hands before its turn: withdrawn (archived record, removed CV or
# ended consent), erased or settled meanwhile. Recorded as failed when the job row is still open.
WITHDRAWN = "AI_JOB_WITHDRAWN"
# Readiness reason when the files are ready but no runner can take a job.
RUNNER_STOPPED = "LOCAL_AI_RUNNER_STOPPED"
# A job created by this process wakes the runner at once; the poll only bounds how long a
# missed wake-up (or a database that was briefly unavailable) can delay the next claim.
IDLE_POLL_S = 5.0
# How long shutdown waits for the runner after stopping the model process. Stopping kills the
# process at once (Supervisor.stop); what remains is recording AI_INTERRUPTED.
SHUTDOWN_JOIN_S = 10.0
# Waits before asking again whether a job still runs when the database could not answer for a
# moment (RETRYABLE): a short blip must not throw away the job's AI run. A few seconds in all,
# far inside any job budget (ai1.task_budget_ms); still unanswered, the job fails.
LEASE_RETRY_S = (0.5, 1.0, 2.0)
# Supervisor logs, one per role, below Dependencies.temporary_root.
LOG_FOLDER = "local-ai"
# A staff user who already has a task queued or running asks for another.
TASK_BUSY = "AI_TASK_BUSY"
# How long a finished task's result stays readable unless the runner is told otherwise; an
# expired task is remembered as expired, without its result, for as long again.
TASK_TTL_S = 1800.0


class Evaluator(Protocol):
    """Evaluates any number of leases: one outcome per lease, in lease order. A lease gives its
    input right before each use and raises LocalAIError once the input may not be used any more;
    that lease's outcome is then the error. `on_done` may hear an outcome earlier, once it is
    final (pipeline.Done); an outcome it heard is not stored again. With `whole`, every outcome
    comes from the same device. `stop` interrupts a running call and refuses later ones."""

    def __call__(
        self, leases: Sequence[Lease], on_done: Done, *, whole: bool = False
    ) -> list[Outcome]: ...

    def run(self, role: ModelRole, work: Callable[[ModelClient], object], budget_ms: int) -> object:
        """Start the model of `role`, give it to `work`, stop it, and return what `work`
        returned; within `budget_ms` from now, model start included."""
        ...

    def stop(self) -> None: ...


EvaluatorFactory = Callable[[Settings, LocalAIManifest], Evaluator]


def _numbered[T](
    told: Callable[[int, T], None], indexes: Sequence[int]
) -> Callable[[int, T], None]:
    """`told`, called with a position in `indexes`, hears the index there."""
    return lambda position, news: told(indexes[position], news)


class SupervisedEvaluator:
    """pipeline.evaluate_leased over one Supervisor. The pinned files are located on the first
    job, so an API whose models are missing still starts; that job fails with the file's code.
    `preflight` runs before every model start (Supervisor)."""

    def __init__(
        self,
        settings: LocalAISettings,
        paths: Callable[[], LocalAIPaths],
        launcher: Launcher = popen_launcher,
        *,
        preflight: Preflight | None = None,
        gpus: Callable[[], Sequence[GpuBackend]] = tuple,
        provenance: Provenance | None = None,
    ) -> None:
        self._settings = settings
        self._paths = paths
        self._launcher = launcher
        self._preflight = preflight
        self._gpus = gpus
        self._cpu_provenance = provenance
        self._lock = threading.Lock()
        self._supervisor: Supervisor | None = None
        self._stopped = False
        self._on_step: StepTold | None = None

    def listen(self, on_step: StepTold) -> None:
        """Tell `on_step` where each batch item is as its model turns start and end."""
        self._on_step = on_step

    def _current(self) -> Supervisor:
        with self._lock:
            if self._stopped:
                raise LocalAIError(INTERRUPTED)
            if self._supervisor is None:
                self._supervisor = Supervisor(
                    self._settings,
                    self._paths(),
                    self._launcher,
                    preflight=self._preflight,
                    gpus=self._gpus(),
                    provenance=self._cpu_provenance,
                )
            return self._supervisor

    def __call__(
        self, leases: Sequence[Lease], on_done: Done, *, whole: bool = False
    ) -> list[Outcome]:
        """All leases on one backend (Supervisor.batch), however many, so every proposal records
        where it was made (`provenance`). On an auto-chosen GPU, CVs that fail with a code in
        `GPU_REDO` are redone once on the CPU; with `whole=True` (fairness twins), any redo
        reruns every item on the CPU so the pair is scored on the same device."""
        supervisor = self._current()
        kept: list[int] = []
        deferred: list[tuple[int, Outcome]] = []
        gpu_proposals = 0

        def first_done(index: int, outcome: Outcome) -> None:
            nonlocal gpu_proposals
            if (
                isinstance(outcome, LocalAIError)
                and supervisor.may_redo
                and outcome.code in GPU_REDO
            ):
                kept.append(index)
                return
            if not isinstance(outcome, LocalAIError) and supervisor.may_redo:
                gpu_proposals += 1
            if whole and supervisor.may_redo:
                deferred.append((index, outcome))
                return
            on_done(index, outcome)

        with supervisor.batch():
            outcomes = self._evaluate(supervisor, leases, range(len(leases)), first_done)
            if kept and gpu_proposals == 0:
                supervisor.note_unusable_batch()
            if not kept:
                for index, outcome in deferred:
                    on_done(index, outcome)
                return [outcomes[index] for index in range(len(leases))]

        redo = range(len(leases)) if whole else sorted(kept)
        logger.info("AI_BATCH_REDONE_ON_CPU count=%s", len(redo))
        with supervisor.batch(cpu=True, replaces=whole or gpu_proposals == 0):
            outcomes |= self._evaluate(supervisor, leases, redo, on_done)
        return [outcomes[index] for index in range(len(leases))]

    def _evaluate(
        self, supervisor: Supervisor, leases: Sequence[Lease], indexes: Sequence[int], on_done: Done
    ) -> dict[int, Outcome]:
        """The outcomes of `leases[i]` for `i` in `indexes`, on the backend of the open batch,
        as many at a time as the pipeline accepts. `on_done` and the step listener hear each
        lease by its own index."""
        outcomes: dict[int, Outcome] = {}
        size = self._settings.batch_max_jobs
        for start in range(0, len(indexes), size):
            group = indexes[start : start + size]
            evaluated = evaluate_leased(
                supervisor,
                [leases[index] for index in group],
                self._settings,
                _numbered(on_done, group),
                on_step=None if self._on_step is None else _numbered(self._on_step, group),
            )
            outcomes.update(zip(group, evaluated, strict=True))
        return outcomes

    def provenance(self) -> Provenance | None:
        """Where this thread's batch runs, else the last batch; None before the first."""
        with self._lock:
            supervisor = self._supervisor
        return supervisor.provenance if supervisor is not None else None

    def run(self, role: ModelRole, work: Callable[[ModelClient], object], budget_ms: int) -> object:
        """`work` inside Supervisor.model: one model at a time, its memory watched, always
        stopped afterwards."""
        deadline = time.monotonic() + budget_ms / 1000
        with self._current().model(role, deadline=deadline) as client:
            return work(DeadlineClient(client, deadline))

    def stop(self) -> None:
        with self._lock:
            self._stopped = True
            supervisor = self._supervisor
        if supervisor is not None:
            supervisor.stop()


def supervised_evaluator(settings: Settings, manifest: LocalAIManifest) -> Evaluator:
    """The production evaluator: the manifest's runtime and models, started by popen once
    rehashed (readiness's remembered digests decide only whether a job is accepted)."""
    dependencies = settings.dependencies
    runtime_root, model_root = Path(dependencies.runtime_root), Path(dependencies.model_root)
    log_root = Path(dependencies.temporary_root) / LOG_FOLDER
    return SupervisedEvaluator(
        settings.local_ai,
        lambda: LocalAIPaths.resolve(manifest, runtime_root, model_root, log_root),
        preflight=pinned_preflight(manifest, runtime_root, model_root),
        gpus=lambda: gpu_backends(settings, log_root),
        provenance=manifest_provenance(manifest, Path(dependencies.model_manifest)),
    )


def manifest_digest(settings: Settings) -> str:
    """SHA-256 of the manifest file a proposal was produced under."""
    return hashlib.sha256(Path(settings.dependencies.model_manifest).read_bytes()).hexdigest()


def candidate_name(
    value: Callable[[Transaction, str, tuple[Any, ...]], Any], tx: Transaction, application: UUID
) -> str | None:
    """The name staff recorded for the application's candidate, read with the caller's `value`."""
    row = value(tx, "SELECT cv.application_get_v1(%s)", (application,))
    candidate = value(tx, "SELECT cv.candidate_get_v2(%s)", (row["candidate_id"],))
    name: str | None = candidate.get("display_name")
    return name


def redacted_pages(
    source: Mapping[str, Any], recorded: str | None
) -> tuple[Extraction, list[Locator], list[str]] | str:
    """The source's extraction with its page texts redacted as AI 1 is given them, or the code
    a job fails with. The blind view (cv_api.blind) shows these same pages. `recorded` is the
    candidate's name as staff recorded it (candidate_name)."""
    if source.get("extraction") is None:
        return CV_TEXT_MISSING
    try:
        extraction = Extraction.model_validate(source["extraction"])
    except ValidationError:
        return CV_TEXT_INVALID
    texts = page_texts(extraction)
    first = first_text_page(texts)
    if not first:
        return CV_TEXT_MISSING
    # Detect the CV's names once on unredacted text so redacting line 1 into [đã ẩn] never sends
    # opening_names scanning into employer or title lines. `cv_names` hides any labelled name
    # together with any bare name heading above it. The name staff recorded is also hidden
    # wherever the CV has it (except a single word such as "An" or "Mai", which is also an
    # ordinary word and is hidden only in the blind view).
    names = [*cv_names(first), *recorded_names(recorded)]
    hidden: list[Locator] = [
        *hidden_spans(extraction.assertions),
        *withheld_spans(extraction, texts),
        *(
            Span(page=page, start=start, end=end)
            for page, text in enumerate(texts, start=1)
            for name in names
            if name and len(name.split()) >= NAME_WORDS[0]
            for start, end in name_spans(text, name)
        ),
    ]
    try:
        return extraction, hidden, redact_pages(texts, hidden)
    except ValueError:
        # A contact or private span that cannot be placed cannot be proven hidden.
        return CV_TEXT_INVALID


def evaluation_input(source: Mapping[str, Any], recorded: str | None) -> EvaluationInput | str:
    """AI 1's input from cv.ai_assessment_source_v1, or the code the job fails with. `recorded`
    as in redacted_pages."""
    redacted = redacted_pages(source, recorded)
    if isinstance(redacted, str):
        return redacted
    extraction, hidden, pages = redacted
    facts: list[ReviewedFact] = []
    for review in source.get("reviews", []):
        index = int(review["item"]) - 1
        if not 0 <= index < len(extraction.assertions):
            continue
        assertion = extraction.assertions[index]
        if assertion.kind in HIDDEN_KINDS:
            continue
        span = redacted_span(assertion.locator, hidden)
        if span is not None:
            facts.append(
                ReviewedFact(
                    review_id=UUID(str(review["id"])),
                    page=span.page,
                    start=span.start,
                    end=span.end,
                )
            )
    try:
        definition = RubricDefinition.model_validate(source["definition"])
        return EvaluationInput(
            position_title=source["position_title"],
            jd_text=source["jd_text"],
            criteria=[
                CriterionBrief(
                    key=criterion.key,
                    title=criterion.title,
                    description=criterion.description,
                    levels=criterion.levels,
                    evidence_requirement=criterion.evidence_requirement,
                )
                for criterion in definition.criteria
            ],
            pages=pages,
            reviewed_facts=facts,
        )
    except ValidationError:
        return INPUT_INVALID


# Bytes of the per-job secret that is the runner's authority over a job.
SECRET_BYTES = 32
# Refusals that mean the job left the runner's hands: failed meanwhile, or erased with its
# privacy scope. Nothing is left to record.
SETTLED = frozenset({"AI_JOB_CONFLICT", "AI_JOB_NOT_FOUND"})
# Database answers that may succeed when asked again.
RETRYABLE = frozenset(
    {
        "DATABASE_UNAVAILABLE",
        "DATABASE_TIMEOUT",
        "DATABASE_BUSY",
        "RETRY_TRANSACTION",
        "REVISION_CONFLICT",
        "AUTH_UNAVAILABLE",
    }
)


def secret_digest(secret: bytes) -> str:
    """What the job row stores of its secret."""
    return hashlib.sha256(secret).hexdigest()


@dataclass(frozen=True)
class _Held:
    """A queued job this runner may claim: its secret, AI 1's input, its arrival number in this
    process and its screening run (None for a single application's job)."""

    secret: bytes
    inp: EvaluationInput
    seq: int = 0
    run: UUID | None = None


@dataclass(frozen=True)
class _Outcome:
    """How a claimed job ended, kept until the database records it."""

    job: UUID
    secret: bytes
    proposal: dict[str, Any] | None
    code: str


@dataclass(frozen=True)
class ModelTask:
    """Work for one model run outside the job queue. `context` is the caller's own (which
    position a draft is for); the runner keeps it with the task and never reads it."""

    owner: UUID
    role: ModelRole
    budget_ms: int
    work: Callable[[ModelClient], object]
    context: object = None
    identity: UUID = field(default_factory=uuid4)


@dataclass(frozen=True)
class EvaluationTask:
    """CV inputs evaluated as one batch outside the job queue, as jobs are (AI 1, then AI 2,
    each input on its own budget), but stored nowhere: the result is one outcome per input,
    in order (an AiProposalDraft or a LocalAIError). The fairness check's CV and its twin.

    `source` is the (privacy scope, application, upload) the inputs were read from. Right before
    each model turn the runner asks the database whether they may still be read
    (cv.fairness_source_live_v2); once they may not (erased, archived, consent withdrawn, CV
    removed), the inputs leave the task and nothing more of them reaches a model, as for a job's
    lease."""

    owner: UUID
    source: tuple[UUID, UUID, UUID]
    inputs: tuple[EvaluationInput, ...]
    context: object = None
    identity: UUID = field(default_factory=uuid4)


def _ignore(index: int, outcome: Outcome) -> None:
    """An evaluation task keeps its outcomes for its result; nothing is stored early."""


TaskPhase = Literal["queued", "running", "completed", "failed", "expired"]
OPEN_TASK: frozenset[TaskPhase] = frozenset({"queued", "running"})


@dataclass(frozen=True)
class TaskState:
    """What the owner of a task may read of it. `queue_ahead` counts the tasks queued before
    it, and the batch or task running now."""

    state: TaskPhase
    queue_ahead: int
    result: object
    code: str | None
    context: object


@dataclass
class _Task:
    owner: UUID
    context: object
    # Dropped once the task starts: its input lives only as long as its run.
    task: ModelTask | EvaluationTask | None
    state: TaskPhase = "queued"
    result: object = None
    code: str | None = None
    # time.monotonic() when it finished, or expired.
    finished: float = field(default=0.0)


class AiJobRunner:
    """The one background thread that runs AI jobs in this process (design option A).

    The runner claims only the jobs this process queued, by the secret it holds for each; it
    never takes a job of another process and never needs a staff session. Up to
    `batch_max_jobs` held jobs are claimed, one by one, and evaluated as one batch; each job is
    checked again before each of its model turns and each request of them (`_lease`), and its
    outcome is stored as soon as the evaluator reports it final, between two model runs."""

    def __init__(
        self,
        authentication: Authentication,
        evaluator: Evaluator,
        *,
        runtime_tag: str,
        manifest_digest: str,
        batch_max_jobs: int,
        idle_poll_s: float = IDLE_POLL_S,
        join_timeout_s: float = SHUTDOWN_JOIN_S,
        lease_retry_s: Sequence[float] = LEASE_RETRY_S,
        task_ttl_s: float = TASK_TTL_S,
        queue_order: AiQueueOrder = "arrival",
    ) -> None:
        if batch_max_jobs < 1:
            raise ValueError("LOCAL_AI_BATCH_INVALID")
        if queue_order not in ("arrival", "keyword"):
            raise ValueError("AI_QUEUE_ORDER_INVALID")
        self._queue_order = queue_order
        self._authentication = authentication
        self._evaluator = evaluator
        self._batch_max_jobs = batch_max_jobs
        self._runtime_tag = runtime_tag
        self._manifest_digest = manifest_digest
        self._idle_poll_s = idle_poll_s
        self._join_timeout_s = join_timeout_s
        self._lease_retry_s = tuple(lease_retry_s)
        self._task_ttl_s = task_ttl_s
        # Stored on every job this process queues; the startup interrupt spares these jobs.
        self.runner_id = uuid4()
        # Insertion order is arrival order.
        self._held: dict[UUID, _Held] = {}
        self._arrivals = itertools.count()
        # "keyword" only, touched only by the runner thread: the sealed cohorts' jobs not yet
        # claimed or dropped, in the order they will be taken, and the keyword profile of each
        # ranking group (from rubric and JD, never from a CV). No score is kept.
        self._order: list[UUID] = []
        self._profiles: dict[GroupKey, KeywordProfile] = {}
        # Inputs of the claimed jobs of the batch being evaluated; a job's leaves once its
        # outcome is final or its lease refuses, the rest when the batch returns.
        self._running: dict[UUID, EvaluationInput] = {}
        # Model tasks by id, in the order they were queued.
        self._tasks: dict[UUID, _Task] = {}
        # True while a batch or a task runs.
        self._busy = False
        # The jobs of the batch being evaluated, in lease order, and the step each one is on
        # (AiJobStep), with when it was told. Memory only: no CV text, read by the board while
        # the batch runs.
        self._batch: list[UUID] = []
        self._steps: dict[UUID, tuple[AiJobStep, datetime]] = {}
        # Guards `_held`, `_running`, `_tasks`, `_busy`, `_batch` and `_steps`.
        self._held_lock = threading.Lock()
        # Outcomes not recorded yet, in the order they became final. Touched only by the runner.
        self._pending: list[_Outcome] = []
        self._wake = threading.Event()
        self._stopping = threading.Event()
        self._interrupted = False
        self._thread: threading.Thread | None = None
        # An evaluator that can tell where each batch item is (SupervisedEvaluator.listen).
        listen = getattr(evaluator, "listen", None)
        if callable(listen):
            listen(self._step)

    @property
    def alive(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    @contextmanager
    def _transaction(self) -> Iterator[Transaction]:
        with self._authentication.transaction() as tx:
            yield tx
            tx.validate_constraints()

    def _value(self, statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        with self._transaction() as tx:
            row = tx.execute(statement, parameters).fetchone()
        return None if row is None else row[0]

    def _interrupt(self) -> None:
        try:
            count = self._value("SELECT cv.ai_job_interrupt_running_v1(%s)", (self.runner_id,))
        except (PersistenceError, AuthenticationError) as error:
            logger.warning("AI_INTERRUPT_DEFERRED code=%s", error)
            return
        if count:
            logger.info("AI_JOBS_INTERRUPTED count=%s", count)
        self._interrupted = True

    def start(self) -> None:
        """Fail the unfinished jobs of earlier processes, then start the thread. The interrupt
        spares this runner's jobs, so when the database is unavailable now the thread retries it
        later without touching a job queued meanwhile."""
        if self._thread is not None:
            return
        self._interrupt()
        self._thread = threading.Thread(target=self._loop, name="local-ai-runner", daemon=True)
        self._thread.start()

    def submit(
        self, job: UUID, secret: bytes, inp: EvaluationInput, *, run: UUID | None = None
    ) -> None:
        """Hold a queued job; called once the transaction that queued it has committed. `run`
        is its screening run, None for a single application's job."""
        with self._held_lock:
            self._held[job] = _Held(secret, inp, next(self._arrivals), run)
        self._wake.set()

    def holds(self, job: UUID) -> bool:
        """Whether the input of a job is still in memory, queued or in the running batch."""
        with self._held_lock:
            return job in self._held or job in self._running

    def _drop(self, job: UUID) -> None:
        with self._held_lock:
            self._held.pop(job, None)

    def stop(self) -> None:
        self._stopping.set()
        self._wake.set()
        self._evaluator.stop()
        if self._thread is not None:
            self._thread.join(self._join_timeout_s)
            if self._thread.is_alive():
                logger.warning("AI_RUNNER_STOP_TIMEOUT")
        # No task starts any more; a running one fails AI_INTERRUPTED with its model process.
        with self._held_lock:
            for entry in self._tasks.values():
                if entry.state == "queued":
                    self._finish(entry, None, INTERRUPTED)

    def submit_task(self, task: ModelTask | EvaluationTask) -> UUID:
        """Queue a task and return its id. Refused with TASK_BUSY while its owner has another
        task queued or running, and with AI_INTERRUPTED once the runner is stopping."""
        with self._held_lock:
            self._expire()
            if self._stopping.is_set():
                raise LocalAIError(INTERRUPTED)
            if any(t.owner == task.owner and t.state in OPEN_TASK for t in self._tasks.values()):
                raise LocalAIError(TASK_BUSY)
            if task.identity in self._tasks:
                raise ValueError("AI_TASK_IDENTITY_DUPLICATE")
            self._tasks[task.identity] = _Task(task.owner, task.context, task)
        self._wake.set()
        return task.identity

    def cancel_task(self, identity: UUID, owner: UUID) -> None:
        """End a queued or running task as AI_INTERRUPTED so its owner can queue another work
        item right away; an in-flight model turn finishes on its own and its result is
        discarded."""
        with self._held_lock:
            self._expire()
            entry = self._tasks.get(identity)
            if entry is None or entry.owner != owner or entry.state not in OPEN_TASK:
                return
            self._finish(entry, None, INTERRUPTED)

    def task_state(self, identity: UUID, owner: UUID) -> TaskState | None:
        """The task as its owner may read it; None for a task this process does not know or
        that is someone else's."""
        with self._held_lock:
            self._expire()
            entry = self._tasks.get(identity)
            if entry is None or entry.owner != owner:
                return None
            ahead = 0
            if entry.state == "queued":
                queued = [key for key, t in self._tasks.items() if t.state == "queued"]
                ahead = queued.index(identity) + (1 if self._busy else 0)
            return TaskState(entry.state, ahead, entry.result, entry.code, entry.context)

    def _finish(self, entry: _Task, result: object, code: str | None) -> None:
        entry.task = None
        entry.state = "completed" if code is None else "failed"
        entry.result = result
        entry.code = code
        entry.finished = time.monotonic()

    def _expire(self) -> None:
        """Called with `_held_lock` held: a finished result older than the TTL leaves memory,
        and the task is remembered as expired for as long again."""
        now = time.monotonic()
        for identity, entry in list(self._tasks.items()):
            if entry.state in OPEN_TASK or now - entry.finished <= self._task_ttl_s:
                continue
            if entry.state == "expired":
                del self._tasks[identity]
            else:
                entry.state, entry.result, entry.finished = "expired", None, now

    def _run_task(self) -> bool:
        """Run the oldest queued task, if any; True when one ran."""
        with self._held_lock:
            identity = next((k for k, t in self._tasks.items() if t.state == "queued"), None)
            if identity is None:
                return False
            entry = self._tasks[identity]
            task, entry.task, entry.state = entry.task, None, "running"
            self._busy = True
        result: object = None
        code: str | None = None
        try:
            if task is None:
                raise LocalAIError(RUNNER_FAILED)
            if isinstance(task, EvaluationTask):
                result = self._evaluator(self._source_leases(task), _ignore, whole=True)
            else:
                result = self._evaluator.run(task.role, task.work, task.budget_ms)
        except LocalAIError as error:
            code = error.code
        except Exception as error:
            # Never an input in the log: the exception's types and code locations only, never
            # its message, which a validation error fills with the value it refused.
            logger.error("AI_TASK_CRASHED task=%s\n%s", identity, describe(error))
            code = RUNNER_FAILED
        finally:
            del task
        with self._held_lock:
            self._busy = False
            if entry.state in OPEN_TASK:
                self._finish(entry, result, code)
                logged_code = code
            else:
                # Cancelled while running: keep its AI_INTERRUPTED state and drop this result.
                logged_code = entry.code
        logger.info("AI_TASK_FINISHED task=%s code=%s", identity, logged_code)
        return True

    def _idle(self) -> None:
        self._wake.wait(self._idle_poll_s)

    def _loop(self) -> None:
        try:
            self._turns()
        except Exception as error:
            # The runner thread ends here, as it would have; what the log gets is the types and
            # code locations, not the message threading's default hook would print.
            logger.error("AI_RUNNER_CRASHED\n%s", describe(error))

    def _turns(self) -> None:
        while not self._stopping.is_set():
            # Cleared before looking at the queue, so a job queued meanwhile still wakes it.
            self._wake.clear()
            if not self._interrupted:
                self._interrupt()
            # Finished jobs are recorded before anything else is claimed.
            settled = self._settle()
            # A waiting task runs before the next batch is claimed; it needs no database.
            if self._run_task():
                continue
            if not settled:
                self._idle()
                continue
            following = self._next()
            if not following:
                self._idle()
                continue
            self._run(following)
        # Stopped, possibly mid-batch: what the batch finished, and the AI_INTERRUPTED of the
        # jobs it did not, is recorded once more. One pass only, and stop() waits at most
        # join_timeout_s for it; what the database does not take now stays running until the
        # next startup fails it AI_INTERRUPTED.
        self._settle()

    def _next(self) -> list[UUID]:
        """The next held jobs still eligible to run, at most one batch: the oldest ("arrival"),
        or the front of the sealed cohorts ("keyword", _take). Every held job that left the queue
        (withdrawn, erased with its privacy scope, or failed) drops its input here and is settled
        as `AI_JOB_WITHDRAWN` before any new batch is claimed."""
        with self._held_lock:
            held = [(job, entry.secret) for job, entry in self._held.items()]
        if not held:
            return []
        try:
            queued = self._value(
                "SELECT cv.ai_job_held_v1(%s,%s)",
                ([job for job, _ in held], [secret for _, secret in held]),
            )
        except (PersistenceError, AuthenticationError) as error:
            logger.warning("AI_QUEUE_CHECK_FAILED code=%s", error)
            return []
        still = {UUID(str(job)) for job in queued}
        for job, secret in held:
            if job not in still:
                logger.info("AI_INPUT_DROPPED job=%s", job)
                self._drop(job)
                self._record(job, secret, LocalAIError(WITHDRAWN))
        # Now, not after the batch below: the application stays AI_BUSY until it is recorded.
        if not self._settle():
            return []
        live = [job for job, _ in held if job in still]
        if self._queue_order == "keyword":
            return self._take(live)
        return live[: self._batch_max_jobs]

    def _take(self, live: list[UUID]) -> list[UUID]:
        """The front of the sealed cohorts, at most one batch. Jobs that left the queue leave
        the order; while the batch is not full, the live jobs outside it are sealed as the next
        cohort. A job is overtaken only by jobs of its own cohort, so none waits forever; a
        claimed or running job is never reordered; one whose claim answered "later" stays in
        front."""
        alive = set(live)
        self._order = [job for job in self._order if job in alive]
        if len(self._order) < self._batch_max_jobs:
            ordered = set(self._order)
            if rest := [job for job in live if job not in ordered]:
                self._order += self._seal(rest)
        return self._order[: self._batch_max_jobs]

    def _seal(self, jobs: list[UUID]) -> list[UUID]:
        """A new cohort in keyword order, or in arrival order when ordering fails: an error
        here never stops the runner. Logs counts only, never a term, score or position."""
        with self._held_lock:
            items = [
                Queued(job, held.seq, held.run, held.inp)
                for job in jobs
                if (held := self._held.get(job)) is not None
            ]
            runs = {str(held.run) for held in self._held.values() if held.run is not None}
        # Profiles of runs with no job left go now.
        for key in [key for key in self._profiles if key[0] not in runs]:
            del self._profiles[key]
        started = time.perf_counter()
        try:
            order = cohort_order(items, self._profiles, self._stopping.is_set)
        except Exception as error:
            # The types and code locations only: a message could quote rubric or CV text.
            logger.error("AI_QUEUE_ORDER_FAILED jobs=%d\n%s", len(items), describe(error))
            return [item.job for item in sorted(items, key=lambda item: item.seq)]
        logger.info(
            "AI_QUEUE_ORDERED jobs=%d groups=%d ranked=%d ms=%d",
            len(order.jobs),
            order.groups,
            order.ranked,
            round((time.perf_counter() - started) * 1000),
        )
        return order.jobs

    def _claim(self, job: UUID) -> bytes | Literal["gone", "later"]:
        """The job's secret once claimed, its input moved to the running batch; "gone" when the
        job left the runner's hands; "later" when the database could not answer, so the job
        stays held for a later batch."""
        with self._held_lock:
            held = self._held.get(job)
        if held is None:
            return "gone"
        try:
            claimed = AiJob.model_validate(
                self._value("SELECT cv.ai_job_claim_v1(%s,%s)", (job, held.secret))
            )
        except (PersistenceError, AuthenticationError) as error:
            if str(error) in SETTLED:
                self._drop(job)
                return "gone"
            logger.warning("AI_CLAIM_FAILED job=%s code=%s", job, error)
            return "later"
        if claimed.state != "running":
            # Withdrawn before the claim: the database failed the job and gave nothing to run.
            logger.info("AI_INPUT_DROPPED job=%s", job)
            self._drop(job)
            return "gone"
        # Claimed: the input leaves the queue and lives only as long as this batch.
        with self._held_lock:
            self._held.pop(job, None)
            self._running[job] = held.inp
        return held.secret

    def _claim_batch(self, jobs: Sequence[UUID]) -> tuple[list[tuple[UUID, bytes]], bool]:
        """Claim each job, in queue order, until the database stops answering; True as well
        when it stopped answering. A job that is gone is skipped."""
        claimed: list[tuple[UUID, bytes]] = []
        for job in jobs:
            claim = self._claim(job)
            if claim == "later":
                return claimed, True
            if isinstance(claim, bytes):
                claimed.append((job, claim))
        return claimed, False

    def _running_jobs(self, job: UUID, secret: bytes) -> Any:
        """The database's answer to whether the job still runs for this runner. An answer that
        may succeed when asked again (RETRYABLE) is asked again after each wait of
        `lease_retry_s`, unless the runner is stopping; any other refusal, or the last one,
        raises."""
        waits = list(self._lease_retry_s)
        while True:
            try:
                return self._value("SELECT cv.ai_job_running_v1(%s,%s)", ([job], [secret]))
            except (PersistenceError, AuthenticationError) as error:
                if not waits or str(error) not in RETRYABLE or self._stopping.wait(waits.pop(0)):
                    raise
                logger.warning("AI_JOB_CHECK_RETRY job=%s code=%s", job, error)

    def _lease(self, job: UUID, secret: bytes) -> Lease:
        """The input of a claimed job, given only while the database still has the job running
        and live for this runner. Otherwise the input leaves memory and WITHDRAWN is raised so
        its failure is recorded if the job is still open. A database that cannot answer for a
        moment is asked again (_running_jobs); one that refuses, or stays unavailable, fails the
        job.

        The input is read only once the database said yes: a refused lease raises from a frame
        that never held it, so whoever keeps that error keeps no CV text."""

        def lease() -> EvaluationInput:
            with self._held_lock:
                held = job in self._running
            if not held:
                raise LocalAIError(WITHDRAWN)
            try:
                running = self._running_jobs(job, secret)
            except (PersistenceError, AuthenticationError) as error:
                logger.warning("AI_JOB_CHECK_FAILED job=%s code=%s", job, error)
                self._release(job)
                raise LocalAIError(RUNNER_FAILED) from None
            if job not in {UUID(str(value)) for value in running}:
                logger.info("AI_INPUT_DROPPED job=%s", job)
                self._release(job)
                raise LocalAIError(WITHDRAWN)
            with self._held_lock:
                inp = self._running.get(job)
            if inp is None:
                # Released meanwhile (its outcome became final): nothing to give any more.
                raise LocalAIError(WITHDRAWN)
            return inp

        return lease

    def _source_leases(self, task: EvaluationTask) -> list[Lease]:
        """Leases on an evaluation task's inputs, given only while the database says their
        application and upload may still be read. A refusal, or a database that cannot answer, drops
        every input of the task."""
        held: list[EvaluationInput | None] = list(task.inputs)

        def drop() -> None:
            held[:] = [None] * len(held)

        def lease_of(index: int) -> Lease:
            def lease() -> EvaluationInput:
                try:
                    live = self._value("SELECT cv.fairness_source_live_v2(%s,%s,%s)", task.source)
                except (PersistenceError, AuthenticationError) as error:
                    logger.warning("AI_TASK_CHECK_FAILED code=%s", error)
                    drop()
                    raise LocalAIError(RUNNER_FAILED) from None
                if live is not True:
                    logger.info("AI_TASK_INPUT_DROPPED")
                    drop()
                inp = held[index]
                if inp is None:
                    raise LocalAIError(WITHDRAWN)
                return inp

            return lease

        return [lease_of(index) for index in range(len(held))]

    def _release(self, job: UUID) -> None:
        with self._held_lock:
            self._running.pop(job, None)
            self._steps.pop(job, None)

    def _step(self, index: int, step: AiJobStep | None) -> None:
        """The batch item at `index` is on `step` (pipeline.StepTold); None clears it. A model
        task's batch (fairness twins) has no job here and is not kept, nor is a job whose
        outcome is final."""
        with self._held_lock:
            if not 0 <= index < len(self._batch):
                return
            job = self._batch[index]
            if job not in self._running:
                return
            if step is None:
                self._steps.pop(job, None)
            else:
                self._steps[job] = (step, datetime.now(UTC))

    def steps(self, jobs: Iterable[UUID]) -> dict[UUID, tuple[AiJobStep, datetime]]:
        """The step of each of `jobs` the running batch has reached; a job not in it, or before
        its first turn, is left out."""
        with self._held_lock:
            return {job: self._steps[job] for job in jobs if job in self._steps}

    def _run(self, jobs: Sequence[UUID]) -> None:
        """Claim each job, in queue order, then evaluate the claimed ones as one batch. An outcome
        the evaluator reports final is stored at once (no model runs then); the rest when the
        batch returns. Nothing claimed: the runner waits only when the database did not answer;
        when every job was gone (settled or erased since `_next`), the next held jobs are
        looked at right away."""
        claimed, stalled = self._claim_batch(jobs)
        if not claimed:
            if stalled:
                self._idle()
            return
        with self._held_lock:
            self._busy = True
        try:
            self._evaluate(claimed)
        finally:
            with self._held_lock:
                self._busy = False

    def _evaluate(self, claimed: Sequence[tuple[UUID, bytes]]) -> None:
        """Evaluate the claimed jobs as one batch and record each outcome."""
        recorded: set[int] = set()

        def done(index: int, outcome: Outcome) -> None:
            if index in recorded or not 0 <= index < len(claimed):
                return
            recorded.add(index)
            job, secret = claimed[index]
            # Final: the input leaves memory now, not with the batch.
            self._release(job)
            self._record(job, secret, outcome)
            self._settle()

        outcomes: list[Outcome] | None = None
        failed = RUNNER_FAILED
        with self._held_lock:
            self._batch = [job for job, _ in claimed]
        try:
            outcomes = self._evaluator([self._lease(job, secret) for job, secret in claimed], done)
        except LocalAIError as error:
            failed = error.code
        except Exception as error:
            # Never a CV text in the log: the exception's types and code locations only.
            logger.error("AI_BATCH_CRASHED jobs=%s\n%s", len(claimed), describe(error))
        finally:
            with self._held_lock:
                self._running.clear()
                self._batch = []
                self._steps.clear()
        if outcomes is not None and len(outcomes) != len(claimed):
            logger.warning("AI_BATCH_OUTCOMES_MISMATCH jobs=%s", len(claimed))
            outcomes = None
        for index, (job, secret) in enumerate(claimed):
            if index in recorded:
                continue
            self._record(
                job, secret, outcomes[index] if outcomes is not None else LocalAIError(failed)
            )

    def _record(self, job: UUID, secret: bytes, outcome: Outcome) -> None:
        """Queue an outcome for `_settle`, including `WITHDRAWN` (settled as failed if the job
        is still open, or discarded as `SETTLED` if it is already gone or final)."""
        self._pending.append(self._outcome(job, secret, outcome))

    def _outcome(self, job: UUID, secret: bytes, outcome: Outcome) -> _Outcome:
        if isinstance(outcome, LocalAIError):
            logger.info("AI_JOB_FAILED job=%s code=%s", job, outcome.code)
            return _Outcome(job, secret, None, outcome.code)
        # The build the batch ran on: a GPU's manifest when the evaluator says so.
        where = getattr(self._evaluator, "provenance", None)
        made_on = where() if callable(where) else None
        proposal = {
            **outcome.model_dump(mode="json"),
            "runtime_tag": made_on.runtime_tag if made_on else self._runtime_tag,
            "manifest_digest": made_on.manifest_digest if made_on else self._manifest_digest,
        }
        return _Outcome(job, secret, proposal, RUNNER_FAILED)

    def _settle(self) -> bool:
        """Record the pending outcomes in order. False while the database cannot take one
        yet; that job and the ones after it stay running meanwhile and are recorded on a later
        pass."""
        while self._pending:
            outcome = self._pending[0]
            try:
                if outcome.proposal is not None:
                    self._value(
                        "SELECT cv.ai_job_complete_v1(%s,%s,%s)",
                        (outcome.job, outcome.secret, Jsonb(outcome.proposal)),
                    )
                else:
                    self._value(
                        "SELECT cv.ai_job_fail_v1(%s,%s,%s)",
                        (outcome.job, outcome.secret, outcome.code),
                    )
                self._pending.pop(0)
                continue
            except (PersistenceError, AuthenticationError) as error:
                code = str(error)
            if code in SETTLED:
                # Interrupted meanwhile, or erased with its privacy scope.
                self._pending.pop(0)
            elif code in RETRYABLE:
                logger.warning("AI_OUTCOME_DEFERRED job=%s code=%s", outcome.job, code)
                return False
            elif outcome.proposal is not None:
                logger.warning("AI_PROPOSAL_NOT_STORED job=%s code=%s", outcome.job, code)
                failed = OUTPUT_INVALID if code == "AI_PROPOSAL_INVALID" else RUNNER_FAILED
                self._pending[0] = _Outcome(outcome.job, outcome.secret, None, failed)
            else:
                # A defect, not a passing condition: the next startup fails the job.
                logger.warning("AI_FAIL_NOT_RECORDED job=%s code=%s", outcome.job, code)
                self._pending.pop(0)
        return True


class AiAssessments:
    """Staff AI requests on top of the assessment service's transaction and error mapping."""

    def __init__(
        self,
        assessments: Assessments,
        readiness: LocalAIReadiness,
        runner: AiJobRunner | None,
        resources: Resources,
    ) -> None:
        self.assessments = assessments
        self.readiness = readiness
        self.runner = runner
        self.definition = definition_digest(
            parser_definition(resources.max_pdf_pages, resources.max_text_characters)
        )

    def unavailable_reason(self) -> str | None:
        """None when a job can run now; otherwise the readiness code that says why not."""
        verification = self.readiness.current()
        if verification.state != VerificationState.READY:
            return verification.code
        if self.runner is None or not self.runner.alive:
            return RUNNER_STOPPED
        return None

    def create(self, proof: str, key: UUID, application: UUID, run: UUID | None = None) -> AiJob:
        """Queue the AI on the application's pinned rubric, or with `run` on that screening
        run's rubric (a rescore run's rubric may be newer than the pin)."""
        reason = self.unavailable_reason()
        runner = self.runner
        if reason is not None or runner is None:
            return self._replay(proof, key, application, run, reason or RUNNER_STOPPED)
        secret = secrets.token_bytes(SECRET_BYTES)
        pending: tuple[UUID, EvaluationInput] | None = None
        try:
            with self.assessments.transaction(proof, writing=True) as tx:
                created = self.assessments.value(
                    tx,
                    "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)"
                    if run is None
                    else "SELECT cv.ai_job_create_v2(%s,%s,%s,%s,%s)",
                    (application, key, runner.runner_id, secret_digest(secret))
                    if run is None
                    else (application, run, key, runner.runner_id, secret_digest(secret)),
                    writing=True,
                )
                job = AiJob.model_validate(created["job"])
                if created["replayed"]:
                    return job
                # The upload the job fixed when it was queued: its quotes open that PDF.
                source = self.assessments.value(
                    tx,
                    "SELECT cv.ai_assessment_source_v1(%s,%s::cv.digest)",
                    (job.id, self.definition),
                )
                built = evaluation_input(
                    source, candidate_name(self.assessments.value, tx, application)
                )
                if isinstance(built, str):
                    # Nothing to read: the job is recorded as failed, never left queued.
                    return AiJob.model_validate(
                        self.assessments.value(
                            tx,
                            "SELECT cv.ai_job_fail_v1(%s,%s,%s)",
                            (job.id, secret, built),
                            writing=True,
                        )
                    )
                pending = (job.id, built)
        except AssessmentError as error:
            # A 503 on commit leaves the transaction outcome unknown: hand the secret and input to
            # the runner. If PostgreSQL committed, the job runs; if it rolled back, _next drops it.
            if pending is not None and error.status == 503:
                runner.submit(pending[0], secret, pending[1], run=run)
            raise
        # Handed over once committed: the runner only ever claims the jobs it holds.
        runner.submit(job.id, secret, built, run=run)
        return job

    def _replay(
        self, proof: str, key: UUID, application: UUID, run: UUID | None, reason: str
    ) -> AiJob:
        """While AI cannot run, a resent request still gets its job back; a new one is 409."""
        with self.assessments.transaction(proof) as tx:
            # Who may ask and which application come first: 401/403/404 before 409.
            replayed = self.assessments.value(
                tx,
                "SELECT cv.ai_job_replay_v1(%s,%s)"
                if run is None
                else "SELECT cv.ai_job_replay_v2(%s,%s,%s)",
                (application, key) if run is None else (application, run, key),
            )["job"]
        if replayed is not None:
            return AiJob.model_validate(replayed)
        error = fail("AI_UNAVAILABLE")
        error.record["reason"] = reason
        raise error

    def latest(self, proof: str, application: UUID) -> AiAssessmentLatest:
        with self.assessments.transaction(proof) as tx:
            value = self.assessments.value(
                tx, "SELECT cv.ai_assessment_latest_v2(%s)", (application,)
            )
        return AiAssessmentLatest.model_validate(value)
