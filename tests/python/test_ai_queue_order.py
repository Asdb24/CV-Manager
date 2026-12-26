"""The keyword queue order (screening.ai_queue_order = "keyword"): cohort_order on its own,
then the runner that seals cohorts (AiJobRunner._take), without a database or a model."""

from __future__ import annotations

import logging
import random
import threading
import time
from collections.abc import Callable, Sequence
from typing import Any
from uuid import UUID, uuid4

import pytest
from cv_api import ai_assessments, ai_queue_order
from cv_api.ai_assessments import AiJobRunner
from cv_api.ai_queue_order import MAX_PROFILES, Queued, cohort_order
from cv_foundation.database import PersistenceError
from cv_worker.keyword_rank import KeywordProfile, profile_from
from cv_worker.local_ai.ai1 import CriterionBrief, EvaluationInput
from cv_worker.local_ai.citations import without_name
from cv_worker.local_ai.pipeline import Done, Lease, Outcome
from cv_worker.local_ai.supervisor import LocalAIError, ModelClient, ModelRole

WAIT_S = 10.0

STRONG = "Kế toán thuế 3 năm: kê khai thuế GTGT, TNDN; lập báo cáo tài chính (BCTC) trên MISA."
MIDDLE = "Kế toán viên 1 năm, nhập chứng từ trên MISA."
WEAK = "Nhân viên bán hàng, chăm sóc khách hàng tại cửa hàng."
NONE = "Phục vụ bàn tại nhà hàng, pha chế đồ uống."


def brief(key: str, title: str, description: str) -> CriterionBrief:
    return CriterionBrief.model_validate(
        {
            "key": key,
            "title": title,
            "description": description,
            "levels": [
                {"level": level, "description": f"Mức {level}", "duration": None}
                for level in range(1, 6)
            ],
            "evidence_requirement": "Dự án có thời gian cụ thể.",
        }
    )


RUBRIC = [
    brief("tax", "Kế toán thuế", "Kê khai thuế GTGT, TNDN đúng hạn."),
    brief("report", "Lập báo cáo tài chính", "Lập BCTC theo VAS trên MISA."),
]


def evaluation(
    cv: str, criteria: list[CriterionBrief] | None = None, jd: str = "Tuyển kế toán."
) -> EvaluationInput:
    return EvaluationInput(
        position_title="Kế toán",
        jd_text=jd,
        criteria=criteria or RUBRIC,
        pages=[cv],
    )


def queued(seq: int, cv: str, run: UUID | None, **kwargs: Any) -> Queued:
    return Queued(uuid4(), seq, run, evaluation(cv, **kwargs))


def order(items: Sequence[Queued], profiles: dict[Any, KeywordProfile] | None = None) -> list[int]:
    """The cohort's order as arrival numbers."""
    by_job = {item.job: item.seq for item in items}
    ranked = cohort_order(items, {} if profiles is None else profiles, lambda: False)
    return [by_job[job] for job in ranked.jobs]


def test_a_run_group_goes_by_keyword_match_then_arrival() -> None:
    run = uuid4()
    items = [queued(0, WEAK, run), queued(1, MIDDLE, run), queued(2, STRONG, run)]
    items.append(queued(3, NONE, run))
    assert order(items) == [2, 1, 0, 3]
    result = cohort_order(items, {}, lambda: False)
    assert (result.groups, result.ranked) == (1, 4)


def test_ties_and_all_zero_scores_keep_arrival_order() -> None:
    run = uuid4()
    assert order([queued(i, STRONG, run) for i in range(4)]) == [0, 1, 2, 3]
    assert order([queued(i, cv, run) for i, cv in enumerate([WEAK, NONE, WEAK])]) == [0, 1, 2]


def test_an_empty_profile_keeps_arrival_order() -> None:
    proxies = [
        brief("a", "Sinh viên Hà Nội", "Tốt nghiệp đại học"),
        brief("b", "Đã có gia đình", ""),
    ]
    run = uuid4()
    items = [queued(i, cv, run, criteria=proxies, jd="") for i, cv in enumerate([WEAK, STRONG])]
    profiles: dict[Any, KeywordProfile] = {}
    assert order(items, profiles) == [0, 1]
    assert [profile.groups for profile in profiles.values()] == [()]


