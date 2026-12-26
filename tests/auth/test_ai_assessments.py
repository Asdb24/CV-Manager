"""M2 AI proposals over HTTP: queue, background runner, result, and ratings that use it.

No test loads a real model. Most tests use a stub evaluator; one runs the real Supervisor and
pipeline against tests/fakes/fake_llama_server.py.
"""

from __future__ import annotations

import gc
import hashlib
import json
import subprocess
import sys
import threading
import time
import weakref
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import network_fixture
import pytest
from cv_api.ai_assessments import (
    AiJobRunner,
    Evaluator,
    EvaluatorFactory,
    SupervisedEvaluator,
)
from cv_api.app import create_app
from cv_foundation.ai_proposal_contracts import AiCriterionProposal, AiProposalDraft, AiQuote
from cv_foundation.database import PersistenceError
from cv_foundation.settings import AiQueueOrder, Settings
from cv_worker.keyword_rank import profile_from, scores, term_counts
from cv_worker.local_ai.ai1 import EvaluationInput
from cv_worker.local_ai.citations import REDACTED, as_ai1_reads, locate
from cv_worker.local_ai.manifest import LocalAIManifest
from cv_worker.local_ai.pipeline import Done, Lease
from cv_worker.local_ai.qualification import prompt_digests
from cv_worker.local_ai.supervisor import (
    LocalAIError,
    LocalAIPaths,
    ModelClient,
    ModelRole,
    popen_launcher,
)
from cv_worker.pdf_extract import definition_digest, parser_definition
from cv_worker.pdf_normalization import (
    Assertion,
    Coverage,
    Extraction,
    Span,
    normalize_pdf_pages,
    text_digest,
)
from fastapi import FastAPI
from fastapi.testclient import TestClient
from network_fixture import network_workspace
from psycopg.types.json import Jsonb
from test_ai_proposal_sql import ready_attempt, second_application, store_upload
from test_applications import APPLICATIONS, Recruitment, checked, refusal, setup_recruitment
from test_screening import RUNS, add, board, open_run, row_of

ROOT = Path(__file__).resolve().parents[2]
FAKE = ROOT / "tests/fakes/fake_llama_server.py"
# Both queue orders (screening.ai_queue_order); the test configuration runs "arrival".
QUEUE_ORDERS = pytest.mark.parametrize("mode", ["arrival", "keyword"])
# The venv python.exe on Windows is a redirector; start the real interpreter directly.
PYTHON = str(getattr(sys, "_base_executable", sys.executable))
CONTENT = "c" * 64
WAIT_S = 60.0
FILES = {
    "runtime": {"server.exe": b"synthetic server"},
    "ai1": {"writer.gguf": b"synthetic writer model"},
    "ai2": {"scorer.gguf": b"synthetic scorer model"},
}
EXPERIENCE = "3 năm Python tại Công ty Mẫu"
SKILLS = "Python, SQL"
CONTACT = "Email: synthetic@example.invalid"
# Contact lines the parser withholds from classification, so no contact span covers them.
WITHHELD = {
    "mixed columns": "Liên hệ        Email: tran.b@example.invalid",
    "over-long line": "Mô tả "
    + "x" * 2100
    + " Email: nguyen.van.a@example.invalid, Điện thoại: 0901234567",
}


class StubEvaluator:
    """Used as the pipeline uses its leases: every input is read once when the batch starts
    (`inputs`), then again right before its model turn, after `gate` opens. Only an input
    given then reaches the stand-in model (`evaluated`), whose answer is `outcome`; a raised
    LocalAIError is that input's outcome, kept by its code only as the pipeline keeps it. Each
    outcome is told to `on_done` as soon as it is made (unless `tell` is off), then
    `after_done` runs before the next input."""

    def __init__(self) -> None:
        self.inputs: list[EvaluationInput] = []
        self.evaluated: list[EvaluationInput] = []
        self.batches: list[int] = []
        self.gate = threading.Event()
        self.gate.set()
        self.outcome: Callable[[EvaluationInput], AiProposalDraft] = scored(4)
        self.tell = True
        self.after_done: Callable[[], None] = lambda: None
        self.stopped = False
        # Model tasks (`run`): the roles they asked for, the gate they wait at, and the chat
        # answer the stand-in model gives them.
        self.tasks: list[ModelRole] = []
        self.task_gate = threading.Event()
        self.task_gate.set()
        self.task_answer: dict[str, object] = {}
        self.clients: list[AnsweringClient] = []

    def __call__(
        self, leases: Sequence[Lease], on_done: Done, *, whole: bool = False
    ) -> list[AiProposalDraft | LocalAIError]:
        self.batches.append(len(leases))
        for lease in leases:
            try:
                self.inputs.append(lease())
            except LocalAIError:
                pass
        # Read when the call starts: a test may put a new gate in place for the next batch.
        gate = self.gate
        gate.wait(WAIT_S)
        outcomes: list[AiProposalDraft | LocalAIError] = []
        for index, lease in enumerate(leases):
            try:
                if self.stopped:
                    raise LocalAIError("AI_INTERRUPTED")
                inp = lease()
                self.evaluated.append(inp)
                outcomes.append(self.outcome(inp))
            except LocalAIError as error:
                outcomes.append(LocalAIError(error.code))
            if self.tell:
                on_done(index, outcomes[-1])
                self.after_done()
        return outcomes

    def run(self, role: ModelRole, work: Callable[[ModelClient], object], budget_ms: int) -> object:
        self.tasks.append(role)
        self.task_gate.wait(WAIT_S)
        if self.stopped:
            raise LocalAIError("AI_INTERRUPTED")
        client = AnsweringClient(self.task_answer)
        self.clients.append(client)
        return work(client)  # type: ignore[arg-type]

    def stop(self) -> None:
        self.stopped = True
        self.gate.set()
        self.task_gate.set()


class AnsweringClient:
    """A running model that gives every request the same chat answer."""

    def __init__(self, answer: dict[str, object]) -> None:
        self.answer = answer
        self.requests: list[dict[str, object]] = []

    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]:
        self.requests.append(body)
        return self.answer

    def settle(self) -> None:
        return None


def scored(level: int) -> Callable[[EvaluationInput], AiProposalDraft]:
    def outcome(inp: EvaluationInput) -> AiProposalDraft:
        quote = locate(EXPERIENCE, inp.pages)
        assert quote is not None
        return AiProposalDraft(
            criteria=[
                AiCriterionProposal(
                    criterion_key=criterion.key,
                    level=level,
                    reason="scored",
                    status="MATCH",
                    probabilities={str(n): (0.8 if n == level else 0.05) for n in range(1, 6)},
                    quotes=[AiQuote(**quote.model_dump(), kind="CONTEXTUAL")],
                    jd_keywords=["Python"],
                    explanation_vi="Có ba năm Python thực tế.",
                    missing_vi="CV chưa thể hiện vai trò dẫn dắt nhóm.",
                    suggested_review_ids=[],
                )
                for criterion in inp.criteria
            ],
            summary_vi="Ứng viên phù hợp một phần.",
            verify_items_vi=["Xác minh dự án gần nhất."],
            interview_questions_vi=["Bạn dùng Python vào việc gì?"],
            rejected_quotes=0,
        )

    return outcome


def marked(inp: EvaluationInput) -> AiProposalDraft:
    """scored(4), with the CV's skill line in the summary: each proposal names its input."""
    draft = scored(4)(inp)
    skill = inp.pages[0].splitlines()[1]
    return draft.model_copy(update={"summary_vi": f"Ứng viên có kỹ năng: {skill}."})


def failing(code: str) -> Callable[[EvaluationInput], AiProposalDraft]:
    def outcome(_: EvaluationInput) -> AiProposalDraft:
        raise LocalAIError(code)

    return outcome


def enabled(settings: Settings, root: Path) -> Settings:
    """The workspace settings with local AI on and pointed at synthetic, verified assets."""
    runtime, models = root / "runtime", root / "models"
    assets = []
    for role, files in FILES.items():
        folder = runtime if role == "runtime" else models
        folder.mkdir(parents=True, exist_ok=True)
        for name, data in files.items():
            (folder / name).write_bytes(data)
            digest = hashlib.sha256(data).hexdigest()
            assets.append({"role": role, "path": name, "bytes": len(data), "sha256": digest})
    source = {"repo": "synthetic/repo", "revision": "0" * 40, "license": "synthetic"}
    manifest = root / "manifest.json"
    manifest.write_text(
        json.dumps(
            {
                "version": "local-ai-v2",
                "runtime_tag": "synthetic",
                "server": "server.exe",
                "assets": assets,
                "models": {
                    "ai1": {**source, "file": "writer.gguf"},
                    "ai2": {**source, "file": "scorer.gguf"},
                },
                "prompts": dict(prompt_digests(settings.local_ai)),
                "quote_normalization": "NFC+ws-collapse",
            }
        ),
        encoding="utf-8",
    )
    raw = settings.model_dump(mode="json")
    raw["local_ai"]["enabled"] = True
    raw["dependencies"].update(
        model_manifest=str(manifest), runtime_root=str(runtime), model_root=str(models)
    )
    return Settings.model_validate(raw)


