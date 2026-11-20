"""Local AI proposals: queue a job, run it on one background thread, read the result.

A staff request queues the job and, in the same transaction, reads what AI 1 may see (the JD,
the rubric and the candidate's extracted CV with contact and private spans redacted). That input
stays in this process's memory; the job row only says what is to be done. One daemon thread
(AiJobRunner) runs the jobs this process queued, oldest first, AI 1 and AI 2 one model at a
time, and stores the proposal or the failure code. A proposal is advice: nothing here writes
cv.assessment.

The runner has no staff session. Its authority over a job is a random secret drawn when the job
is queued and held only in this process's memory; the job row stores its SHA-256. A restarted
API has lost every input and secret it held, so at startup each unfinished job of an earlier
process is failed AI_INTERRUPTED.
"""

from __future__ import annotations

import hashlib
import logging
import secrets
import threading
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol
from uuid import UUID, uuid4

from cv_foundation.ai_proposal_contracts import AiAssessmentLatest, AiJob, AiProposalDraft
from cv_foundation.database import PersistenceError, Transaction
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.settings import LocalAISettings, Resources, Settings
from cv_worker.local_ai.ai1 import (
    OUTPUT_INVALID,
    CriterionBrief,
    EvaluationInput,
    ReviewedFact,
)
from cv_worker.local_ai.citations import (
    HIDDEN_KINDS,
    Locator,
    hidden_spans,
    redact_pages,
    redacted_span,
    unclassified_lines,
)
from cv_worker.local_ai.manifest import LocalAIManifest, LocalAIReadiness, VerificationState
from cv_worker.local_ai.pipeline import evaluate
from cv_worker.local_ai.supervisor import (
    INTERRUPTED,
    Launcher,
    LocalAIError,
    LocalAIPaths,
    Supervisor,
    popen_launcher,
)
from cv_worker.pdf_extract import definition_digest, parser_definition
from cv_worker.pdf_normalization import Extraction
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from cv_api.assessments import Assessments, fail
from cv_api.authentication import Authentication, AuthenticationError

logger = logging.getLogger(__name__)

# Job failure codes set by the API itself (the model codes come from LocalAIError).
CV_TEXT_MISSING = "AI_CV_TEXT_MISSING"
CV_TEXT_INVALID = "AI_CV_TEXT_INVALID"
INPUT_INVALID = "AI_INPUT_INVALID"
RUNNER_FAILED = "AI_RUNNER_FAILED"
# Readiness reason when the files are ready but no runner can take a job.
RUNNER_STOPPED = "LOCAL_AI_RUNNER_STOPPED"
# A job created by this process wakes the runner at once; the poll only bounds how long a
# missed wake-up (or a database that was briefly unavailable) can delay the next claim.
IDLE_POLL_S = 5.0
# How long shutdown waits for the runner after stopping the model process. Stopping kills the
# process at once (Supervisor.stop); what remains is recording AI_INTERRUPTED.
SHUTDOWN_JOIN_S = 10.0
# Supervisor logs, one per role, below Dependencies.temporary_root.
LOG_FOLDER = "local-ai"


class Evaluator(Protocol):
    """Runs one evaluation; `stop` interrupts a running one and refuses later ones."""

    def __call__(self, inp: EvaluationInput) -> AiProposalDraft: ...

    def stop(self) -> None: ...


EvaluatorFactory = Callable[[Settings, LocalAIManifest], Evaluator]


class SupervisedEvaluator:
    """pipeline.evaluate over one Supervisor. The pinned files are located on the first job,
    so an API whose models are missing still starts; that job fails with the file's code."""

    def __init__(
        self,
        settings: LocalAISettings,
        paths: Callable[[], LocalAIPaths],
        launcher: Launcher = popen_launcher,
    ) -> None:
        self._settings = settings
        self._paths = paths
        self._launcher = launcher
        self._lock = threading.Lock()
        self._supervisor: Supervisor | None = None
        self._stopped = False

    def _current(self) -> Supervisor:
        with self._lock:
            if self._stopped:
                raise LocalAIError(INTERRUPTED)
            if self._supervisor is None:
                self._supervisor = Supervisor(self._settings, self._paths(), self._launcher)
            return self._supervisor

    def __call__(self, inp: EvaluationInput) -> AiProposalDraft:
        return evaluate(self._current(), inp, self._settings)

    def stop(self) -> None:
        with self._lock:
            self._stopped = True
            supervisor = self._supervisor
        if supervisor is not None:
            supervisor.stop()


def supervised_evaluator(settings: Settings, manifest: LocalAIManifest) -> Evaluator:
    """The production evaluator: the manifest's runtime and models, started by popen."""
    dependencies = settings.dependencies
    return SupervisedEvaluator(
        settings.local_ai,
        lambda: LocalAIPaths.resolve(
            manifest,
            Path(dependencies.runtime_root),
            Path(dependencies.model_root),
            Path(dependencies.temporary_root) / LOG_FOLDER,
        ),
    )