def test_single_application_jobs_are_never_ranked_and_keep_their_place() -> None:
    run = uuid4()
    # A single job first, then the run: the run cannot pass it.
    assert order([queued(0, WEAK, None), queued(1, WEAK, run), queued(2, STRONG, run)]) == [0, 2, 1]
    # Between run jobs: it keeps its exact slot, whatever its CV; the run fills its own slots.
    items = [queued(0, WEAK, run), queued(1, STRONG, None), queued(2, STRONG, run)]
    assert order(items) == [2, 1, 0]
    assert cohort_order(items, {}, lambda: False).ranked == 2
    # Run jobs 1-4, a single job 5, run jobs 6-10: the single job still goes fifth, and the
    # strongest run CVs (6, 9) take the run's first slots.
    cvs = [WEAK, NONE, WEAK, NONE, None, STRONG, NONE, MIDDLE, STRONG, WEAK]
    items = [queued(i, cv or WEAK, None if cv is None else run) for i, cv in enumerate(cvs, 1)]
    taken = order(items)
    assert taken.index(5) == 4
    assert taken[:2] == [6, 9] and taken[2] == 8
    # Single jobs among themselves: arrival order, never by score.
    assert order([queued(i, cv, None) for i, cv in enumerate([NONE, WEAK, STRONG])]) == [0, 1, 2]


def test_two_runs_on_one_position_are_not_merged() -> None:
    first, later = uuid4(), uuid4()
    items = [
        queued(0, WEAK, first),
        queued(1, WEAK, later),
        queued(2, STRONG, first),
        queued(3, STRONG, later),
    ]
    # Each run is ranked apart, in its own slots: the later run's strong CV never takes the
    # earlier run's first slot.
    assert order(items) == [2, 3, 0, 1]
    assert cohort_order(items, {}, lambda: False).groups == 2


def test_a_run_whose_rubric_differs_is_its_own_group() -> None:
    run = uuid4()
    other = [brief("sales", "Bán hàng", "Chăm sóc khách hàng")]
    items = [queued(0, WEAK, run), queued(1, STRONG, run, criteria=other), queued(2, STRONG, run)]
    assert order(items) == [2, 1, 0]


def test_the_same_cohort_in_any_input_order_gives_the_same_order() -> None:
    run = uuid4()
    items = [queued(i, cv, run) for i, cv in enumerate([WEAK, STRONG, NONE, MIDDLE, STRONG])]
    items.append(queued(5, STRONG, None))
    expected = cohort_order(items, {}, lambda: False).jobs
    shuffler = random.Random(5)  # noqa: S311  # a fixed shuffle, not a secret
    for _ in range(10):
        shuffled = list(items)
        shuffler.shuffle(shuffled)
        assert cohort_order(shuffled, {}, lambda: False).jobs == expected


def test_stopping_midway_gives_arrival_order() -> None:
    run = uuid4()
    items = [queued(i, cv, run) for i, cv in enumerate([WEAK, NONE, STRONG])]
    calls = iter([False, True])
    result = cohort_order(items, {}, lambda: next(calls, True))
    assert [item.job for item in items] == result.jobs
    assert result.ranked == 0


def test_the_ranker_reads_the_cv_as_ai1_reads_it() -> None:
    run = uuid4()
    # Keywords only in a personal attribute's value: AI 1 never reads it (as_ai1_reads), so
    # it lifts nothing.
    attribute = f"{WEAK}\nQuê quán: Kế toán thuế, kê khai thuế GTGT, BCTC, MISA"
    items = [queued(0, WEAK, run), queued(1, attribute, run), queued(2, STRONG, run)]
    assert order(items) == [2, 0, 1]
    # The name heading is hidden once before EvaluationInput is built: a longer name does not
    # lengthen the CV, so twins that differ only in it tie and keep arrival order.
    twins = [queued(0, without_name([f"Trần Thị Bình Minh Châu\n{STRONG}"])[0], run)]
    twins += [queued(1, without_name([f"Lê Na\n{STRONG}"])[0], run), queued(2, WEAK, run)]
    assert order(twins) == [0, 1, 2]


def test_a_profile_is_built_once_per_group(monkeypatch: pytest.MonkeyPatch) -> None:
    built: list[int] = []

    def counting(*args: Any) -> KeywordProfile:
        built.append(1)
        return profile_from(*args)

    monkeypatch.setattr(ai_queue_order, "profile_from", counting)
    run = uuid4()
    profiles: dict[Any, KeywordProfile] = {}
    order([queued(i, cv, run) for i, cv in enumerate([WEAK, STRONG, MIDDLE])], profiles)
    order([queued(i, cv, run) for i, cv in enumerate([STRONG, WEAK])], profiles)
    assert len(built) == 1 and len(profiles) == 1
    for _ in range(MAX_PROFILES + 3):
        other = uuid4()
        order([queued(0, WEAK, other), queued(1, STRONG, other)], profiles)
    assert len(profiles) == MAX_PROFILES