def fake_launcher(argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]:
    """Runs the stand-in llama-server in place of the runtime, with the same arguments."""
    return popen_launcher(
        [PYTHON, "-I", str(FAKE), *argv[1:]], {**env, "FAKE_LLAMA_SCENARIO": "good"}
    )


def fake_server_evaluator(root: Path) -> EvaluatorFactory:
    """The production evaluator (Supervisor and pipeline) with the stand-in as runtime."""

    def factory(settings: Settings, manifest: LocalAIManifest) -> Evaluator:
        dependencies = settings.dependencies
        return SupervisedEvaluator(
            settings.local_ai,
            lambda: LocalAIPaths.resolve(
                manifest,
                Path(dependencies.runtime_root),
                Path(dependencies.model_root),
                root / "logs",
            ),
            fake_launcher,
        )

    return factory


@dataclass
class AiCase:
    r: Recruitment
    stub: StubEvaluator
    settings: Settings
    runner: AiJobRunner


def wait_ready(client: Any) -> None:
    deadline = time.monotonic() + WAIT_S
    while True:
        code = client.get("/ready").json()["capabilities"]["local_ai"]["code"]
        if code == "LOCAL_AI_READY":
            return
        assert code == "LOCAL_AI_CHECKING", code
        assert time.monotonic() < deadline
        time.sleep(0.05)


@contextmanager
def ai_case(
    config: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, *, fake: bool
) -> Iterator[AiCase]:
    stub = StubEvaluator()
    root = tmp_path / "ai"
    built: list[Settings] = []
    apps: list[FastAPI] = []

    def stubbed(_settings: Settings, _manifest: LocalAIManifest) -> Evaluator:
        return stub

    def build(settings: Settings) -> FastAPI:
        built.append(enabled(settings, root))
        factory = fake_server_evaluator(root) if fake else stubbed
        apps.append(create_app(built[-1], ai_evaluator=factory))
        return apps[-1]

    # The phase 12 workspace builds its app through this name; AI is on only here.
    monkeypatch.setattr(network_fixture, "create_app", build)
    with network_workspace(config, monkeypatch, tmp_path) as workspace:
        wait_ready(workspace.client)
        runner = apps[-1].state.ai_runner
        assert isinstance(runner, AiJobRunner)
        yield AiCase(setup_recruitment(workspace), stub, built[-1], runner)


@pytest.fixture
def ai(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[AiCase]:
    with ai_case(pytestconfig, monkeypatch, tmp_path, fake=False) as case:
        yield case


@pytest.fixture
def fake_ai(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[AiCase]:
    with ai_case(pytestconfig, monkeypatch, tmp_path, fake=True) as case:
        yield case


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    """AI disabled, as in the test configuration."""
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def application_id(application: dict[str, Any]) -> str:
    return str(application["application"]["id"])


def path(application: dict[str, Any], suffix: str = "ai-assessments") -> str:
    return f"{APPLICATIONS}/{application_id(application)}/{suffix}"


def request_ai(r: Recruitment, application: dict[str, Any], key: str | None = None) -> Any:
    return r.workspace.client.post(path(application), headers=r.recruiter.headers(key))


def latest(r: Recruitment, application: dict[str, Any]) -> dict[str, Any]:
    return checked(
        r.workspace.client.get(
            path(application, "ai-assessments/latest"), headers=r.recruiter.headers()
        )
    )


def context(r: Recruitment, application: dict[str, Any]) -> dict[str, Any]:
    return checked(
        r.workspace.client.get(path(application, "assessments"), headers=r.recruiter.headers())
    )


def wait_done(r: Recruitment, application: dict[str, Any]) -> dict[str, Any]:
    deadline = time.monotonic() + WAIT_S
    while True:
        value = latest(r, application)
        if value["job"] is not None and value["job"]["state"] in ("completed", "failed"):
            return value
        assert time.monotonic() < deadline, value
        time.sleep(0.05)


def wait_for(condition: Callable[[], bool]) -> None:
    deadline = time.monotonic() + WAIT_S
    while not condition():
        assert time.monotonic() < deadline
        time.sleep(0.02)


def parser_digest(r: Recruitment) -> str:
    resources = r.workspace.settings.resources
    return definition_digest(
        parser_definition(resources.max_pdf_pages, resources.max_text_characters)
    )


def store_extraction(
    r: Recruitment,
    application: dict[str, Any],
    lines: list[tuple[str | None, str]] | None = None,
    content: str = CONTENT,
) -> dict[str, int]:
    """A newly uploaded one-page CV and its stored Phase 15 extraction; returns the item number
    of each fact."""
    lines = lines or [("job_text", EXPERIENCE), ("skill", SKILLS), ("contact", CONTACT)]
    text = "\n".join(line for _, line in lines)
    assertions: list[Assertion] = []
    items: dict[str, int] = {}
    offset = 0
    for kind, line in lines:
        if kind is not None:
            assertions.append(
                Assertion.model_validate(
                    {
                        "section": "experience",
                        "kind": kind,
                        "polarity": "asserted",
                        "locator": Span(
                            content_digest=content,
                            page=1,
                            start=offset,
                            end=offset + len(line),
                            quote_digest=text_digest(line),
                        ),
                        "quote": line,
                    }
                )
            )
            items[line] = len(assertions)
        offset += len(line) + 1
    result = Extraction.model_validate(
        {
            "state": "complete",
            "pages": [{"page": 1, "state": "extracted", "text": text, "reason": None}],
            "assertions": assertions,
            "coverage": Coverage(
                processed_pages=1,
                textless_pages=0,
                omitted_pages=0,
                sections={},
                assertion_limit_reached=False,
                omitted_assertion_lines=0,
            ),
        }
    )
    insert_extraction(r, application, result, content)
    return items


def parsed(text: str, content: str = CONTENT) -> Extraction:
    """A one-page CV as the Phase 15 parser stores it."""
    return normalize_pdf_pages(
        [{"page": 1, "state": "extracted", "text": text, "reason": None}], content_digest=content
    )


def store_parsed(r: Recruitment, application: dict[str, Any], text: str) -> Extraction:
    result = parsed(text)
    insert_extraction(r, application, result)
    return result


def insert_extraction(
    r: Recruitment,
    application: dict[str, Any],
    result: Extraction,
    content: str = CONTENT,
    *,
    uploaded: bool = False,
) -> None:
    """The extraction of `content`, uploaded now unless `uploaded`: a job reads only the
    newest upload staff can open when it is queued."""
    if not uploaded:
        store_upload(r, application, content)
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.staff_pdf_extraction(tenant_id,scope_id,instance_id,content_digest,"
            "definition_digest,result_digest,result) "
            "SELECT a.tenant_id,a.scope_id,%s,%s,%s,%s,%s FROM cv.application a WHERE a.id=%s",
            (
                r.workspace.instance_id,
                content,
                parser_digest(r),
                "e" * 64,
                Jsonb(result.model_dump(mode="json")),
                application_id(application),
            ),
        )
        uploads = db.execute(
            "SELECT i.id FROM cv.application a JOIN cv.file_intent i "
            "ON (i.tenant_id,i.scope_id)=(a.tenant_id,a.scope_id) "
            "WHERE a.id=%s AND i.content_digest=%s",
            (application_id(application), content),
        ).fetchall()
    for (upload,) in uploads:
        ready_attempt(r, UUID(str(upload)), parser_digest(r))


def review(r: Recruitment, application: dict[str, Any], item: int) -> str:
    """A staff confirmation of one fact of the stored extraction, as Phase 16 stores it."""
    identity = uuid4()
    definition = parser_digest(r)
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT i.id FROM cv.application a JOIN cv.file_intent i "
            "ON (i.tenant_id,i.scope_id)=(a.tenant_id,a.scope_id) "
            "WHERE a.id=%s AND i.content_digest=%s",
            (application_id(application), CONTENT),
        ).fetchone()
    assert row is not None
    ready_attempt(r, UUID(str(row[0])), definition)
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.fact_review(tenant_id,scope_id,id,document_id,content_digest,"
            "definition_digest,item,revision,decision,actor_id) "
            "SELECT a.tenant_id,a.scope_id,%s,i.storage_document_id,i.content_digest,%s,%s,1,"
            "'confirmed',%s FROM cv.application a JOIN cv.file_intent i "
            "ON (i.tenant_id,i.scope_id)=(a.tenant_id,a.scope_id) "
            "WHERE a.id=%s AND i.content_digest=%s",
            (
                identity,
                definition,
                item,
                r.recruiter.user,
                application_id(application),
                CONTENT,
            ),
        )
    return str(identity)


def job_rows(r: Recruitment) -> list[tuple[Any, ...]]:
    with r.workspace.connect() as db:
        return db.execute(
            "SELECT application_id::text,state,error_code FROM cv.ai_assessment_job "
            "ORDER BY created_at"
        ).fetchall()


def counts(r: Recruitment) -> tuple[int, int]:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT (SELECT count(*) FROM cv.assessment),"
            "(SELECT count(*) FROM cv.assessment_rating)"
        ).fetchone()
    assert row is not None
    return row[0], row[1]


