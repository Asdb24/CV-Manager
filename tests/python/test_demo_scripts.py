"""The midterm demo scripts, with a fake staff API: no server, database or browser."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import sys
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import psycopg
import pytest
from cv_api import default_policies
from cv_foundation.rubric_contracts import RubricDefinition, quality
from cv_foundation.settings import Component, Profile, load_settings
from pypdf.generic import FloatObject, NameObject

from scripts import demo_pdf_flatten, demo_seed, demo_snapshot
from scripts.demo_paths import ROOT, guard
from scripts.dev_seed import CVS, synthetic_cv

NOW = datetime(2026, 12, 1, 8, 0, tzinfo=UTC)
FIXTURE = json.loads((ROOT / "tests/fixtures/ai/backend_python.json").read_text("utf-8"))
LIMITS = {"public_submission_quota": 10, "max_pdf_bytes": 1 << 20}


# ------------------------------------------------------------------------------ paths


@pytest.mark.parametrize(
    "path",
    [
        ".local/ai-corpus",
        ".local/ai-corpus/g1/labels.json",
        "tests/fixtures/ai/corpus/dev",
        "tests/fixtures/ai/corpus/dev/g1_software/cv.json",
        ".local/demo/../ai-corpus/x",
    ],
)
def test_guard_refuses_the_labelling_set(path: str) -> None:
    with pytest.raises(SystemExit, match="DEMO_PATH_FORBIDDEN"):
        guard(ROOT / path)


@pytest.mark.parametrize(
    "path", [".local/demo/pdfs", "tests/fixtures/ai/backend_python.json", ".local/dev"]
)
def test_guard_allows_demo_paths(path: str) -> None:
    assert guard(ROOT / path) == (ROOT / path).resolve()


def test_seed_refuses_pdfs_from_the_labelling_set() -> None:
    with pytest.raises(SystemExit, match="DEMO_PATH_FORBIDDEN"):
        demo_seed.parse_arguments(["--label", "demo1", "--pdfs", str(ROOT / ".local/ai-corpus")])


def test_snapshot_names_never_leave_the_snapshot_folder(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="NAME_INVALID"):
        demo_snapshot.resolve_snapshot("../../ai-corpus", tmp_path)


# ------------------------------------------------------------------------------ CLI


def test_seed_arguments() -> None:
    parsed = demo_seed.parse_arguments(["--label", "demo1", "--run-ai"])
    assert (parsed.label, parsed.run_ai, parsed.status, parsed.ai_timeout) == (
        "demo1",
        True,
        False,
        1200,
    )
    assert parsed.pdfs == (ROOT / ".local/demo/pdfs").resolve()


@pytest.mark.parametrize(
    "argv",
    [
        [],
        ["--label", "Demo 1"],
        ["--label", "x" * 41],
        ["--label", "demo1", "--status", "--refresh-consent"],
        ["--label", "demo1", "--status", "--run-ai"],
        ["--label", "demo1", "--refresh-consent", "--renew-candidates"],
    ],
)
def test_seed_arguments_refused(argv: list[str]) -> None:
    with pytest.raises(SystemExit):
        demo_seed.parse_arguments(argv)


def test_snapshot_arguments() -> None:
    assert demo_snapshot.parse_arguments(["save"]).command == "save"
    parsed = demo_snapshot.parse_arguments(["restore", "latest", "--yes"])
    assert (parsed.snapshot, parsed.yes) == ("latest", True)
    assert demo_snapshot.parse_arguments(["restore", "latest"]).yes is False
    with pytest.raises(SystemExit):
        demo_snapshot.parse_arguments([])


# ------------------------------------------------------------------------------ policies


def test_the_demo_runs_under_the_default_policies_of_the_product() -> None:
    resources = load_settings(
        ROOT / "infra/config/test.json", Profile.TEST, Component.API
    ).resources
    names = [
        "public_submission_quota",
        "max_pdf_bytes",
        "candidate_max_page_size",
        "candidate_duplicate_limit",
        "candidate_search_characters",
    ]
    limits = {name: getattr(resources, name) for name in names}
    assert demo_seed.policy_definitions(limits) == default_policies.definitions(resources)


# ------------------------------------------------------------------------------ consent


def test_consent_stays_inside_the_seven_day_retention() -> None:
    expiry = demo_seed.consent_expiry(NOW)
    assert expiry < NOW + timedelta(seconds=demo_seed.RETENTION_SECONDS)
    assert expiry > NOW + timedelta(days=6, hours=22)
    # Seeded six days before the demo, consent still outlasts the demo day.
    assert demo_seed.consent_days_left(expiry.isoformat(), NOW + timedelta(days=6)) > 0.9


def test_consent_is_fixed_once_per_label() -> None:
    state: dict[str, Any] = {"candidates": {}}
    first = demo_seed.choose_consent(state, NOW)
    assert demo_seed.choose_consent(state, NOW + timedelta(days=2)) == first
    # Before any candidate exists, a stale value is replaced rather than reused.
    later = NOW + timedelta(days=8)
    assert demo_seed.choose_consent(state, later) != first
    state["candidates"] = {"cv01_senior": {}}
    with pytest.raises(SystemExit, match="DEMO_CONSENT_EXPIRED"):
        demo_seed.choose_consent(state, later + timedelta(days=8))


def test_status_reports_days_left_and_live_cv() -> None:
    state = {
        "label": "demo1",
        "consent_expires_at": (NOW + timedelta(days=3)).isoformat(),
        "candidates": {
            "cv03_junior": {"display_name": "Phạm Đức Minh (giả định)", "live": True},
            "cv01_senior": {"display_name": "A", "ai": {"state": "completed"}},
        },
    }
    lines = demo_seed.summary(state, NOW)
    assert "còn 3.0 ngày" in lines[1]
    assert "chạy trực tiếp khi demo" in lines[2]
    assert "AI: completed" in lines[3]
    assert "đã hết hạn" in demo_seed.summary(state, NOW + timedelta(days=4))[1]


# ------------------------------------------------------------------------------ idempotency


def test_operation_keys_are_deterministic_per_label_and_step() -> None:
    key = demo_seed.operation_key("demo1", "candidate", "cv01_senior")
    assert key == demo_seed.operation_key("demo1", "candidate", "cv01_senior")
    assert key != demo_seed.operation_key("demo2", "candidate", "cv01_senior")
    assert key != demo_seed.operation_key("demo1", "candidate", "cv02_mid")


def test_state_resume_and_renewal() -> None:
    fresh = demo_seed.start_state(None, "demo1", False, NOW)
    assert fresh["label"] == "demo1" and fresh["candidates"] == {}
    old = {
        "version": demo_seed.VERSION,
        "label": "demo1",
        "company_id": "c",
        "position_id": "p",
        "jd_id": "j",
        "source_id": "s",
        "rubric_id": "r",
        "consent_expires_at": "x",
        "candidates": {"cv01_senior": {"candidate_id": "1"}},
    }
    assert demo_seed.start_state(old, "demo1", False, NOW) is old
    with pytest.raises(SystemExit, match="DEMO_LABEL_MISMATCH"):
        demo_seed.start_state(old, "demo2", False, NOW)
    with pytest.raises(SystemExit, match="DEMO_LABEL_REUSED"):
        demo_seed.start_state(old, "demo1", True, NOW)
    renewed = demo_seed.start_state(old, "demo2", True, NOW)
    assert (renewed["position_id"], renewed["rubric_id"], renewed["candidates"]) == ("p", "r", {})
    assert "consent_expires_at" not in renewed and renewed["renewed_from"] == "demo1"
    with pytest.raises(SystemExit, match="DEMO_STATE_UNKNOWN"):
        demo_seed.start_state({"label": "demo1"}, "demo1", False, NOW)


def test_state_file_round_trip(tmp_path: Path) -> None:
    path = tmp_path / "demo.json"
    assert demo_seed.read_state(path) is None
    demo_seed.write_state({"label": "demo1", "name": "Đỗ Ngọc Ánh"}, path)
    loaded = demo_seed.read_state(path)
    assert loaded is not None and loaded["name"] == "Đỗ Ngọc Ánh" and "updated_at" in loaded


# ------------------------------------------------------------------------------ content


def test_rubric_matches_the_fixture_and_is_approvable() -> None:
    definition = demo_seed.rubric_definition(FIXTURE, str(uuid4()), str(uuid4()))
    weights = {c["key"]: c["weight"] for c in definition["criteria"]}
    assert weights == {
        "python_backend": "30",
        "database_sql": "25",
        "api_design": "25",
        "testing_devops": "20",
    }
    python = definition["criteria"][0]
    assert python["mandatory"] == {"kind": "minimum_level", "level": 2}
    assert [level["description"] for level in python["levels"]] == [
        level["description"] for level in FIXTURE["criteria"][0]["levels"]
    ]
    warnings = demo_seed.reviewed_warnings(definition)
    assert warnings == sorted(f"SEMANTIC_REVIEW:{key}" for key in weights)
    report = quality(RubricDefinition.model_validate(definition), warnings)
    assert report.approval_ready and report.weight_total == "100"


def test_jd_and_requirements_come_from_the_fixture() -> None:
    assert demo_seed.jd_content(FIXTURE).startswith("Công ty Phần mềm Sao Mai (công ty giả định)")
    assert demo_seed.requirement_lines(FIXTURE).startswith("Yêu cầu:")


def test_only_unreviewed_asserted_experience_facts_are_confirmed() -> None:
    def fact(item: int, kind: str, polarity: str = "asserted", history: int = 0) -> Any:
        return {
            "item": item,
            "assertion": {"kind": kind, "polarity": polarity},
            "history": [{}] * history,
        }

    facts = [
        fact(1, "job_text"),
        fact(2, "skill"),
        fact(3, "work_period"),
        fact(4, "quantity", "negated"),
        fact(5, "contact"),
        fact(6, "job_text", history=1),
        fact(7, "quantity"),
    ]
    assert demo_seed.experience_facts(facts) == [1, 3, 7]


def write_manifest(folder: Path, items: list[dict[str, Any]], synthetic: bool = True) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "manifest.json").write_text(
        json.dumps({"synthetic": synthetic, "items": items}), encoding="utf-8"
    )


def test_manifest_must_be_checked_and_synthetic(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="DEMO_PDFS_MISSING"):
        demo_seed.load_manifest(tmp_path)
    write_manifest(tmp_path, [{"file": "a.pdf"}])
    with pytest.raises(SystemExit, match="DEMO_PDFS_UNCHECKED"):
        demo_seed.load_manifest(tmp_path)
    write_manifest(tmp_path, [{"file": "a.pdf", "checked": "validator+extractor"}], False)
    with pytest.raises(SystemExit, match="DEMO_PDFS_INVALID"):
        demo_seed.load_manifest(tmp_path)


# ------------------------------------------------------------------------------ fake API


class FakeApi:
    """Just enough of the staff API, keyed on Idempotency-Key like the server."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []
        self.replayed: dict[str, Any] = {}
        self.pdfs: dict[str, list[dict[str, Any]]] = {}
        self.ai: dict[str, list[str]] = {}
        self.ai_log: list[str] = []
        self.consent_status = "active"
        self.position_revision = 1
        self.reviews: list[str] = []
        # The parser digest the API reads with.
        self.parser = "a" * 64

    def handle(self, request: httpx.Request) -> httpx.Response:
        method, path = request.method, request.url.path
        self.calls.append((method, path))
        key = request.headers.get("Idempotency-Key")
        if method == "POST" and key in self.replayed:
            return httpx.Response(201, json=self.replayed[key])
        body = json.loads(request.content) if request.content and method != "PUT" else None
        status, payload = self.route(method, path, body, request)
        if method == "POST" and key is not None and status < 300:
            self.replayed[key] = payload
        return httpx.Response(status, json=payload)

    def route(self, method: str, path: str, body: Any, request: httpx.Request) -> tuple[int, Any]:
        new = str(uuid4())
        if path == "/auth/v1/login":
            return 200, {"token": "t"}
        if path == "/auth/v1/logout":
            return 200, {"confirmed": True}
        if path == "/staff/v1/policies":
            return 200, {"policy_id": new}
        if path == "/staff/v1/companies":
            return 201, {"company": {"id": new}}
        if re.fullmatch(r"/staff/v1/companies/[^/]+/positions", path):
            return 201, {"position": {"id": new, "revision": 1}}
        if re.fullmatch(r"/staff/v1/companies/[^/]+/positions/[^/]+", path):
            return 200, {"revision": self.position_revision, "current_jd_id": None}
        if path.endswith("/jd-versions"):
            self.position_revision += 1
            return 201, {"jd": {"id": new}, "position": {}}
        if path.endswith("/job-source-versions"):
            self.position_revision += 1
            return 201, {"source": {"id": new}, "position_revision": self.position_revision}
        if path.endswith("/rubric-definitions"):
            assert body["expected_revision"] == self.position_revision
            if body["status"] == "approved":
                assert body["reviewed_warnings"]
            self.position_revision += 1
            return 201, {"rubric": {"id": new}, "position_revision": self.position_revision}
        if path == "/staff/v1/candidates":
            assert body["consent_confirmed"] is True and body["synthetic"] is True
            assert body["email"].endswith("@example.invalid")
            return 201, {"candidate": {"id": new, "revision": 1}}
        if re.fullmatch(r"/staff/v1/candidates/[^/]+", path):
            if method == "GET":
                return 200, {
                    "id": path.rsplit("/", 1)[1],
                    "revision": 3,
                    "display_name": "Nguyễn Văn Mẫu",
                    "email": "mau.nguyen@example.invalid",
                    "phone": None,
                    "source_kind": "staff_entry",
                    "source_description": "SYNTHETIC",
                    "consent_status": self.consent_status,
                    "policy_pins": [
                        {"kind": kind, "id": str(uuid4()), "expires_at": "2027-01-30T00:00:00Z"}
                        for kind in ("source", "consent", "retention", "erasure", "resource")
                    ],
                }
            assert body["expected_revision"] == 3 and body["correction_reason"]
            return 200, {"candidate": {"id": path.rsplit("/", 1)[1], "revision": 4}}
        if path == "/staff/v1/applications":
            return 201, {"application": {"id": new}}
        match = re.fullmatch(r"/staff/v1/candidates/([^/]+)/pdfs(/.*)?", path)
        if match:
            return self.pdf(match.group(1), match.group(2) or "", method, body, request)
        match = re.fullmatch(r"/staff/v1/applications/([^/]+)/ai-assessments(/latest)?", path)
        if match:
            return self.assessment(match.group(1), method)
        raise AssertionError(f"unexpected {method} {path}")

    def pdf(
        self, candidate: str, rest: str, method: str, body: Any, request: httpx.Request
    ) -> tuple[int, Any]:
        stored = self.pdfs.setdefault(candidate, [])
        if rest == "":
            return 200, {"items": stored, "next_after": None}
        if rest == "/uploads":
            return 200, {"id": str(uuid4())}
        if rest.endswith("/bytes"):
            assert request.headers["Content-Type"] == "application/pdf"
            record = {
                "id": str(uuid4()),
                "document_id": str(uuid4()),
                "content_digest": hashlib.sha256(request.content).hexdigest(),
                "removed_at": None,
            }
            stored.append(record)
            return 200, record
        if rest.endswith("/extraction"):
            return 200, {
                "state": "complete",
                "error_code": None,
                "definition_digest": self.parser,
            }
        if rest.endswith("/facts"):
            kinds = ["job_text", "skill", "work_period", "contact"]
            return 200, {
                "facts": [
                    {
                        "item": index + 1,
                        "assertion": {"kind": kind, "polarity": "asserted"},
                        "history": [],
                    }
                    for index, kind in enumerate(kinds)
                ]
            }
        if "/facts/" in rest:
            assert body["decision"] == "confirmed" and body["expected_revision"] == 0
            self.reviews.append(rest)
            return 201, {"review": {}, "replayed": False}
        raise AssertionError(rest)

    def assessment(self, application: str, method: str) -> tuple[int, Any]:
        states = self.ai.get(application, [])
        if method == "POST":
            assert not any(s and s[0] in ("queued", "running") for s in self.ai.values()), (
                "a second AI job was queued while one was still open"
            )
            self.ai_log.append(application)
            self.ai[application] = ["queued", "running", "completed"]
            return 202, {"id": "job-" + application, "state": "queued"}
        if not states:
            return 200, {"job": None, "proposal": None}
        state = states.pop(0) if len(states) > 1 else states[0]
        job = {"id": "job-" + application, "state": state, "error_code": None}
        proposal = {"id": "proposal-" + application} if state == "completed" else None
        return 200, {"job": job, "proposal": proposal}


