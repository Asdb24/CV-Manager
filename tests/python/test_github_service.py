"""Unit tests for the GitHub lookup service, concurrency limit, AI task queue and shared
model-task readiness. No network call or real model runs."""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from cv_api import github, rubric_assist
from cv_api.ai_assessments import RUNNER_STOPPED, AiJobRunner, ModelTask
from cv_api.cv_links import CvLinkReader
from cv_api.documents import DocumentError
from cv_api.github import (
    ACCOUNT_NOT_IN_CV,
    AI_BUSY_MESSAGE,
    AI_UNAVAILABLE_MESSAGE,
    EXPIRED_MESSAGE,
    FETCH_TIMEOUT_MS,
    MAX_FETCHES,
    NO_TEXT_MESSAGE,
    GithubReader,
    GithubRefusal,
    LinkReader,
)
from cv_api.rubric_assist import (
    DISABLED,
    PROMPT_MISMATCH,
    ModelTaskReadiness,
    RubricAssistReadiness,
)
from cv_foundation.github_contracts import (
    GithubProfile,
    GithubProject,
    GithubRequest,
    GithubSummary,
    GithubSummaryItem,
)
from cv_foundation.settings import Settings
from cv_worker.cv_links import CvLink, CvLinks
from cv_worker.github_profile import FetchedAccount, GithubError, ProjectText
from cv_worker.local_ai.manifest import LocalAIManifest
from cv_worker.local_ai.pipeline import Done, Lease, Outcome
from cv_worker.local_ai.qualification import prompt_digests
from cv_worker.local_ai.supervisor import INTERRUPTED, LocalAIError, ModelClient, ModelRole

ROOT = Path(__file__).resolve().parents[2]
WAIT_S = 30.0
ACCOUNT = "ung-vien-mau"
PROJECT_NAME = "cong-cu-api"
PROJECT_QUOTE = "FastAPI service with PostgreSQL migrations and automated checks."
PROJECT_TEXT = f"Backend repository. {PROJECT_QUOTE}"
SUMMARY_TEXT = "Xây dựng dịch vụ HTTP bằng Python và PostgreSQL để quản lý dữ liệu."


def sample_settings() -> Settings:
    raw = json.loads((ROOT / "infra/config/test.json").read_text(encoding="utf-8"))
    return Settings.model_validate(raw)