def rate(
    r: Recruitment,
    application: dict[str, Any],
    level: int | None,
    evidence: list[str],
    *,
    proposal: str | None,
    override: str | None = None,
    expected: int = 0,
    reason: str | None = None,
) -> Any:
    rating: dict[str, Any] = {
        "criterion_key": "practice",
        "level": level,
        "evidence_confirmed": True,
        "evidence": evidence,
    }
    if override is not None:
        rating["override_reason"] = override
    return r.workspace.client.post(
        path(application, "assessments"),
        headers=r.recruiter.headers(),
        json={
            "expected_revision": expected,
            "ratings": [rating],
            "reason": reason,
            "ai_proposal_id": proposal,
        },
    )


def test_a_job_runs_in_the_background_and_stores_a_proposal(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    items = store_extraction(r, application)
    experience = review(r, application, items[EXPERIENCE])
    key = str(uuid4())
    job = checked(request_ai(r, application, key), 202)
    assert (job["application_id"], job["state"], job["error_code"]) == (
        application_id(application),
        "queued",
        None,
    )
    done = wait_done(r, application)
    assert done["job"]["id"] == job["id"] and done["job"]["state"] == "completed"
    assert done["job"]["finished_at"] is not None
    proposal = done["proposal"]
    assert proposal["job_id"] == job["id"] and proposal["runtime_tag"] == "synthetic"
    manifest = Path(ai.settings.dependencies.model_manifest).read_bytes()
    assert proposal["manifest_digest"] == hashlib.sha256(manifest).hexdigest()
    [criterion] = proposal["criteria"]
    assert (criterion["criterion_key"], criterion["level"], criterion["reason"]) == (
        "practice",
        4,
        "scored",
    )
    # AI 1 reads the redacted CV, the pinned rubric and its JD; never the contact line.
    [given] = ai.stub.inputs
    assert CONTACT not in given.pages[0] and REDACTED in given.pages[0]
    assert EXPERIENCE in given.pages[0] and [c.key for c in given.criteria] == ["practice"]
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT p.title,j.content FROM cv.position p JOIN cv.jd_version j "
            "ON (j.tenant_id,j.position_id,j.id)=(p.tenant_id,p.id,%s) WHERE p.id=%s",
            (r.position["jd_id"], r.position["position_id"]),
        ).fetchone()
    assert row == (given.position_title, given.jd_text)
    [fact] = given.reviewed_facts
    assert str(fact.review_id) == experience
    assert given.pages[0][fact.start : fact.end] == EXPERIENCE
    # The same key replays the job as it is now; nothing new is queued.
    again = checked(request_ai(r, application, key), 202)
    assert again["id"] == job["id"] and again["state"] == "completed"
    assert len(job_rows(r)) == 1 and len(ai.stub.inputs) == 1
    shown = context(r, application)
    assert (shown["ai"], shown["ai_reason"]) == ("idle", None)
    assert shown["job"]["id"] == job["id"] and shown["proposal"]["id"] == proposal["id"]
    # A proposal is advice: no assessment exists until staff write one.
    assert shown["history"] == [] and shown["current_revision"] == 0
    assert counts(r) == (0, 0)


def test_the_supervised_pipeline_runs_both_models_against_the_fake_server(
    fake_ai: AiCase,
) -> None:
    r = fake_ai.r
    application = r.create()
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT title FROM cv.position WHERE id=%s", (r.position["position_id"],)
        ).fetchone()
    assert row is not None
    # The stand-in quotes the first line of three words or more: the position line.
    title_line = f"Vị trí: {row[0]}"
    items = store_extraction(
        r,
        application,
        [("job_text", title_line), ("job_text", EXPERIENCE), ("contact", CONTACT)],
    )
    cited = review(r, application, items[title_line])
    job = checked(request_ai(r, application), 202)
    done = wait_done(r, application)
    assert (done["job"]["id"], done["job"]["state"]) == (job["id"], "completed"), done["job"]
    proposal = done["proposal"]
    [criterion] = proposal["criteria"]
    # The stand-in's AI 2 answers "4" at 0.75 with a margin of 0.65.
    assert (criterion["level"], criterion["reason"]) == (4, "scored")
    assert sorted(criterion["probabilities"]) == ["1", "2", "3", "4", "5"]
    assert criterion["quotes"] == [
        {"page": 1, "start": 0, "end": len(title_line), "text": title_line, "kind": "CONTEXTUAL"}
    ]
    # The stand-in says PARTIAL and what is missing; the worker kept both (one validated quote).
    assert criterion["status"] == "PARTIAL" and criterion["missing_vi"]
    assert criterion["suggested_review_ids"] == [cited]
    assert proposal["rejected_quotes"] == 0 and proposal["summary_vi"]
    assert counts(r) == (0, 0)