def test_a_cohort_of_100_cvs_is_ordered_within_one_second() -> None:
    shuffler = random.Random(11)  # noqa: S311  # synthetic text, not a secret
    words = (STRONG + " " + MIDDLE + " " + WEAK + " " + NONE).split()
    run = uuid4()
    items = []
    for seq in range(100):
        text: list[str] = []
        while sum(len(word) + 1 for word in text) < 2400:
            text.append(shuffler.choice(words))
        items.append(queued(seq, " ".join(text), run))
    started = time.perf_counter()
    result = cohort_order(items, {}, lambda: False)
    elapsed = time.perf_counter() - started
    assert sorted(result.jobs) == sorted(item.job for item in items)
    assert elapsed <= 1.0, elapsed


# The runner. The database is stubbed: every held job is still queued, every claim and check
# succeeds, every outcome is accepted.


def claimed_job(job: UUID) -> dict[str, Any]:
    return {
        "id": str(job),
        "application_id": str(uuid4()),
        "state": "running",
        "error_code": None,
        "created_at": "2026-12-17T08:00:00+00:00",
        "finished_at": None,
    }


def database(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
    if "ai_job_held_v1" in statement or "ai_job_running_v1" in statement:
        return [str(job) for job in parameters[0]]
    if "ai_job_claim_v1" in statement:
        return claimed_job(parameters[0])
    return 0


class Recording:
    """An evaluator that records the CV of each lease per batch; the first batch waits for
    `release`. Every job fails with a code, so no proposal needs building."""

    def __init__(self) -> None:
        self.batches: list[list[str]] = []
        self.started = threading.Event()
        self.release = threading.Event()

    def __call__(
        self, leases: Sequence[Lease], on_done: Done, *, whole: bool = False
    ) -> list[Outcome]:
        self.batches.append([lease().pages[0] for lease in leases])
        if len(self.batches) == 1:
            self.started.set()
            self.release.wait(WAIT_S)
        return [LocalAIError("AI_TEST_DONE") for _ in leases]

    def run(self, role: ModelRole, work: Callable[[ModelClient], object], budget_ms: int) -> object:
        return None

    def stop(self) -> None:
        self.release.set()


def runner(mode: str = "keyword", batch: int = 2, evaluator: Any = None) -> AiJobRunner:
    made = AiJobRunner(
        object(),  # type: ignore[arg-type]  # never used: the database answer is stubbed
        evaluator or Recording(),
        runtime_tag="synthetic",
        manifest_digest="d" * 64,
        batch_max_jobs=batch,
        idle_poll_s=0.02,
        task_ttl_s=60.0,
        queue_order=mode,  # type: ignore[arg-type]
    )
    made._value = database  # type: ignore[method-assign]
    made._interrupted = True
    return made


def submit(made: AiJobRunner, cvs: Sequence[str], run: UUID | None) -> list[UUID]:
    jobs = [uuid4() for _ in cvs]
    for job, cv in zip(jobs, cvs, strict=True):
        made.submit(job, b"s" * 32, evaluation(cv), run=run)
    return jobs


def claim(made: AiJobRunner, jobs: Sequence[UUID]) -> None:
    """As a successful claim does: the job leaves the held queue."""
    for job in jobs:
        made._drop(job)


def test_arrival_mode_takes_the_oldest_jobs_as_before() -> None:
    made, run = runner("arrival", batch=2), uuid4()
    jobs = submit(made, [WEAK, NONE, STRONG, MIDDLE, STRONG], run)
    assert made._next() == jobs[:2]
    claim(made, jobs[:2])
    assert made._next() == jobs[2:4]
    assert made._order == [] and made._profiles == {}


def test_an_invalid_queue_order_is_refused() -> None:
    with pytest.raises(ValueError, match="AI_QUEUE_ORDER_INVALID"):
        runner("by_score")


def test_no_job_is_passed_by_a_job_of_a_later_cohort() -> None:
    made, run = runner(batch=2), uuid4()
    first = submit(made, [WEAK, NONE, WEAK], run)
    assert made._next() == first[:2]
    claim(made, first[:2])
    later = submit(made, [STRONG, STRONG, STRONG], run)
    # The last job of the first cohort goes before every later, higher-scoring job.
    assert made._next() == [first[2], later[0]]
    claim(made, [first[2], later[0]])
    assert made._next() == later[1:]


def test_a_cohort_is_taken_in_keyword_order_across_batches() -> None:
    made, run = runner(batch=2), uuid4()
    jobs = submit(made, [WEAK, MIDDLE, NONE, STRONG], run)
    assert made._next() == [jobs[3], jobs[1]]
    claim(made, [jobs[3], jobs[1]])
    assert made._next() == [jobs[0], jobs[2]]


def test_a_job_whose_claim_answered_later_stays_in_front() -> None:
    made, run = runner(batch=2), uuid4()
    submit(made, [WEAK, NONE, NONE], run)
    front = made._next()
    made._claim = lambda job: "later"  # type: ignore[method-assign]
    made._run(front)
    submit(made, [STRONG], run)
    assert made._next() == front


def test_an_erased_job_leaves_the_order() -> None:
    made, run = runner(batch=1), uuid4()
    jobs = submit(made, [STRONG, WEAK, MIDDLE], run)
    assert made._next() == [jobs[0]]
    made._value = lambda statement, parameters=(): (  # type: ignore[method-assign]
        [str(job) for job in parameters[0] if job != jobs[0]]
        if "ai_job_held_v1" in statement
        else database(statement, parameters)
    )
    assert made._next() == [jobs[2]]
    assert jobs[0] not in made._order and not made.holds(jobs[0])


def test_a_dropped_job_is_recorded_as_withdrawn() -> None:
    made, run = runner(batch=1), uuid4()
    jobs = submit(made, [STRONG, WEAK, MIDDLE], run)
    assert made._next() == [jobs[0]]
    failed: list[tuple[Any, ...]] = []

    def stub(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        if "ai_job_held_v1" in statement:
            return [str(job) for job in parameters[0] if job != jobs[0]]
        if "ai_job_fail_v1" in statement:
            failed.append(parameters)
            return 0
        return database(statement, parameters)

    made._value = stub  # type: ignore[method-assign]
    assert made._next() == [jobs[2]]
    assert failed == [(jobs[0], b"s" * 32, "AI_JOB_WITHDRAWN")]
    assert made._pending == []
    assert not made.holds(jobs[0])


def test_a_dropped_job_whose_settlement_defers_holds_back_the_next_batch() -> None:
    made, run = runner(batch=1), uuid4()
    jobs = submit(made, [STRONG, WEAK], run)
    attempts: list[tuple[Any, ...]] = []

    def stub(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        if "ai_job_held_v1" in statement:
            return [str(job) for job in parameters[0] if job != jobs[0]]
        if "ai_job_fail_v1" in statement:
            attempts.append(parameters)
            if len(attempts) == 1:
                raise PersistenceError("DATABASE_UNAVAILABLE")
            return 0
        return database(statement, parameters)

    made._value = stub  # type: ignore[method-assign]
    assert made._next() == []
    assert not made.holds(jobs[0])
    assert len(made._pending) == 1
    assert made._pending[0].job == jobs[0] and made._pending[0].code == "AI_JOB_WITHDRAWN"
    assert made._settle() is True
    assert made._pending == []
    assert made._next() == [jobs[1]]


def test_a_claim_the_database_failed_is_gone() -> None:
    made, run = runner(batch=1), uuid4()
    [job] = submit(made, [STRONG], run)

    def stub(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        if "ai_job_claim_v1" in statement:
            return {
                **claimed_job(parameters[0]),
                "state": "failed",
                "error_code": "AI_JOB_WITHDRAWN",
                "finished_at": "2026-12-17T08:01:00+00:00",
            }
        return database(statement, parameters)

    made._value = stub  # type: ignore[method-assign]
    assert made._claim(job) == "gone"
    assert not made.holds(job)


def test_the_running_batch_is_never_reordered() -> None:
    evaluator = Recording()
    made, run = runner(batch=2, evaluator=evaluator), uuid4()
    submit(made, ["A " + WEAK, "B " + WEAK, "C " + WEAK], run)
    made.start()
    try:
        assert evaluator.started.wait(WAIT_S)
        # A top-score CV queued while the batch runs waits for the next batch.
        submit(made, ["D " + STRONG], run)
        evaluator.release.set()
        deadline = time.monotonic() + WAIT_S
        while len(evaluator.batches) < 2:
            assert time.monotonic() < deadline
            time.sleep(0.01)
    finally:
        made.stop()
    assert [[cv[0] for cv in batch] for batch in evaluator.batches] == [["A", "B"], ["C", "D"]]


MARKER = "Kế toán thuế MARKER-7F3A"


def test_an_ordering_error_falls_back_to_arrival_and_logs_types_only(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def broken(*_: Any) -> Any:
        raise RuntimeError(MARKER)

    monkeypatch.setattr(ai_assessments, "cohort_order", broken)
    caplog.set_level(logging.INFO, logger="cv_api")
    made, run = runner(batch=3), uuid4()
    jobs = submit(made, [WEAK, STRONG, MIDDLE], run)
    assert made._next() == jobs
    failed = [r.getMessage() for r in caplog.records if "AI_QUEUE_ORDER" in r.getMessage()]
    assert len(failed) == 1 and failed[0].startswith("AI_QUEUE_ORDER_FAILED jobs=3\n")
    assert "RuntimeError" in failed[0]
    # Code lines may name the constant; its value never appears.
    assert "7F3A" not in caplog.text