def sample_fetched(account: str = ACCOUNT, *, with_text: bool = True) -> FetchedAccount:
    now = datetime(2026, 12, 1, 9, 30, tzinfo=UTC)
    profile = GithubProfile(
        account=account,
        url=f"https://github.com/{account}",
        display_name="Ứng viên mẫu",
        bio="Kỹ sư phần mềm tổng hợp.",
        created_at=datetime(2021, 3, 15, 0, 0, tzinfo=UTC),
        public_repositories=3,
        projects=[
            GithubProject(
                name=PROJECT_NAME,
                url=f"https://github.com/{account}/{PROJECT_NAME}",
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
    texts = (ProjectText(project=PROJECT_NAME, text=PROJECT_TEXT),) if with_text else ()
    return FetchedAccount(profile=profile, texts=texts)


def github_links(account: str = ACCOUNT) -> CvLinks:
    return CvLinks(
        links=[
            CvLink(
                kind="github",
                url=f"https://github.com/{account}",
                page=1,
                account=account,
            )
        ],
        omitted=0,
    )


class StubLinks:
    def __init__(self, reader: Callable[[str, UUID, int, UUID], CvLinks]) -> None:
        self._reader = reader

    def read(self, token: str, candidate: UUID, revision: int, document: UUID) -> CvLinks:
        return self._reader(token, candidate, revision, document)


def static_links(links: CvLinks) -> LinkReader:
    return StubLinks(lambda _token, _cand, _rev, _doc: links)


class FakeClient:
    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]:
        return {}

    def settle(self) -> None:
        return None


class TaskEvaluator:
    def __init__(self) -> None:
        self.gate = threading.Event()
        self.gate.set()
        self.started: list[ModelRole] = []
        self.stopped = False

    def __call__(
        self, leases: Sequence[Lease], on_done: Done, *, whole: bool = False
    ) -> list[Outcome]:
        raise AssertionError("no batch")

    def run(self, role: ModelRole, work: Callable[[ModelClient], object], budget_ms: int) -> object:
        self.started.append(role)
        self.gate.wait(WAIT_S)
        if self.stopped:
            raise LocalAIError(INTERRUPTED)
        return work(FakeClient())  # type: ignore[arg-type]

    def stop(self) -> None:
        self.stopped = True
        self.gate.set()


def make_runner(evaluator: TaskEvaluator, ttl_s: float = 60.0) -> AiJobRunner:
    runner = AiJobRunner(
        object(),  # type: ignore[arg-type]
        evaluator,
        runtime_tag="synthetic",
        manifest_digest="d" * 64,
        batch_max_jobs=1,
        idle_poll_s=0.05,
        task_ttl_s=ttl_s,
    )
    runner._value = lambda *_: 0  # type: ignore[method-assign]
    return runner


def wait_state(
    reader: GithubReader,
    proof: str,
    candidate_id: UUID,
    document_id: UUID,
    summary_id: UUID,
    wanted: str,
) -> Any:
    deadline = time.monotonic() + WAIT_S
    while True:
        state = reader.summary(proof, candidate_id, 1, document_id, summary_id)
        if state.state == wanted:
            return state
        assert time.monotonic() < deadline, state
        time.sleep(0.01)


def fake_summary(_client: ModelClient, sources: Sequence[Any], _settings: Any) -> GithubSummary:
    return GithubSummary(
        prompt_version="gh-v1",
        items=[
            GithubSummaryItem(
                project=sources[0].project,
                text_vi=SUMMARY_TEXT,
                quote=PROJECT_QUOTE,
            )
        ],
        dropped=0,
    )


def test_read_matches_case_insensitively_keeps_no_tx_during_fetch_and_logs_nothing(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(github, "write_summary", fake_summary)
    evaluator = TaskEvaluator()
    runner = make_runner(evaluator)
    owner, candidate, document = uuid4(), uuid4(), uuid4()
    active_tx = 0
    order: list[str] = []
    seen_fetch: list[tuple[str, int]] = []

    def find_links(_proof: str, _cand: UUID, _rev: int, _doc: UUID) -> CvLinks:
        nonlocal active_tx
        active_tx += 1
        try:
            order.append("find_links")
            return github_links("Ung-Vien-Mau")
        finally:
            active_tx -= 1

    def fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        assert active_tx == 0
        order.append("fetch")
        seen_fetch.append((account, timeout_ms))
        return sample_fetched(account)

    def authorize(_proof: str, _cand: UUID, _rev: int, _doc: UUID) -> UUID:
        nonlocal active_tx
        active_tx += 1
        try:
            order.append("authorize")
            return owner
        finally:
            active_tx -= 1

    reader = GithubReader(
        links=StubLinks(find_links),
        authorize=authorize,
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch,
    )
    runner.start()
    try:
        with caplog.at_level(logging.DEBUG):
            report = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
            assert report.profile.account == "Ung-Vien-Mau"
            assert report.summary_id is not None and report.summary_message is None
            done = wait_state(reader, "proof", candidate, document, report.summary_id, "completed")
    finally:
        runner.stop()

    assert order[:3] == ["find_links", "fetch", "authorize"]
    assert seen_fetch == [("Ung-Vien-Mau", FETCH_TIMEOUT_MS)]
    assert evaluator.started == [ModelRole.AI1]
    assert done.result is not None
    assert done.result.prompt_version == "gh-v1"
    assert done.result.items[0].project == PROJECT_NAME
    assert done.result.items[0].quote == PROJECT_QUOTE
    logged = "\n".join(record.getMessage() for record in caplog.records)
    for sensitive in (ACCOUNT, "Ung-Vien-Mau", PROJECT_NAME, PROJECT_QUOTE, SUMMARY_TEXT):
        assert sensitive not in logged


def fetch_with_text(account: str, *, timeout_ms: int) -> FetchedAccount:
    return sample_fetched(account, with_text=True)


def fetch_without_text(account: str, *, timeout_ms: int) -> FetchedAccount:
    return sample_fetched(account, with_text=False)


def test_account_not_in_cv_is_refused_without_fetching() -> None:
    fetched = False

    def fail_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        nonlocal fetched
        fetched = True
        return sample_fetched(account)

    non_github = cast(
        CvLinks,
        SimpleNamespace(
            links=[
                SimpleNamespace(
                    kind="other",
                    url=f"https://example.invalid/{ACCOUNT}",
                    page=1,
                    account=ACCOUNT,
                )
            ],
            omitted=0,
        ),
    )
    cases = [
        CvLinks(links=[], omitted=0),
        github_links("nguoi-khac"),
        CvLinks(
            links=[CvLink(kind="github", url="https://github.com/features", page=1, account=None)],
            omitted=0,
        ),
        non_github,
    ]
    for links in cases:
        reader = GithubReader(
            links=static_links(links),
            authorize=lambda *_: uuid4(),
            readiness=lambda: None,
            runner=None,
            settings=sample_settings(),
            fetch=fail_fetch,
        )
        with pytest.raises(GithubRefusal) as refused:
            reader.read("proof", uuid4(), 1, uuid4(), GithubRequest(account=ACCOUNT))
        assert refused.value.code == ACCOUNT_NOT_IN_CV
        assert refused.value.status == 409
        assert refused.value.message == "Tài khoản GitHub này không có trong CV đang mở."
    assert fetched is False


@pytest.mark.parametrize(
    ("error_code", "expected_code", "expected_status", "expected_message"),
    [
        (
            "GITHUB_NOT_FOUND",
            "GITHUB_NOT_FOUND",
            404,
            "Không tìm thấy tài khoản GitHub này. Có thể đã đổi tên hoặc bị xóa.",
        ),
        (
            "GITHUB_LIMIT",
            "GITHUB_LIMIT",
            503,
            "GitHub tạm giới hạn số lần lấy từ mạng này. Thử lại sau khoảng một giờ.",
        ),
        (
            "GITHUB_TIMEOUT",
            "GITHUB_TIMEOUT",
            503,
            "GitHub trả lời quá chậm. Hãy thử lại.",
        ),
        (
            "GITHUB_OFFLINE",
            "GITHUB_OFFLINE",
            503,
            "Không kết nối được GitHub. Kiểm tra mạng rồi thử lại.",
        ),
        (
            "GITHUB_FAILED",
            "GITHUB_FAILED",
            503,
            "GitHub trả lời không như mong đợi. Hãy thử lại.",
        ),
    ],
)
def test_every_fetch_error_maps_and_releases_semaphore(
    error_code: str,
    expected_code: str,
    expected_status: int,
    expected_message: str,
) -> None:
    calls = 0

    def flaky_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        nonlocal calls
        calls += 1
        if calls <= MAX_FETCHES:
            raise GithubError(error_code)
        return sample_fetched(account, with_text=False)

    reader = GithubReader(
        links=static_links(github_links()),
        authorize=lambda *_: uuid4(),
        readiness=lambda: "AI_DISABLED",
        runner=None,
        settings=sample_settings(),
        fetch=flaky_fetch,
    )
    for _ in range(MAX_FETCHES):
        with pytest.raises(GithubRefusal) as refused:
            reader.read("proof", uuid4(), 1, uuid4(), GithubRequest(account=ACCOUNT))
        assert (refused.value.code, refused.value.status, refused.value.message) == (
            expected_code,
            expected_status,
            expected_message,
        )
    # Slots were released after each failure.
    report = reader.read("proof", uuid4(), 1, uuid4(), GithubRequest(account=ACCOUNT))
    assert report.profile.account == ACCOUNT


def test_unknown_error_code_falls_back_to_github_failed() -> None:
    def odd_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        error = GithubError("GITHUB_FAILED")
        error.code = "UNEXPECTED_CODE"
        raise error

    reader = GithubReader(
        links=static_links(github_links()),
        authorize=lambda *_: uuid4(),
        readiness=lambda: "AI_DISABLED",
        runner=None,
        settings=sample_settings(),
        fetch=odd_fetch,
    )
    with pytest.raises(GithubRefusal) as refused:
        reader.read("proof", uuid4(), 1, uuid4(), GithubRequest(account=ACCOUNT))
    assert (refused.value.code, refused.value.status, refused.value.message) == (
        "GITHUB_FAILED",
        503,
        "GitHub trả lời không như mong đợi. Hãy thử lại.",
    )


def test_revoked_access_after_fetch_returns_nothing_and_queues_no_task() -> None:
    evaluator = TaskEvaluator()
    runner = make_runner(evaluator)
    fetched = False

    def fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        nonlocal fetched
        fetched = True
        return sample_fetched(account)

    def denied(*_args: object) -> UUID:
        raise DocumentError("STORAGE_DENIED")

    reader = GithubReader(
        links=static_links(github_links()),
        authorize=denied,
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch,
    )
    runner.start()
    try:
        with pytest.raises(DocumentError, match="^STORAGE_DENIED$"):
            reader.read("proof", uuid4(), 1, uuid4(), GithubRequest(account=ACCOUNT))
    finally:
        runner.stop()
    assert fetched is True
    assert evaluator.started == []


def test_more_than_max_fetches_concurrently_returns_github_busy() -> None:
    entered = 0
    lock = threading.Lock()
    full = threading.Event()
    release = threading.Event()

    def slow_fetch(account: str, *, timeout_ms: int) -> FetchedAccount:
        nonlocal entered
        with lock:
            entered += 1
            if entered == MAX_FETCHES:
                full.set()
        release.wait(WAIT_S)
        return sample_fetched(account, with_text=False)

    reader = GithubReader(
        links=static_links(github_links()),
        authorize=lambda *_: uuid4(),
        readiness=lambda: "AI_DISABLED",
        runner=None,
        settings=sample_settings(),
        fetch=slow_fetch,
    )
    candidate, document = uuid4(), uuid4()

    def invoke() -> str:
        report = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
        return report.profile.account

    with ThreadPoolExecutor(max_workers=MAX_FETCHES) as pool:
        pending = [pool.submit(invoke) for _ in range(MAX_FETCHES)]
        try:
            assert full.wait(WAIT_S)
            with pytest.raises(GithubRefusal) as busy:
                reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
            assert (busy.value.code, busy.value.status, busy.value.message) == (
                "GITHUB_BUSY",
                503,
                "Đang lấy thông tin GitHub khác. Thử lại sau ít giây.",
            )
            assert entered == MAX_FETCHES
        finally:
            release.set()
        assert [future.result(timeout=WAIT_S) for future in pending] == [ACCOUNT] * MAX_FETCHES


def test_profile_is_still_returned_without_text_when_ai_off_or_busy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(github, "write_summary", fake_summary)
    owner, candidate, document = uuid4(), uuid4(), uuid4()
    evaluator = TaskEvaluator()
    evaluator.gate.clear()
    runner = make_runner(evaluator)

    # 1. No project text.
    no_text = GithubReader(
        links=static_links(github_links()),
        authorize=lambda *_: owner,
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch_without_text,
    )
    report = no_text.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
    assert report.profile.account == ACCOUNT
    assert (report.summary_id, report.summary_message) == (None, NO_TEXT_MESSAGE)

    # 2. Local AI unavailable.
    ai_off = GithubReader(
        links=static_links(github_links()),
        authorize=lambda *_: owner,
        readiness=lambda: "AI_DISABLED",
        runner=None,
        settings=sample_settings(),
        fetch=fetch_with_text,
    )
    report = ai_off.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
    assert report.profile.account == ACCOUNT
    assert (report.summary_id, report.summary_message) == (None, AI_UNAVAILABLE_MESSAGE)

    # 3. Same staff user already has a task open on the runner (TASK_BUSY).
    reader = GithubReader(
        links=static_links(github_links()),
        authorize=lambda *_: owner,
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch_with_text,
    )
    runner.start()
    try:
        first = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert first.summary_id is not None
        second = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert second.profile.account == ACCOUNT
        assert (second.summary_id, second.summary_message) == (None, AI_BUSY_MESSAGE)
    finally:
        evaluator.gate.set()
        runner.stop()

    # 4. Runner stopped after readiness returned None.
    stopped = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
    assert stopped.profile.account == ACCOUNT
    assert (stopped.summary_id, stopped.summary_message) == (None, AI_UNAVAILABLE_MESSAGE)


def test_summary_isolation_failure_and_expiry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(github, "write_summary", fake_summary)
    owner, other_owner = uuid4(), uuid4()
    candidate, document, other_document = uuid4(), uuid4(), uuid4()
    owners = {"owner": owner, "other": other_owner}
    evaluator = TaskEvaluator()
    evaluator.gate.clear()
    runner = make_runner(evaluator, ttl_s=0.2)
    reader = GithubReader(
        links=static_links(github_links()),
        authorize=lambda proof, *_: owners[proof],
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch_with_text,
    )
    runner.start()
    try:
        first = reader.read("owner", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert first.summary_id is not None
        # Queue a second owner behind the first to check queue_ahead.
        second = reader.read("other", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert second.summary_id is not None
        queued = reader.summary("other", candidate, 1, document, second.summary_id)
        assert (queued.state, queued.queue_ahead, queued.message) == ("queued", 1, None)

        evaluator.gate.set()
        done = wait_state(reader, "owner", candidate, document, first.summary_id, "completed")
        assert done.result is not None

        # Another staff user or another CV cannot read this summary.
        foreign = reader.summary("other", candidate, 1, document, first.summary_id)
        assert (foreign.state, foreign.error_code, foreign.result) == ("failed", INTERRUPTED, None)
        wrong_doc = reader.summary("owner", candidate, 1, other_document, first.summary_id)
        assert (wrong_doc.state, wrong_doc.error_code, wrong_doc.result) == (
            "failed",
            INTERRUPTED,
            None,
        )
        unknown = reader.summary("owner", candidate, 1, document, uuid4())
        assert (unknown.state, unknown.error_code, unknown.result) == ("failed", INTERRUPTED, None)

        # Finished task expires with the exact Vietnamese message.
        expired = wait_state(reader, "owner", candidate, document, first.summary_id, "expired")
        assert (expired.result, expired.error_code, expired.message) == (
            None,
            None,
            EXPIRED_MESSAGE,
        )

        # A failed summary reports its code and message.
        def broken(_client: ModelClient, _sources: Sequence[Any], _settings: Any) -> GithubSummary:
            raise LocalAIError("AI_OUTPUT_INVALID")

        monkeypatch.setattr(github, "write_summary", broken)
        failing = reader.read("owner", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert failing.summary_id is not None
        failed = wait_state(reader, "owner", candidate, document, failing.summary_id, "failed")
        assert failed.error_code == "AI_OUTPUT_INVALID"
        assert failed.message == "Mô hình AI trả về kết quả không hợp lệ."
        assert failed.result is None
    finally:
        runner.stop()


def test_shared_model_task_readiness_stays_independent_of_rubric_assistant(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    base = sample_settings()
    disabled_tasks = ModelTaskReadiness(base, None)
    disabled_assist = RubricAssistReadiness(base, None, tasks=disabled_tasks)
    assert disabled_tasks.reason(None) == "AI_DISABLED"
    assert disabled_assist.reason(None) == DISABLED

    runtime, models = tmp_path / "runtime", tmp_path / "models"
    runtime.mkdir()
    models.mkdir()
    assets = []
    for role, folder, name, data in (
        ("runtime", runtime, "server.exe", b"synthetic server"),
        ("ai1", models, "writer.gguf", b"synthetic writer"),
        ("ai2", models, "scorer.gguf", b"synthetic scorer"),
    ):
        (folder / name).write_bytes(data)
        assets.append(
            {
                "role": role,
                "path": name,
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
        )
    source = {"repo": "synthetic/repo", "revision": "0" * 40, "license": "synthetic"}
    manifest = LocalAIManifest.model_validate(
        {
            "version": "local-ai-v2",
            "runtime_tag": "synthetic",
            "server": "server.exe",
            "assets": assets,
            "models": {
                "ai1": {**source, "file": "writer.gguf"},
                "ai2": {**source, "file": "scorer.gguf"},
            },
            "prompts": dict(prompt_digests(base.local_ai)),
            "quote_normalization": "NFC+ws-collapse",
        }
    )
    raw = base.model_dump(mode="json")
    raw["local_ai"]["enabled"] = True
    raw["dependencies"].update(runtime_root=str(runtime), model_root=str(models))
    enabled_settings = Settings.model_validate(raw)

    evaluator = TaskEvaluator()
    runner = make_runner(evaluator)
    runner.start()
    try:
        task_readiness = ModelTaskReadiness(enabled_settings, manifest)
        task_readiness.start()
        deadline = time.monotonic() + WAIT_S
        while task_readiness.reason(runner) == "LOCAL_AI_CHECKING":
            assert time.monotonic() < deadline
            time.sleep(0.01)
        assert task_readiness.reason(runner) is None
        assert task_readiness.reason(None) == RUNNER_STOPPED

        # Unpinned rubric assistant stops only the assistant, not shared model tasks.
        monkeypatch.setattr(rubric_assist, "qualified", lambda *_: False)
        unpinned_assist = RubricAssistReadiness(enabled_settings, manifest, tasks=task_readiness)
        assert unpinned_assist.reason(runner) == PROMPT_MISMATCH
        assert task_readiness.reason(runner) is None

        # Disabled rubric assistant also leaves shared model tasks ready.
        raw_off = enabled_settings.model_dump(mode="json")
        raw_off["rubric_assistant"]["enabled"] = False
        assist_off = RubricAssistReadiness(
            Settings.model_validate(raw_off), manifest, tasks=task_readiness
        )
        assert assist_off.reason(runner) == DISABLED
        assert task_readiness.reason(runner) is None
    finally:
        runner.stop()
    assert task_readiness.reason(runner) == RUNNER_STOPPED


def test_cv_link_reader_wires_directly_into_github_reader() -> None:
    reader = GithubReader(
        links=CvLinkReader(None, sample_settings().resources),
        authorize=lambda *_: uuid4(),
        readiness=lambda: "AI_DISABLED",
        runner=None,
        settings=sample_settings(),
        fetch=fetch_without_text,
    )
    with pytest.raises(DocumentError, match="^PDF_STORAGE_DISABLED$"):
        reader.read("proof", uuid4(), 1, uuid4(), GithubRequest(account=ACCOUNT))


def test_queued_summary_stops_with_interrupted_when_consent_withdrawn(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner, other_owner, candidate, document = uuid4(), uuid4(), uuid4(), uuid4()
    blocker_started = threading.Event()
    release_blocker = threading.Event()
    consent_live = True
    ai_calls = 0

    def counting_summary(
        client: ModelClient, sources: Sequence[Any], settings: Any
    ) -> GithubSummary:
        nonlocal ai_calls
        ai_calls += 1
        return fake_summary(client, sources, settings)

    def authorize(_proof: str, _cand: UUID, _rev: int, _doc: UUID) -> UUID:
        if not consent_live:
            raise DocumentError("STORAGE_DENIED")
        return owner

    monkeypatch.setattr(github, "write_summary", counting_summary)
    runner = make_runner(TaskEvaluator())
    reader = GithubReader(
        links=static_links(github_links()),
        authorize=authorize,
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch_with_text,
    )

    def block_runner(_client: ModelClient) -> str:
        blocker_started.set()
        release_blocker.wait(WAIT_S)
        return "done"

    runner.start()
    try:
        runner.submit_task(
            ModelTask(owner=other_owner, role=ModelRole.AI1, budget_ms=10_000, work=block_runner)
        )
        assert blocker_started.wait(WAIT_S)

        report = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert report.summary_id is not None
        assert reader.summary("proof", candidate, 1, document, report.summary_id).state == "queued"

        consent_live = False
        release_blocker.set()

        deadline = time.monotonic() + WAIT_S
        state = runner.task_state(report.summary_id, owner)
        while state is not None and state.state in {"queued", "running"}:
            assert time.monotonic() < deadline
            time.sleep(0.01)
            state = runner.task_state(report.summary_id, owner)
    finally:
        release_blocker.set()
        runner.stop()

    assert ai_calls == 0
    assert state is not None
    assert (state.state, state.code, state.result) == ("failed", INTERRUPTED, None)


def test_queued_summary_stops_when_recheck_returns_another_owner(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner, other_owner, candidate, document = uuid4(), uuid4(), uuid4(), uuid4()
    calls = 0
    ai_calls = 0

    def authorize(_proof: str, _cand: UUID, _rev: int, _doc: UUID) -> UUID:
        nonlocal calls
        calls += 1
        return owner if calls == 1 else other_owner

    def counting_summary(
        client: ModelClient, sources: Sequence[Any], settings: Any
    ) -> GithubSummary:
        nonlocal ai_calls
        ai_calls += 1
        return fake_summary(client, sources, settings)

    monkeypatch.setattr(github, "write_summary", counting_summary)
    runner = make_runner(TaskEvaluator())
    reader = GithubReader(
        links=static_links(github_links()),
        authorize=authorize,
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch_with_text,
    )
    runner.start()
    try:
        report = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert report.summary_id is not None
        deadline = time.monotonic() + WAIT_S
        state = runner.task_state(report.summary_id, owner)
        while state is not None and state.state in {"queued", "running"}:
            assert time.monotonic() < deadline
            time.sleep(0.01)
            state = runner.task_state(report.summary_id, owner)
    finally:
        runner.stop()

    assert ai_calls == 0
    assert state is not None
    assert (state.state, state.code, state.result) == ("failed", INTERRUPTED, None)


def test_summary_error_messages_omit_manual_scoring_and_name_refetch_button(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def crashing_summary(*_args: object) -> GithubSummary:
        raise RuntimeError("synthetic unexpected error")

    monkeypatch.setattr(github, "write_summary", crashing_summary)
    owner, candidate, document = uuid4(), uuid4(), uuid4()
    runner = make_runner(TaskEvaluator())
    reader = GithubReader(
        links=static_links(github_links()),
        authorize=lambda *_: owner,
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch_with_text,
    )
    runner.start()
    try:
        report = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert report.summary_id is not None
        crashed = wait_state(reader, "proof", candidate, document, report.summary_id, "failed")

        def too_long(*_args: object) -> GithubSummary:
            raise LocalAIError("AI_INPUT_TOO_LONG")

        monkeypatch.setattr(github, "write_summary", too_long)
        long_report = reader.read("proof", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert long_report.summary_id is not None
        over_limit = wait_state(
            reader, "proof", candidate, document, long_report.summary_id, "failed"
        )
    finally:
        runner.stop()

    assert crashed.message is not None
    assert "chấm tay" not in crashed.message.casefold()
    assert "Lấy lại" in crashed.message
    assert over_limit.message is not None
    assert "chấm tay" not in over_limit.message.casefold()
    assert "Lấy lại" in AI_BUSY_MESSAGE
    assert "Thử lại" not in AI_BUSY_MESSAGE


def test_cancel_task_frees_owner_slot_without_killing_model_or_overwriting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner, other_owner = uuid4(), uuid4()
    candidate, document, other_document = uuid4(), uuid4(), uuid4()
    owners = {"owner": owner, "other": other_owner}
    blocker_started = threading.Event()
    release_blocker = threading.Event()
    running_started = threading.Event()
    release_running = threading.Event()
    calls = 0

    def tracked_summary(
        client: ModelClient, sources: Sequence[Any], settings: Any
    ) -> GithubSummary:
        nonlocal calls
        calls += 1
        if calls == 1:
            running_started.set()
            assert release_running.wait(WAIT_S)
        return fake_summary(client, sources, settings)

    monkeypatch.setattr(github, "write_summary", tracked_summary)
    evaluator = TaskEvaluator()
    runner = make_runner(evaluator)
    reader = GithubReader(
        links=static_links(github_links()),
        authorize=lambda proof, *_: owners[proof],
        readiness=lambda: None,
        runner=runner,
        settings=sample_settings(),
        fetch=fetch_with_text,
    )

    def block_runner(_client: ModelClient) -> str:
        blocker_started.set()
        assert release_blocker.wait(WAIT_S)
        return "blocked"

    runner.start()
    try:
        # 1. Queued task: wrong owner, wrong CV scope and unknown id are no-ops; owner cancel
        #    ends it immediately so it never runs and frees the owner's slot.
        runner.submit_task(
            ModelTask(owner=other_owner, role=ModelRole.AI1, budget_ms=10_000, work=block_runner)
        )
        assert blocker_started.wait(WAIT_S)

        queued = reader.read("owner", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert queued.summary_id is not None
        reader.cancel_summary("other", candidate, 1, document, queued.summary_id)
        reader.cancel_summary("owner", candidate, 1, other_document, queued.summary_id)
        reader.cancel_summary("owner", candidate, 1, document, uuid4())
        assert reader.summary("owner", candidate, 1, document, queued.summary_id).state == "queued"

        reader.cancel_summary("owner", candidate, 1, document, queued.summary_id)
        cancelled_queued = reader.summary("owner", candidate, 1, document, queued.summary_id)
        assert (cancelled_queued.state, cancelled_queued.error_code, cancelled_queued.result) == (
            "failed",
            INTERRUPTED,
            None,
        )

        # 2. Running task: owner can queue a new task immediately after cancelling, while the
        #    in-flight turn finishes naturally without stopping the evaluator or overwriting state.
        running = reader.read("owner", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert running.summary_id is not None
        release_blocker.set()
        assert running_started.wait(WAIT_S)

        reader.cancel_summary("owner", candidate, 1, document, running.summary_id)
        cancelled_running = reader.summary("owner", candidate, 1, document, running.summary_id)
        assert (
            cancelled_running.state,
            cancelled_running.error_code,
            cancelled_running.result,
        ) == ("failed", INTERRUPTED, None)
        assert evaluator.stopped is False

        replacement = reader.read("owner", candidate, 1, document, GithubRequest(account=ACCOUNT))
        assert replacement.summary_id is not None and replacement.summary_message is None
        release_running.set()

        done = wait_state(reader, "owner", candidate, document, replacement.summary_id, "completed")
        assert done.result is not None
        after_finish = reader.summary("owner", candidate, 1, document, running.summary_id)
        assert (after_finish.state, after_finish.error_code, after_finish.result) == (
            "failed",
            INTERRUPTED,
            None,
        )
        # Only the running task and its replacement invoked write_summary; queued task never ran.
        assert calls == 2

        # 3. Cancelling an already completed task leaves it untouched.
        reader.cancel_summary("owner", candidate, 1, document, replacement.summary_id)
        still_done = reader.summary("owner", candidate, 1, document, replacement.summary_id)
        assert still_done.state == "completed" and still_done.result is not None
    finally:
        release_blocker.set()
        release_running.set()
        runner.stop()