def test_disabled_ai_is_409_with_its_reason_and_queues_nothing(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    store_extraction(r, application)
    response = request_ai(r, application)
    refusal(response, 409, "AI_UNAVAILABLE")
    assert response.json()["reason"] == "AI_DISABLED"
    assert job_rows(r) == []
    shown = context(r, application)
    assert (shown["ai"], shown["ai_reason"], shown["job"], shown["proposal"]) == (
        "unavailable",
        "AI_DISABLED",
        None,
        None,
    )
    assert latest(r, application) == {"job": None, "proposal": None, "busy": None}
    # Who asks and for which application are checked before availability.
    missing = r.workspace.client.post(
        f"{APPLICATIONS}/{uuid4()}/ai-assessments", headers=r.recruiter.headers()
    )
    refusal(missing, 404, "APPLICATION_NOT_FOUND")


def test_a_missing_model_is_409_with_its_reason(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    model = Path(ai.settings.dependencies.model_root) / "writer.gguf"
    data = model.read_bytes()
    model.unlink()
    response = request_ai(r, application)
    refusal(response, 409, "AI_UNAVAILABLE")
    assert response.json()["reason"] == "LOCAL_AI_MODEL_MISSING"
    shown = context(r, application)
    assert (shown["ai"], shown["ai_reason"]) == ("unavailable", "LOCAL_AI_MODEL_MISSING")
    assert job_rows(r) == []
    model.write_bytes(data)
    wait_ready(r.workspace.client)
    checked(request_ai(r, application), 202)
    assert wait_done(r, application)["job"]["state"] == "completed"


def test_one_unfinished_job_per_application(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    ai.stub.gate.clear()
    first = checked(request_ai(r, application), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    assert latest(r, application)["job"]["state"] == "running"
    shown = context(r, application)
    assert (shown["ai"], shown["ai_reason"], shown["job"]["id"]) == ("running", None, first["id"])
    refusal(request_ai(r, application), 409, "AI_BUSY")
    ai.stub.gate.set()
    assert wait_done(r, application)["job"]["state"] == "completed"
    second = checked(request_ai(r, application), 202)
    assert second["id"] != first["id"]
    assert wait_done(r, application)["job"]["id"] == second["id"]
    assert [row[1] for row in job_rows(r)] == ["completed", "completed"]


@QUEUE_ORDERS
def test_queued_jobs_run_as_one_batch_and_settle_one_by_one(ai: AiCase, mode: AiQueueOrder) -> None:
    # Single applications' jobs are never ranked: both orders take them as queued.
    ai.runner._queue_order = mode
    r = ai.r
    first = r.create()
    store_extraction(r, first)
    ai.stub.gate.clear()
    checked(request_ai(r, first), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    # Queued while the first job runs: the next batch takes them together, up to the limit.
    limit = ai.settings.local_ai.batch_max_jobs
    assert limit >= 2
    waiting = [second_application(r, f"SYNTHETIC batch {n}") for n in range(limit + 1)]
    skills = [f"Python, SQL, mã lô {n}" for n in range(limit + 1)]
    for application, skill in zip(waiting, skills, strict=True):
        store_extraction(r, application, [("job_text", EXPERIENCE), ("skill", skill)])
        checked(request_ai(r, application), 202)
    calls = 0

    def second_fails(inp: EvaluationInput) -> AiProposalDraft:
        nonlocal calls
        calls += 1
        if calls == 3:
            raise LocalAIError("AI_OUTPUT_INVALID")
        return marked(inp)

    ai.stub.outcome = second_fails
    # Off for the rest: an input that only the cyclic collector would free fails the check below.
    enabled = gc.isenabled()
    gc.disable()
    try:
        ai.stub.gate.set()
        done = [wait_done(r, application) for application in waiting]
        assert wait_done(r, first)["job"]["state"] == "completed"
        check_batch(ai, done, skills, limit)
    finally:
        if enabled:
            gc.enable()


def check_batch(ai: AiCase, done: list[dict[str, Any]], skills: list[str], limit: int) -> None:
    assert ai.stub.batches == [1, limit, 1]
    # One failed input fails only its own job.
    states = [(d["job"]["state"], d["job"]["error_code"]) for d in done]
    assert states == [
        ("completed", None),
        ("failed", "AI_OUTPUT_INVALID"),
        *[("completed", None)] * (limit - 1),
    ]
    # Each job stored the proposal made from its own CV.
    for d, skill in zip(done, skills, strict=True):
        if d["job"]["state"] == "completed":
            assert d["proposal"]["job_id"] == d["job"]["id"]
            assert d["proposal"]["summary_vi"] == f"Ứng viên có kỹ năng: {skill}."
        else:
            assert d["proposal"] is None
    # Every claimed input left memory with its batch: the runner keeps none, and once the
    # stand-in forgets what it saw nothing else refers to them, the failed one included,
    # without the cyclic collector.
    assert not any(ai.runner.holds(UUID(d["job"]["id"])) for d in done)
    seen = [weakref.ref(inp) for inp in ai.stub.inputs]
    assert len(seen) == limit + 2
    ai.stub.inputs.clear()
    ai.stub.evaluated.clear()
    assert [ref() for ref in seen] == [None] * len(seen)


def two_waiting(ai: AiCase, names: Sequence[str]) -> list[dict[str, Any]]:
    """A first job runs alone; the applications named here are queued meanwhile and the next
    batch claims them together, then waits at a gate of its own, which is `ai.stub.gate` on
    return. Their inputs have been read once for the batch."""
    r = ai.r
    first = r.create()
    store_extraction(r, first)
    ai.stub.gate.clear()
    checked(request_ai(r, first), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    waiting = [second_application(r, f"SYNTHETIC {name}") for name in names]
    for application, name in zip(waiting, names, strict=True):
        store_extraction(r, application, [("job_text", EXPERIENCE), ("skill", f"Python, {name}")])
        checked(request_ai(r, application), 202)
    release, ai.stub.gate = ai.stub.gate, threading.Event()
    release.set()
    assert wait_done(r, first)["job"]["state"] == "completed"
    wait_for(lambda: len(ai.stub.inputs) == 1 + len(names))
    assert ai.stub.batches == [1, len(names)]
    return waiting


@QUEUE_ORDERS
def test_a_finished_job_is_stored_before_its_batch_ends(ai: AiCase, mode: AiQueueOrder) -> None:
    ai.runner._queue_order = mode
    r = ai.r
    early, later = two_waiting(ai, ["mã sớm", "mã muộn"])
    hold = threading.Event()

    def held() -> None:
        hold.wait(WAIT_S)

    ai.stub.outcome = marked
    ai.stub.after_done = held
    ai.stub.gate.set()
    # The first job of the batch is final and stored while the batch still runs.
    done = wait_done(r, early)
    assert done["job"]["state"] == "completed"
    assert done["proposal"]["summary_vi"] == "Ứng viên có kỹ năng: Python, mã sớm."
    assert latest(r, later)["job"]["state"] == "running"
    # Its input left memory then, not with the batch.
    assert not ai.runner.holds(UUID(done["job"]["id"]))
    hold.set()
    assert wait_done(r, later)["job"]["state"] == "completed"


@QUEUE_ORDERS
def test_stopping_mid_batch_records_what_the_batch_finished(ai: AiCase, mode: AiQueueOrder) -> None:
    """An evaluator that tells nothing early: what it returns after stop() is still stored,
    the finished proposal and the AI_INTERRUPTED of the job it did not finish."""
    ai.runner._queue_order = mode
    r = ai.r
    finished, cut = two_waiting(ai, ["mã xong", "mã bị dừng"])
    ai.stub.tell = False
    entered, proceed = threading.Event(), threading.Event()

    def second_is_cut(inp: EvaluationInput) -> AiProposalDraft:
        if "mã bị dừng" in inp.pages[0]:
            entered.set()
            proceed.wait(WAIT_S)
            # The model process was killed under this CV.
            raise LocalAIError("AI_INTERRUPTED")
        return marked(inp)

    ai.stub.outcome = second_is_cut
    ai.stub.gate.set()
    assert entered.wait(WAIT_S)
    stopper = threading.Thread(target=ai.runner.stop)
    stopper.start()
    wait_for(ai.runner._stopping.is_set)
    proceed.set()
    stopper.join(WAIT_S)
    assert not ai.runner.alive
    done = latest(r, finished)
    assert done["job"]["state"] == "completed"
    assert done["proposal"]["summary_vi"] == "Ứng viên có kỹ năng: Python, mã xong."
    stopped = latest(r, cut)["job"]
    assert (stopped["state"], stopped["error_code"]) == ("failed", "AI_INTERRUPTED")


def skill_of(inp: EvaluationInput) -> str:
    return inp.pages[0].splitlines()[1]


def run_request(
    r: Recruitment, run: str, application: dict[str, Any], key: str | None = None
) -> Any:
    return r.workspace.client.post(
        f"{RUNS}/{run}/items/{application_id(application)}/ai-assessments",
        headers=r.recruiter.headers(key),
    )


def keyword_order(inputs: Sequence[EvaluationInput], arrival: Sequence[str]) -> list[str]:
    """The skill lines of one run's inputs by keyword match, ties in arrival order: the
    public keyword_rank functions on the CV as AI 1 reads it, IDF over these inputs."""
    head = inputs[0]
    profile = profile_from([(c.title, c.description) for c in head.criteria], head.jd_text)
    counts = {
        skill_of(inp): term_counts(profile, "\n".join(as_ai1_reads(inp.pages))) for inp in inputs
    }
    scored = scores(profile, counts)
    return sorted(arrival, key=lambda skill: (-round(scored[skill], 9), arrival.index(skill)))


@QUEUE_ORDERS
def test_a_runs_queued_jobs_follow_the_queue_order_and_keep_their_proposals(
    ai: AiCase, mode: AiQueueOrder
) -> None:
    ai.runner._queue_order = mode
    r = ai.r
    run = checked(open_run(r), 201)["run"]["id"]
    first = r.create()
    store_extraction(r, first)
    checked(add(r, run, first))
    ai.stub.outcome = marked
    ai.stub.gate.clear()
    checked(run_request(r, run, first), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    # A keyword of the run's own rubric, so the CVs below match it 0 to 3 times.
    given = ai.stub.inputs[0]
    profile = profile_from([(c.title, c.description) for c in given.criteria], given.jd_text)
    assert profile.groups
    term = profile.groups[0].terms[0]
    members: list[tuple[dict[str, Any], str]] = []
    single_skill = f"{term}, {term}, {term}, mã đơn"
    single = second_application(r, "SYNTHETIC single")
    for index, mentions in enumerate([0, 1, 3, 2, 1]):
        application = second_application(r, f"SYNTHETIC run {index}")
        skill = ", ".join([term] * mentions + [f"mã R{index}"])
        store_extraction(r, application, [("job_text", EXPERIENCE), ("skill", skill)])
        checked(add(r, run, application))
        checked(run_request(r, run, application), 202)
        members.append((application, skill))
        if index == 1:
            # A single application's job queued in between, from the review screen.
            store_extraction(r, single, [("job_text", EXPERIENCE), ("skill", single_skill)])
            checked(request_ai(r, single), 202)
    # One run job is erased while it waits: it leaves the order and reaches no model.
    erased, erased_skill = members.pop(3)
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.admin.token))
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope_of(r, erased), uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    ai.stub.gate.set()
    for application, skill in [(first, SKILLS), *members, (single, single_skill)]:
        done = wait_done(r, application)
        # Order never changes a proposal: each one is the stand-in's answer to its own CV.
        assert done["job"]["state"] == "completed"
        assert done["proposal"]["summary_vi"] == f"Ứng viên có kỹ năng: {skill}."
    evaluated = [skill_of(inp) for inp in ai.stub.evaluated]
    assert erased_skill not in evaluated
    arrival = [skill for _, skill in members]
    ordered = arrival
    if mode == "keyword":
        # The run's jobs by keyword match, in the run's own arrival slots.
        inputs = [inp for inp in ai.stub.evaluated if skill_of(inp) in arrival]
        ordered = keyword_order(inputs, arrival)
        assert ordered != arrival
    # The single job keeps its exact arrival place, third, in both orders.
    assert evaluated == [SKILLS, *ordered[:2], single_skill, *ordered[2:]]
    # The first job alone, then the five waiting jobs in batches of up to batch_max_jobs.
    limit = ai.settings.local_ai.batch_max_jobs
    assert ai.stub.batches[0] == 1 and sum(ai.stub.batches[1:]) == 5
    assert all(size <= limit for size in ai.stub.batches)


def test_a_failed_run_stores_and_surfaces_its_code(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    ai.stub.outcome = failing("AI_TIMEOUT")
    checked(request_ai(r, application), 202)
    done = wait_done(r, application)
    assert (done["job"]["state"], done["job"]["error_code"]) == ("failed", "AI_TIMEOUT")
    assert done["proposal"] is None
    shown = context(r, application)
    assert (shown["ai"], shown["ai_reason"]) == ("failed", "AI_TIMEOUT")
    assert counts(r) == (0, 0)


def test_a_cv_without_extracted_text_fails_the_job_at_once(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    job = checked(request_ai(r, application), 202)
    assert (job["state"], job["error_code"]) == ("failed", "AI_CV_TEXT_MISSING")
    assert job["finished_at"] is not None and ai.stub.inputs == []
    shown = context(r, application)
    assert (shown["ai"], shown["ai_reason"]) == ("failed", "AI_CV_TEXT_MISSING")
    assert job_rows(r) == [(application_id(application), "failed", "AI_CV_TEXT_MISSING")]


def test_a_newer_cv_not_yet_extracted_is_never_answered_from_the_older_one(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    # A changed PDF uploaded since, whose extraction has not finished: the desktop opens it for
    # citations, so a proposal from the older CV's text would cite pages it does not show.
    store_upload(r, application, "d" * 64)
    job = checked(request_ai(r, application), 202)
    assert (job["state"], job["error_code"]) == ("failed", "AI_CV_TEXT_MISSING")
    assert ai.stub.inputs == [] and latest(r, application)["proposal"] is None
    assert job_rows(r) == [(application_id(application), "failed", "AI_CV_TEXT_MISSING")]


def source_text(r: Recruitment, application: dict[str, Any]) -> str | None:
    """The CV text cv.ai_assessment_source_v1 gives AI 1 for a job queued now, or None when
    there is none. The job is failed afterwards, so the next one can be queued."""
    secret = bytes(range(32))
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
        created = db.execute(
            "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
            (application_id(application), uuid4(), uuid4(), hashlib.sha256(secret).hexdigest()),
        ).fetchone()
        assert created is not None
        job = created[0]["job"]["id"]
        row = db.execute(
            "SELECT cv.ai_assessment_source_v1(%s,%s::cv.digest)", (job, parser_digest(r))
        ).fetchone()
        assert row is not None
        db.execute("SELECT cv.ai_job_fail_v1(%s,%s,%s)", (job, secret, "AI_TIMEOUT"))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    extraction = row[0]["extraction"]
    return None if extraction is None else str(extraction["pages"][0]["text"])


def test_ai1_reads_the_newest_cv_staff_can_open(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application, [("job_text", "Bản CV thứ nhất")])
    assert source_text(r, application) == "Bản CV thứ nhất"
    store_upload(r, application, "d" * 64)
    assert source_text(r, application) is None
    insert_extraction(r, application, parsed("Bản CV thứ hai", "d" * 64), "d" * 64, uploaded=True)
    assert source_text(r, application) == "Bản CV thứ hai"
    # Removed and quarantined uploads are not opened by the desktop, so AI 1 skips them too.
    for column, content in (("storage_removed_at", "e" * 64), ("storage_invalidated_at", "f" * 64)):
        store_upload(r, application, content, **{column: datetime.now(UTC)})
        insert_extraction(r, application, parsed("Bản đã gỡ", content), content, uploaded=True)
        assert source_text(r, application) == "Bản CV thứ hai"


def test_ai1_reads_a_restored_cv_only_once_it_is_read_again(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application, [("job_text", "Bản CV đã đọc")])
    assert source_text(r, application) == "Bản CV đã đọc"
    # Removing and restoring a CV moves its revision: every screen says it has not been read.
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.file_intent i SET revision=i.revision+2 FROM cv.application a "
            "WHERE (a.tenant_id,a.scope_id)=(i.tenant_id,i.scope_id) AND a.id=%s",
            (application_id(application),),
        )
    assert source_text(r, application) is None


def documents(r: Recruitment, application: dict[str, Any]) -> list[str]:
    """The candidate's uploads by version number, as the document ids staff open them by."""
    with r.workspace.connect() as db:
        rows = db.execute(
            "SELECT i.storage_document_id::text FROM cv.staff_pdf_upload p "
            "JOIN cv.file_intent i ON (i.tenant_id,i.scope_id,i.id)=(p.tenant_id,p.scope_id,"
            "p.intent_id) JOIN cv.application a ON (a.tenant_id,a.scope_id)=(p.tenant_id,"
            "p.scope_id) WHERE a.id=%s ORDER BY p.version_number",
            (application_id(application),),
        ).fetchall()
    return [str(row[0]) for row in rows]


def test_a_proposal_cites_the_upload_its_job_read(ai: AiCase) -> None:
    r = ai.r
    ai.stub.outcome = marked
    application = r.create()
    store_extraction(r, application, [("job_text", EXPERIENCE), ("skill", "Python, bản một")])
    [first] = documents(r, application)
    checked(request_ai(r, application), 202)
    done = wait_done(r, application)
    proposal = done["proposal"]
    # The stored identity is the upload whose text AI 1 was given.
    assert proposal["source"] == {"document_id": first, "version_number": 1, "state": "current"}
    assert proposal["summary_vi"] == "Ứng viên có kỹ năng: Python, bản một."
    with r.workspace.connect() as db:
        stored = db.execute(
            "SELECT source_document_id::text,source_version FROM cv.ai_assessment_job WHERE id=%s",
            (done["job"]["id"],),
        ).fetchone()
    assert stored == (first, 1)
    # A newer CV arrives after the job read its input: the proposal still names the CV its quotes
    # belong to, and says a newer one exists, so the desktop opens the older PDF with a note.
    store_extraction(
        r, application, [("job_text", EXPERIENCE), ("skill", "Python, bản hai")], "d" * 64
    )
    newer = documents(r, application)[1]
    shown = context(r, application)["proposal"]
    assert shown["id"] == proposal["id"]
    assert shown["source"] == {"document_id": first, "version_number": 1, "state": "replaced"}
    # The next run reads, and cites, the newer upload.
    checked(request_ai(r, application), 202)
    rerun = wait_done(r, application)["proposal"]
    assert rerun["source"] == {"document_id": newer, "version_number": 2, "state": "current"}
    assert rerun["summary_vi"] == "Ứng viên có kỹ năng: Python, bản hai."


def queue_for_a_dead_process(r: Recruitment, application: dict[str, Any]) -> None:
    """A job queued by a process that is gone: its input lived only in that process's memory."""
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
        db.execute(
            "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
            (application_id(application), uuid4(), uuid4(), "d" * 64),
        )
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")


def test_unfinished_jobs_of_an_earlier_process_fail_at_startup(
    recruitment: Recruitment, tmp_path: Path
) -> None:
    r = recruitment
    application = r.create()
    queue_for_a_dead_process(r, application)
    assert job_rows(r) == [(application_id(application), "queued", None)]
    stub = StubEvaluator()

    def stubbed(_settings: Settings, _manifest: LocalAIManifest) -> Evaluator:
        return stub

    settings = enabled(r.workspace.settings, tmp_path / "restart")
    with TestClient(create_app(settings, ai_evaluator=stubbed)):
        assert job_rows(r) == [(application_id(application), "failed", "AI_INTERRUPTED")]
    assert stub.inputs == [] and stub.stopped


def set_clock_back(r: Recruitment) -> None:
    """What the AI tables look like after the PC clock, a day ahead until now, was corrected:
    every time recorded so far lies in the future."""
    with r.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute(
            "UPDATE cv.ai_assessment_job SET created_at=created_at+interval '1 day',"
            "started_at=started_at+interval '1 day',finished_at=finished_at+interval '1 day'"
        )
        db.execute("UPDATE cv.ai_assessment_proposal SET created_at=created_at+interval '1 day'")


def test_jobs_end_after_the_clock_is_set_back(ai: AiCase) -> None:
    r = ai.r
    running = two_waiting(ai, ["mã một", "mã hai"])
    queued = second_application(r, "SYNTHETIC mã ba")
    store_extraction(r, queued)
    checked(request_ai(r, queued), 202)
    set_clock_back(r)
    ai.stub.outcome = scored(4)
    ai.stub.gate.set()
    for application in [*running, queued]:
        value = wait_done(r, application)
        assert value["job"]["state"] == "completed"
        assert value["proposal"]["job_id"] == value["job"]["id"]


def test_jobs_of_an_earlier_process_fail_after_the_clock_is_set_back(
    recruitment: Recruitment, tmp_path: Path
) -> None:
    r = recruitment
    applications = [r.create(), second_application(r, "SYNTHETIC mã hai")]
    for application in applications:
        queue_for_a_dead_process(r, application)
    set_clock_back(r)
    settings = enabled(r.workspace.settings, tmp_path / "restart")
    with TestClient(create_app(settings, ai_evaluator=lambda _s, _m: StubEvaluator())):
        assert job_rows(r) == [
            (application_id(application), "failed", "AI_INTERRUPTED")
            for application in applications
        ]


def test_the_job_asked_for_last_is_the_one_shown_after_the_clock_is_set_back(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, application))
    # Once from a failed job, then from a job whose proposal a new one replaces.
    for outcome in (failing("AI_TIMEOUT"), scored(3)):
        ai.stub.outcome = outcome
        checked(request_ai(r, application), 202)
        wait_done(r, application)
        set_clock_back(r)
        ai.stub.outcome = scored(4)
        asked = checked(request_ai(r, application), 202)
        value = wait_done(r, application)
        assert (value["job"]["id"], value["job"]["state"]) == (asked["id"], "completed")
        assert value["proposal"]["job_id"] == asked["id"]
        row = row_of(board(r, run), application)
        assert row["ai_job"]["state"] == "completed" and row["ai_estimate"] is not None


def test_ratings_against_a_proposal_derive_their_source(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    items = store_extraction(r, application)
    experience = review(r, application, items[EXPERIENCE])
    skill = review(r, application, items[SKILLS])
    checked(request_ai(r, application), 202)
    proposal = wait_done(r, application)["proposal"]["id"]
    # The evidence cap still applies when the rater keeps the AI level: one experience fact
    # carries at most level 3.
    capped = rate(r, application, 4, [experience], proposal=proposal)
    refusal(capped, 422, "ASSESSMENT_LEVEL_ABOVE_EVIDENCE")
    # A reason belongs only to a level that differs from the AI level.
    stray = rate(r, application, 4, [experience, skill], proposal=proposal, override="Thừa")
    refusal(stray, 422, "ASSESSMENT_INPUT_INVALID")
    record = checked(rate(r, application, 4, [experience, skill], proposal=proposal), 201)[
        "assessment"
    ]
    assert record["ai_proposal_id"] == proposal
    [rating] = record["ratings"]
    assert (rating["source"], rating["override_reason"]) == ("ai_confirmed", None)
    silent = rate(
        r, application, 3, [experience], proposal=proposal, expected=1, reason="Đọc lại CV"
    )
    refusal(silent, 422, "ASSESSMENT_OVERRIDE_REASON_REQUIRED", "ratings")
    note = "Kinh nghiệm thực tế ngắn hơn CV ghi."
    second = checked(
        rate(
            r,
            application,
            3,
            [experience],
            proposal=proposal,
            override=note,
            expected=1,
            reason="Đọc lại CV",
        ),
        201,
    )["assessment"]
    [rating] = second["ratings"]
    assert (rating["source"], rating["override_reason"]) == ("ai_overridden", note)
    # Without a proposal every rating is the rater's own.
    third = checked(
        rate(r, application, 3, [experience], proposal=None, expected=2, reason="Chấm tay"), 201
    )["assessment"]
    assert third["ai_proposal_id"] is None and third["ratings"][0]["source"] == "staff"
    assert counts(r) == (3, 3)


def test_refused_callers_queue_nothing(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    foreign = {**r.recruiter.headers(), "X-Tenant-Id": str(uuid4())}
    refusal(
        r.workspace.client.post(path(application), headers=foreign), 403, "CLIENT_SCOPE_FORBIDDEN"
    )
    refusal(
        r.workspace.client.get(path(application, "ai-assessments/latest"), headers=foreign),
        403,
        "CLIENT_SCOPE_FORBIDDEN",
    )
    missing = r.workspace.client.post(
        f"{APPLICATIONS}/{uuid4()}/ai-assessments", headers=r.recruiter.headers()
    )
    refusal(missing, 404, "APPLICATION_NOT_FOUND")
    # Like every write, the request needs an idempotency key.
    bearer = {"Authorization": r.recruiter.headers()["Authorization"]}
    assert r.workspace.client.post(path(application), headers=bearer).status_code == 422
    logout = r.workspace.client.post("/auth/v1/logout", headers=r.recruiter.headers())
    assert logout.status_code == 200
    refusal(request_ai(r, application), 401, "AUTH_DENIED")
    assert job_rows(r) == [] and ai.stub.inputs == []


def test_same_key_replays_and_another_application_conflicts(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    other = second_application(r, "SYNTHETIC second candidate")
    ai.stub.gate.clear()
    key = str(uuid4())
    first = checked(request_ai(r, application, key), 202)
    replay = checked(request_ai(r, application, key), 202)
    assert replay["id"] == first["id"]
    refusal(request_ai(r, other, key), 409, "IDEMPOTENCY_CONFLICT")
    ai.stub.gate.set()
    assert wait_done(r, application)["job"]["state"] == "completed"
    assert len(job_rows(r)) == 1 and len(ai.stub.inputs) == 1


def scope_of(r: Recruitment, application: dict[str, Any]) -> Any:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (application_id(application),)
        ).fetchone()
    assert row is not None
    return row[0]


@pytest.mark.parametrize("withheld", list(WITHHELD.values()), ids=list(WITHHELD))
def test_lines_the_parser_withheld_never_reach_ai1(ai: AiCase, withheld: str) -> None:
    r = ai.r
    application = r.create()
    stored = store_parsed(r, application, f"Kinh nghiệm\n{EXPERIENCE}\n{withheld}\nKỹ năng: SQL")
    # The parser read no contact in the line: it never classified it, or could not tell which
    # column holds the contact and took the whole line as private.
    assert stored.state == "partial" and stored.coverage.omitted_assertion_lines > 0
    holding = [a for a in stored.assertions if "example.invalid" in a.quote]
    assert all((a.kind, a.quote) == ("private", withheld) for a in holding)
    checked(request_ai(r, application), 202)
    assert wait_done(r, application)["job"]["state"] == "completed"
    [given] = ai.stub.inputs
    assert "example.invalid" not in given.pages[0] and "0901234567" not in given.pages[0]
    assert EXPERIENCE in given.pages[0] and REDACTED in given.pages[0]


def test_the_name_staff_recorded_never_reaches_ai1(ai: AiCase) -> None:
    r = ai.r
    application = second_application(r, "John Smith (hư cấu)")
    store_parsed(r, application, f"John Smith\nKinh nghiệm\n{EXPERIENCE}\nThưởng: JOHN SMITH")
    checked(request_ai(r, application), 202)
    assert wait_done(r, application)["job"]["state"] == "completed"
    [given] = ai.stub.inputs
    assert "smith" not in given.pages[0].casefold()
    assert given.pages[0].startswith(REDACTED) and EXPERIENCE in given.pages[0]


def test_a_resent_request_gets_its_job_while_ai_is_unavailable(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    key = str(uuid4())
    first = checked(request_ai(r, application, key), 202)
    assert wait_done(r, application)["job"]["state"] == "completed"
    model = Path(ai.settings.dependencies.model_root) / "writer.gguf"
    data = model.read_bytes()
    model.unlink()
    # The answer to a request whose response was lost is the job it queued, not 409.
    again = checked(request_ai(r, application, key), 202)
    assert (again["id"], again["state"]) == (first["id"], "completed")
    refused = request_ai(r, application)
    refusal(refused, 409, "AI_UNAVAILABLE")
    assert refused.json()["reason"] == "LOCAL_AI_MODEL_MISSING"
    refusal(
        request_ai(r, second_application(r, "SYNTHETIC key reuse"), key),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    assert len(job_rows(r)) == 1
    model.write_bytes(data)


@pytest.mark.parametrize("call", ["ai_job_complete_v1", "ai_job_fail_v1"])
def test_an_outcome_the_database_missed_is_recorded_later(
    ai: AiCase, monkeypatch: pytest.MonkeyPatch, call: str
) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    if call == "ai_job_fail_v1":
        ai.stub.outcome = failing("AI_TIMEOUT")
    original = ai.runner._value
    refused: list[str] = []
    back = threading.Event()

    def flaky(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        if call in statement and not back.is_set():
            refused.append(statement)
            raise PersistenceError("DATABASE_UNAVAILABLE")
        return original(statement, parameters)

    monkeypatch.setattr(ai.runner, "_value", flaky)
    job = checked(request_ai(r, application), 202)
    wait_for(lambda: bool(refused))
    # Not recorded yet: the job is still running, and its application still busy.
    assert latest(r, application)["job"]["state"] == "running"
    refusal(request_ai(r, application), 409, "AI_BUSY")
    back.set()
    ai.runner._wake.set()
    done = wait_done(r, application)
    assert done["job"]["id"] == job["id"]
    if call == "ai_job_fail_v1":
        assert (done["job"]["state"], done["job"]["error_code"]) == ("failed", "AI_TIMEOUT")
    else:
        assert done["job"]["state"] == "completed" and done["proposal"]["job_id"] == job["id"]
    assert len(ai.stub.inputs) == 1
    checked(request_ai(r, application), 202)


@pytest.mark.parametrize("route", ["single", "run"])
def test_commit_response_lost_still_runs_job_and_accepts_retry(
    ai: AiCase, monkeypatch: pytest.MonkeyPatch, route: str
) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    run_id: str | None = None
    if route == "run":
        run_id = checked(open_run(r), 201)["run"]["id"]
        checked(add(r, run_id, application))

    def send(key: str | None = None) -> Any:
        if run_id is None:
            return request_ai(r, application, key)
        return run_request(r, run_id, application, key)

    database = ai.runner._authentication.database
    assert database is not None
    original = database._connection
    armed = [True]

    @contextmanager
    def lost_commit_response() -> Iterator[Any]:
        fail_after = False
        with original() as connection:
            yield connection
            if armed[0] and threading.current_thread().name != "local-ai-runner":
                armed[0] = False
                fail_after = True
        if fail_after:
            raise PersistenceError("DATABASE_UNAVAILABLE")

    monkeypatch.setattr(database, "_connection", lost_commit_response)
    key = str(uuid4())
    assert send(key).status_code == 503
    replayed = checked(send(key), 202)
    done = wait_done(r, application)
    assert done["job"]["id"] == replayed["id"]
    assert done["job"]["state"] == "completed"
    assert done["proposal"]["job_id"] == replayed["id"]
    checked(send(), 202)


@pytest.mark.parametrize("route", ["single", "run"])
def test_rolled_back_503_drops_held_input_and_allows_retry_with_same_key(
    ai: AiCase, monkeypatch: pytest.MonkeyPatch, route: str
) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    run_id: str | None = None
    if route == "run":
        run_id = checked(open_run(r), 201)["run"]["id"]
        checked(add(r, run_id, application))

    def send(key: str | None = None) -> Any:
        if run_id is None:
            return request_ai(r, application, key)
        return run_request(r, run_id, application, key)

    submitted: list[UUID] = []
    real_submit = ai.runner.submit

    def track_submit(
        job: UUID, secret: bytes, inp: EvaluationInput, *, run: UUID | None = None
    ) -> None:
        submitted.append(job)
        real_submit(job, secret, inp, run=run)

    monkeypatch.setattr(ai.runner, "submit", track_submit)
    database = ai.runner._authentication.database
    assert database is not None
    original = database._connection
    armed = [True]

    @contextmanager
    def rollback_with_503() -> Iterator[Any]:
        with original() as connection:
            yield connection
            if armed[0] and threading.current_thread().name != "local-ai-runner":
                armed[0] = False
                raise PersistenceError("DATABASE_UNAVAILABLE")

    monkeypatch.setattr(database, "_connection", rollback_with_503)
    key = str(uuid4())
    assert send(key).status_code == 503
    assert len(submitted) == 1
    wait_for(lambda: not ai.runner.holds(submitted[0]))
    assert ai.stub.inputs == []
    created = checked(send(key), 202)
    assert created["id"] != str(submitted[0])
    done = wait_done(r, application)
    assert done["job"]["id"] == created["id"]
    assert done["job"]["state"] == "completed"
    assert done["proposal"]["job_id"] == created["id"]


def test_an_erased_queued_job_leaves_no_input_behind(ai: AiCase) -> None:
    r = ai.r
    running = r.create()
    store_extraction(r, running)
    erased = second_application(r, "SYNTHETIC erased AI")
    store_extraction(r, erased)
    ai.stub.gate.clear()
    checked(request_ai(r, running), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    queued = UUID(checked(request_ai(r, erased), 202)["id"])
    assert ai.runner.holds(queued)
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.admin.token))
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope_of(r, erased), uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    ai.stub.gate.set()
    assert wait_done(r, running)["job"]["state"] == "completed"
    # The CV of the erased candidate is gone from memory too, and was never evaluated.
    wait_for(lambda: not ai.runner.holds(queued))
    assert len(ai.stub.inputs) == 1 and len(job_rows(r)) == 1


def test_a_job_erased_while_its_batch_waits_never_reaches_a_model(ai: AiCase) -> None:
    r = ai.r
    first = r.create()
    store_extraction(r, first)
    ai.stub.gate.clear()
    checked(request_ai(r, first), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    kept = second_application(r, "SYNTHETIC kept in batch")
    erased = second_application(r, "SYNTHETIC erased in batch")
    store_extraction(r, kept, [("job_text", EXPERIENCE), ("skill", "Python, mã giữ lại")])
    store_extraction(r, erased, [("job_text", EXPERIENCE), ("skill", "SQL, mã bị xóa")])
    checked(request_ai(r, kept), 202)
    erased_job = UUID(checked(request_ai(r, erased), 202)["id"])
    # The first batch goes on; the next one claims both jobs and waits at its own gate.
    release, ai.stub.gate = ai.stub.gate, threading.Event()
    release.set()
    wait_for(lambda: len(ai.stub.inputs) == 3)
    assert ai.stub.batches == [1, 2] and ai.runner.holds(erased_job)
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.admin.token))
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope_of(r, erased), uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    ai.stub.gate.set()
    assert wait_done(r, kept)["job"]["state"] == "completed"
    # Checked again right before its turn: the erased CV never reached the model, and its
    # input left memory then. The kept job is recorded before the erased one's turn comes, so
    # wait for that turn instead of reading the runner once.
    wait_for(lambda: not ai.runner.holds(erased_job))
    assert [inp.pages[0].splitlines()[1] for inp in ai.stub.evaluated[1:]] == ["Python, mã giữ lại"]
    assert [row[1] for row in job_rows(r)] == ["completed", "completed"]


def job_state(r: Recruitment, job: UUID) -> tuple[str, str | None]:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT state,error_code FROM cv.ai_assessment_job WHERE id=%s", (job,)
        ).fetchone()
    assert row is not None
    return str(row[0]), None if row[1] is None else str(row[1])


@pytest.mark.parametrize("ending", ["candidate_archived", "consent_withdrawn", "cv_removed"])
def test_a_queued_job_withdrawn_behind_a_batch_is_settled_unread(ai: AiCase, ending: str) -> None:
    r = ai.r
    running = r.create()
    store_extraction(r, running)
    withdrawn = second_application(r, "SYNTHETIC withdrawn queued AI")
    store_extraction(r, withdrawn)
    ai.stub.gate.clear()
    checked(request_ai(r, running), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    queued = UUID(checked(request_ai(r, withdrawn), 202)["id"])
    assert ai.runner.holds(queued)

    candidate_id = withdrawn["application"]["candidate_id"]
    if ending == "candidate_archived":
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{candidate_id}/archive",
                headers=r.recruiter.headers(),
                json={"expected_revision": 1, "reason": "Lưu trữ trong lúc chờ AI (hư cấu)"},
            )
        )
    elif ending == "consent_withdrawn":
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{candidate_id}/withdraw",
                headers=r.recruiter.headers(),
                json={"expected_revision": 1, "reason": "Rút đồng ý trong lúc chờ AI (hư cấu)"},
            )
        )
    else:
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.file_intent SET storage_removed_at=clock_timestamp() WHERE scope_id=%s",
                (scope_of(r, withdrawn),),
            )

    ai.stub.gate.set()
    assert wait_done(r, running)["job"]["state"] == "completed"
    wait_for(lambda: not ai.runner.holds(queued))
    wait_for(lambda: job_state(r, queued) == ("failed", "AI_JOB_WITHDRAWN"))
    assert len(ai.stub.inputs) == 1
    with r.workspace.connect() as db:
        proposals = db.execute(
            "SELECT count(*) FROM cv.ai_assessment_proposal WHERE application_id=%s",
            (application_id(withdrawn),),
        ).fetchone()
    assert proposals == (0,)

    if ending == "candidate_archived":
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{candidate_id}/restore",
                headers=r.recruiter.headers(),
                json={"expected_revision": 2, "reason": "Khôi phục ứng viên (hư cấu)"},
            )
        )
    elif ending == "cv_removed":
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.file_intent SET storage_removed_at=NULL WHERE scope_id=%s",
                (scope_of(r, withdrawn),),
            )
    if ending != "consent_withdrawn":
        rerun = checked(request_ai(r, withdrawn), 202)
        assert rerun["id"] != str(queued)
        assert wait_done(r, withdrawn)["job"]["state"] == "completed"


def test_a_job_withdrawn_while_its_batch_waits_never_reaches_a_model(ai: AiCase) -> None:
    r = ai.r
    first = r.create()
    store_extraction(r, first)
    ai.stub.gate.clear()
    checked(request_ai(r, first), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    kept = second_application(r, "SYNTHETIC kept in batch")
    withdrawn = second_application(r, "SYNTHETIC withdrawn in batch")
    store_extraction(r, kept, [("job_text", EXPERIENCE), ("skill", "Python, mã giữ lại")])
    store_extraction(r, withdrawn, [("job_text", EXPERIENCE), ("skill", "SQL, mã bị rút")])
    checked(request_ai(r, kept), 202)
    withdrawn_job = UUID(checked(request_ai(r, withdrawn), 202)["id"])
    # The first batch goes on; the next one claims both jobs and waits at its own gate.
    release, ai.stub.gate = ai.stub.gate, threading.Event()
    release.set()
    wait_for(lambda: len(ai.stub.inputs) == 3)
    assert ai.stub.batches == [1, 2] and ai.runner.holds(withdrawn_job)
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{withdrawn['application']['candidate_id']}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ trong lúc lô AI chờ (hư cấu)"},
        )
    )
    ai.stub.gate.set()
    assert wait_done(r, kept)["job"]["state"] == "completed"
    wait_for(lambda: not ai.runner.holds(withdrawn_job))
    wait_for(lambda: job_state(r, withdrawn_job) == ("failed", "AI_JOB_WITHDRAWN"))
    assert [inp.pages[0].splitlines()[1] for inp in ai.stub.evaluated[1:]] == ["Python, mã giữ lại"]
    with r.workspace.connect() as db:
        proposals = db.execute(
            "SELECT count(*) FROM cv.ai_assessment_proposal WHERE application_id=%s",
            (application_id(withdrawn),),
        ).fetchone()
    assert proposals == (0,)


