"""The evaluation pipeline over stub models: order, quote checking, suggestions, deadline."""

import json
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from uuid import UUID

import pytest
from cv_foundation.ai_proposal_contracts import AiProposalDraft
from cv_worker.local_ai import pipeline, prompts
from cv_worker.local_ai.ai1 import CHAT_PATH, ReviewedFact
from cv_worker.local_ai.ai2 import SYSTEMONE_PATH
from cv_worker.local_ai.citations import REDACTED
from cv_worker.local_ai.pipeline import DeadlineClient, evaluate
from cv_worker.local_ai.supervisor import LocalAIError, ModelClient, ModelRole, Supervisor
from test_local_ai_ai1 import (
    PAGES,
    Responder,
    StubClient,
    chat_body,
    evaluation,
    local_ai_settings,
    output,
)
from test_local_ai_ai2 import answer, spread, systemone_body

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
    assert [call[0] for call in supervisor.clients[ModelRole.AI1].calls] == [CHAT_PATH]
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
    found, rejected = pipeline.validated_quotes([(1, prompts.neutralized(page))], [page])
    assert rejected == 0 and [quote.text for quote in found] == [page]


def test_duplicate_quotes_are_kept_once_and_not_rejected() -> None:
    draft, _ = run(
        output(python=[(1, PYTHON_QUOTE), (1, "3 năm  lập trình\nPython")]),
        {"Kinh nghiệm Python": answer(spread(p4=1.0))},
    )
    assert len(draft.criteria[0].quotes) == 1 and draft.rejected_quotes == 0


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
        clock.now += settings.task_timeout_ms / 1000
        return chat_body(output(python=[(1, PYTHON_QUOTE)]))

    supervisor = StubSupervisor({ModelRole.AI1: StubClient(slow)})
    with pytest.raises(LocalAIError) as caught:
        evaluate(supervisor, evaluation(), settings)
    assert caught.value.code == "AI_TIMEOUT"
    assert supervisor.events == ["start ai1", "stop ai1"]


def test_deadline_covers_both_models(clock: Clock) -> None:
    settings = local_ai_settings()
    budget = settings.task_timeout_ms / 1000

    def ai1(_path: str, _body: dict[str, object]) -> dict[str, object]:
        clock.now += budget - 1
        return chat_body(output(python=[(1, PYTHON_QUOTE)]))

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


def test_a_start_failure_after_the_deadline_is_a_timeout(clock: Clock) -> None:
    settings = local_ai_settings()

    class SlowStart(StubSupervisor):
        @contextmanager
        def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
            clock.now += settings.task_timeout_ms / 1000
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
