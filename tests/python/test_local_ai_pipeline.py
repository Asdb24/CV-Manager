"""The evaluation pipeline over stub models: order, quote checking, suggestions, deadline,
and batches (one start per model, a budget per CV that counts loading and stopping, a failing
CV never fails the others, a memory breach fails the CV that caused it, a withdrawn input never
reaches a model, each outcome is told as soon as it is final)."""

import gc
import json
import weakref
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from cv_foundation.ai_proposal_contracts import AiJobStep, AiProposalDraft
from cv_foundation.settings import LocalAISettings
from cv_worker.local_ai import pipeline, prompts
from cv_worker.local_ai.ai1 import (
    CHAT_PATH,
    Ai1Quote,
    EvaluationInput,
    ReviewedFact,
    criterion_groups,
    task_budget_ms,
    validated_quotes,
)
from cv_worker.local_ai.citations import REDACTED, Quote
from cv_worker.local_ai.devices import SYSTEMONE_PATH
from cv_worker.local_ai.pipeline import DeadlineClient, evaluate, evaluate_batch, evaluate_leased
from cv_worker.local_ai.supervisor import (
    LocalAIError,
    LocalAIPaths,
    ModelClient,
    ModelFile,
    ModelRole,
    Supervisor,
)
from test_local_ai_ai1 import (
    PAGES,
    Responder,
    StubClient,
    chat_body,
    evaluation,
    is_closing,
    local_ai_settings,
    output,
    request_keys,
)
from test_local_ai_ai2 import answer, spread, systemone_body
from test_local_ai_supervisor import FakeLauncher, option
from test_local_ai_supervisor import settings as supervisor_settings

PYTHON_FACT = UUID("00000000-0000-4000-8000-000000000001")
OTHER_PAGE_FACT = UUID("00000000-0000-4000-8000-000000000002")
NAME_FACT = UUID("00000000-0000-4000-8000-000000000003")
SQL_FACT = UUID("00000000-0000-4000-8000-000000000004")
PYTHON_QUOTE = "3 năm lập trình Python"


class StubSupervisor(Supervisor):
    def __init__(self, clients: dict[ModelRole, StubClient]) -> None:
        self.clients = clients
        self.events: list[str] = []
        self.deadlines: list[float | None] = []

    @contextmanager
    def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
        self.events.append(f"start {role}")
        self.deadlines.append(deadline)
        try:
            yield self.clients[role]
        finally:
            self.events.append(f"stop {role}")


def ai2_responder(levels: dict[str, dict[str, object]]) -> Responder:
    """Answers per criterion title found in the state."""

    def respond(_path: str, body: dict[str, object]) -> dict[str, object]:
        state = json.loads(str(body["state"]))
        return systemone_body(levels[state["criterion"]["title"]])

    return respond


def facts() -> list[ReviewedFact]:
    start = PAGES[0].index("3 năm")
    sql = PAGES[1].index("SQL")
    return [
        ReviewedFact(review_id=PYTHON_FACT, page=1, start=start, end=start + 5),
        ReviewedFact(review_id=OTHER_PAGE_FACT, page=2, start=start, end=start + 5),
        ReviewedFact(review_id=NAME_FACT, page=1, start=0, end=6),
        ReviewedFact(review_id=SQL_FACT, page=2, start=sql, end=sql + 3),
        # The same review twice must not be suggested twice.
        ReviewedFact(review_id=PYTHON_FACT, page=1, start=start + 2, end=start + 8),
    ]


def run(
    ai1_output: dict[str, Any],
    levels: dict[str, dict[str, object]] | None = None,
) -> tuple[AiProposalDraft, StubSupervisor]:
    supervisor = StubSupervisor(
        {
            ModelRole.AI1: StubClient(lambda _path, _body: chat_body(ai1_output)),
            ModelRole.AI2: StubClient(ai2_responder(levels or {})),
        }
    )
    return evaluate(supervisor, evaluation(facts()), local_ai_settings()), supervisor


def test_full_evaluation_runs_one_model_at_a_time() -> None:
    draft, supervisor = run(
        output(
            python=[
                (1, PYTHON_QUOTE),
                (1, "5 năm lập trình Python"),  # fabricated
                (1, f"Email: {REDACTED}"),  # over a contact span
            ],
            sql=[(2, "Kỹ năng: SQL, Git")],
        ),
        {
            "Kinh nghiệm Python": answer(spread(p4=0.8, p3=0.2)),
            "Kỹ năng SQL": answer(spread(p3=0.5, p2=0.45, p1=0.05)),
        },
    )
    assert supervisor.events == ["start ai1", "stop ai1", "start ai2", "stop ai2"]
    assert draft.rejected_quotes == 2
    python, sql = draft.criteria
    assert (python.criterion_key, python.level, python.reason) == ("python", 4, "scored")
    [quote] = python.quotes
    assert PAGES[0][quote.start : quote.end] == PYTHON_QUOTE and quote.page == 1
    assert python.suggested_review_ids == [PYTHON_FACT]
    assert python.jd_keywords == ["Python"]
    assert (sql.level, sql.reason) == (None, "low_confidence")
    assert sql.probabilities is not None and sql.suggested_review_ids == [SQL_FACT]
    assert draft.summary_vi == "Hồ sơ phù hợp một phần."
    assert draft.verify_items_vi and draft.interview_questions_vi
    paths = [call[0] for call in supervisor.clients[ModelRole.AI2].calls]
    assert paths == [SYSTEMONE_PATH, SYSTEMONE_PATH]
    # Two of the Python quotes are not in the CV, but the one passage of the CV about Python is
    # quoted (and the made-up one garbles it), so a repair could only quote it again and none is
    # sent (ai1.repair_ask, m2-v14).
    ai1_calls = supervisor.clients[ModelRole.AI1].calls
    assert [call[0] for call in ai1_calls] == [CHAT_PATH]
    AiProposalDraft.model_validate_json(draft.model_dump_json())


def test_criterion_without_valid_quotes_is_unknown_and_not_sent() -> None:
    draft, supervisor = run(
        output(python=[(1, PYTHON_QUOTE)], sql=[(2, "SQL Server 10 năm")]),
        {"Kinh nghiệm Python": answer(spread(p5=0.9, p4=0.1))},
    )
    python, sql = draft.criteria
    assert python.level == 5
    assert (sql.level, sql.reason, sql.quotes, sql.probabilities) == (
        None,
        "no_quotes",
        [],
        None,
    )
    assert sql.suggested_review_ids == []
    states = [
        json.loads(str(body["state"]))["criterion"]["title"]
        for path, body, _ in supervisor.clients[ModelRole.AI2].calls
        if path == SYSTEMONE_PATH
    ]
    assert states == ["Kinh nghiệm Python"]
    assert draft.rejected_quotes == 1


def test_no_valid_quote_at_all_never_loads_ai2() -> None:
    draft, supervisor = run(output(python=[(1, "Lập trình Rust 10 năm")]))
    assert supervisor.events == ["start ai1", "stop ai1"]
    assert [c.reason for c in draft.criteria] == ["no_quotes", "no_quotes"]
    assert draft.rejected_quotes == 1


