"""GitHub lookup and local AI summary over real loopback HTTP and PostgreSQL.

Nothing here calls the real GitHub API or loads a real model: `create_app` receives a fake
`github_fetch` and the stub AI evaluator, while CV links come from real uploaded PDFs scanned by
the shared `CvLinkReader`. Every request exercises real staff authentication, consent checks, PDF
integrity verification and database readbacks."""

from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import network_fixture
import pytest
from cv_api import cv_links as cv_links_api
from cv_api.ai_assessments import Evaluator
from cv_api.app import create_app
from cv_api.github import (
    AI_BUSY_MESSAGE,
    AI_UNAVAILABLE_MESSAGE,
    FETCH_TIMEOUT_MS,
    MAX_FETCHES,
    NO_TEXT_MESSAGE,
    GithubFetch,
)
from cv_foundation.contracts import SafeError
from cv_foundation.github_contracts import GithubProfile, GithubProject
from cv_foundation.settings import Settings
from cv_worker import cv_links as scan
from cv_worker.cv_links import CvLinks, run_link_scan
from cv_worker.github_profile import FetchedAccount, GithubError, ProjectText
from cv_worker.local_ai.manifest import LocalAIManifest
from cv_worker.local_ai.supervisor import ModelRole
from fastapi import FastAPI
from network_fixture import network_workspace
from pypdf import PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    NumberObject,
    TextStringObject,
)
from test_ai_assessments import (
    WAIT_S,
    StubEvaluator,
    enabled,
    wait_ready,
)
from test_applications import Recruitment, checked, setup_recruitment
from test_rubric_assist import chat, snapshot

ACCOUNT = "ung-vien-mau"
PROJECT_NAME = "cong-cu-api"
PROJECT_QUOTE = "FastAPI service with PostgreSQL migrations and automated checks."
PROJECT_TEXT = f"Backend repository. {PROJECT_QUOTE} Includes schema validation."
SUMMARY_TEXT = "Xây dựng dịch vụ HTTP bằng Python và PostgreSQL để quản lý dữ liệu."
GOOD_SUMMARY = chat(
    json.dumps(
        {
            "items": [
                {
                    "project": PROJECT_NAME,
                    "text_vi": SUMMARY_TEXT,
                    "quote": PROJECT_QUOTE,
                }
            ]
        },
        ensure_ascii=False,
    )
)


def make_pdf(message: bytes, *, uris: tuple[str, ...] = ()) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=600, height=300)
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/Font"): DictionaryObject(
                {
                    NameObject("/F1"): DictionaryObject(
                        {
                            NameObject("/Type"): NameObject("/Font"),
                            NameObject("/Subtype"): NameObject("/Type1"),
                            NameObject("/BaseFont"): NameObject("/Helvetica"),
                        }
                    )
                }
            )
        }
    )
    content = DecodedStreamObject()
    content.set_data(b"BT /F1 14 Tf 20 250 Td (" + message + b") Tj ET")
    page[NameObject("/Contents")] = writer._add_object(content)
    if uris:
        entries = [
            writer._add_object(
                DictionaryObject(
                    {
                        NameObject("/Type"): NameObject("/Annot"),
                        NameObject("/Subtype"): NameObject("/Link"),
                        NameObject("/Rect"): ArrayObject(
                            [NumberObject(value) for value in (20, 220, 220, 240)]
                        ),
                        NameObject("/A"): DictionaryObject(
                            {
                                NameObject("/S"): NameObject("/URI"),
                                NameObject("/URI"): TextStringObject(uri),
                            }
                        ),
                    }
                )
            )
            for uri in uris
        ]
        page[NameObject("/Annots")] = ArrayObject(entries)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def upload_pdf(
    r: Recruitment,
    text: bytes = b"Du an: Xem ma nguon",
    *,
    uris: tuple[str, ...] = (f"https://github.com/{ACCOUNT}/du-an-mau",),
) -> tuple[UUID, int]:
    data = make_pdf(text, uris=uris)
    key = str(uuid4())
    base = f"/staff/v1/candidates/{r.candidate['id']}/pdfs"
    checked(
        r.workspace.client.post(
            f"{base}/uploads?revision=1",
            headers=r.recruiter.headers(key),
            json={
                "file_name": "cv-ung-vien-mau.pdf",
                "byte_count": len(data),
                "content_digest": sha256(data).hexdigest(),
                "allow_duplicate": True,
            },
        )
    )
    uploaded = checked(
        r.workspace.client.put(
            f"{base}/uploads/{key}/bytes?revision=1",
            headers={**r.recruiter.headers(), "Content-Type": "application/pdf"},
            content=data,
        )
    )
    return UUID(str(uploaded["document_id"])), int(uploaded["revision"])