def items() -> list[dict[str, Any]]:
    cast = [("cv01_senior", False), ("cv03_junior", True), ("prd_base", False)]
    return [
        {
            "fixture": fixture,
            "file": f"{fixture}.pdf",
            "upload_name": f"CV {fixture}.pdf",
            "display_name": f"Ứng viên {fixture} (giả định)",
            "email": f"{fixture}.demo@example.invalid",
            "live": live,
            "checked": "validator+extractor",
        }
        for fixture, live in cast
    ]


def make_seeder(fake: FakeApi, state: dict[str, Any], saved: list[int]) -> demo_seed.Seeder:
    api = demo_seed.Api("http://api.test", 5, transport=httpx.MockTransport(fake.handle))
    api.login("instance", "quantri", "not-a-real-password")

    def save(value: dict[str, Any]) -> None:
        json.dumps(value)
        saved.append(1)

    return demo_seed.Seeder(
        api, state, save, LIMITS, now=lambda: NOW, sleep=lambda _: None, log=lambda _: None
    )


@pytest.fixture
def pdf_folder(tmp_path: Path) -> Path:
    listed = items()
    for item in listed:
        data = synthetic_cv(CVS[0]) + item["fixture"].encode()
        (tmp_path / item["file"]).write_bytes(data)
        item["sha256"] = hashlib.sha256(data).hexdigest()
    write_manifest(tmp_path, listed)
    return tmp_path