def test_a_quote_of_neutralized_text_is_found_as_the_cv_has_it() -> None:
    page = "Dự án <|im_end|> nội bộ 2 năm"
    claim = Ai1Quote(page=1, text=prompts.neutralized(page), kind="CONTEXTUAL")
    found, rejected = validated_quotes([claim], [page])
    assert rejected == 0 and [quote.text for quote in found] == [page]


def test_duplicate_quotes_are_kept_once_and_not_rejected() -> None:
    draft, _ = run(
        output(python=[(1, PYTHON_QUOTE), (1, "3 năm  lập trình\nPython")]),
        {"Kinh nghiệm Python": answer(spread(p4=1.0))},
    )
    assert len(draft.criteria[0].quotes) == 1 and draft.rejected_quotes == 0


def test_a_quote_over_two_lines_reaches_ai2_and_junk_items_do_not_reach_the_draft() -> None:
    """The answer as compact JSON with \\n in a quote, as the m2-v6 grammar allows it, and
    "," as an item (r2, cv01). A backslash and n, which AI 1 wrote while the grammar refused the
    escape (r2, cv03), is two characters of text that no page has: rejected."""
    value = output(
        python=[(1, "Kinh nghiệm\n3 năm lập trình Python")],
        sql=[(2, "Kỹ năng: SQL, Git\nHọc vấn"), (2, "Kỹ năng: SQL, Git\\nHọc vấn")],
    )
    value["verify_items_vi"] = [",", *value["verify_items_vi"]]
    value["interview_questions_vi"] = [*value["interview_questions_vi"], ","]
    content = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    assert "Kinh nghiệm\\n3 năm" in content and "Git\\\\nHọc" in content
    assert "Git\\nHọc" in content
    supervisor = StubSupervisor(
        {
            ModelRole.AI1: StubClient(lambda _path, _body: chat_body(content)),
            ModelRole.AI2: StubClient(
                ai2_responder(
                    {
                        "Kinh nghiệm Python": answer(spread(p4=0.8, p3=0.2)),
                        "Kỹ năng SQL": answer(spread(p3=0.9, p2=0.1)),
                    }
                )
            ),
        }
    )
    draft = evaluate(supervisor, evaluation(), local_ai_settings())
    assert draft.rejected_quotes == 1
    python, sql = draft.criteria
    assert [q.text for q in python.quotes] == ["Kinh nghiệm\n3 năm lập trình Python"]
    assert [q.text for q in sql.quotes] == ["Kỹ năng: SQL, Git\nHọc vấn"]
    assert (python.level, sql.level) == (4, 3)
    assert draft.verify_items_vi == output()["verify_items_vi"]
    assert draft.interview_questions_vi == output()["interview_questions_vi"]


def test_invalid_ai1_output_stops_before_ai2() -> None:
    broken = output(python=[(1, PYTHON_QUOTE)])
    broken["criteria"].pop()
    with pytest.raises(LocalAIError) as caught:
        run(broken)
    assert caught.value.code == "AI_OUTPUT_INVALID"


def test_invalid_ai2_answer_fails_the_evaluation() -> None:
    with pytest.raises(LocalAIError) as caught:
        run(
            output(python=[(1, PYTHON_QUOTE)]),
            {"Kinh nghiệm Python": answer(spread(p4=0.8, p3=0.2), choice="3")},
        )
    assert caught.value.code == "AI_OUTPUT_INVALID"


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    fake = Clock()
    monkeypatch.setattr(pipeline, "monotonic", fake)
    return fake


def test_slow_ai1_is_a_timeout_and_ai2_never_starts(clock: Clock) -> None:
    settings = local_ai_settings()

    def slow(_path: str, _body: dict[str, object]) -> dict[str, object]:
        clock.now += task_budget_ms(evaluation(), settings) / 1000
        return chat_body(output(python=[(1, PYTHON_QUOTE)]))

    supervisor = StubSupervisor({ModelRole.AI1: StubClient(slow)})
    with pytest.raises(LocalAIError) as caught:
        evaluate(supervisor, evaluation(), settings)
    assert caught.value.code == "AI_TIMEOUT"
    assert supervisor.events == ["start ai1", "stop ai1"]


def test_deadline_covers_both_models(clock: Clock) -> None:
    settings = local_ai_settings()
    budget = task_budget_ms(evaluation(), settings) / 1000

    def ai1(_path: str, _body: dict[str, object]) -> dict[str, object]:
        clock.now += budget - 1
        # Both criteria quoted, so nothing is asked again (ai1.repair_ask).
        return chat_body(output(python=[(1, PYTHON_QUOTE)], sql=[(2, "Kỹ năng: SQL, Git")]))

    def ai2(path: str, _body: dict[str, object]) -> dict[str, object]:
        clock.now += 2
        return {}

    ai2_client = StubClient(ai2)
    supervisor = StubSupervisor({ModelRole.AI1: StubClient(ai1), ModelRole.AI2: ai2_client})
    with pytest.raises(LocalAIError) as caught:
        evaluate(supervisor, evaluation(), settings)
    assert caught.value.code == "AI_TIMEOUT"
    # The first AI 2 request got only the second that was left, and both loads got the deadline.
    [(path, _, timeout_s)] = ai2_client.calls
    assert path == SYSTEMONE_PATH and timeout_s == pytest.approx(1.0)
    assert supervisor.events[-1] == "stop ai2"
    assert supervisor.deadlines == [1000.0 + budget, 1000.0 + budget]


def test_deadline_client_clamps_and_converts_late_failures(clock: Clock) -> None:
    def crash(_path: str, _body: dict[str, object]) -> dict[str, object]:
        clock.now += 10
        raise LocalAIError("AI_CRASHED")

    inner = StubClient(crash)
    with pytest.raises(LocalAIError) as caught:
        DeadlineClient(inner, clock.now + 5).post("/x", {}, 150.0)
    assert caught.value.code == "AI_TIMEOUT"
    assert inner.calls[0][2] == 5.0

    with pytest.raises(LocalAIError) as caught:
        DeadlineClient(inner, clock.now + 60).post("/x", {}, 150.0)
    assert caught.value.code == "AI_CRASHED"

    with pytest.raises(LocalAIError) as caught:
        DeadlineClient(inner, clock.now - 1).post("/x", {}, 150.0)
    assert caught.value.code == "AI_TIMEOUT"
    assert len(inner.calls) == 2


def test_deadline_client_forwards_settle_and_health(clock: Clock) -> None:
    class ProbedClient(StubClient):
        def __init__(self) -> None:
            super().__init__(lambda _path, _body: {})
            self.health_calls: list[float] = []
            self.settled = 0
            self.healthy = True

        def health(self, timeout_s: float) -> bool:
            self.health_calls.append(timeout_s)
            return self.healthy

        def settle(self) -> None:
            self.settled += 1
            super().settle()

    inner = ProbedClient()
    client = DeadlineClient(inner, clock.now + 5)
    client.settle()
    assert inner.settled == 1
    assert client.health(20.0) is True
    assert inner.health_calls == [5.0]
    inner.healthy = False
    assert client.health(2.0) is False
    assert inner.health_calls == [5.0, 2.0]

    clock.now += 5
    assert client.health(2.0) is False
    assert len(inner.health_calls) == 2

    def breach() -> None:
        raise LocalAIError("AI_MEMORY_LIMIT")

    inner.on_settle = breach
    with pytest.raises(LocalAIError) as caught:
        client.settle()
    assert caught.value.code == "AI_MEMORY_LIMIT"


