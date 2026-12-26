"""The step a running AI job has reached, from the runner's memory to the screening board."""

from __future__ import annotations

import threading
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from cv_foundation.ai_proposal_contracts import AiJobStep
from cv_foundation.screening_contracts import board, running_job_ids, with_steps
from cv_worker.local_ai.pipeline import Done, Lease, Outcome, StepTold
from cv_worker.local_ai.supervisor import LocalAIError, ModelClient, ModelRole
from test_ai_queue_order import NONE, STRONG, WAIT_S, runner, submit
from test_screening_contracts import item, source

# What the pipeline tells in a batch of two, in order (pipeline.StepTold), then the outcome of
# lease 0 alone, as a pipeline reports an item final before the batch ends.
TOLD: list[tuple[int, AiJobStep | None]] = [
    (0, "quotes"),
    (0, "quotes_done"),
    (1, "quotes"),
    (1, None),
    (0, "levels"),
    (0, "levels_done"),
]


class Stepping:
    """An evaluator that tells the runner TOLD and, after each step and after lease 0's
    outcome, records what the runner reports for the batch's jobs."""

    def __init__(self) -> None:
        self.tell: StepTold | None = None
        self.seen: list[dict[int, AiJobStep]] = []
        self.jobs: list[UUID] = []
        self.report: Callable[[], dict[UUID, tuple[AiJobStep, datetime]]] | None = None
        self.finished = threading.Event()

    def listen(self, on_step: StepTold) -> None:
        self.tell = on_step

    def _look(self) -> None:
        assert self.report is not None
        steps = self.report()
        self.seen.append({i: steps[job][0] for i, job in enumerate(self.jobs) if job in steps})

    def __call__(
        self, leases: Sequence[Lease], on_done: Done, *, whole: bool = False
    ) -> list[Outcome]:
        assert self.tell is not None
        for index, step in TOLD:
            self.tell(index, step)
            self._look()
        on_done(0, LocalAIError("AI_TEST_DONE"))
        self._look()
        # Told after its outcome: not kept.
        self.tell(0, "levels")
        self._look()
        self.finished.set()
        return [LocalAIError("AI_TEST_DONE") for _ in leases]

    def run(self, role: ModelRole, work: Callable[[ModelClient], object], budget_ms: int) -> object:
        return None

    def stop(self) -> None:
        self.finished.set()


def test_the_runner_keeps_each_jobs_step_while_its_batch_runs() -> None:
    evaluator = Stepping()
    made = runner("arrival", batch=2, evaluator=evaluator)
    jobs = submit(made, [STRONG, NONE], None)
    evaluator.jobs = jobs
    evaluator.report = lambda: made.steps(jobs)
    made.start()
    try:
        assert evaluator.finished.wait(WAIT_S)
    finally:
        made.stop()
    assert evaluator.seen == [
        {0: "quotes"},
        {0: "quotes_done"},
        {0: "quotes_done", 1: "quotes"},
        # A turn that kept no quote, or failed, clears the step: the job is not said to wait.
        {0: "quotes_done"},
        {0: "levels"},
        {0: "levels_done"},
        # A final outcome takes the job's step away at once.
        {},
        {},
    ]
    # Nothing is kept once the batch is over.
    assert made.steps(jobs) == {}
    assert made._batch == [] and made._steps == {}


def test_a_step_outside_a_job_batch_is_not_kept() -> None:
    made = runner("arrival", batch=2)
    # A model task's batch (fairness twins) has no job of the board.
    made._step(0, "quotes")
    assert made._steps == {}
    job = uuid4()
    made._batch = [job]
    # A job whose outcome is already final has left the running batch.
    made._step(0, "quotes")
    assert made._steps == {}
    made._running[job] = object()  # type: ignore[assignment]
    made._step(0, "quotes")
    [(step, since)] = made.steps([job, uuid4()]).values()
    assert step == "quotes" and since.tzinfo is UTC
    made._step(0, None)
    assert made.steps([job]) == {}


def _running_item(rubric_id: Any) -> dict[str, Any]:
    row = item(rubric_id, levels=None, newer_job="running")
    row["ai_job"]["started_at"] = "2026-12-18T10:00:00+00:00"
    return row


def test_steps_reach_only_running_jobs_and_change_nothing_else() -> None:
    rid = uuid4()
    running = _running_item(rid)
    queued = item(rid, levels=None, newer_job="queued")
    done = item(rid, levels={"a": 3, "b": 4})
    read = board(source([running, queued, done], rid))
    running_id = UUID(running["ai_job"]["id"])
    assert running_job_ids(read) == [running_id]
    since = datetime(2026, 12, 18, 10, 1, tzinfo=UTC)
    stepped = with_steps(
        read,
        {
            running_id: ("levels", since),
            # A job that is not running here is never given a step.
            UUID(queued["ai_job"]["id"]): ("quotes", since),
        },
    )
    rows = {str(row.application_id): row for row in stepped.items}
    job = rows[running["application_id"]].ai_job
    assert job is not None and job.step == "levels" and job.step_started_at == since
    assert rows[queued["application_id"]].ai_job.step is None  # type: ignore[union-attr]
    # Order and every other field stay as read.
    assert [r.application_id for r in stepped.items] == [r.application_id for r in read.items]
    unstepped = stepped.model_copy(
        update={
            "items": [
                r.model_copy(
                    update={
                        "ai_job": None
                        if r.ai_job is None
                        else r.ai_job.model_copy(update={"step": None, "step_started_at": None})
                    }
                )
                for r in stepped.items
            ]
        }
    )
    assert unstepped == read
    assert with_steps(read, {}) is read


def test_a_running_job_on_the_pinned_rubric_gets_its_step_too() -> None:
    rid = uuid4()
    pinned = _running_item(uuid4())
    pinned["pinned_job"] = {**pinned["ai_job"], "id": str(uuid4())}
    pinned["ai_job"] = None
    read = board(source([pinned], rid))
    [job_id] = running_job_ids(read)
    since = datetime(2026, 12, 18, 10, 2, tzinfo=UTC)
    [row] = with_steps(read, {job_id: ("quotes", since)}).items
    assert row.pinned_job is not None and row.pinned_job.step == "quotes"
