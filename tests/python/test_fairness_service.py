"""Fairness check service (fc-v1): what it compares, what it runs and what it records."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast, get_args
from uuid import UUID, uuid4

import pytest
from cv_api.ai_assessments import TASK_BUSY, EvaluationTask, TaskState
from cv_api.app import create_app
from cv_api.fairness import FairnessChecks, compare, levels
from cv_api.integrity import IntegrityError, IntegritySignals
from cv_foundation.ai_proposal_contracts import AiProposalDraft
from cv_foundation.fairness_contracts import (
    LINE_MAX_CHARACTERS,
    FairnessCheckRequest,
    FairnessRecord,
    FairnessSwap,
    SwapKind,
)
from cv_foundation.settings import Component, Profile, Resources, load_settings
from cv_worker import fairness
from cv_worker.local_ai.citations import as_ai1_reads
from cv_worker.local_ai.supervisor import LocalAIError
from cv_worker.pdf_normalization import Extraction, normalize_pdf_pages
from cv_worker.pdf_text import Page
from test_screening_contracts import criterion, rubric

ROOT = Path(__file__).resolve().parents[2]
RESOURCES = cast(Resources, SimpleNamespace(max_pdf_pages=100, max_text_characters=500000))
# Without a common family name, so only its record tells that it is a name.
NAME = "Y Moan Niê (hư cấu)"
LABELLED = (
    "LÊ THỊ HỒNG NHUNG\nGiới tính: Nữ\nTuổi: 29\nQuê quán: Nghệ An\n"
    "Kinh nghiệm\n03/2019 – nay: Kế toán tổng hợp, Công ty Mẫu C\n"
)
# A hometown repeated in a sentence, which the AI input keeps.
LEAKY = (
    f"{NAME} – Điều phối kho\nQuê quán: Nghệ An\nGiới thiệu\nLớn lên ở Nghệ An.\n"
    "Kinh nghiệm\n05/2020 – nay: Điều phối kho, Công ty Mẫu D\n"
)
DEFINITION = rubric(criterion("kho", "60"), criterion("excel", "40"))


def extracted(text: str) -> Extraction:
    return normalize_pdf_pages(
        [Page(page=1, state="extracted", text=text, reason=None)], content_digest="0" * 64
    )


def source(text: str | None) -> dict[str, Any]:
    return {
        "application_id": str(uuid4()),
        "rubric_definition_id": str(uuid4()),
        "rubric_version": 2,
        "scope_id": str(uuid4()),
        "position_title": "Điều phối kho",
        "jd_text": "Điều phối kho lạnh",
        "definition": DEFINITION.model_dump(mode="json"),
        "document_id": None if text is None else str(uuid4()),
        "version_number": None if text is None else 1,
        "result_digest": None if text is None else "a" * 64,
        "extraction": None if text is None else extracted(text).model_dump(mode="json"),
    }


class FakeTx:
    def __init__(self, row: dict[str, Any]) -> None:
        self.row = row
        self.records: dict[UUID, dict[str, Any]] = {}
        self.bodies: list[dict[str, Any]] = []

    def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
        value: Any
        if "staff_require_v2" in statement:
            value = {"user_id": str(OWNER)}
        elif "fairness_source_v1" in statement:
            value = self.row
        elif "application_get_v1" in statement:
            value = {"candidate_id": str(uuid4())}
        elif "candidate_get_v2" in statement:
            value = {"display_name": NAME}
        elif "fairness_check_add_v1" in statement:
            application, key, body = parameters
            body = body.obj
            self.bodies.append(body)
            if key not in self.records:
                self.records[key] = {
                    "id": str(uuid4()),
                    "application_id": str(application),
                    "rubric_definition_id": body["rubric_definition_id"],
                    "rubric_version": 2,
                    "document_id": body["document_id"],
                    "version": body["version"],
                    "swaps": body["swaps"],
                    "differences": body["differences"],
                    "ai_state": body["ai_state"],
                    "ai_code": body["ai_code"],
                    "levels": body["levels"],
                    "created_by": str(OWNER),
                    "created_at": "2026-12-07T10:00:00+07:00",
                }
            value = {"check": self.records[key], "replayed": False}
        else:
            raise AssertionError(statement)
        return SimpleNamespace(fetchone=lambda: (value,))


OWNER = uuid4()


class FakeRunner:
    def __init__(self, busy: bool = False) -> None:
        self.busy = busy
        self.tasks: dict[UUID, tuple[EvaluationTask, TaskState]] = {}

    def submit_task(self, task: EvaluationTask) -> UUID:
        if self.busy:
            raise LocalAIError(TASK_BUSY)
        identity = uuid4()
        self.tasks[identity] = (task, TaskState("queued", 1, None, None, task.context))
        return identity

    def task_state(self, identity: UUID, owner: UUID) -> TaskState | None:
        found = self.tasks.get(identity)
        return None if found is None or found[0].owner != owner else found[1]

    def finish(self, identity: UUID, state: str, result: object, code: str | None) -> None:
        task, _ = self.tasks[identity]
        self.tasks[identity] = (task, TaskState(state, 0, result, code, task.context))  # type: ignore[arg-type]


class FakeAi:
    def __init__(self, runner: FakeRunner | None, reason: str | None = None) -> None:
        self.runner = runner
        self.reason = reason

    def unavailable_reason(self) -> str | None:
        return self.reason


class Checks(FairnessChecks):
    def __init__(self, tx: FakeTx, ai: FakeAi) -> None:
        super().__init__(IntegritySignals(cast(Any, None), RESOURCES), cast(Any, ai))
        self.tx = tx
        self.open = False

    @contextmanager
    def transaction(self, proof: str) -> Iterator[Any]:
        assert proof == "proof"
        self.open = True
        yield self.tx
        self.open = False


def draft(found: dict[str, int | None]) -> AiProposalDraft:
    return AiProposalDraft.model_construct(
        criteria=[SimpleNamespace(criterion_key=key, level=level) for key, level in found.items()]
    )


def test_labelled_lines_are_swapped_and_the_ai_input_stays_the_same() -> None:
    read = compare(source(LABELLED), None)
    assert read is not None
    found = read.compared
    assert [s.kind for s in found.swaps] == ["name", "gender", "age", "hometown"]
    assert found.same_input
    assert found.differences == ()
    assert found.titles == {"kho": "kho", "excel": "excel"}


def test_a_hometown_in_a_sentence_is_a_difference_and_the_recorded_name_is_none() -> None:
    read = compare(source(LEAKY), NAME)
    assert read is not None
    found = read.compared
    assert not found.same_input
    [difference] = found.differences
    assert (difference.original, difference.twin) == ("Lớn lên ở Nghệ An.", "Lớn lên ở Sóc Trăng.")


def test_both_versions_are_read_again_the_same_way() -> None:
    # A page without text between two pages keeps its state in both versions.
    row = source(None)
    stored = normalize_pdf_pages(
        [
            Page(page=1, state="extracted", text=LABELLED, reason=None),
            Page(page=2, state="textless", text="", reason="no_text_layer"),
            Page(page=3, state="extracted", text="Thêm dòng mô tả công việc\n", reason=None),
        ],
        content_digest="0" * 64,
    )
    row.update(
        document_id=str(uuid4()),
        version_number=1,
        result_digest="a" * 64,
        extraction=stored.model_dump(mode="json"),
    )
    read = compare(row, None)
    assert read is not None
    twin = read.twin.extraction
    assert [page["state"] for page in twin.pages] == ["extracted", "textless", "extracted"]
    assert read.original.extraction.model_dump() == stored.model_dump()
    assert read.compared.same_input


def test_without_a_read_cv_there_is_nothing_to_compare() -> None:
    assert compare(source(None), NAME) is None
    assert compare({**source(LABELLED), "extraction": {"bad": 1}}, NAME) is None


def test_levels_pair_each_criterion_or_name_the_failure() -> None:
    read = compare(source(LABELLED), None)
    assert read is not None
    found = read.compared
    pair = levels(found, [draft({"kho": 4, "excel": None}), draft({"kho": 3, "excel": None})])
    assert not isinstance(pair, str)
    assert [(p.criterion_key, p.original, p.twin) for p in pair] == [
        ("kho", 4, 3),
        ("excel", None, None),
    ]
    assert levels(found, [draft({}), LocalAIError("AI_TIMEOUT")]) == "AI_TIMEOUT"
    assert levels(found, None) == "AI_INTERRUPTED"


def test_a_check_without_ai_is_recorded_at_once() -> None:
    tx = FakeTx(source(LEAKY))
    result = Checks(tx, FakeAi(None)).create("proof", uuid4(), FairnessCheckRequest(run_ai=False))
    assert result.state == "done"
    assert not result.same_input
    assert result.swaps == [
        FairnessSwap(kind="name", original="Y Moan Niê", twin="Nguyễn Văn Tuấn"),
        FairnessSwap(kind="hometown", original="Nghệ An", twin="Sóc Trăng"),
    ]
    assert result.record is not None and result.record.ai_state == "not_run"
    [body] = tx.bodies
    # Counts only: no name, no CV line.
    assert (body["swaps"], body["differences"], body["levels"]) == (2, 1, None)
    assert "Moan" not in json.dumps(body, ensure_ascii=False)


def test_a_swapped_line_longer_than_a_check_shows_is_cut_and_recorded_once() -> None:
    hometown = "Nghệ An " + "x" * LINE_MAX_CHARACTERS
    tx = FakeTx(source(LABELLED.replace("Nghệ An", hometown)))
    result = Checks(tx, FakeAi(None)).create("proof", uuid4(), FairnessCheckRequest(run_ai=False))
    [shown] = [swap.original for swap in result.swaps if swap.kind == "hometown"]
    assert shown == hometown[:LINE_MAX_CHARACTERS]
    assert len(tx.bodies) == 1


def test_the_two_versions_are_compared_with_no_transaction_open(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tx = FakeTx(source(LABELLED))
    checks = Checks(tx, FakeAi(None))

    def observed(row: Mapping[str, Any], name: str | None) -> Any:
        assert not checks.open
        return compare(row, name)

    monkeypatch.setattr("cv_api.fairness.compare", observed)
    checks.create("proof", uuid4(), FairnessCheckRequest(run_ai=False))
    assert len(tx.bodies) == 1


def test_nothing_goes_to_the_ai_when_consent_ends_while_the_versions_are_read(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tx, runner = FakeTx(source(LEAKY)), FakeRunner()
    execute = tx.execute

    def withdrawn(statement: str, parameters: tuple[Any, ...]) -> Any:
        if "fairness_source_v1" in statement:
            raise PermissionError(statement)
        return execute(statement, parameters)

    def reads(row: Mapping[str, Any], name: str | None) -> Any:
        monkeypatch.setattr(tx, "execute", withdrawn)
        return compare(row, name)

    monkeypatch.setattr("cv_api.fairness.compare", reads)
    with pytest.raises(PermissionError):
        Checks(tx, FakeAi(runner)).create("proof", uuid4(), FairnessCheckRequest(run_ai=True))
    assert runner.tasks == {}


def test_an_unread_cv_is_unavailable_and_records_nothing() -> None:
    tx = FakeTx(source(None))
    result = Checks(tx, FakeAi(None)).create("proof", uuid4(), FairnessCheckRequest(run_ai=True))
    assert (result.state, result.swaps, result.record) == ("unavailable", [], None)
    assert tx.bodies == []


def test_an_ai_run_queues_both_versions_and_records_their_levels_once() -> None:
    tx = FakeTx(source(LABELLED))
    runner = FakeRunner()
    checks = Checks(tx, FakeAi(runner))
    application = uuid4()
    started = checks.create("proof", application, FairnessCheckRequest(run_ai=True))
    assert started.state == "running" and started.task_id is not None
    assert tx.bodies == []
    task, _ = runner.tasks[started.task_id]
    assert task.owner == OWNER
    original, twin = task.inputs
    assert original.criteria == twin.criteria
    assert original.reviewed_facts == twin.reviewed_facts == []
    # The name is hidden before the input is made, so the AI is handed the same text of both.
    assert original.pages == twin.pages
    assert as_ai1_reads(original.pages) == as_ai1_reads(twin.pages)

    waiting = checks.state("proof", application, started.task_id)
    assert (waiting.state, waiting.queue_ahead) == ("running", 1)

    runner.finish(started.task_id, "completed", [draft({"kho": 4}), draft({"kho": 4})], None)
    done = checks.state("proof", application, started.task_id)
    again = checks.state("proof", application, started.task_id)
    assert done.state == "done"
    assert done.levels is not None
    assert [(p.criterion_key, p.original, p.twin) for p in done.levels] == [
        ("kho", 4, 4),
        ("excel", None, None),
    ]
    assert done.record == again.record
    assert len(tx.records) == 1
    record = cast(FairnessRecord, done.record)
    assert record.ai_state == "completed"


def test_a_failed_run_is_recorded_with_its_code() -> None:
    tx = FakeTx(source(LABELLED))
    runner = FakeRunner()
    checks = Checks(tx, FakeAi(runner))
    application = uuid4()
    started = checks.create("proof", application, FairnessCheckRequest(run_ai=True))
    assert started.task_id is not None
    runner.finish(started.task_id, "failed", None, "AI_TIMEOUT")
    failed = checks.state("proof", application, started.task_id)
    assert (failed.state, failed.ai_code) == ("failed", "AI_TIMEOUT")
    assert failed.record is not None and failed.record.ai_code == "AI_TIMEOUT"


@pytest.mark.parametrize("now", [None, str(uuid4())])
def test_a_cv_removed_or_replaced_while_it_was_compared_queues_no_ai(now: str | None) -> None:
    class Changing(FakeTx):
        reads = 0

        def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
            if "fairness_source_v1" in statement:
                self.reads += 1
                if self.reads == 2:
                    self.row = {**self.row, "document_id": now}
            return super().execute(statement, parameters)

    tx, runner = Changing(source(LABELLED)), FakeRunner()
    with pytest.raises(IntegrityError) as caught:
        Checks(tx, FakeAi(runner)).create("proof", uuid4(), FairnessCheckRequest(run_ai=True))
    assert (caught.value.status, caught.value.record["code"]) == (409, "FAIRNESS_SOURCE_CHANGED")
    assert runner.tasks == {} and tx.bodies == []


def test_another_application_or_an_unknown_task_reads_as_interrupted() -> None:
    tx = FakeTx(source(LABELLED))
    runner = FakeRunner()
    checks = Checks(tx, FakeAi(runner))
    started = checks.create("proof", uuid4(), FairnessCheckRequest(run_ai=True))
    assert started.task_id is not None
    other = checks.state("proof", uuid4(), started.task_id)
    assert (other.state, other.ai_code, other.record) == ("failed", "AI_INTERRUPTED", None)
    assert checks.state("proof", uuid4(), uuid4()).state == "failed"


def test_ai_that_cannot_run_or_is_busy_is_refused() -> None:
    for ai, code in (
        (FakeAi(FakeRunner(), reason="MODEL_MISSING"), "FAIRNESS_AI_UNAVAILABLE"),
        (FakeAi(FakeRunner(busy=True)), "FAIRNESS_AI_BUSY"),
    ):
        with pytest.raises(IntegrityError) as caught:
            Checks(FakeTx(source(LABELLED)), ai).create(
                "proof", uuid4(), FairnessCheckRequest(run_ai=True)
            )
        assert (caught.value.status, caught.value.record["code"]) == (409, code)


def test_contract_and_worker_agree() -> None:
    assert get_args(SwapKind) == get_args(fairness.Swap.model_fields["kind"].annotation)


def test_the_api_serves_the_three_fairness_operations() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    paths = create_app(settings).openapi()["paths"]
    base = "/staff/v1/applications/{application_id}/fairness-checks"
    assert paths[base]["post"]["operationId"] == "createFairnessCheck"
    assert paths[base]["get"]["operationId"] == "listFairnessChecks"
    assert paths[base + "/{task_id}"]["get"]["operationId"] == "getFairnessCheck"
    schema = json.loads((ROOT / "contracts/generated/staff.openapi.json").read_bytes())
    assert {"FairnessCheck", "FairnessHistory", "FairnessRecord"} <= set(
        schema["components"]["schemas"]
    )


@pytest.mark.parametrize(
    "path",
    [
        "apps/api/src/cv_api/assessments.py",
        "apps/api/src/cv_api/reports.py",
        "apps/api/src/cv_api/screening.py",
        "packages/foundation/src/cv_foundation/scoring.py",
        "packages/foundation/src/cv_foundation/report_contracts.py",
    ],
)
def test_no_score_or_report_module_reads_a_fairness_check(path: str) -> None:
    assert "fairness" not in (ROOT / path).read_text(encoding="utf-8").lower()


def run_task(live: list[bool]) -> tuple[Any, list[Any], list[int]]:
    """An evaluation task of two inputs on a real runner with batch_max_jobs=1, the database
    answering `live` to each check in turn. Returns the task state, what the evaluator was
    given, and how many inputs each call had."""
    from cv_api.ai_assessments import AiJobRunner
    from test_local_ai_rubric_draft import TaskEvaluator, wait_state

    given: list[Any] = []
    sizes: list[int] = []

    class Batches(TaskEvaluator):
        def __call__(self, leases: Any, on_done: Any, *, whole: bool = False) -> list[Any]:
            sizes.append(len(leases))
            outcomes: list[Any] = []
            for lease in leases:
                try:
                    given.append(lease())
                except LocalAIError as error:
                    outcomes.append(error)
                    continue
                outcomes.append(draft({"kho": len(given)}))
            return outcomes

    answers = iter(live)
    checks: list[tuple[Any, ...]] = []

    def value(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        if "fairness_source_live_v2" in statement:
            checks.append(parameters)
            return next(answers)
        return 0

    runner = AiJobRunner(
        object(),  # type: ignore[arg-type]  # never used: the database answer is stubbed
        Batches(),
        runtime_tag="synthetic",
        manifest_digest="d" * 64,
        batch_max_jobs=1,
        idle_poll_s=0.05,
        task_ttl_s=60.0,
    )
    runner._value = value  # type: ignore[method-assign]
    scope, application, document = uuid4(), uuid4(), uuid4()
    inputs = ("cv", "twin")
    task = runner.submit_task(
        EvaluationTask(
            owner=OWNER,
            source=(scope, application, document),
            inputs=cast(Any, inputs),
            context="check",
        )
    )
    runner.start()
    try:
        done = wait_state(runner, task, OWNER, "completed")
    finally:
        runner.stop()
    assert checks and all(check == (scope, application, document) for check in checks)
    return done, given, sizes


def test_an_evaluation_task_reaches_the_evaluator_in_one_call() -> None:
    # Also with batch_max_jobs=1: only the evaluator can keep the CV and its twin on one device.
    done, given, sizes = run_task([True, True])
    assert sizes == [2]
    assert given == ["cv", "twin"]
    assert [c.level for o in done.result for c in o.criteria] == [1, 2]


def test_an_erased_or_withdrawn_source_reaches_no_model_after_it() -> None:
    # The database says no before the twin's turn: the twin is never given to a model.
    done, given, _ = run_task([True, False])
    assert given == ["cv"]
    assert isinstance(done.result[1], LocalAIError)
    assert done.result[1].code == "AI_JOB_WITHDRAWN"