def test_a_start_failure_after_the_deadline_is_a_timeout(clock: Clock) -> None:
    settings = local_ai_settings()

    class SlowStart(StubSupervisor):
        @contextmanager
        def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
            clock.now += task_budget_ms(evaluation(), settings) / 1000
            raise LocalAIError("AI_START_TIMEOUT")
            yield self.clients[role]

    with pytest.raises(LocalAIError) as caught:
        evaluate(SlowStart({}), evaluation(), settings)
    assert caught.value.code == "AI_TIMEOUT"


def test_a_start_failure_within_the_deadline_keeps_its_code() -> None:
    class Missing(StubSupervisor):
        @contextmanager
        def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
            raise LocalAIError("AI_MODEL_MISSING")
            yield self.clients[role]

    with pytest.raises(LocalAIError) as caught:
        evaluate(Missing({}), evaluation(), local_ai_settings())
    assert caught.value.code == "AI_MODEL_MISSING"


# Batches


BAD = "HỎNG-GIẢ-LẬP"
CRASH = "SẬP-GIẢ-LẬP"
SLOW = "CHẬM-GIẢ-LẬP"
STOP = "DỪNG-GIẢ-LẬP"
PYTHON_LINE = "năm lập trình Python"


# Never mentions SQL: a criterion on SQL left without a quote is not asked again
# (ai1.repair_ask), so a batch sends one AI 1 request per CV.
CANDIDATE_PAGE_2 = "Kỹ năng: Git\nHọc vấn\nCử nhân Khoa học Máy tính"


def candidate(years: int, marker: str = "", jd: str | None = None) -> EvaluationInput:
    """A synthetic CV whose Python line names its years, so each proposal shows its input."""
    base = evaluation()
    pages = [f"Ứng viên mẫu {marker}\n{years} {PYTHON_LINE}", CANDIDATE_PAGE_2]
    changes: dict[str, object] = {"pages": pages}
    if jd is not None:
        changes["jd_text"] = jd
    return base.model_copy(update=changes)


def cv_turn(body: dict[str, object]) -> str:
    """The CV turn of an AI 1 request; a repair request has one more turn after it."""
    messages: Any = body["messages"]
    return str(messages[2]["content"])


def quoting(on: Responder | None = None) -> Responder:
    """AI 1 quoting the CV's own Python line; `on` may answer first (or raise) instead."""

    def respond(path: str, body: dict[str, object]) -> dict[str, object]:
        if on is not None:
            special = on(path, body)
            if special:
                return special
        cv = cv_turn(body)
        if BAD in cv:
            return chat_body("{")
        [line] = [x for x in cv.splitlines() if PYTHON_LINE in x]
        return chat_body(output(python=[(1, line)]))

    return respond


def scorer() -> StubClient:
    return StubClient(ai2_responder({"Kinh nghiệm Python": answer(spread(p4=0.8, p3=0.2))}))


def years_of(outcome: object) -> int:
    assert isinstance(outcome, AiProposalDraft), outcome
    [quote] = outcome.criteria[0].quotes
    return int(quote.text.split()[0])


def codes(outcomes: list[pipeline.Outcome]) -> list[object]:
    return [o.code if isinstance(o, LocalAIError) else years_of(o) for o in outcomes]


def batch_settings(**changes: Any) -> LocalAISettings:
    return local_ai_settings(**{"batch_max_jobs": 5, **changes})


def test_a_batch_loads_each_model_once_and_groups_cvs_by_position() -> None:
    writer = StubClient(quoting())
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    inputs = [candidate(1), candidate(2, jd="Cần 5 năm kinh nghiệm Go."), candidate(3)]
    outcomes = evaluate_batch(supervisor, inputs, batch_settings())
    assert supervisor.events == ["start ai1", "stop ai1", "start ai2", "stop ai2"]
    # Results in input order; requests grouped so the two CVs of one position run back to back.
    assert codes(outcomes) == [1, 2, 3]
    asked = [years_of_cv(cv_turn(body)) for _, body, _ in writer.calls]
    assert asked == [1, 3, 2]
    assert all(isinstance(o, AiProposalDraft) and o.criteria[0].level == 4 for o in outcomes)
    # AI 2 only for the criterion with a validated quote, once per CV.
    assert len(supervisor.clients[ModelRole.AI2].calls) == 3


def years_of_cv(cv: str) -> int:
    [line] = [x for x in cv.splitlines() if PYTHON_LINE in x]
    return int(line.split()[0])


def test_a_cv_with_an_answered_failure_keeps_the_model_for_the_others() -> None:
    supervisor = StubSupervisor({ModelRole.AI1: StubClient(quoting()), ModelRole.AI2: scorer()})
    inputs = [candidate(1), candidate(2, BAD), candidate(3)]
    outcomes = evaluate_batch(supervisor, inputs, batch_settings())
    assert codes(outcomes) == [1, "AI_OUTPUT_INVALID", 3]
    assert supervisor.events == ["start ai1", "stop ai1", "start ai2", "stop ai2"]


def leases_of(inputs: list[EvaluationInput]) -> list[pipeline.Lease]:
    return [pipeline._fixed(inp) for inp in inputs]


Told = list[tuple[int, str | None]]


def stepped(
    supervisor: StubSupervisor, inputs: list[EvaluationInput]
) -> tuple[Told, list[pipeline.Outcome]]:
    """Every step told for the batch, as (lease index, step), and the outcomes."""
    told: Told = []
    outcomes = evaluate_leased(
        supervisor,
        leases_of(inputs),
        batch_settings(),
        on_step=lambda index, step: told.append((index, step)),
    )
    return told, outcomes


def test_every_turn_is_told_as_it_starts_and_ends_with_its_step() -> None:
    supervisor = StubSupervisor({ModelRole.AI1: StubClient(quoting()), ModelRole.AI2: scorer()})
    inputs = [candidate(1), candidate(2, jd="Cần 5 năm kinh nghiệm Go."), candidate(3)]
    seen: list[tuple[int, str | None, str]] = []

    def tell(index: int, step: AiJobStep | None) -> None:
        seen.append((index, step, supervisor.events[-1]))

    outcomes = evaluate_leased(supervisor, leases_of(inputs), batch_settings(), on_step=tell)
    assert codes(outcomes) == [1, 2, 3]
    # Lease indexes, in the order the turns run (one position's CVs back to back).
    assert [(index, step) for index, step, _ in seen] == [
        (0, "quotes"),
        (0, "quotes_done"),
        (2, "quotes"),
        (2, "quotes_done"),
        (1, "quotes"),
        (1, "quotes_done"),
        (0, "levels"),
        (0, "levels_done"),
        (2, "levels"),
        (2, "levels_done"),
        (1, "levels"),
        (1, "levels_done"),
    ]
    # Each told while its model is up.
    assert all(event == "start ai1" for _, step, event in seen if str(step).startswith("quotes"))
    assert all(event == "start ai2" for _, step, event in seen if str(step).startswith("levels"))