def test_a_withdrawal_during_the_model_answer_stores_no_proposal(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    candidate_id = application["application"]["candidate_id"]

    def archive_then_score(inp: EvaluationInput) -> AiProposalDraft:
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{candidate_id}/archive",
                headers=r.recruiter.headers(),
                json={"expected_revision": 1, "reason": "Lưu trữ khi AI đang trả lời (hư cấu)"},
            )
        )
        return scored(4)(inp)

    ai.stub.outcome = archive_then_score
    job = UUID(checked(request_ai(r, application), 202)["id"])
    wait_for(lambda: not ai.runner.holds(job))
    wait_for(lambda: job_state(r, job) == ("failed", "AI_JOB_WITHDRAWN"))
    with r.workspace.connect() as db:
        proposals = db.execute(
            "SELECT count(*) FROM cv.ai_assessment_proposal WHERE application_id=%s",
            (application_id(application),),
        ).fetchone()
    assert proposals == (0,)
    ai.stub.outcome = scored(4)
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{candidate_id}/restore",
            headers=r.recruiter.headers(),
            json={"expected_revision": 2, "reason": "Khôi phục ứng viên (hư cấu)"},
        )
    )
    rerun = checked(request_ai(r, application), 202)
    assert rerun["id"] != str(job)
    assert wait_done(r, application)["job"]["state"] == "completed"