def test_a_pdf_changed_after_its_check_is_refused(pdf_folder: Path) -> None:
    assert len(demo_seed.load_manifest(pdf_folder)) == 3
    (pdf_folder / "prd_base.pdf").write_bytes(b"%PDF-1.7 replaced after the check")
    with pytest.raises(SystemExit, match="DEMO_PDFS_CHANGED: prd_base.pdf"):
        demo_seed.load_manifest(pdf_folder)


def test_a_rerun_resends_the_saved_body_of_a_committed_write() -> None:
    """The JD write committed but its id was not saved: the rerun must resend the same
    expected revision with the same key, not the revision the write itself advanced."""
    state: dict[str, Any] = {"label": "demo1"}
    saved: list[int] = []
    seeder = demo_seed.Seeder(
        demo_seed.Api(
            "http://api.test", 5, transport=httpx.MockTransport(lambda _: httpx.Response(500))
        ),
        state,
        lambda _: saved.append(1),
        LIMITS,
    )
    revisions = iter([3, 4])
    first = seeder.pinned(state, "jd", lambda: {"expected_revision": next(revisions)})
    again = seeder.pinned(state, "jd", lambda: {"expected_revision": next(revisions)})
    assert first == again == {"expected_revision": 3}
    assert state["pending_jd"] == {"expected_revision": 3} and saved == [1]


def posts(fake: FakeApi) -> list[str]:
    return [path for method, path in fake.calls if method in ("POST", "PUT")]


def test_seed_creates_everything_once_and_a_rerun_creates_nothing(pdf_folder: Path) -> None:
    fake = FakeApi()
    state = demo_seed.start_state(None, "demo1", False, NOW)
    seeder = make_seeder(fake, state, [])
    seeder.seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    candidates = state["candidates"]
    assert list(candidates) == ["cv01_senior", "cv03_junior", "prd_base"]
    assert all(c["extraction_state"] == "complete" for c in candidates.values())
    # Two experience facts each (job_text, work_period) for the prepared CVs; none live.
    assert candidates["cv01_senior"]["reviewed_facts"] == 2
    assert "reviewed_facts" not in candidates["cv03_junior"]
    assert len(fake.reviews) == 4
    assert state["consent_expires_at"] == demo_seed.consent_expiry(NOW).isoformat()
    first = len(posts(fake))
    assert first > 0

    seeder.seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    assert len(posts(fake)) == first


def extractions(fake: FakeApi) -> list[str]:
    return [p for m, p in fake.calls if m == "POST" and p.endswith("/extraction")]


def test_a_rerun_reads_again_what_another_parser_read(pdf_folder: Path) -> None:
    """A seed from before a parser change: every CV is read again under the current parser
    and its experience facts confirmed again, under new keys; a later rerun does nothing."""
    fake = FakeApi()
    state = demo_seed.start_state(None, "demo1", False, NOW)
    make_seeder(fake, state, []).seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    assert len(extractions(fake)) == 3 and len(fake.reviews) == 4
    # A seed from before this change kept no parser.
    for record in state["candidates"].values():
        del record["extraction_parser"]
    current = make_seeder(fake, state, [])
    current.parser = "a" * 64
    current.seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    assert len(extractions(fake)) == 6 and len(fake.reviews) == 8
    assert all(c["extraction_parser"] == "a" * 64 for c in state["candidates"].values())
    # The live CV is read again too, but its facts are still left for the presenter.
    assert "reviewed_facts" not in state["candidates"]["cv03_junior"]
    # (The fake replays a reused key without reaching the reviews: each one above was new.)
    before = len(posts(fake))
    current.seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    assert len(posts(fake)) == before


def test_an_api_still_on_the_old_parser_stops_the_seed(pdf_folder: Path) -> None:
    """The API answers with the reading it has: if that is not this checkout's parser, the
    seed stops instead of recording a reading the API never made."""
    fake = FakeApi()
    fake.parser = "b" * 64
    state = demo_seed.start_state(None, "demo1", False, NOW)
    seeder = make_seeder(fake, state, [])
    seeder.parser = "a" * 64
    with pytest.raises(SystemExit, match="DEMO_PARSER_MISMATCH"):
        seeder.seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    assert all("extraction_parser" not in c for c in state["candidates"].values())


def test_lost_state_replays_the_same_records(pdf_folder: Path) -> None:
    """With demo.json gone, the same label sends the same keys and gets the same ids."""
    fake = FakeApi()
    state = demo_seed.start_state(None, "demo1", False, NOW)
    make_seeder(fake, state, []).seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    again = demo_seed.start_state(None, "demo1", False, NOW)
    again["consent_expires_at"] = state["consent_expires_at"]
    make_seeder(fake, again, []).seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    assert again["position_id"] == state["position_id"]
    assert {k: v["candidate_id"] for k, v in again["candidates"].items()} == {
        k: v["candidate_id"] for k, v in state["candidates"].items()
    }