NO_QUOTE = "KHÔNG-TRÍCH-GIẢ-LẬP"


def no_quote_on(marker: str) -> Responder:
    """AI 1 answering with a quote the CV does not have, so nothing is kept."""

    def respond(_path: str, body: dict[str, object]) -> dict[str, object]:
        if marker in cv_turn(body):
            return chat_body(output(python=[(1, "Câu này không có trong CV")]))
        return {}

    return respond


def test_a_turn_without_a_quote_or_with_a_failure_clears_the_step() -> None:
    writer = StubClient(quoting(no_quote_on(NO_QUOTE)))
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    told, outcomes = stepped(supervisor, [candidate(1), candidate(2, BAD), candidate(3, NO_QUOTE)])
    assert codes(outcomes[:2]) == [1, "AI_OUTPUT_INVALID"]
    no_quote = outcomes[2]
    assert isinstance(no_quote, AiProposalDraft) and no_quote.criteria[0].reason == "no_quotes"
    # Neither the invalid answer nor the CV without a quote is said to wait for AI 2.
    assert told == [
        (0, "quotes"),
        (0, "quotes_done"),
        (1, "quotes"),
        (1, None),
        (2, "quotes"),
        (2, None),
        (0, "levels"),
        (0, "levels_done"),
    ]


def test_a_turn_that_took_the_model_down_clears_the_step_and_starts_again() -> None:
    writer = StubClient(quoting(crash_on(CRASH, "AI_CRASHED")))
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    told, outcomes = stepped(supervisor, [candidate(1, CRASH), candidate(2)])
    assert codes(outcomes) == ["AI_CRASHED", 2]
    assert told == [
        (0, "quotes"),
        (0, None),
        (1, "quotes"),
        (1, "quotes_done"),
        (1, "levels"),
        (1, "levels_done"),
    ]


def crash_on(marker: str, code: str) -> Responder:
    def respond(_path: str, body: dict[str, object]) -> dict[str, object]:
        if marker in cv_turn(body):
            raise LocalAIError(code)
        return {}

    return respond


@pytest.mark.parametrize("code", ["AI_CRASHED", "AI_MEMORY_LIMIT", "AI_TIMEOUT"])
def test_a_model_that_went_down_is_started_again_for_the_rest(code: str) -> None:
    writer = StubClient(quoting(crash_on(CRASH, code)))
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    inputs = [candidate(1), candidate(2, CRASH), candidate(3)]
    outcomes = evaluate_batch(supervisor, inputs, batch_settings())
    assert codes(outcomes) == [1, code, 3]
    assert supervisor.events == [
        "start ai1",
        "stop ai1",
        "start ai1",
        "stop ai1",
        "start ai2",
        "stop ai2",
    ]


class TimedSupervisor(StubSupervisor):
    """Every model start takes `load_s` on the fake clock, and every stop `stop_s`."""

    def __init__(
        self,
        clients: dict[ModelRole, StubClient],
        clock: Clock,
        load_s: float,
        stop_s: float = 0.0,
    ) -> None:
        super().__init__(clients)
        self.clock = clock
        self.load_s = load_s
        self.stop_s = stop_s

    @contextmanager
    def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
        self.clock.now += self.load_s
        try:
            with super().model(role, deadline=deadline) as client:
                yield client
        finally:
            self.clock.now += self.stop_s


def flat_budget(**changes: Any) -> LocalAISettings:
    """Batch settings whose budget is the base alone, every request allowed all of it, so a
    request's timeout is exactly the time its CV has left."""
    return batch_settings(
        task_per_request_ms=0, task_per_criterion_ms=0, request_timeout_ms=120000, **changes
    )


def test_every_cv_has_its_own_budget_and_a_share_of_each_load(clock: Clock) -> None:
    settings = flat_budget()
    budget = settings.task_base_ms / 1000

    def slow(_path: str, body: dict[str, object]) -> dict[str, object]:
        if SLOW in cv_turn(body):
            clock.now += budget
            raise LocalAIError("AI_TIMEOUT")
        return {}

    writer = StubClient(quoting(slow))
    reader = scorer()
    supervisor = TimedSupervisor({ModelRole.AI1: writer, ModelRole.AI2: reader}, clock, 3.0)
    inputs = [candidate(1), candidate(2, SLOW), candidate(3)]
    outcomes = evaluate_batch(supervisor, inputs, settings)
    assert codes(outcomes) == [1, "AI_TIMEOUT", 3]
    # The first start is shared by three CVs (1 s each), the restart only by the last (3 s).
    assert [call[2] for call in writer.calls] == [budget - 1, budget - 1, budget - 4]
    # The AI 2 start is shared by the two CVs left (1.5 s each).
    assert [call[2] for call in reader.calls] == [budget - 2.5, budget - 5.5]
    # A start may take what the most patient CV could pay for its share.
    assert supervisor.deadlines[0] == 1000.0 + 3 * budget


def test_a_cv_whose_share_of_a_slow_start_is_too_large_times_out(clock: Clock) -> None:
    settings = batch_settings()
    budget = task_budget_ms(candidate(1), settings) / 1000
    supervisor = TimedSupervisor(
        {ModelRole.AI1: StubClient(quoting()), ModelRole.AI2: scorer()}, clock, 2 * budget
    )
    outcomes = evaluate_batch(supervisor, [candidate(1), candidate(2)], settings)
    assert codes(outcomes) == ["AI_TIMEOUT", "AI_TIMEOUT"]
    assert supervisor.events == ["start ai1", "stop ai1"]


def test_stopping_a_model_counts_against_the_budget(clock: Clock) -> None:
    """R3 counts unloading: a CV whose time runs out while AI 1 stops fails, and AI 2 never
    starts for it."""
    settings = local_ai_settings()
    budget = task_budget_ms(candidate(1), settings) / 1000

    def slow(path: str, body: dict[str, object]) -> dict[str, object]:
        clock.now += budget - 1
        return quoting()(path, body)

    supervisor = TimedSupervisor(
        {ModelRole.AI1: StubClient(slow), ModelRole.AI2: scorer()}, clock, 0.0, stop_s=2.0
    )
    with pytest.raises(LocalAIError) as caught:
        evaluate(supervisor, candidate(1), settings)
    assert caught.value.code == "AI_TIMEOUT"
    assert supervisor.events == ["start ai1", "stop ai1"]


def test_every_cv_pays_a_share_of_each_stop(clock: Clock) -> None:
    settings = flat_budget()
    budget = settings.task_base_ms / 1000
    reader = scorer()
    supervisor = TimedSupervisor(
        {ModelRole.AI1: StubClient(quoting()), ModelRole.AI2: reader}, clock, 0.0, stop_s=4.0
    )
    outcomes = evaluate_batch(supervisor, [candidate(1), candidate(2)], settings)
    assert codes(outcomes) == [1, 2]
    # The AI 1 stop took 4 s, 2 s for each CV.
    assert [call[2] for call in reader.calls] == [budget - 2, budget - 2]