def manifest_digest(settings: Settings) -> str:
    """SHA-256 of the manifest file a proposal was produced under."""
    return hashlib.sha256(Path(settings.dependencies.model_manifest).read_bytes()).hexdigest()


def _pages(extraction: Extraction) -> list[str]:
    """Page texts by page number (index i holds page i + 1); a page without text is empty."""
    count = max((page["page"] for page in extraction.pages), default=0)
    texts = [""] * count
    for page in extraction.pages:
        if page["page"] >= 1 and page["state"] == "extracted":
            texts[page["page"] - 1] = page["text"]
    return texts


def evaluation_input(source: Mapping[str, Any]) -> EvaluationInput | str:
    """AI 1's input from cv.ai_assessment_source_v1, or the code the job fails with."""
    if source.get("extraction") is None:
        return CV_TEXT_MISSING
    try:
        extraction = Extraction.model_validate(source["extraction"])
    except ValidationError:
        return CV_TEXT_INVALID
    texts = _pages(extraction)
    if not any(text.strip() for text in texts):
        return CV_TEXT_MISSING
    hidden: list[Locator] = hidden_spans(extraction.assertions)
    coverage = extraction.coverage
    if coverage.omitted_assertion_lines or coverage.assertion_limit_reached:
        # Lines the parser withheld were never checked for contact or private text and hold no
        # assertion. With any withheld, every line without an assertion is hidden, headings too.
        hidden += unclassified_lines(texts, extraction.assertions)
    try:
        pages = redact_pages(texts, hidden)
    except ValueError:
        # A contact or private span that cannot be placed cannot be proven hidden.
        return CV_TEXT_INVALID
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
    """A queued job this runner may claim: its secret and AI 1's input."""

    secret: bytes
    inp: EvaluationInput


@dataclass(frozen=True)
class _Outcome:
    """How a claimed job ended, kept until the database records it."""

    job: UUID
    secret: bytes
    proposal: dict[str, Any] | None
    code: str