def test_ai_runs_strictly_one_application_at_a_time(pdf_folder: Path) -> None:
    fake = FakeApi()
    state = demo_seed.start_state(None, "demo1", False, NOW)
    seeder = make_seeder(fake, state, [])
    seeder.seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    assert seeder.run_ai(timeout_seconds=60, poll_seconds=1) == []
    applications = [state["candidates"][f]["application_id"] for f in ("cv01_senior", "prd_base")]
    assert fake.ai_log == applications  # the live cv03_junior is never queued
    assert state["candidates"]["prd_base"]["ai"]["state"] == "completed"
    # Already completed: a rerun queues nothing.
    seeder.run_ai(timeout_seconds=60, poll_seconds=1)
    assert fake.ai_log == applications


class UnavailableAi(FakeApi):
    def assessment(self, application: str, method: str) -> tuple[int, Any]:
        if method == "POST":
            return 409, {"code": "AI_UNAVAILABLE", "message": "x", "reason": "LOCAL_AI_CHECKING"}
        return 200, {"job": None, "proposal": None}


def test_ai_unavailable_stops_with_the_reason(pdf_folder: Path) -> None:
    fake = UnavailableAi()
    state = demo_seed.start_state(None, "demo1", False, NOW)
    seeder = make_seeder(fake, state, [])
    seeder.seed(FIXTURE, demo_seed.load_manifest(pdf_folder), pdf_folder)
    with pytest.raises(SystemExit, match="LOCAL_AI_CHECKING"):
        seeder.run_ai(timeout_seconds=5, poll_seconds=1)


def test_refresh_dev_seed_moves_the_application_and_cv(tmp_path: Path) -> None:
    fake = FakeApi()
    seed_path = tmp_path / "seed.json"
    seed_path.write_text(
        json.dumps({"position_id": "p", "candidates": ["c1", "c2"], "applications": ["a", "b"]})
    )
    state: dict[str, Any] = {"label": "refresh1", "candidates": {}}
    seeder = make_seeder(fake, state, [])
    refreshed = demo_seed.refresh_dev_seed(
        seeder, seed_path, NOW, lambda index: synthetic_cv(CVS[index])
    )
    assert refreshed["candidates"] == ["c1", "c2"]
    assert refreshed["applications"] != ["a", "b"] and len(refreshed["applications"]) == 2
    assert ("POST", "/staff/v1/candidates/c1") in fake.calls
    progress = state["dev_seed_refresh"]["c2"]
    assert progress["candidate_revision"] == 4 and progress["extraction_state"] == "complete"


def test_refresh_dev_seed_says_expired_consent_has_no_api(tmp_path: Path) -> None:
    fake = FakeApi()
    fake.consent_status = "expired"
    seed_path = tmp_path / "seed.json"
    seed_path.write_text(json.dumps({"position_id": "p", "candidates": ["c1"]}))
    seeder = make_seeder(fake, {"label": "refresh1", "candidates": {}}, [])
    with pytest.raises(SystemExit, match="DEV_SEED_CONSENT_EXPIRED"):
        demo_seed.refresh_dev_seed(seeder, seed_path, NOW, lambda _: b"")


FRESH = "second-session"


def test_session_expiry_logs_in_again() -> None:
    answers = iter([401, 200, 200])

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/login":
            return httpx.Response(200, json={"token": FRESH})
        return httpx.Response(next(answers), json={"ok": True})

    api = demo_seed.Api("http://api.test", 5, transport=httpx.MockTransport(handler))
    api.credentials = ("i", "quantri", "not-a-real-password")
    assert api.request("GET", "/x") == {"ok": True}
    assert api.token == FRESH


def test_a_refused_login_is_sent_once_and_never_retried() -> None:
    """A refused relogin (wrong password, rate limit) must not hammer the account."""
    logins: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/login":
            logins.append(request.method)
            return httpx.Response(401, json={"code": "AUTH_DENIED"})
        return httpx.Response(401, json={"code": "AUTH_REQUIRED"})

    api = demo_seed.Api("http://api.test", 5, transport=httpx.MockTransport(handler))
    api.credentials = ("i", "quantri", "not-a-real-password")
    with pytest.raises(demo_seed.ApiError) as refused:
        api.request("GET", "/staff/v1/applications/a/ai-assessments/latest")
    assert refused.value.code == "AUTH_DENIED" and logins == ["POST"]
    with pytest.raises(demo_seed.ApiError):
        api.login("i", "quantri", "not-a-real-password")
    assert logins == ["POST", "POST"]


def test_a_second_401_after_relogin_is_reported_not_retried() -> None:
    sent: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request.url.path)
        if request.url.path == "/auth/v1/login":
            return httpx.Response(200, json={"token": FRESH})
        return httpx.Response(401, json={"code": "AUTH_REQUIRED"})

    api = demo_seed.Api("http://api.test", 5, transport=httpx.MockTransport(handler))
    api.credentials = ("i", "quantri", "not-a-real-password")
    with pytest.raises(demo_seed.ApiError, match="401"):
        api.request("GET", "/x")
    assert sent == ["/x", "/auth/v1/login", "/x"]


# ------------------------------------------------------------------------------ policies


class UniquePolicies(FakeApi):
    """cv.policy_version is UNIQUE(tenant_id, kind, version); one write fails once."""

    def __init__(self, fail_kind: str | None = None) -> None:
        super().__init__()
        self.versions: set[tuple[str, str]] = set()
        self.fail_kind = fail_kind

    def route(self, method: str, path: str, body: Any, request: httpx.Request) -> tuple[int, Any]:
        if path == "/staff/v1/policies":
            if body["kind"] == self.fail_kind:
                self.fail_kind = None
                return 503, {"code": "SERVICE_UNAVAILABLE"}
            version = (body["kind"], body["version"])
            if version in self.versions:
                return 409, {"code": "POLICY_VERSION_EXISTS"}
            self.versions.add(version)
        return super().route(method, path, body, request)


def test_policies_resume_after_a_failure_with_the_same_end_date() -> None:
    fake = UniquePolicies(fail_kind="retention")
    state = demo_seed.start_state(None, "demo1", False, NOW)
    saved: list[dict[str, Any]] = []
    seeder = make_seeder(fake, state, [])
    seeder.save = lambda value: saved.append(json.loads(json.dumps(value)))
    consent_until = demo_seed.consent_expiry(NOW)
    with pytest.raises(demo_seed.ApiError, match="503"):
        seeder.policies(consent_until)
    # The end date was saved before the first request, each pin right after its own.
    assert saved[0]["policies_expire_at"] == state["policies_expire_at"]
    assert set(state["policies"]) == {"source_policy_id", "consent_policy_id"}

    # A rerun (even a day later) resends the same bodies and keys, and finishes.
    seeder.now = lambda: NOW + timedelta(days=1)
    pins = seeder.policies(consent_until)
    assert len(pins) == 5 and len(fake.versions) == 5
    assert posts(fake).count("/staff/v1/policies") == 6  # 5 created + 1 refused


def test_renewed_policies_get_new_versions() -> None:
    fake = UniquePolicies()
    state = demo_seed.start_state(None, "demo1", False, NOW)
    seeder = make_seeder(fake, state, [])
    first = seeder.policies(demo_seed.consent_expiry(NOW))
    # Later consent outlives these policies: a new set, under new versions, no 409.
    seeder.now = lambda: NOW + timedelta(days=28)
    second = seeder.policies(demo_seed.consent_expiry(NOW + timedelta(days=28)))
    assert set(first.values()).isdisjoint(second.values()) and len(fake.versions) == 10
    a = demo_seed.policy_version("demo1", "source", "2026-12-31T08:00:00+00:00")
    b = demo_seed.policy_version("demo1", "source", "2027-01-28T08:00:00+00:00")
    assert a != b and len(a) <= 100


# ------------------------------------------------------------------------------ consent refresh


def refresh_seed(tmp_path: Path) -> Path:
    seed_path = tmp_path / "seed.json"
    seed_path.write_text(json.dumps({"position_id": "p", "candidates": ["c1", "c2"]}))
    return seed_path