def test_a_model_that_never_starts_fails_every_cv() -> None:
    class Missing(StubSupervisor):
        @contextmanager
        def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
            self.events.append(f"refuse {role}")
            raise LocalAIError("AI_MODEL_MISSING")
            yield self.clients[role]

    supervisor = Missing({})
    outcomes = evaluate_batch(supervisor, [candidate(1), candidate(2)], batch_settings())
    assert codes(outcomes) == ["AI_MODEL_MISSING"] * 2
    assert supervisor.events == ["refuse ai1"]


def test_an_interruption_fails_the_running_cv_and_every_one_after_it() -> None:
    class Stopping(StubSupervisor):
        stopped = False

        @contextmanager
        def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
            if self.stopped:
                raise LocalAIError("AI_INTERRUPTED")
            with super().model(role, deadline=deadline) as client:
                yield client

    def stop(_path: str, body: dict[str, object]) -> dict[str, object]:
        if STOP in cv_turn(body):
            supervisor.stopped = True
            raise LocalAIError("AI_INTERRUPTED")
        return {}

    supervisor = Stopping({ModelRole.AI1: StubClient(quoting(stop)), ModelRole.AI2: scorer()})
    inputs = [candidate(1), candidate(2, STOP), candidate(3)]
    outcomes = evaluate_batch(supervisor, inputs, batch_settings())
    assert codes(outcomes) == ["AI_INTERRUPTED"] * 3
    assert supervisor.events == ["start ai1", "stop ai1"]


def test_a_breach_seen_on_leaving_voids_the_cv_that_ran_last() -> None:
    """Every answer before the last one settled under the ceiling; only the last can have
    caused a breach seen after it (R2)."""

    class Breach(StubSupervisor):
        @contextmanager
        def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
            with super().model(role, deadline=deadline) as client:
                yield client
            if role == ModelRole.AI1:
                raise LocalAIError("AI_MEMORY_LIMIT")

    supervisor = Breach({ModelRole.AI1: StubClient(quoting()), ModelRole.AI2: scorer()})
    outcomes = evaluate_batch(supervisor, [candidate(1), candidate(2)], batch_settings())
    assert codes(outcomes) == [1, "AI_MEMORY_LIMIT"]


def breach_after(client: StubClient, answers: int) -> None:
    """The memory reading after the given number of answers is over the ceiling, once."""
    seen = False

    def settle() -> None:
        nonlocal seen
        if len(client.calls) == answers and not seen:
            seen = True
            raise LocalAIError("AI_MEMORY_LIMIT")

    client.on_settle = settle


def test_a_breach_seen_right_after_an_answer_fails_that_cv_not_the_next() -> None:
    writer = StubClient(quoting())
    # Over the ceiling while CV 2 was answered, seen before its answer counts.
    breach_after(writer, 2)
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    inputs = [candidate(1), candidate(2), candidate(3)]
    outcomes = evaluate_batch(supervisor, inputs, batch_settings())
    # CV 1 settled under the ceiling and keeps its result; CV 3 runs on a new start.
    assert codes(outcomes) == [1, "AI_MEMORY_LIMIT", 3]
    assert [years_of_cv(cv_turn(body)) for _, body, _ in writer.calls] == [1, 2, 3]
    assert supervisor.events == [
        "start ai1",
        "stop ai1",
        "start ai1",
        "stop ai1",
        "start ai2",
        "stop ai2",
    ]
    # Only the CVs whose answers counted reach AI 2.
    assert len(supervisor.clients[ModelRole.AI2].calls) == 2


def test_a_breach_after_an_answered_failure_restarts_the_model_for_the_next() -> None:
    """The CV that failed with the server's own answer keeps its code; the breach seen after
    it ends the process, so the next CV runs on a new start and is not blamed for it."""
    writer = StubClient(quoting())
    breach_after(writer, 1)
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    outcomes = evaluate_batch(supervisor, [candidate(1, BAD), candidate(2)], batch_settings())
    assert codes(outcomes) == ["AI_OUTPUT_INVALID", 2]
    assert supervisor.events == [
        "start ai1",
        "stop ai1",
        "start ai1",
        "stop ai1",
        "start ai2",
        "stop ai2",
    ]


def test_a_breach_after_an_ai2_answer_fails_that_cv_only() -> None:
    reader = scorer()
    breach_after(reader, 1)
    supervisor = StubSupervisor({ModelRole.AI1: StubClient(quoting()), ModelRole.AI2: reader})
    outcomes = evaluate_batch(supervisor, [candidate(1), candidate(2)], batch_settings())
    assert codes(outcomes) == ["AI_MEMORY_LIMIT", 2]
    assert supervisor.events[-4:] == ["start ai2", "stop ai2", "start ai2", "stop ai2"]


def test_a_model_over_the_ceiling_once_loaded_fails_its_cvs_without_a_restart() -> None:
    writer = StubClient(quoting())

    def over() -> None:
        raise LocalAIError("AI_MEMORY_LIMIT")

    writer.on_settle = over
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    outcomes = evaluate_batch(supervisor, [candidate(1), candidate(2)], batch_settings())
    assert codes(outcomes) == ["AI_MEMORY_LIMIT"] * 2
    assert supervisor.events == ["start ai1", "stop ai1"] and writer.calls == []


WITHDRAWN = "AI_JOB_WITHDRAWN"


def test_a_withdrawn_input_never_reaches_a_model() -> None:
    inputs = [candidate(1), candidate(2), candidate(3)]
    gone: set[int] = set()
    asked = [0, 0, 0]

    def lease(index: int) -> pipeline.Lease:
        def give() -> EvaluationInput:
            asked[index] += 1
            if index in gone:
                raise LocalAIError(WITHDRAWN)
            return inputs[index]

        return give

    def withdraw(index: int, on: Responder) -> Responder:
        def respond(path: str, body: dict[str, object]) -> dict[str, object]:
            gone.add(index)
            return on(path, body)

        return respond

    # CV 2 is withdrawn while CV 1 is written, CV 3 while CV 1 is scored.
    writer = StubClient(withdraw(1, quoting()))
    reader = StubClient(
        withdraw(2, ai2_responder({"Kinh nghiệm Python": answer(spread(p4=0.8, p3=0.2))}))
    )
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: reader})
    outcomes = evaluate_leased(supervisor, [lease(n) for n in range(3)], batch_settings())
    assert codes(outcomes) == [1, WITHDRAWN, WITHDRAWN]
    assert [years_of_cv(cv_turn(body)) for _, body, _ in writer.calls] == [1, 3]
    # CV 3 was written, but its quotes never reach AI 2.
    assert len(reader.calls) == 1
    assert all("3 " + PYTHON_LINE not in str(body["state"]) for _, body, _ in reader.calls)
    # Asked for grouping, then before each model turn and before each request of it: CV 1 for
    # its AI 1 turn and request and its AI 2 request, CV 2 until it was gone, CV 3 likewise
    # until its AI 2 request was refused.
    assert asked == [4, 2, 4]