def sample_fetched(
    account: str = ACCOUNT,
    *,
    with_text: bool = True,
    bio: str = "Kỹ sư phần mềm tổng hợp.",
    project_name: str = PROJECT_NAME,
    project_text: str = PROJECT_TEXT,
) -> FetchedAccount:
    now = datetime(2026, 12, 1, 9, 30, tzinfo=UTC)
    profile = GithubProfile(
        account=account,
        url=f"https://github.com/{account}",
        display_name="Ứng viên mẫu",
        bio=bio,
        created_at=datetime(2021, 3, 15, 0, 0, tzinfo=UTC),
        public_repositories=3,
        projects=[
            GithubProject(
                name=project_name,
                url=f"https://github.com/{account}/{project_name}",
                description="Dịch vụ HTTP mẫu.",
                language="Python",
                stars=4,
                fork=False,
                archived=False,
                pushed_at=now,
            )
        ],
        languages=["Python"],
        fetched_at=now,
    )
    texts = (ProjectText(project=project_name, text=project_text),) if with_text else ()
    return FetchedAccount(profile=profile, texts=texts)


@dataclass
class GithubCase:
    r: Recruitment
    stub: StubEvaluator
    document_id: UUID
    document_revision: int
    fetch_calls: list[tuple[str, int]]
    fetch_handler: list[GithubFetch]

    def url(self, document_id: UUID | None = None, revision: int = 1) -> str:
        doc = document_id or self.document_id
        return (
            f"/staff/v1/candidates/{self.r.candidate['id']}/pdfs/{doc}/github?revision={revision}"
        )

    def summary_url(
        self, summary_id: str, document_id: UUID | None = None, revision: int = 1
    ) -> str:
        doc = document_id or self.document_id
        return (
            f"/staff/v1/candidates/{self.r.candidate['id']}/pdfs/{doc}"
            f"/github/summaries/{summary_id}?revision={revision}"
        )


@contextmanager
def github_case(
    config: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    *,
    ai_enabled: bool = True,
) -> Iterator[GithubCase]:
    stub = StubEvaluator()
    stub.task_answer = GOOD_SUMMARY
    ai_root = tmp_path / "ai"
    docs_root = (tmp_path / "documents").resolve()
    docs_root.mkdir(parents=True, exist_ok=True)

    def default_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        return sample_fetched(account)

    fetch_calls: list[tuple[str, int]] = []
    fetch_handler: list[GithubFetch] = [default_fetch]

    def stubbed(_settings: Settings, _manifest: LocalAIManifest) -> Evaluator:
        return stub

    def dispatch_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        fetch_calls.append((account, timeout_ms))
        return fetch_handler[0](account, timeout_ms=timeout_ms)

    def build(settings: Settings) -> FastAPI:
        base = enabled(settings, ai_root) if ai_enabled else settings
        raw = base.model_dump(mode="json")
        raw["dependencies"]["document_root"] = str(docs_root)
        raw["dependencies"]["document_storage"] = {
            "staging_capacity_bytes": base.resources.max_pdf_bytes,
            "free_reserve_bytes": 0,
            "intent_ttl_seconds": 60,
            "cleanup_batch_size": 5,
            "scanner_required": False,
        }
        configured = Settings.model_validate(raw)
        return create_app(
            configured,
            ai_evaluator=stubbed if ai_enabled else None,
            github_fetch=dispatch_fetch,
        )

    monkeypatch.setattr(network_fixture, "create_app", build)
    with network_workspace(config, monkeypatch, tmp_path) as workspace:
        if ai_enabled:
            wait_ready(workspace.client)
        r = setup_recruitment(workspace)
        doc_id, doc_rev = upload_pdf(r)
        yield GithubCase(
            r=r,
            stub=stub,
            document_id=doc_id,
            document_revision=doc_rev,
            fetch_calls=fetch_calls,
            fetch_handler=fetch_handler,
        )