def cv_pdf(index: int) -> bytes:
    return synthetic_cv(CVS[index])


def test_refresh_resumes_within_its_label_and_refuses_a_spent_label(tmp_path: Path) -> None:
    fake = FakeApi()
    seed_path = refresh_seed(tmp_path)
    state = demo_seed.start_refresh(None, "refresh1", NOW)
    demo_seed.refresh_dev_seed(make_seeder(fake, state, []), seed_path, NOW, cv_pdf)
    edits = [p for p in posts(fake) if re.fullmatch(r"/staff/v1/candidates/c\d", p)]
    assert len(edits) == 2
    written = state["consent_expires_at"]
    assert written == demo_seed.consent_expiry(NOW).isoformat()

    # Same label the same day: resumes, sends nothing new.
    def work() -> int:
        return sum(1 for path in posts(fake) if not path.startswith("/auth/"))

    before = work()
    later = NOW + timedelta(hours=2)
    demo_seed.refresh_dev_seed(make_seeder(fake, state, []), seed_path, later, cv_pdf)
    assert work() == before and state["consent_expires_at"] == written

    # A week later the same label must not claim a renewal it does not make.
    with pytest.raises(SystemExit, match="DEV_SEED_REFRESH_LABEL_SPENT"):
        demo_seed.refresh_dev_seed(
            make_seeder(fake, state, []), seed_path, NOW + timedelta(days=7), cv_pdf
        )
    assert work() == before


def test_a_new_refresh_label_checks_consent_again(tmp_path: Path) -> None:
    fake = FakeApi()
    seed_path = refresh_seed(tmp_path)
    first = demo_seed.start_refresh(None, "refresh1", NOW)
    demo_seed.refresh_dev_seed(make_seeder(fake, first, []), seed_path, NOW, cv_pdf)
    fake.consent_status = "expired"
    second = demo_seed.start_refresh(None, "refresh2", NOW + timedelta(days=8))
    with pytest.raises(SystemExit, match="DEV_SEED_CONSENT_EXPIRED"):
        demo_seed.refresh_dev_seed(
            make_seeder(fake, second, []), seed_path, NOW + timedelta(days=8), cv_pdf
        )
    fake.consent_status = "active"
    later = NOW + timedelta(days=5)
    third = demo_seed.start_refresh(None, "refresh3", later)
    demo_seed.refresh_dev_seed(make_seeder(fake, third, []), seed_path, later, cv_pdf)
    assert third["consent_expires_at"] == demo_seed.consent_expiry(later).isoformat()


def test_refresh_state_belongs_to_its_label() -> None:
    state = demo_seed.start_refresh(None, "refresh1", NOW)
    assert demo_seed.start_refresh(state, "refresh1", NOW) is state
    with pytest.raises(SystemExit, match="DEMO_STATE_UNKNOWN"):
        demo_seed.start_refresh(state, "refresh2", NOW)
    assert demo_seed.refresh_path("refresh1").name == "refresh.refresh1.json"