def test_no_failed_or_withdrawn_input_outlives_its_outcome() -> None:
    """A failed CV keeps only its error code, not the raised error, whose traceback holds the
    frames it passed through (the lease, run_ai1 with the AI 1 requests, the model's answer).
    With the cyclic collector off, an input the lease no longer gives is gone as soon as its
    outcome is told: here CV 1 withdrawn right before its AI 1 request, CV 2 answered with
    broken JSON, CV 3 scored."""
    store = {0: candidate(1), 1: candidate(2, BAD), 2: candidate(3)}
    refs = {index: weakref.ref(inp) for index, inp in store.items()}
    asked = [0, 0, 0]

    def lease(index: int) -> pipeline.Lease:
        def give() -> EvaluationInput:
            asked[index] += 1
            # Bound before the check, so the frame that raises holds the input.
            inp = store.get(index)
            # CV 1: asked for grouping, at its turn, then refused before its request.
            if inp is None or (index == 0 and asked[index] == 3):
                store.pop(index, None)
                raise LocalAIError(WITHDRAWN)
            return inp

        return give

    alive: dict[int, bool] = {}

    def done(index: int, _outcome: pipeline.Outcome) -> None:
        # As the API runner does: the final job's input leaves its hands.
        store.pop(index, None)
        alive[index] = refs[index]() is not None

    supervisor = StubSupervisor({ModelRole.AI1: StubClient(quoting()), ModelRole.AI2: scorer()})
    enabled = gc.isenabled()
    gc.disable()
    try:
        outcomes = evaluate_leased(supervisor, [lease(n) for n in range(3)], batch_settings(), done)
        assert codes(outcomes) == [WITHDRAWN, "AI_OUTPUT_INVALID", 3]
        assert all(isinstance(o, LocalAIError) is (o is not outcomes[2]) for o in outcomes)
        assert alive == {0: False, 1: False, 2: False}
        # The errors given as outcomes carry nothing of the run that raised them.
        for outcome in outcomes[:2]:
            assert isinstance(outcome, LocalAIError)
            assert outcome.__traceback__ is None and outcome.__context__ is None
        del outcomes
        assert [ref() for ref in refs.values()] == [None, None, None]
    finally:
        if enabled:
            gc.enable()


def quoting_both(path: str, body: dict[str, object]) -> dict[str, object]:
    """AI 1 quoting the CV's own Python line and its skill line, so AI 2 is asked twice; with
    one request per criterion (ai1_max_tokens small), each group is answered on its own."""
    [line] = [x for x in cv_turn(body).splitlines() if PYTHON_LINE in x]
    quotes = {"python": [(1, line)], "sql": [(2, "Kỹ năng: Git")]}
    keys = request_keys(body)
    whole = output(**quotes)
    value: dict[str, Any] = {
        "criteria": [c for c in whole["criteria"] if c["criterion_key"] in keys]
    }
    if is_closing(body):
        value |= {key: whole[key] for key in whole if key != "criteria"}
    return chat_body(value)


def two_scores() -> Responder:
    return ai2_responder(
        {
            "Kinh nghiệm Python": answer(spread(p4=0.8, p3=0.2)),
            "Kỹ năng SQL": answer(spread(p3=0.8, p2=0.2)),
        }
    )


def leases_until(inputs: list[EvaluationInput], gone: set[int]) -> list[pipeline.Lease]:
    def lease(index: int) -> pipeline.Lease:
        def give() -> EvaluationInput:
            if index in gone:
                raise LocalAIError(WITHDRAWN)
            return inputs[index]

        return give

    return [lease(n) for n in range(len(inputs))]


def test_an_input_withdrawn_during_an_ai2_request_sends_no_further_quote() -> None:
    """The lease is asked again before every request, not once per turn: the quotes of the
    next criterion never reach AI 2, and the process stays up for the next CV."""
    gone: set[int] = set()
    scores = two_scores()

    def withdraw_first(path: str, body: dict[str, object]) -> dict[str, object]:
        if not reader.calls[:-1]:
            gone.add(0)
        return scores(path, body)

    reader = StubClient(withdraw_first)
    supervisor = StubSupervisor({ModelRole.AI1: StubClient(quoting_both), ModelRole.AI2: reader})
    inputs = [candidate(1), candidate(2)]
    outcomes = evaluate_leased(supervisor, leases_until(inputs, gone), batch_settings())
    assert codes(outcomes) == [WITHDRAWN, 2]
    # CV 1 sent its Python quote only; CV 2 both, on the same AI 2 process.
    titles = [json.loads(str(body["state"]))["criterion"]["title"] for _, body, _ in reader.calls]
    assert titles == ["Kinh nghiệm Python", "Kinh nghiệm Python", "Kỹ năng SQL"]
    assert "1 " + PYTHON_LINE in str(reader.calls[0][1]["state"])
    assert supervisor.events.count("start ai2") == 1


def test_an_input_withdrawn_during_an_ai1_request_sends_no_further_group() -> None:
    settings = batch_settings(ai1_max_tokens=200)
    inputs = [candidate(1), candidate(2)]
    assert len(criterion_groups(inputs[0], settings)) == 2
    gone: set[int] = set()

    def withdraw_first(path: str, body: dict[str, object]) -> dict[str, object]:
        if not writer.calls[:-1]:
            gone.add(0)
        return quoting_both(path, body)

    writer = StubClient(withdraw_first)
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: StubClient(two_scores())})
    outcomes = evaluate_leased(supervisor, leases_until(inputs, gone), settings)
    assert codes(outcomes) == [WITHDRAWN, 2]
    # CV 1's second group was never asked; CV 2 sent both on the same AI 1 process.
    assert [years_of_cv(cv_turn(body)) for _, body, _ in writer.calls] == [1, 2, 2]
    assert supervisor.events.count("start ai1") == 1


def test_each_cv_is_told_what_it_was_charged_before_its_outcome(clock: Clock) -> None:
    """A CV pays a share of every start made for it, also one it got no turn on: here the
    first AI 1 start, which CV 2 took down before CV 3's turn."""
    writer = StubClient(quoting(crash_on(CRASH, "AI_CRASHED")))
    supervisor = TimedSupervisor(
        {ModelRole.AI1: writer, ModelRole.AI2: scorer()}, clock, 3.0, stop_s=2.0
    )
    told: list[tuple[str, int, object]] = []

    def spent(index: int, seconds: float) -> None:
        told.append(("spent", index, seconds))

    def done(index: int, outcome: pipeline.Outcome) -> None:
        told.append(("done", index, outcome.code if isinstance(outcome, LocalAIError) else "ok"))

    inputs = [candidate(1), candidate(2, CRASH), candidate(3)]
    outcomes = evaluate_batch(supervisor, inputs, batch_settings(), done, spent)
    assert codes(outcomes) == [1, "AI_CRASHED", 3]
    # AI 1 start 1: 3 s load and 2 s stop over three CVs; start 2: 5 s for CV 3 alone; AI 2:
    # 5 s over CVs 1 and 3. No request takes time on this clock.
    charged = {index: seconds for kind, index, seconds in told if kind == "spent"}
    assert charged == {
        0: pytest.approx(5 / 3 + 2.5),
        1: pytest.approx(5 / 3),
        2: pytest.approx(5 / 3 + 5 + 2.5),
    }
    assert [(kind, index) for kind, index, _ in told] == [
        ("spent", 1),
        ("done", 1),
        ("spent", 0),
        ("done", 0),
        ("spent", 2),
        ("done", 2),
    ]


