"""M2 AI proposals over HTTP: queue, background runner, result, and ratings that use it.

No test loads a real model. Most tests use a stub evaluator; one runs the real Supervisor and
pipeline against tests/fakes/fake_llama_server.py.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import phase12_fixture
import pytest
from cv_api.ai_assessments import (
    AiJobRunner,
    Evaluator,
    EvaluatorFactory,
    SupervisedEvaluator,
)
from cv_api.app import create_app
from cv_foundation.ai_proposal_contracts import AiCriterionProposal, AiProposalDraft
from cv_foundation.database import PersistenceError
from cv_foundation.settings import Settings
from cv_worker.local_ai.ai1 import EvaluationInput
from cv_worker.local_ai.citations import REDACTED, locate
from cv_worker.local_ai.manifest import LocalAIManifest
from cv_worker.local_ai.qualification import prompt_digests
from cv_worker.local_ai.supervisor import LocalAIError, LocalAIPaths, popen_launcher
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
from phase12_fixture import network_workspace
from psycopg.types.json import Jsonb
from test_ai_proposal_sql import second_application
from test_phase12_backend import APPLICATIONS, Recruitment, checked, refusal, setup_recruitment

ROOT = Path(__file__).resolve().parents[2]
FAKE = ROOT / "tests/fakes/fake_llama_server.py"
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
    """Records every input; blocks while `gate` is clear; answers with `outcome`."""

    def __init__(self) -> None:
        self.inputs: list[EvaluationInput] = []
        self.gate = threading.Event()
        self.gate.set()
        self.outcome: Callable[[EvaluationInput], AiProposalDraft] = scored(4)
        self.stopped = False

    def __call__(self, inp: EvaluationInput) -> AiProposalDraft:
        self.inputs.append(inp)
        self.gate.wait(WAIT_S)
        if self.stopped:
            raise LocalAIError("AI_INTERRUPTED")
        return self.outcome(inp)

    def stop(self) -> None:
        self.stopped = True
        self.gate.set()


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
                    probabilities={str(n): (0.8 if n == level else 0.05) for n in range(1, 6)},
                    quotes=[quote],
                    jd_keywords=["Python"],
                    explanation_vi="Có ba năm Python thực tế.",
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
    monkeypatch.setattr(phase12_fixture, "create_app", build)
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
) -> dict[str, int]:
    """A stored Phase 15 extraction of a one-page CV; returns the item number of each fact."""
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
                            content_digest=CONTENT,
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
    insert_extraction(r, application, result)
    return items


def store_parsed(r: Recruitment, application: dict[str, Any], text: str) -> Extraction:
    """A one-page CV as the Phase 15 parser stores it."""
    result = normalize_pdf_pages(
        [{"page": 1, "state": "extracted", "text": text, "reason": None}], content_digest=CONTENT
    )
    insert_extraction(r, application, result)
    return result


def insert_extraction(r: Recruitment, application: dict[str, Any], result: Extraction) -> None:
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.staff_pdf_extraction(tenant_id,scope_id,instance_id,content_digest,"
            "definition_digest,result_digest,result) "
            "SELECT a.tenant_id,a.scope_id,%s,%s,%s,%s,%s FROM cv.application a WHERE a.id=%s",
            (
                r.workspace.instance_id,
                CONTENT,
                parser_digest(r),
                "e" * 64,
                Jsonb(result.model_dump(mode="json")),
                application_id(application),
            ),
        )


def review(r: Recruitment, application: dict[str, Any], item: int) -> str:
    """A staff confirmation of one fact of the stored extraction, as Phase 16 stores it."""
    identity = uuid4()
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.fact_review(tenant_id,scope_id,id,document_id,content_digest,"
            "definition_digest,item,revision,decision,actor_id) "
            "SELECT tenant_id,scope_id,%s,%s,%s,%s,%s,1,'confirmed',%s "
            "FROM cv.application WHERE id=%s",
            (
                identity,
                uuid4(),
                CONTENT,
                parser_digest(r),
                item,
                r.recruiter.user,
                application_id(application),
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
        {"page": 1, "start": 0, "end": len(title_line), "text": title_line}
    ]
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
    assert latest(r, application) == {"job": None, "proposal": None}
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


def test_unfinished_jobs_of_an_earlier_process_fail_at_startup(
    recruitment: Recruitment, tmp_path: Path
) -> None:
    r = recruitment
    application = r.create()
    # A job queued by a process that is gone: its input lived only in that process's memory.
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
        db.execute(
            "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
            (application_id(application), uuid4(), uuid4(), "d" * 64),
        )
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert job_rows(r) == [(application_id(application), "queued", None)]
    stub = StubEvaluator()

    def stubbed(_settings: Settings, _manifest: LocalAIManifest) -> Evaluator:
        return stub

    settings = enabled(r.workspace.settings, tmp_path / "restart")
    with TestClient(create_app(settings, ai_evaluator=stubbed)):
        assert job_rows(r) == [(application_id(application), "failed", "AI_INTERRUPTED")]
    assert stub.inputs == [] and stub.stopped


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
    # No contact span covers the line: the parser never classified it.
    assert stored.state == "partial" and stored.coverage.omitted_assertion_lines > 0
    assert all("example.invalid" not in a.quote for a in stored.assertions)
    checked(request_ai(r, application), 202)
    assert wait_done(r, application)["job"]["state"] == "completed"
    [given] = ai.stub.inputs
    assert "example.invalid" not in given.pages[0] and "0901234567" not in given.pages[0]
    assert EXPERIENCE in given.pages[0] and REDACTED in given.pages[0]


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

    def flaky(statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        if call in statement and not refused:
            refused.append(statement)
            raise PersistenceError("DATABASE_UNAVAILABLE")
        return original(statement, parameters)

    monkeypatch.setattr(ai.runner, "_value", flaky)
    job = checked(request_ai(r, application), 202)
    wait_for(lambda: bool(refused))
    # Not recorded yet: the job is still running, and its application still busy.
    assert latest(r, application)["job"]["state"] == "running"
    refusal(request_ai(r, application), 409, "AI_BUSY")
    ai.runner._wake.set()
    done = wait_done(r, application)
    assert done["job"]["id"] == job["id"]
    if call == "ai_job_fail_v1":
        assert (done["job"]["state"], done["job"]["error_code"]) == ("failed", "AI_TIMEOUT")
    else:
        assert done["job"]["state"] == "completed" and done["proposal"]["job_id"] == job["id"]
    assert len(ai.stub.inputs) == 1
    checked(request_ai(r, application), 202)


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