class AiJobRunner:
    """The one background thread that runs AI jobs in this process (design option A).

    The runner claims only the jobs this process queued, by the secret it holds for each; it
    never takes a job of another process and never needs a staff session."""

    def __init__(
        self,
        authentication: Authentication,
        evaluator: Evaluator,
        *,
        runtime_tag: str,
        manifest_digest: str,
        idle_poll_s: float = IDLE_POLL_S,
        join_timeout_s: float = SHUTDOWN_JOIN_S,
    ) -> None:
        self._authentication = authentication
        self._evaluator = evaluator
        self._runtime_tag = runtime_tag
        self._manifest_digest = manifest_digest
        self._idle_poll_s = idle_poll_s
        self._join_timeout_s = join_timeout_s
        # Stored on every job this process queues; the startup interrupt spares these jobs.
        self.runner_id = uuid4()
        # Insertion order is queue order.
        self._held: dict[UUID, _Held] = {}
        self._held_lock = threading.Lock()
        # Touched only by the runner thread.
        self._pending: _Outcome | None = None
        self._wake = threading.Event()
        self._stopping = threading.Event()
        self._interrupted = False
        self._thread: threading.Thread | None = None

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

    def submit(self, job: UUID, secret: bytes, inp: EvaluationInput) -> None:
        """Hold a queued job; called once the transaction that queued it has committed."""
        with self._held_lock:
            self._held[job] = _Held(secret, inp)
        self._wake.set()

    def holds(self, job: UUID) -> bool:
        """Whether the input of a job is still in memory."""
        with self._held_lock:
            return job in self._held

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

    def _idle(self) -> None:
        self._wake.wait(self._idle_poll_s)

    def _loop(self) -> None:
        while not self._stopping.is_set():
            # Cleared before looking at the queue, so a job queued meanwhile still wakes it.
            self._wake.clear()
            if not self._interrupted:
                self._interrupt()
            # A finished job is recorded before anything else is claimed.
            if not self._settle():
                self._idle()
                continue
            following = self._next()
            if following is None:
                self._idle()
                continue
            self._run(*following)

    def _next(self) -> tuple[UUID, _Held] | None:
        """The oldest held job still queued. The input of every held job that left the queue
        (erased with its privacy scope, or failed) is dropped here, between two runs."""
        with self._held_lock:
            held = list(self._held.items())
        if not held:
            return None
        try:
            queued = self._value(
                "SELECT cv.ai_job_held_v1(%s,%s)",
                ([job for job, _ in held], [entry.secret for _, entry in held]),
            )
        except (PersistenceError, AuthenticationError) as error:
            logger.warning("AI_QUEUE_CHECK_FAILED code=%s", error)
            return None
        still = {UUID(str(job)) for job in queued}
        for job, _ in held:
            if job not in still:
                logger.info("AI_INPUT_DROPPED job=%s", job)
                self._drop(job)
        return next(((job, entry) for job, entry in held if job in still), None)

    def _run(self, job: UUID, held: _Held) -> None:
        try:
            AiJob.model_validate(
                self._value("SELECT cv.ai_job_claim_v1(%s,%s)", (job, held.secret))
            )
        except (PersistenceError, AuthenticationError) as error:
            if str(error) in SETTLED:
                self._drop(job)
            else:
                logger.warning("AI_CLAIM_FAILED job=%s code=%s", job, error)
                self._idle()
            return
        # Claimed: the input leaves the queue and lives only as long as this run.
        self._drop(job)
        code = RUNNER_FAILED
        proposal: dict[str, Any] | None = None
        try:
            draft = self._evaluator(held.inp)
            proposal = {
                **draft.model_dump(mode="json"),
                "runtime_tag": self._runtime_tag,
                "manifest_digest": self._manifest_digest,
            }
        except LocalAIError as error:
            logger.info("AI_JOB_FAILED job=%s code=%s", job, error.code)
            code = error.code
        except Exception:
            # Never a CV text in the log: the exception names code locations only.
            logger.exception("AI_JOB_CRASHED job=%s", job)
        self._pending = _Outcome(job, held.secret, proposal, code)

    def _settle(self) -> bool:
        """Record the pending outcome. False while the database cannot take it yet; the job
        stays running meanwhile and is recorded on a later pass."""
        while self._pending is not None:
            outcome = self._pending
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
                self._pending = None
                break
            except (PersistenceError, AuthenticationError) as error:
                code = str(error)
            if code in SETTLED:
                # Interrupted meanwhile, or erased with its privacy scope.
                self._pending = None
            elif code in RETRYABLE:
                logger.warning("AI_OUTCOME_DEFERRED job=%s code=%s", outcome.job, code)
                return False
            elif outcome.proposal is not None:
                logger.warning("AI_PROPOSAL_NOT_STORED job=%s code=%s", outcome.job, code)
                failed = OUTPUT_INVALID if code == "AI_PROPOSAL_INVALID" else RUNNER_FAILED
                self._pending = _Outcome(outcome.job, outcome.secret, None, failed)
            else:
                # A defect, not a passing condition: the next startup fails the job.
                logger.warning("AI_FAIL_NOT_RECORDED job=%s code=%s", outcome.job, code)
                self._pending = None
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

    def create(self, proof: str, key: UUID, application: UUID) -> AiJob:
        reason = self.unavailable_reason()
        runner = self.runner
        if reason is not None or runner is None:
            return self._replay(proof, key, application, reason or RUNNER_STOPPED)
        secret = secrets.token_bytes(SECRET_BYTES)
        with self.assessments.transaction(proof) as tx:
            created = self.assessments.value(
                tx,
                "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
                (application, key, runner.runner_id, secret_digest(secret)),
            )
            job = AiJob.model_validate(created["job"])
            if created["replayed"]:
                return job
            source = self.assessments.value(
                tx,
                "SELECT cv.ai_assessment_source_v1(%s,%s::cv.digest)",
                (application, self.definition),
            )
            built = evaluation_input(source)
            if isinstance(built, str):
                # Nothing to read: the job is recorded as failed, never left queued.
                return AiJob.model_validate(
                    self.assessments.value(
                        tx, "SELECT cv.ai_job_fail_v1(%s,%s,%s)", (job.id, secret, built)
                    )
                )
        # Handed over once committed: the runner only ever claims the jobs it holds.
        runner.submit(job.id, secret, built)
        return job

    def _replay(self, proof: str, key: UUID, application: UUID, reason: str) -> AiJob:
        """While AI cannot run, a resent request still gets its job back; a new one is 409."""
        with self.assessments.transaction(proof) as tx:
            # Who may ask and which application come first: 401/403/404 before 409.
            replayed = self.assessments.value(
                tx, "SELECT cv.ai_job_replay_v1(%s,%s)", (application, key)
            )["job"]
        if replayed is not None:
            return AiJob.model_validate(replayed)
        error = fail("AI_UNAVAILABLE")
        error.record["reason"] = reason
        raise error

    def latest(self, proof: str, application: UUID) -> AiAssessmentLatest:
        with self.assessments.transaction(proof) as tx:
            value = self.assessments.value(
                tx, "SELECT cv.ai_assessment_latest_v1(%s)", (application,)
            )
        return AiAssessmentLatest.model_validate(value)