NO_QUOTE = "KHÔNG-TRÍCH-GIẢ-LẬP"


def test_each_outcome_is_told_once_it_is_final_with_no_model_running() -> None:
    """A CV that failed in AI 1 or kept no validated quote is final once AI 1 stopped; the
    others once AI 2 stopped. Each is told once, before the batch returns."""

    def unquoted(_path: str, body: dict[str, object]) -> dict[str, object]:
        return chat_body(output()) if NO_QUOTE in cv_turn(body) else {}

    supervisor = StubSupervisor(
        {ModelRole.AI1: StubClient(quoting(unquoted)), ModelRole.AI2: scorer()}
    )
    told: list[tuple[int, object, list[str]]] = []

    def done(index: int, outcome: pipeline.Outcome) -> None:
        code = outcome.code if isinstance(outcome, LocalAIError) else "ok"
        told.append((index, code, list(supervisor.events)))

    inputs = [candidate(1), candidate(2, BAD), candidate(3, NO_QUOTE), candidate(4)]
    outcomes = evaluate_batch(supervisor, inputs, batch_settings(), done)
    after_ai1 = ["start ai1", "stop ai1"]
    after_ai2 = [*after_ai1, "start ai2", "stop ai2"]
    assert told == [
        (1, "AI_OUTPUT_INVALID", after_ai1),
        (2, "ok", after_ai1),
        (0, "ok", after_ai2),
        (3, "ok", after_ai2),
    ]
    assert codes([outcomes[0], outcomes[1], outcomes[3]]) == [1, "AI_OUTPUT_INVALID", 4]
    unknown = outcomes[2]
    assert isinstance(unknown, AiProposalDraft)
    assert [c.level for c in unknown.criteria] == [None, None]


def test_a_cv_gets_the_budget_its_rubric_needs(clock: Clock) -> None:
    """No rubric is refused for its length any more: a CV whose rubric needs more AI 1
    requests runs them all, with a budget of the base plus a share per request and per
    criterion (owner, 22/11/2026). In a batch each CV keeps its own."""
    settings = batch_settings(ai1_max_tokens=200)
    long = candidate(1)
    assert len(criterion_groups(long, settings)) == 2
    short = batch_settings()
    assert task_budget_ms(long, settings) == settings.task_budget_ms(2, 2)
    assert task_budget_ms(long, settings) - task_budget_ms(long, short) == (
        settings.task_per_request_ms
    )
    writer = StubClient(quoting_both)
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: StubClient(two_scores())})
    outcomes = evaluate_batch(supervisor, [long, candidate(2)], settings)
    assert codes(outcomes) == [1, 2] and len(writer.calls) == 4
    # A start may take what the most patient CV could pay: both have the same rubric here.
    assert supervisor.deadlines[0] == 1000.0 + 2 * task_budget_ms(long, settings) / 1000


def test_a_batch_is_bounded_by_the_setting() -> None:
    supervisor = StubSupervisor({})
    with pytest.raises(ValueError, match="LOCAL_AI_BATCH_TOO_LARGE"):
        evaluate_batch(
            supervisor, [candidate(n) for n in range(3)], batch_settings(batch_max_jobs=2)
        )
    assert supervisor.events == []
    assert evaluate_batch(supervisor, [], batch_settings()) == []
    assert supervisor.events == []


def fake_paths(tmp_path: Path) -> LocalAIPaths:
    runtime = tmp_path / "runtime"
    runtime.mkdir()
    (runtime / "server.exe").write_bytes(b"never started")
    models: dict[ModelRole, ModelFile] = {}
    for role in ModelRole:
        path = tmp_path / f"{role.value}.gguf"
        path.write_bytes(b"synthetic model")
        models[role] = ModelFile(path=path, bytes=16)
    return LocalAIPaths(server=runtime / "server.exe", models=models, log_root=tmp_path / "logs")


def test_a_batch_on_the_fake_server_restarts_after_a_crash(tmp_path: Path) -> None:
    marker = "CRASH-MARKER-7"
    paths = fake_paths(tmp_path)
    launcher = FakeLauncher(FAKE_LLAMA_CRASH_TEXT=marker)
    supervisor = Supervisor(supervisor_settings(batch_max_jobs=3), paths, launcher)
    position = "Vị trí: Lập trình viên Python"
    inputs = [
        candidate(1).model_copy(update={"pages": [f"{position}\n1 {PYTHON_LINE}"]}),
        candidate(2).model_copy(update={"pages": [f"{position}\n{marker}"]}),
        candidate(3).model_copy(update={"pages": [f"{position}\n3 {PYTHON_LINE}"]}),
    ]
    outcomes = evaluate_batch(supervisor, inputs, supervisor_settings(batch_max_jobs=3))
    assert [o.code if isinstance(o, LocalAIError) else "ok" for o in outcomes] == [
        "ok",
        "AI_CRASHED",
        "ok",
    ]
    # AI 1 twice (started again after the crash), AI 2 once for both CVs left.
    roles = [option(argv, "-m") for argv, _ in launcher.calls]
    ai1, ai2 = (str(paths.models[role].path) for role in ModelRole)
    assert roles == [ai1, ai1, ai2] and launcher.all_exited()
    for outcome in outcomes:
        if isinstance(outcome, AiProposalDraft):
            assert [c.reason for c in outcome.criteria] == ["scored", "scored"]


def ai1_criterion(status: str, quotes: list[tuple[int, str, str]]) -> dict[str, object]:
    return {
        "criterion_key": "python",
        "jd_keywords": ["Python"],
        "quotes": [{"page": page, "text": text, "kind": kind} for page, text, kind in quotes],
        "status": status,
        "explanation_vi": "CV chưa thể hiện đủ.",
        "missing_vi": "CV chưa thể hiện thời gian làm việc.",
    }


@pytest.mark.parametrize(
    ("status", "quotes", "expected"),
    [
        # AI 1's own reading stands when the quotes allow it.
        ("NOT_SHOWN", [], "NOT_SHOWN"),
        ("PARTIAL", [(1, PYTHON_QUOTE, "CONTEXTUAL")], "PARTIAL"),
        ("MATCH", [(1, PYTHON_QUOTE, "CONTEXTUAL")], "MATCH"),
        # A listed skill alone never meets a criterion.
        ("MATCH", [(2, "Kỹ năng: SQL, Git", "DECLARED")], "PARTIAL"),
        # The worker says UNKNOWN when AI 1 cannot be checked: evidence that is not in the CV...
        ("MATCH", [(1, "10 năm lập trình Python", "CONTEXTUAL")], "UNKNOWN"),
        ("NOT_SHOWN", [(1, "10 năm lập trình Python", "CONTEXTUAL")], "UNKNOWN"),
        ("MATCH", [], "UNKNOWN"),
        # ...or NOT_SHOWN beside a validated quote.
        ("NOT_SHOWN", [(1, PYTHON_QUOTE, "CONTEXTUAL")], "UNKNOWN"),
    ],
)
def test_the_status_is_checked_against_the_validated_quotes(
    status: str, quotes: list[tuple[int, str, str]], expected: str
) -> None:
    value = output()
    value["criteria"][0] = ai1_criterion(status, quotes)
    draft, _ = run(value, {"Kinh nghiệm Python": answer(spread(p3=0.9, p2=0.1))})
    python = draft.criteria[0]
    assert python.status == expected
    assert python.missing_vi == "CV chưa thể hiện thời gian làm việc."
    AiProposalDraft.model_validate_json(draft.model_dump_json())