@pytest.fixture
def case(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[GithubCase]:
    with github_case(pytestconfig, monkeypatch, tmp_path, ai_enabled=True) as value:
        yield value


def finished(case: GithubCase, summary_id: str, staff: Any = None) -> dict[str, Any]:
    actor = staff or case.r.recruiter
    deadline = time.monotonic() + WAIT_S
    while True:
        value = checked(
            case.r.workspace.client.get(case.summary_url(summary_id), headers=actor.headers())
        )
        if value["state"] in ("completed", "failed"):
            return value
        assert time.monotonic() < deadline, value
        time.sleep(0.02)


def test_github_profile_and_summary_write_nothing_and_log_nothing(
    case: GithubCase, caplog: pytest.LogCaptureFixture
) -> None:
    before = snapshot(case.r)
    with (
        caplog.at_level(logging.INFO),
        caplog.at_level(logging.DEBUG, logger="cv_api"),
        caplog.at_level(logging.DEBUG, logger="cv_worker"),
        caplog.at_level(logging.DEBUG, logger="cv_foundation"),
    ):
        response = case.r.workspace.client.post(
            case.url(),
            headers=case.r.recruiter.headers(),
            json={"account": ACCOUNT.upper()},
        )
        assert response.headers.get("cache-control") == "no-store"
        report = checked(response)
        assert report["profile"]["account"] == ACCOUNT
        assert report["summary_id"] is not None and report["summary_message"] is None
        done = finished(case, str(report["summary_id"]))

    assert snapshot(case.r) == before
    assert case.fetch_calls == [(ACCOUNT, FETCH_TIMEOUT_MS)]
    assert case.stub.tasks == [ModelRole.AI1] and case.stub.batches == []
    assert (done["state"], done["error_code"], done["queue_ahead"]) == ("completed", None, 0)
    result = done["result"]
    assert result["prompt_version"] == "gh-v1" and result["dropped"] == 0
    assert result["items"] == [
        {"project": PROJECT_NAME, "text_vi": SUMMARY_TEXT, "quote": PROJECT_QUOTE}
    ]
    logged = "\n".join(record.getMessage() for record in caplog.records)
    for sensitive in (ACCOUNT, PROJECT_NAME, PROJECT_QUOTE, SUMMARY_TEXT):
        assert sensitive not in logged


def test_account_not_in_cv_and_unauthenticated_requests_are_refused(case: GithubCase) -> None:
    before = snapshot(case.r)
    client = case.r.workspace.client
    assert client.post(case.url(), json={"account": ACCOUNT}).status_code == 401
    assert client.get(case.summary_url(str(uuid4()))).status_code == 401
    invalid = client.post(
        case.url(),
        headers=case.r.recruiter.headers(),
        json={"account": "../bad"},
    )
    assert invalid.status_code == 422

    response = client.post(
        case.url(),
        headers=case.r.recruiter.headers(),
        json={"account": "nguoi-khac"},
    )
    assert response.headers.get("cache-control") == "no-store"
    body = checked(response, 409)
    parsed = SafeError.model_validate(body)
    assert parsed.code == "GITHUB_ACCOUNT_NOT_IN_CV"
    assert parsed.message == "Tài khoản GitHub này không có trong CV đang mở."
    assert case.fetch_calls == []
    assert case.stub.tasks == []
    assert snapshot(case.r) == before


def test_consent_withdrawn_during_fetch_returns_nothing_and_no_transaction_held(
    case: GithubCase,
) -> None:
    observed_active_tx: list[int] = []

    def withdraw_during_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        with case.r.workspace.connect() as db:
            row = db.execute(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE datname=current_database() AND usename='cv_runtime' AND state<>'idle'"
            ).fetchone()
        assert row is not None
        observed_active_tx.append(int(row[0]))
        checked(
            case.r.workspace.client.post(
                f"/staff/v1/candidates/{case.r.candidate['id']}/withdraw",
                headers=case.r.recruiter.headers(),
                json={"expected_revision": 1, "reason": "SYNTHETIC rút đồng ý giữa chừng"},
            )
        )
        return sample_fetched(
            account,
            bio="SYNTHETIC_GITHUB_BIO_SECRET",
            project_name="kho-bi-mat",
            project_text="SYNTHETIC_GITHUB_README_SECRET",
        )

    case.fetch_handler[0] = withdraw_during_fetch
    response = case.r.workspace.client.post(
        case.url(),
        headers=case.r.recruiter.headers(),
        json={"account": ACCOUNT},
    )
    assert observed_active_tx == [0]
    assert response.status_code == 403
    assert response.json()["code"] == "STORAGE_DENIED"
    for secret in ("SYNTHETIC_GITHUB_BIO_SECRET", "kho-bi-mat", "SYNTHETIC_GITHUB_README_SECRET"):
        assert secret not in response.text
    assert case.stub.tasks == []


def test_pdf_removed_during_fetch_returns_nothing(case: GithubCase) -> None:
    def remove_during_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        checked(
            case.r.workspace.client.post(
                f"/staff/v1/candidates/{case.r.candidate['id']}/pdfs/{case.document_id}"
                "/remove?revision=1",
                headers=case.r.recruiter.headers(),
                json={"document_revision": case.document_revision},
            )
        )
        return sample_fetched(account, bio="SYNTHETIC_REMOVED_CV_SECRET")

    case.fetch_handler[0] = remove_during_fetch
    response = case.r.workspace.client.post(
        case.url(),
        headers=case.r.recruiter.headers(),
        json={"account": ACCOUNT},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "STORAGE_UNAVAILABLE"
    assert "SYNTHETIC_REMOVED_CV_SECRET" not in response.text
    assert case.stub.tasks == []


def test_other_staff_other_document_and_withdrawn_consent_cannot_read_summary(
    case: GithubCase,
) -> None:
    report = checked(
        case.r.workspace.client.post(
            case.url(),
            headers=case.r.recruiter.headers(),
            json={"account": ACCOUNT},
        )
    )
    summary_id = str(report["summary_id"])
    assert finished(case, summary_id)["state"] == "completed"

    # Another staff user with access to the same candidate and PDF cannot read it.
    other_staff = checked(
        case.r.workspace.client.get(
            case.summary_url(summary_id),
            headers=case.r.admin.headers(),
        )
    )
    assert (other_staff["state"], other_staff["error_code"], other_staff["result"]) == (
        "failed",
        "AI_INTERRUPTED",
        None,
    )

    # The same staff user on another PDF of the same candidate cannot read it either.
    second_doc, _ = upload_pdf(case.r, b"GitHub: https://github.com/ung-vien-mau v2")
    other_doc = checked(
        case.r.workspace.client.get(
            case.summary_url(summary_id, document_id=second_doc),
            headers=case.r.recruiter.headers(),
        )
    )
    assert (other_doc["state"], other_doc["error_code"], other_doc["result"]) == (
        "failed",
        "AI_INTERRUPTED",
        None,
    )

    # Original owner on original CV can still read it while consent is live.
    assert (
        checked(
            case.r.workspace.client.get(
                case.summary_url(summary_id), headers=case.r.recruiter.headers()
            )
        )["state"]
        == "completed"
    )

    # Once consent is withdrawn, even the original owner is refused.
    checked(
        case.r.workspace.client.post(
            f"/staff/v1/candidates/{case.r.candidate['id']}/withdraw",
            headers=case.r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "SYNTHETIC rút đồng ý sau tóm tắt"},
        )
    )
    denied = case.r.workspace.client.get(
        case.summary_url(summary_id, revision=2), headers=case.r.recruiter.headers()
    )
    assert denied.status_code == 403 and denied.json()["code"] == "STORAGE_DENIED"


@pytest.mark.parametrize(
    ("code", "status", "expected_message"),
    [
        (
            "GITHUB_NOT_FOUND",
            404,
            "Không tìm thấy tài khoản GitHub này. Có thể đã đổi tên hoặc bị xóa.",
        ),
        (
            "GITHUB_LIMIT",
            503,
            "GitHub tạm giới hạn số lần lấy từ mạng này. Thử lại sau khoảng một giờ.",
        ),
        ("GITHUB_TIMEOUT", 503, "GitHub trả lời quá chậm. Hãy thử lại."),
        ("GITHUB_OFFLINE", 503, "Không kết nối được GitHub. Kiểm tra mạng rồi thử lại."),
        ("GITHUB_FAILED", 503, "GitHub trả lời không như mong đợi. Hãy thử lại."),
    ],
)
def test_every_github_error_code_over_http(
    case: GithubCase, code: str, status: int, expected_message: str
) -> None:
    def failing_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        raise GithubError(code)

    case.fetch_handler[0] = failing_fetch
    before = snapshot(case.r)
    response = case.r.workspace.client.post(
        case.url(),
        headers=case.r.recruiter.headers(),
        json={"account": ACCOUNT},
    )
    assert response.headers.get("cache-control") == "no-store"
    parsed = SafeError.model_validate(checked(response, status))
    assert (parsed.code, parsed.message) == (code, expected_message)
    assert case.stub.tasks == []
    assert snapshot(case.r) == before


def test_disabled_ai_still_returns_profile_and_writes_nothing(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with github_case(pytestconfig, monkeypatch, tmp_path, ai_enabled=False) as off:
        before = snapshot(off.r)
        report = checked(
            off.r.workspace.client.post(
                off.url(),
                headers=off.r.recruiter.headers(),
                json={"account": ACCOUNT},
            )
        )
        assert report["profile"]["account"] == ACCOUNT
        assert report["summary_id"] is None
        assert report["summary_message"] == AI_UNAVAILABLE_MESSAGE
        assert snapshot(off.r) == before


def test_empty_texts_and_busy_ai_still_return_profile(case: GithubCase) -> None:
    def empty_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        return sample_fetched(account, with_text=False)

    def full_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        return sample_fetched(account)

    case.fetch_handler[0] = empty_fetch
    empty = checked(
        case.r.workspace.client.post(
            case.url(),
            headers=case.r.recruiter.headers(),
            json={"account": ACCOUNT},
        )
    )
    assert empty["profile"]["account"] == ACCOUNT
    assert (empty["summary_id"], empty["summary_message"]) == (None, NO_TEXT_MESSAGE)

    case.fetch_handler[0] = full_fetch
    case.stub.task_gate.clear()
    try:
        first = checked(
            case.r.workspace.client.post(
                case.url(),
                headers=case.r.recruiter.headers(),
                json={"account": ACCOUNT},
            )
        )
        assert first["summary_id"] is not None
        busy = checked(
            case.r.workspace.client.post(
                case.url(),
                headers=case.r.recruiter.headers(),
                json={"account": ACCOUNT},
            )
        )
        assert busy["profile"]["account"] == ACCOUNT
        assert (busy["summary_id"], busy["summary_message"]) == (None, AI_BUSY_MESSAGE)
    finally:
        case.stub.task_gate.set()
    assert finished(case, str(first["summary_id"]))["state"] == "completed"


def test_concurrent_fetches_beyond_limit_return_503_busy(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with github_case(pytestconfig, monkeypatch, tmp_path, ai_enabled=False) as off:
        entered = 0
        lock = threading.Lock()
        entered_events = [threading.Event() for _ in range(MAX_FETCHES)]
        release = threading.Event()

        def slow_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
            nonlocal entered
            with lock:
                slot = entered
                entered += 1
            if slot < len(entered_events):
                entered_events[slot].set()
            release.wait(WAIT_S)
            return sample_fetched(account, with_text=False)

        off.fetch_handler[0] = slow_fetch

        def call() -> Any:
            return off.r.workspace.client.post(
                off.url(),
                headers=off.r.recruiter.headers(),
                json={"account": ACCOUNT},
                timeout=WAIT_S,
            )

        with ThreadPoolExecutor(max_workers=MAX_FETCHES) as pool:
            pending: list[Future[Any]] = []
            try:
                # Stagger arrivals so each request finishes scanning the PDF (worker_concurrency=1)
                # and holds its GitHub fetch slot before the next request starts.
                for arrived in entered_events:
                    pending.append(pool.submit(call))
                    assert arrived.wait(WAIT_S)
                overflow = call()
                assert overflow.headers.get("cache-control") == "no-store"
                parsed = SafeError.model_validate(checked(overflow, 503))
                assert parsed.code == "GITHUB_BUSY"
                assert parsed.message == "Đang lấy thông tin GitHub khác. Thử lại sau ít giây."
                assert entered == MAX_FETCHES
            finally:
                release.set()
            for future in pending:
                assert checked(future.result(timeout=WAIT_S))["profile"]["account"] == ACCOUNT

        # After slots are released, a new lookup succeeds.
        assert checked(call())["profile"]["account"] == ACCOUNT


def test_real_pdf_link_scan_and_shared_reader_with_links_route(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with github_case(pytestconfig, monkeypatch, tmp_path, ai_enabled=False) as off:
        client = off.r.workspace.client
        recruiter = off.r.recruiter.headers()

        # A PDF with no GitHub link refuses the lookup without fetching.
        no_links_doc, _ = upload_pdf(off.r, text=b"CV khong co lien ket web", uris=())
        missing = checked(
            client.post(
                off.url(document_id=no_links_doc),
                headers=recruiter,
                json={"account": ACCOUNT},
            ),
            409,
        )
        assert missing["code"] == "GITHUB_ACCOUNT_NOT_IN_CV"
        assert off.fetch_calls == []

        # A PDF with a plain-text GitHub URL (no annotation) is also matched by the real scanner.
        text_doc, _ = upload_pdf(
            off.r, text=b"GitHub: https://github.com/ung-vien-mau/kho-van-ban", uris=()
        )
        found = checked(
            client.post(
                off.url(document_id=text_doc),
                headers=recruiter,
                json={"account": ACCOUNT},
            )
        )
        assert found["profile"]["account"] == ACCOUNT
        assert off.fetch_calls == [(ACCOUNT, FETCH_TIMEOUT_MS)]

        # /links and /github share one CvLinkReader instance and its scan concurrency slot.
        # A concurrent request waits up to SLOT_WAIT_SECONDS before returning 503.
        started = threading.Event()
        release = threading.Event()

        def hold_scan(*args: Any, **kwargs: Any) -> CvLinks:
            started.set()
            assert release.wait(WAIT_S)
            return run_link_scan(*args, **kwargs)

        links_url = (
            f"/staff/v1/candidates/{off.r.candidate['id']}/pdfs/{off.document_id}/links?revision=1"
        )
        with monkeypatch.context() as patch:
            patch.setattr(scan, "run_link_scan", hold_scan)
            with ThreadPoolExecutor(max_workers=2) as pool:
                pending = pool.submit(client.get, links_url, headers=recruiter, timeout=WAIT_S)
                queued: Future[Any] | None = None
                try:
                    assert started.wait(WAIT_S)
                    queued = pool.submit(
                        client.post,
                        off.url(),
                        headers=recruiter,
                        json={"account": ACCOUNT},
                        timeout=WAIT_S,
                    )
                    time.sleep(0.05)
                    assert not queued.done()
                finally:
                    release.set()
                scanned = checked(pending.result(timeout=WAIT_S))
                assert scanned["links"][0]["account"] == ACCOUNT
                assert queued is not None
                waited = checked(queued.result(timeout=WAIT_S))
                assert waited["profile"]["account"] == ACCOUNT

            started.clear()
            release.clear()
            patch.setattr(cv_links_api, "SLOT_WAIT_SECONDS", 0.1)
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(client.get, links_url, headers=recruiter, timeout=WAIT_S)
                try:
                    assert started.wait(WAIT_S)
                    busy = client.post(
                        off.url(),
                        headers=recruiter,
                        json={"account": ACCOUNT},
                        timeout=WAIT_S,
                    )
                    assert busy.status_code == 503
                    assert busy.json()["code"] == "PDF_EXTRACTION_BUSY"
                finally:
                    release.set()
                scanned = checked(pending.result(timeout=WAIT_S))
                assert scanned["links"][0]["account"] == ACCOUNT


def test_failed_ai_summary_reports_error_code(case: GithubCase) -> None:
    case.stub.task_answer = chat("not valid json")
    report = checked(
        case.r.workspace.client.post(
            case.url(),
            headers=case.r.recruiter.headers(),
            json={"account": ACCOUNT},
        )
    )
    done = finished(case, str(report["summary_id"]))
    assert (done["state"], done["error_code"], done["result"]) == (
        "failed",
        "AI_OUTPUT_INVALID",
        None,
    )
    assert done["message"] == "Mô hình AI trả về kết quả không hợp lệ."


def test_delete_summary_cancels_task_enforces_auth_scope_and_cors(case: GithubCase) -> None:
    client = case.r.workspace.client
    recruiter = case.r.recruiter.headers()
    admin = case.r.admin.headers()

    assert client.delete(case.summary_url(str(uuid4()))).status_code == 401

    preflight = client.options(
        case.summary_url(str(uuid4())),
        headers={
            "Origin": "http://tauri.localhost",
            "Access-Control-Request-Method": "DELETE",
            "Access-Control-Request-Headers": "Authorization",
        },
    )
    assert preflight.status_code == 200
    assert "DELETE" in preflight.headers.get("access-control-allow-methods", "")

    second_doc, _ = upload_pdf(case.r, b"GitHub: https://github.com/ung-vien-mau v2")
    case.stub.task_gate.clear()
    try:
        first = checked(client.post(case.url(), headers=recruiter, json={"account": ACCOUNT}))
        first_id = str(first["summary_id"])

        deadline = time.monotonic() + WAIT_S
        while True:
            state = checked(client.get(case.summary_url(first_id), headers=recruiter))
            if state["state"] == "running":
                break
            assert time.monotonic() < deadline, state
            time.sleep(0.02)

        # Another staff user or another PDF cannot cancel this summary.
        foreign = client.delete(case.summary_url(first_id), headers=admin)
        assert foreign.status_code == 204
        assert foreign.headers.get("cache-control") == "no-store"
        wrong_doc = client.delete(
            case.summary_url(first_id, document_id=second_doc), headers=recruiter
        )
        assert wrong_doc.status_code == 204
        assert (
            checked(client.get(case.summary_url(first_id), headers=recruiter))["state"] == "running"
        )

        # Owner cancellation ends the task immediately and frees the owner's AI slot.
        cancelled = client.delete(case.summary_url(first_id), headers=recruiter)
        assert cancelled.status_code == 204
        assert cancelled.headers.get("cache-control") == "no-store"
        assert case.stub.stopped is False

        first_after_cancel = checked(client.get(case.summary_url(first_id), headers=recruiter))
        assert (
            first_after_cancel["state"],
            first_after_cancel["error_code"],
            first_after_cancel["result"],
        ) == ("failed", "AI_INTERRUPTED", None)

        second = checked(client.post(case.url(), headers=recruiter, json={"account": ACCOUNT}))
        assert second["summary_id"] is not None and second["summary_message"] is None
        second_id = str(second["summary_id"])
    finally:
        case.stub.task_gate.set()

    assert finished(case, second_id)["state"] == "completed"
    first_after_finish = checked(client.get(case.summary_url(first_id), headers=recruiter))
    assert (
        first_after_finish["state"],
        first_after_finish["error_code"],
        first_after_finish["result"],
    ) == ("failed", "AI_INTERRUPTED", None)

    checked(
        client.post(
            f"/staff/v1/candidates/{case.r.candidate['id']}/withdraw",
            headers=recruiter,
            json={"expected_revision": 1, "reason": "SYNTHETIC rút đồng ý trước khi hủy"},
        )
    )
    denied = client.delete(case.summary_url(second_id, revision=2), headers=recruiter)
    assert denied.status_code == 403 and denied.json()["code"] == "STORAGE_DENIED"