def test_refresh_never_reads_or_writes_demo_json(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = FakeApi()
    refresh_seed(tmp_path)
    monkeypatch.setattr(demo_seed, "STATE", tmp_path)
    monkeypatch.setattr(demo_seed, "DEMO_STATE", tmp_path / "demo.json")

    def connect() -> tuple[demo_seed.Api, dict[str, int], str]:
        api = demo_seed.Api("http://api.test", 5, transport=httpx.MockTransport(fake.handle))
        api.login("instance", "quantri", "not-a-real-password")
        return api, LIMITS, "a" * 64

    monkeypatch.setattr(demo_seed, "connect", connect)
    assert demo_seed.main(["--label", "refresh1", "--refresh-consent"]) == 0
    assert not (tmp_path / "demo.json").exists()
    progress = json.loads((tmp_path / "refresh.refresh1.json").read_text("utf-8"))
    assert set(progress["dev_seed_refresh"]) == {"c1", "c2"}
    assert len(json.loads((tmp_path / "seed.json").read_text("utf-8"))["applications"]) == 2
    # The demo seed still starts its own label afterwards.
    fresh = demo_seed.start_state(demo_seed.read_state(tmp_path / "demo.json"), "demo1", False, NOW)
    assert fresh["label"] == "demo1"


# ------------------------------------------------------------------------------ snapshot


def test_snapshot_commands_keep_the_password_out_of_argv(tmp_path: Path) -> None:
    dump = demo_snapshot.dump_command("pg_dump", 48891, "cv_phase03_development", tmp_path / "d")
    assert dump[0] == "pg_dump" and "--format=custom" in dump and "--no-password" in dump
    assert dump[-1] == "cv_phase03_development" and "--username=cv_cluster_admin" in dump
    restore = demo_snapshot.restore_command("pg_restore", 48891, tmp_path / "d")
    assert "--create" in restore and "--dbname=postgres" in restore and "--exit-on-error" in restore
    environment = demo_snapshot.password_environment("secret-value")
    assert environment["PGPASSWORD"] == "secret-value"
    assert not any("secret-value" in part for part in dump + restore)


def test_drop_statement_quotes_and_validates_the_name() -> None:
    assert "cv_phase03_development" in repr(demo_snapshot.drop_statement("cv_phase03_development"))
    with pytest.raises(SystemExit, match="NAME_INVALID"):
        demo_snapshot.drop_statement('x"; DROP ROLE cv_runtime; --')


def test_latest_snapshot_and_missing_snapshot(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="SNAPSHOT_MISSING"):
        demo_snapshot.resolve_snapshot("latest", tmp_path)
    for name in ("20261201-080000", "20261203-090000", "20261202-090000"):
        (tmp_path / name).mkdir()
        (tmp_path / name / "snapshot.json").write_text("{}")
    (tmp_path / "20261209-000000").mkdir()  # no snapshot.json: an interrupted save
    assert demo_snapshot.resolve_snapshot("latest", tmp_path).name == "20261203-090000"
    assert demo_snapshot.resolve_snapshot("20261201-080000", tmp_path).name == "20261201-080000"
    with pytest.raises(SystemExit, match="SNAPSHOT_MISSING"):
        demo_snapshot.resolve_snapshot("20261209-000000", tmp_path)
    assert demo_snapshot.snapshot_name(NOW) == "20261201-080000"


def test_restore_without_yes_changes_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    folder = tmp_path / "20261201-080000"
    folder.mkdir()
    (folder / "snapshot.json").write_text(json.dumps({"created_at": "x", "demo_label": "demo1"}))
    monkeypatch.setattr(demo_snapshot, "SNAPSHOTS", tmp_path)
    monkeypatch.chdir(tmp_path)

    def refuse(*_: object) -> Path:
        raise AssertionError("restore ran without --yes")

    monkeypatch.setattr(demo_snapshot, "restore", refuse)
    monkeypatch.setattr("os.chdir", lambda _: None)
    monkeypatch.setattr(
        demo_snapshot, "resolve_snapshot", lambda name: folder if name == "latest" else None
    )
    assert demo_snapshot.main(["restore", "latest"]) == 2
    assert "--yes" in capsys.readouterr().out


def test_restore_refuses_a_corrupt_dump(tmp_path: Path) -> None:
    (tmp_path / "database.dump").write_bytes(b"dump")
    (tmp_path / "snapshot.json").write_text(json.dumps({"dump_sha256": "0" * 64}))
    with pytest.raises(SystemExit, match="SNAPSHOT_CORRUPT"):
        demo_snapshot.restore(tmp_path, NOW, "http://127.0.0.1:9")


DATABASE = "cv_phase03_development"
ASIDE = DATABASE + "_before_restore"
DOCUMENTS_NAME = demo_snapshot.DOCUMENTS
# One storage namespace as the API lays it out: the root binding, the PDFs in objects/.
NAMESPACE = "standalone-" + "0" * 64


def stored(folder: Path, objects: dict[str, bytes]) -> Path:
    namespace = folder / DOCUMENTS_NAME / NAMESPACE
    (namespace / "objects").mkdir(parents=True)
    (namespace / "staging").mkdir()
    (namespace / ".root-binding").write_bytes(b"binding")
    (namespace / ".lock").write_bytes(b"")
    for name, data in objects.items():
        (namespace / "objects" / name).write_bytes(data)
    return namespace / "objects"


FAKE_SECRET = "not-a-real-" + "password"


class FakeCluster:
    """The databases of a cluster and every statement and command sent to it."""

    def __init__(self, running: bool = True, restore_fails: bool = False) -> None:
        self.databases = {"postgres", DATABASE}
        self.running = running
        self.restore_fails = restore_fails
        self.log: list[str] = []

    # -- psycopg connection
    def connect(self, port: int, password: str) -> FakeCluster:
        assert self.running, "connected to a stopped cluster"
        return self

    def __enter__(self) -> FakeCluster:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def execute(self, statement: Any, params: tuple[Any, ...] = ()) -> Any:
        text = statement if isinstance(statement, str) else statement.as_string(None)
        if text.startswith("SELECT 1 FROM pg_database"):
            found = params[0] in self.databases
            return type("Rows", (), {"fetchone": lambda _: (1,) if found else None})()
        self.log.append(text)
        names = re.findall(r'"([^"]+)"', text)
        if text.startswith("ALTER DATABASE"):
            self.databases.remove(names[0])
            self.databases.add(names[1])
        elif text.startswith("DROP DATABASE"):
            self.databases.discard(names[0])
        return None

    # -- PostgreSQL client tools
    def run(self, command: list[str], password: str) -> None:
        assert password == FAKE_SECRET
        self.log.append(" ".join(command[:2]))
        if "--create" in command:
            assert self.running and DATABASE not in self.databases
            self.databases.add(DATABASE)
            if self.restore_fails:
                raise SystemExit("DEMO_POSTGRESQL_FAILED: pg_restore\nerror: disk full")


@pytest.fixture
def snapshot_world(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Callable[..., FakeCluster]:
    """A saved snapshot, a .local/dev with current files and a fake cluster."""
    source = tmp_path / "snapshots" / "20261201-080000"
    (source / "state").mkdir(parents=True)
    stored(source, {"a" * 32: b"saved"})
    (source / "state" / "demo.json").write_text('{"label": "demo1"}')
    (source / "database.dump").write_bytes(b"dump")
    record = {"database": DATABASE, "dump_sha256": hashlib.sha256(b"dump").hexdigest()}
    (source / "snapshot.json").write_text(json.dumps(record))
    dev = tmp_path / "dev"
    # The live store still holds the snapshot's PDF and one uploaded after it.
    stored(dev, {"a" * 32: b"saved", "b" * 32: b"later"})
    (dev / "demo.json").write_text('{"label": "rehearsal"}')
    monkeypatch.setattr(demo_snapshot, "DEV", dev)
    monkeypatch.setattr(demo_snapshot, "api_running", lambda _: False)
    monkeypatch.setattr(demo_snapshot, "stack_settings", lambda: (48891, DATABASE, FAKE_SECRET))
    monkeypatch.setattr(demo_snapshot, "tool", lambda name: name)

    def build(**options: bool) -> FakeCluster:
        fake = FakeCluster(**options)
        monkeypatch.setattr(demo_snapshot, "connect_admin", fake.connect)
        monkeypatch.setattr(demo_snapshot, "run", fake.run)
        monkeypatch.setattr(demo_snapshot, "cluster_running", lambda _: fake.running)

        def start(port: int, database: str, max_connections: int) -> None:
            fake.log.append("cluster start")
            fake.running = True

        def stop() -> None:
            fake.log.append("cluster stop")
            fake.running = False

        monkeypatch.setattr("scripts.test_postgres.start", start)
        monkeypatch.setattr("scripts.test_postgres.stop", stop)
        return fake

    return build


def snapshot_source(tmp_path: Path) -> Path:
    return tmp_path / "snapshots" / "20261201-080000"


def test_restore_without_pg_restore_touches_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world()

    def missing(name: str) -> str:
        raise SystemExit(f"POSTGRESQL_TOOL_MISSING: {name}")

    monkeypatch.setattr(demo_snapshot, "tool", missing)
    with pytest.raises(SystemExit, match="POSTGRESQL_TOOL_MISSING"):
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert fake.log == [] and DATABASE in fake.databases
    assert (tmp_path / "dev" / "demo.json").read_text() == '{"label": "rehearsal"}'


def test_restore_refuses_an_unreadable_archive_before_any_change(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world()

    def unreadable(command: list[str], password: str) -> None:
        fake.log.append(" ".join(command[:2]))
        raise SystemExit("DEMO_POSTGRESQL_FAILED: pg_restore\nunsupported version")

    monkeypatch.setattr(demo_snapshot, "run", unreadable)
    with pytest.raises(SystemExit, match="unsupported version"):
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert fake.log == ["pg_restore --list"] and DATABASE in fake.databases


def test_a_failed_pg_restore_puts_the_old_database_back(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world(restore_fails=True)
    with pytest.raises(SystemExit, match="DEMO_RESTORE_ROLLED_BACK") as failed:
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert "disk full" in str(failed.value)
    assert fake.databases == {"postgres", DATABASE}
    assert fake.log[-2:] == [
        f'DROP DATABASE IF EXISTS "{DATABASE}" WITH (FORCE)',
        f'ALTER DATABASE "{ASIDE}" RENAME TO "{DATABASE}"',
    ]
    # The files stay as they were: nothing was moved aside.
    assert (tmp_path / "dev" / "demo.json").read_text() == '{"label": "rehearsal"}'
    assert not list((tmp_path / "dev").glob("before-restore-*"))


def test_restore_starts_a_stopped_cluster_and_stops_it_again(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world(running=False)
    aside = demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert fake.log[0] == "pg_restore --list" and fake.log[1] == "cluster start"
    assert fake.log[-1] == "cluster stop" and not fake.running
    rename = fake.log.index(f'ALTER DATABASE "{DATABASE}" RENAME TO "{ASIDE}"')
    created = fake.log.index("pg_restore --host=127.0.0.1")
    dropped = fake.log.index(f'DROP DATABASE IF EXISTS "{ASIDE}" WITH (FORCE)')
    assert rename < created < dropped
    assert fake.databases == {"postgres", DATABASE}
    dev = tmp_path / "dev"
    assert (dev / "demo.json").read_text() == '{"label": "demo1"}'
    # The live store is never moved: the API binds it to the folder's identity.
    assert (dev / DOCUMENTS_NAME / NAMESPACE / "objects" / ("b" * 32)).exists()
    assert (aside / "demo.json").read_text() == '{"label": "rehearsal"}'
    assert not (aside / DOCUMENTS_NAME).exists()


def test_restore_leaves_a_running_cluster_running(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world(running=True)
    demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert "cluster start" not in fake.log and "cluster stop" not in fake.log and fake.running


def test_restore_refuses_a_leftover_aside_database(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world()
    fake.databases.add(ASIDE)
    with pytest.raises(SystemExit, match="DEMO_RESTORE_LEFTOVER"):
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert fake.databases == {"postgres", DATABASE, ASIDE}
    assert not any(line.startswith(("ALTER", "DROP")) for line in fake.log)


def test_unreachable_cluster_fails_fast_with_a_code(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(**options: Any) -> None:
        assert options["connect_timeout"] == demo_snapshot.CONNECT_TIMEOUT_SECONDS
        raise psycopg.OperationalError("connection refused")

    monkeypatch.setattr(psycopg, "connect", refuse)
    with pytest.raises(SystemExit, match="DEMO_CLUSTER_UNREACHABLE"):
        demo_snapshot.connect_admin(9, "x")
    assert demo_snapshot.password_environment("x")["PGCONNECT_TIMEOUT"] == "10"


# ------------------------------------------------------------------------------ PDF content


CAST_EMAILS = """
import { CAST, castCv, loadFixtures } from "./scripts/demo_pdfs.mjs";
const fixtures = loadFixtures();
const out = CAST.map((member) => {
  const cv = castCv(member, fixtures[member.source].get(member.fixture));
  return { fixture: member.fixture, pages: cv.pages, hidden: cv.hidden };
});
process.stdout.write(JSON.stringify(out));
"""


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node.js")
def test_every_printed_cv_uses_only_synthetic_email_domains() -> None:
    """Demo data may only use @example.invalid (or example.vn); the fixtures use
    example.com, so the PDF script rewrites every e-mail, printed or hidden."""
    result = subprocess.run(  # noqa: S603 - node from PATH, fixed script, no shell
        [str(shutil.which("node")), "--input-type=module", "-e", CAST_EMAILS],
        cwd=ROOT,
        capture_output=True,
        encoding="utf-8",
        check=True,
        timeout=60,
    )
    cast = json.loads(result.stdout)
    assert len(cast) == 10
    for member in cast:
        text = "\n".join(
            [line for page in member["pages"] for line in page]
            + [item["text"] for item in member["hidden"]]
        )
        emails = re.findall(r"[\w.+-]+@[\w.-]+", text)
        assert emails, member["fixture"]
        assert all(e.endswith(("@example.invalid", "@example.vn")) for e in emails), emails
    by_fixture = {member["fixture"]: json.dumps(member) for member in cast}
    assert "huong.dang.demo@example.invalid" in by_fixture["prd_base"]
    assert "bao.tran.synthetic@example.invalid" in by_fixture["cv01_senior"]


# ------------------------------------------------------------------------------ PDF flatten


Operations = list[tuple[list[Any], bytes]]


def chromium_like() -> Operations:
    def numbers(*values: float) -> list[Any]:
        return [FloatObject(value) for value in values]

    return [
        (numbers(0.24, 0, 0, -0.24, 0, 841.92), b"cm"),
        ([], b"q"),
        (numbers(212.5, 187.5, 2055, 3129), b"re"),
        ([], b"W*"),
        ([], b"n"),
        ([], b"q"),
        (numbers(3.125, 0, 0, 3.125, 212.5, 187.5), b"cm"),
        (numbers(1, 1, 1), b"rg"),
        ([NameObject("/G3")], b"gs"),
        (numbers(0, 0, 658, 974), b"re"),
        ([], b"f"),
        ([], b"BT"),
        ([NameObject("/F4"), FloatObject(14)], b"Tf"),
        (numbers(1, 0, 0, -1, 0, 21), b"Tm"),
        ([b"x"], b"Tj"),
        ([], b"ET"),
        ([], b"Q"),
        ([], b"Q"),
    ]


def test_flatten_folds_the_transform_and_drops_clip_and_state() -> None:
    states: dict[str, object] = {"/G3": {"/ca": 1, "/BM": "/Normal"}}
    flat = demo_pdf_flatten.flatten_operations(chromium_like(), states)
    operators = [operator for _, operator in flat]
    assert operators == [b"rg", b"BT", b"Tf", b"Tm", b"Tj", b"ET"]
    matrix = [float(str(value)) for value in flat[3][0]]
    # 0.75 = 3.125 x 0.24; the origin lands 21 units below the scaled top margin.
    assert matrix[:4] == [0.75, 0, 0, 0.75]
    assert matrix[4] == pytest.approx(51.0)
    assert matrix[5] == pytest.approx(841.92 - 0.24 * (187.5 + 3.125 * 21))


@pytest.mark.parametrize(
    "change",
    [
        lambda ops: ops.insert(12, ([], b"Do")),
        lambda ops: ops.__setitem__(8, ([NameObject("/G9")], b"gs")),
        lambda ops: ops.__setitem__(10, ([], b"S")),
    ],
)
def test_flatten_refuses_what_it_does_not_know(change: Callable[[Operations], None]) -> None:
    operations = chromium_like()
    change(operations)
    with pytest.raises(demo_pdf_flatten.FlattenError):
        demo_pdf_flatten.flatten_operations(operations, {"/G3": {"/ca": 1}, "/G9": {"/ca": 0.5}})


def test_check_reads_the_fixture_lines_back() -> None:
    data = synthetic_cv(CVS[0])
    assert demo_pdf_flatten.check(data, [CVS[0]]) == 1
    with pytest.raises(demo_pdf_flatten.FlattenError, match="TEXT_MISMATCH"):
        demo_pdf_flatten.check(data, [CVS[1]])


# --------------------------------------------------------------------------- demo accounts


def accounts_api(
    existing: list[str], page_size: int = 25
) -> tuple[demo_seed.Api, list[dict[str, Any]]]:
    """A staff API whose user list comes in pages ordered by user id, like the real one."""
    created: list[dict[str, Any]] = []

    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/staff/v1/access":
            limits = {"password_min_characters": 15, "password_max_characters": 128}
            return httpx.Response(200, json={"constraints": limits})
        if request.url.path == "/staff/v1/users" and request.method == "GET":
            logins = existing + [item["login_name"] for item in created]
            records = [
                {"user_id": f"00000000-0000-0000-0000-{index:012d}", "login_name": login}
                for index, login in enumerate(logins, 1)
            ]
            after = request.url.params.get("after")
            if after:
                records = [item for item in records if item["user_id"] > after]
            return httpx.Response(200, json=records[:page_size])
        if request.url.path == "/staff/v1/users" and request.method == "POST":
            assert request.headers.get("Idempotency-Key")
            created.append(json.loads(request.content))
            return httpx.Response(200, json={"login_name": created[-1]["login_name"]})
        return httpx.Response(404, json={"code": "NOT_FOUND"})

    api = demo_seed.Api("http://api.test", 5, transport=httpx.MockTransport(handle))
    return api, created


def test_one_demo_account_per_role_with_a_policy_password(tmp_path: Path) -> None:
    api, created = accounts_api([])
    path = tmp_path / "demo-accounts.json"
    result = demo_seed.demo_accounts(api, "demo1", path)
    assert [(item["login_name"], item["role"]) for item in result] == [
        ("demo.quantri", "admin"),
        ("demo.tuyendung", "recruiter"),
    ]
    assert {item["role"] for item in created} == {"admin", "recruiter"}
    stored = json.loads(path.read_text(encoding="utf-8"))
    for item in stored:
        assert 15 <= len(item["password"]) <= 128
        assert item["password"].isalnum()
    # The returned summary never carries a password.
    assert all("password" not in item for item in result)
    # Running again creates nothing and keeps the stored passwords.
    again, created_again = accounts_api(["demo.quantri", "demo.tuyendung"])
    demo_seed.demo_accounts(again, "demo1", path)
    assert created_again == []
    assert json.loads(path.read_text(encoding="utf-8")) == stored


def test_an_existing_login_without_a_stored_password_is_reported(tmp_path: Path) -> None:
    api, created = accounts_api(["demo.quantri"])
    with pytest.raises(SystemExit, match="DEMO_ACCOUNT_UNKNOWN_PASSWORD"):
        demo_seed.demo_accounts(api, "demo1", tmp_path / "demo-accounts.json")
    assert created == []


def test_an_existing_login_on_a_later_page_is_found(tmp_path: Path) -> None:
    staff = [f"nhanvien{index}" for index in range(5)] + ["demo.quantri"]
    api, created = accounts_api(staff, page_size=2)
    with pytest.raises(SystemExit, match="DEMO_ACCOUNT_UNKNOWN_PASSWORD"):
        demo_seed.demo_accounts(api, "demo1", tmp_path / "demo-accounts.json")
    assert created == []
    assert demo_seed.staff_logins(api) == set(staff)


def test_demo_password_respects_a_narrow_policy() -> None:
    assert len(demo_seed.demo_password(15, 16)) == 16
    assert len(demo_seed.demo_password(30, 64)) == 30


# --------------------------------------------------------------------------- restore safety


def test_a_snapshot_without_its_recorded_documents_is_refused_before_any_change(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world()
    source = snapshot_source(tmp_path)
    record = json.loads((source / "snapshot.json").read_text())
    (source / "snapshot.json").write_text(json.dumps({**record, "documents": True}))
    shutil.rmtree(source / DOCUMENTS_NAME)
    with pytest.raises(SystemExit, match="DEMO_SNAPSHOT_DOCUMENTS_MISSING"):
        demo_snapshot.restore(source, NOW, "http://127.0.0.1:9")
    assert fake.log == [] and DATABASE in fake.databases


def test_ctrl_c_during_pg_restore_puts_the_old_database_back(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world()
    original = fake.run

    def interrupted(command: list[str], password: str) -> None:
        original(command, password)
        if "--create" in command:
            raise KeyboardInterrupt

    monkeypatch.setattr(demo_snapshot, "run", interrupted)
    with pytest.raises(SystemExit, match="DEMO_RESTORE_ROLLED_BACK"):
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert fake.databases == {"postgres", DATABASE}
    assert fake.log[-1] == f'ALTER DATABASE "{ASIDE}" RENAME TO "{DATABASE}"'


def test_refresh_progress_is_saved_and_restored_with_its_database(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster]
) -> None:
    snapshot_world()
    source = snapshot_source(tmp_path)
    (source / "state" / "refresh.refresh1.json").write_text('{"label": "refresh1"}')
    dev = tmp_path / "dev"
    (dev / "refresh.refresh2.json").write_text('{"label": "refresh2"}')
    assert demo_snapshot.state_names(dev)[-1] == "refresh.refresh2.json"
    aside = demo_snapshot.restore(source, NOW, "http://127.0.0.1:9")
    # Progress written against the replaced database leaves with it; the snapshot's returns.
    assert not (dev / "refresh.refresh2.json").exists()
    assert (aside / "refresh.refresh2.json").exists()
    assert (dev / "refresh.refresh1.json").read_text() == '{"label": "refresh1"}'


def test_a_failed_file_copy_puts_the_old_database_and_files_back(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world()

    def full(*_: object, **__: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(shutil, "copy2", full)
    with pytest.raises(SystemExit, match="DEMO_RESTORE_ROLLED_BACK") as failed:
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert "disk full" in str(failed.value)
    assert fake.databases == {"postgres", DATABASE}
    assert fake.log[-1] == f'ALTER DATABASE "{ASIDE}" RENAME TO "{DATABASE}"'
    dev = tmp_path / "dev"
    assert (dev / "demo.json").read_text() == '{"label": "rehearsal"}'
    assert sorted(path.name for path in dev.iterdir()) == sorted([DOCUMENTS_NAME, "demo.json"])


def test_ctrl_c_while_swapping_files_undoes_the_renames(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, snapshot_world: Callable[..., FakeCluster]
) -> None:
    fake = snapshot_world()
    rename = Path.rename

    def interrupted(self: Path, target: Path) -> Path:
        # The current files are already aside when the staged demo.json moves in.
        if self.name == "demo.json" and "restore-staging" in self.parent.name:
            raise KeyboardInterrupt
        return rename(self, target)

    monkeypatch.setattr(Path, "rename", interrupted)
    with pytest.raises(SystemExit, match="DEMO_RESTORE_ROLLED_BACK"):
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert fake.databases == {"postgres", DATABASE}
    dev = tmp_path / "dev"
    assert (dev / "demo.json").read_text() == '{"label": "rehearsal"}'
    assert sorted(path.name for path in dev.iterdir()) == sorted([DOCUMENTS_NAME, "demo.json"])


def test_demo_logins_travel_with_their_database(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster]
) -> None:
    snapshot_world()
    dev = tmp_path / "dev"
    (dev / "demo-accounts.json").write_text("[]")
    assert "demo-accounts.json" in demo_snapshot.state_names(dev)
    # The snapshot predates the logins: they leave with the database they were made in.
    aside = demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert not (dev / "demo-accounts.json").exists()
    assert (aside / "demo-accounts.json").read_text() == "[]"


@pytest.fixture
def save_world(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, snapshot_world: Callable[..., FakeCluster]
) -> FakeCluster:
    fake = snapshot_world()
    monkeypatch.setattr(demo_snapshot, "SNAPSHOTS", tmp_path / "saved")

    def dump(command: list[str], password: str) -> None:
        fake.log.append(" ".join(command[:2]))
        Path(next(part for part in command if part.startswith("--file="))[7:]).write_bytes(b"d")

    monkeypatch.setattr(demo_snapshot, "run", dump)
    return fake


def test_save_copies_state_before_the_dump_and_pdfs_after(
    tmp_path: Path, save_world: FakeCluster
) -> None:
    target = demo_snapshot.save(NOW)
    record = json.loads((target / "snapshot.json").read_text())
    assert record["documents"] is True and record["state_files"] == ["demo.json"]
    assert (target / DOCUMENTS_NAME / NAMESPACE / "objects" / ("b" * 32)).exists()
    assert (target / "state" / "demo.json").read_text() == '{"label": "rehearsal"}'


def test_a_seed_writing_during_save_discards_the_snapshot(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, save_world: FakeCluster
) -> None:
    dump = demo_snapshot.run

    def seeding(command: list[str], password: str) -> None:
        dump(command, password)
        (tmp_path / "dev" / "demo.json").write_text('{"label": "rehearsal", "step": 2}')

    monkeypatch.setattr(demo_snapshot, "run", seeding)
    with pytest.raises(SystemExit, match="DEMO_SNAPSHOT_CHANGED_DURING_SAVE"):
        demo_snapshot.save(NOW)
    assert not list((tmp_path / "saved").iterdir())


def test_linked_documents_are_never_snapshotted(tmp_path: Path, save_world: FakeCluster) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "label.json").write_text("{}")
    link = tmp_path / "dev" / DOCUMENTS_NAME / "linked"
    try:
        if sys.platform == "win32":
            import _winapi

            # A junction needs no administrator rights, unlike a symlink.
            _winapi.CreateJunction(str(outside), str(link))
        else:
            link.symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("this system cannot create a link")
    with pytest.raises(SystemExit, match="DEMO_DOCUMENTS_LINKED"):
        demo_snapshot.save(NOW)
    assert not (tmp_path / "saved").exists() or not list((tmp_path / "saved").iterdir())


@pytest.mark.parametrize("change", ["missing", "different"])
def test_a_store_without_the_snapshot_pdfs_is_refused_before_any_change(
    tmp_path: Path, snapshot_world: Callable[..., FakeCluster], change: str
) -> None:
    fake = snapshot_world()
    pdf = tmp_path / "dev" / DOCUMENTS_NAME / NAMESPACE / "objects" / ("a" * 32)
    if change == "missing":
        pdf.unlink()
    else:
        pdf.write_bytes(b"other")
    with pytest.raises(SystemExit, match="DEMO_SNAPSHOT_DOCUMENTS_DIVERGED"):
        demo_snapshot.restore(snapshot_source(tmp_path), NOW, "http://127.0.0.1:9")
    assert fake.log == [] and DATABASE in fake.databases
    assert (tmp_path / "dev" / "demo.json").read_text() == '{"label": "rehearsal"}'