def test_a_keyword_only_listed_stays_low_however_often_it_is_quoted() -> None:
    """T03 (AI_CV_Intelligence_PRD_Chi_Tiet.md, 21.4): the same skills line twice, and a
    keyword repeated, count as one piece of evidence, and AI 2's 5 for it becomes the cap."""
    page = "Kỹ năng: Python, Python, Python\nSở thích: đọc sách\nKỸ NĂNG: PYTHON, PYTHON, PYTHON"
    inp = evaluation().model_copy(update={"pages": [page]})
    value = output()
    value["criteria"][0] = ai1_criterion(
        "MATCH",
        [(1, "Kỹ năng: Python, Python, Python", "DECLARED")] * 2
        + [(1, "KỸ NĂNG: PYTHON, PYTHON, PYTHON", "DECLARED")],
    )
    supervisor = StubSupervisor(
        {
            ModelRole.AI1: StubClient(lambda _path, _body: chat_body(value)),
            ModelRole.AI2: StubClient(
                ai2_responder({"Kinh nghiệm Python": answer(spread(p5=0.9, p4=0.1))})
            ),
        }
    )
    draft = evaluate(supervisor, inp, local_ai_settings())
    python = draft.criteria[0]
    assert len(python.quotes) == 1 and draft.rejected_quotes == 0
    assert (python.level, python.reason, python.status) == (2, "declared_only", "PARTIAL")
    assert python.quotes[0].kind == "DECLARED"
    [(_, body, _)] = supervisor.clients[ModelRole.AI2].calls
    assert json.loads(str(body["state"]))["validated_quotes"] == [
        "(chỉ liệt kê, chưa có ví dụ áp dụng) Kỹ năng: Python, Python, Python"
    ]


def test_a_quote_inside_another_is_kept_once_as_the_longer() -> None:
    """r3, T10: "Chạy test tự động trên GitHub Actions." beside the whole bullet that ends with
    it. One passage is one piece of evidence (AI_CV_Intelligence_PRD_Chi_Tiet.md, 10.5); the
    shorter quote is not a rejected claim."""
    page = "- Viết unit test bằng pytest, chạy test tự động trên GitHub Actions.\n- Docker."
    claims = [
        Ai1Quote(page=1, text="Chạy test tự động trên GitHub Actions.", kind="CONTEXTUAL"),
        Ai1Quote(
            page=1,
            text="Viết unit test bằng pytest, chạy test tự động trên GitHub Actions.",
            kind="CONTEXTUAL",
        ),
        Ai1Quote(page=1, text="Docker.", kind="DECLARED"),
    ]
    found, rejected = validated_quotes(claims, [page])
    assert rejected == 0
    assert [quote.text for quote in found] == [claims[1].text, "Docker."]


def test_a_criterion_without_a_validated_quote_has_the_workers_explanation() -> None:
    """AI 1's explanation may only speak of what it quoted (13.6). Without a validated quote it
    described CV text it had not quoted (r3, T05 in English) or a list it had not quoted (r3,
    T03), so the worker says what holds: not shown, or not checked."""
    value = output(python=[(1, "Lập trình Rust 10 năm")])
    value["criteria"][0]["explanation_vi"] = "CV ghi lập trình Rust 10 năm tại công ty."
    value["criteria"][1]["explanation_vi"] = "CV chỉ liệt kê SQL và Git."
    draft, _ = run(value)
    python, sql = draft.criteria
    assert (python.status, python.explanation_vi) == ("UNKNOWN", pipeline.UNCHECKED_VI)
    assert (sql.status, sql.explanation_vi) == ("NOT_SHOWN", pipeline.NOT_SHOWN_VI)
    # With a validated quote, AI 1's own explanation stays.
    kept, _ = run(
        output(python=[(1, PYTHON_QUOTE)]), {"Kinh nghiệm Python": answer(spread(p4=1.0))}
    )
    assert kept.criteria[0].explanation_vi == output()["criteria"][0]["explanation_vi"]


def test_an_explanation_is_kept_to_what_its_quotes_show() -> None:
    """r4: "CV chỉ liệt kê Python trong kỹ năng…" beside quotes of a job or a graduation project
    (cv03, cv05, T04), and a repaired criterion may keep the sentence for no quotes. Such a
    sentence goes (13.6); the rest stays, and with nothing left the worker's sentence for the
    kinds of the quotes stands."""
    applied = [
        Quote(page=1, start=0, end=4, text="Viết", kind="CONTEXTUAL"),
        Quote(page=1, start=5, end=9, text="Dùng", kind="DECLARED"),
    ]
    listed = applied[1:]
    contradicted = "CV chỉ liệt kê Python trong kỹ năng. Ứng viên viết 8 endpoint FastAPI."
    assert pipeline.consistent(contradicted, applied) == "Ứng viên viết 8 endpoint FastAPI."
    assert pipeline.consistent(contradicted, listed) == contradicted
    only = "CV chỉ liệt kê Python trong kỹ năng, chưa có dự án thật."
    assert pipeline.consistent(only, applied) == pipeline.APPLIED_VI
    assert pipeline.consistent(pipeline.NOT_SHOWN_VI, listed) == pipeline.LISTED_VI
    assert pipeline.consistent("", applied) == pipeline.APPLIED_VI
    # Through the pipeline: a validated CONTEXTUAL quote beside "chỉ liệt kê".
    value = output(python=[(1, PYTHON_QUOTE)], sql=[(2, "Kỹ năng: SQL, Git")])
    value["criteria"][0]["explanation_vi"] = only
    levels = {"Kinh nghiệm Python": answer(spread(p4=1.0)), "Kỹ năng SQL": answer(spread(p2=1.0))}
    draft, _ = run(value, levels)
    assert draft.criteria[0].explanation_vi == pipeline.APPLIED_VI


def test_a_failure_after_a_turn_returned_clears_the_step_it_told() -> None:
    writer = StubClient(quoting())
    # CV 1's answer kept a quote, then the memory reading after it is over the ceiling.
    breach_after(writer, 1)
    supervisor = StubSupervisor({ModelRole.AI1: writer, ModelRole.AI2: scorer()})
    told, outcomes = stepped(supervisor, [candidate(1), candidate(2)])
    assert codes(outcomes) == ["AI_MEMORY_LIMIT", 2]
    # CV 1 is not left "waiting for step 2" while AI 1 starts again for CV 2.
    assert told[:3] == [(0, "quotes"), (0, "quotes_done"), (0, None)]
    assert told[3:] == [(1, "quotes"), (1, "quotes_done"), (1, "levels"), (1, "levels_done")]