@QUEUE_ORDERS
def test_a_claim_whose_answer_was_lost_still_runs(
    ai: AiCase, monkeypatch: pytest.MonkeyPatch, mode: AiQueueOrder
) -> None:
    ai.runner._queue_order = mode
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    original = ai.runner._value
    dropped = False

    def drop_first_claim(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        nonlocal dropped
        result = original(statement, parameters)
        if "ai_job_claim_v1" in statement and not dropped:
            dropped = True
            raise PersistenceError("DATABASE_UNAVAILABLE")
        return result

    monkeypatch.setattr(ai.runner, "_value", drop_first_claim)
    job = checked(request_ai(r, application), 202)
    wait_for(lambda: dropped)
    ai.runner._wake.set()
    done = wait_done(r, application)
    assert (done["job"]["id"], done["job"]["state"]) == (job["id"], "completed")
    assert done["proposal"]["job_id"] == job["id"]
    assert len(ai.stub.evaluated) == 1
    rerun = checked(request_ai(r, application), 202)
    assert wait_done(r, application)["job"]["id"] == rerun["id"]


def test_a_late_startup_interrupt_spares_the_jobs_of_this_process(ai: AiCase) -> None:
    r = ai.r
    orphan = second_application(r, "SYNTHETIC orphan AI")
    # Queued by an earlier process: another runner, a secret nobody holds now.
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
        db.execute(
            "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
            (application_id(orphan), uuid4(), uuid4(), "d" * 64),
        )
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    application = r.create()
    store_extraction(r, application)
    # As if the database had been down at startup: the interrupt still has to run.
    ai.runner._interrupted = False
    job = checked(request_ai(r, application), 202)
    done = wait_done(r, application)
    assert (done["job"]["id"], done["job"]["state"]) == (job["id"], "completed")
    assert latest(r, orphan)["job"]["error_code"] == "AI_INTERRUPTED"
    assert ai.runner._interrupted and len(ai.stub.inputs) == 1


def synthetic_input() -> EvaluationInput:
    return EvaluationInput.model_validate(
        {
            "position_title": "SYNTHETIC position",
            "jd_text": "Cần Python.",
            "criteria": [
                {
                    "key": "python",
                    "title": "Python",
                    "description": "Kinh nghiệm Python.",
                    "levels": [
                        {"level": n, "description": f"Mức {n}.", "duration": None}
                        for n in range(1, 6)
                    ],
                    "evidence_requirement": "Dự án.",
                }
            ],
            "pages": [EXPERIENCE],
        }
    )


@pytest.mark.parametrize("answer", ["erased", "database down"])
def test_a_refused_lease_leaves_no_input_in_its_error(
    answer: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Whoever keeps the error of a refused lease keeps no CV text: with the cyclic collector
    off, the input is gone once the runner released it, while the error is still held."""
    runner = AiJobRunner(
        object(),  # type: ignore[arg-type]  # never used: the database answer is stubbed
        StubEvaluator(),
        runtime_tag="synthetic",
        manifest_digest="d" * 64,
        batch_max_jobs=1,
        lease_retry_s=(0.0,),
    )

    def database(_statement: str, _parameters: tuple[Any, ...] = ()) -> Any:
        if answer == "database down":
            raise PersistenceError("DATABASE_UNAVAILABLE")
        return []

    monkeypatch.setattr(runner, "_value", database)
    job = uuid4()
    inp = synthetic_input()
    seen = weakref.ref(inp)
    runner._running[job] = inp
    del inp
    lease = runner._lease(job, b"synthetic secret")
    kept: list[LocalAIError] = []
    enabled = gc.isenabled()
    gc.disable()
    try:
        try:
            lease()
        except LocalAIError as error:
            kept.append(error)
        [refused] = kept
        assert refused.code == ("AI_JOB_WITHDRAWN" if answer == "erased" else "AI_RUNNER_FAILED")
        assert not runner.holds(job)
        assert seen() is None
    finally:
        if enabled:
            gc.enable()


@pytest.mark.parametrize(
    ("errors", "outcome", "asked"),
    [
        # A short blip (pool exhausted, a busy transaction): asked again, the job runs on.
        (["DATABASE_BUSY"], "input", 2),
        (["DATABASE_TIMEOUT", "RETRY_TRANSACTION"], "input", 3),
        # Still unavailable after every wait, or a refusal: the job fails, its input released.
        (["DATABASE_UNAVAILABLE"] * 3, "AI_RUNNER_FAILED", 3),
        (["AUTH_DENIED"], "AI_RUNNER_FAILED", 1),
    ],
)
def test_a_lease_asks_again_when_the_database_cannot_answer_for_a_moment(
    errors: list[str], outcome: str, asked: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The lease is checked before every model request of a CV. A transient database answer
    (RETRYABLE) there must not fail a job whose AI run is minutes along: it is asked again
    after each of `lease_retry_s`, and only a refusal or the last failure fails the job."""
    runner = AiJobRunner(
        object(),  # type: ignore[arg-type]  # never used: the database answer is stubbed
        StubEvaluator(),
        runtime_tag="synthetic",
        manifest_digest="d" * 64,
        batch_max_jobs=1,
        lease_retry_s=(0.0, 0.0),
    )
    job = uuid4()
    calls: list[str] = []

    def database(statement: str, _parameters: tuple[Any, ...] = ()) -> Any:
        calls.append(statement)
        if len(calls) <= len(errors):
            raise PersistenceError(errors[len(calls) - 1])
        return [str(job)]

    monkeypatch.setattr(runner, "_value", database)
    inp = synthetic_input()
    runner._running[job] = inp
    lease = runner._lease(job, b"synthetic secret")
    if outcome == "input":
        assert lease() is inp
        assert runner.holds(job)
    else:
        with pytest.raises(LocalAIError) as refused:
            lease()
        assert refused.value.code == outcome
        assert not runner.holds(job)
    assert len(calls) == asked


def test_a_stopping_runner_does_not_wait_to_ask_again(monkeypatch: pytest.MonkeyPatch) -> None:
    runner = AiJobRunner(
        object(),  # type: ignore[arg-type]  # never used: the database answer is stubbed
        StubEvaluator(),
        runtime_tag="synthetic",
        manifest_digest="d" * 64,
        batch_max_jobs=1,
        lease_retry_s=(30.0,),
    )
    calls: list[str] = []

    def database(statement: str, _parameters: tuple[Any, ...] = ()) -> Any:
        calls.append(statement)
        raise PersistenceError("DATABASE_BUSY")

    monkeypatch.setattr(runner, "_value", database)
    job = uuid4()
    runner._running[job] = synthetic_input()
    runner._stopping.set()
    started = time.monotonic()
    with pytest.raises(LocalAIError) as refused:
        runner._lease(job, b"synthetic secret")()
    assert refused.value.code == "AI_RUNNER_FAILED"
    assert len(calls) == 1 and time.monotonic() - started < 5
