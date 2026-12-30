"""Public GitHub profile fetcher tests against loopback HTTP servers; never touches the network."""

from __future__ import annotations

import gzip
import json
import socket
import ssl
import threading
import time
import unicodedata
import urllib.request
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.error import URLError
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest
from cv_foundation.github_contracts import (
    ACCOUNT_PATTERN,
    GithubContribution,
    GithubContributions,
    GithubRequest,
)
from cv_worker import github_profile
from cv_worker.cv_links import github_account
from cv_worker.github_profile import (
    ACCEPT_JSON,
    ACCEPT_RAW,
    API_ORIGIN,
    API_VERSION,
    DISPLAY_NAME_CHARACTERS,
    FIELD_CHARACTERS,
    GITHUB_CODES,
    GITHUB_FAILED,
    GITHUB_LIMIT,
    GITHUB_NOT_FOUND,
    GITHUB_OFFLINE,
    GITHUB_TIMEOUT,
    MAX_CONTRIBUTION_TITLES,
    MAX_CONTRIBUTIONS,
    MAX_JSON_BYTES,
    MAX_PROJECTS,
    MAX_README_BYTES,
    MAX_READMES,
    MAX_REDIRECTS,
    MAX_SEARCH_BYTES,
    README_CHARACTERS,
    SEARCH_PER_PAGE,
    TITLE_CHARACTERS,
    USER_AGENT,
    GithubError,
    ProjectText,
    fetch_account,
)
from cv_worker.github_text import clean_field, clean_readme
from cv_worker.local_ai.github_quotes import SummarySource
from cv_worker.local_ai.github_summary import parse_summary
from pydantic import ValidationError

FIXED_NOW = datetime(2026, 12, 29, 10, 30, 0, tzinfo=UTC)
ALLOWED_WIRE_HEADERS = frozenset(
    {"host", "accept-encoding", "connection", "user-agent", "x-github-api-version", "accept"}
)


def _now() -> datetime:
    return FIXED_NOW


def _user_json(login: str = "ung-vien-mau", **overrides: Any) -> bytes:
    payload: dict[str, Any] = {
        "login": login,
        "type": "User",
        "name": "Ứng viên mẫu",
        "bio": "Lập trình viên backend Python.",
        "html_url": "https://evil.example/should-not-be-used",
        "created_at": "2022-03-15T08:00:00Z",
        "public_repos": 2,
    }
    payload.update(overrides)
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def _repo_dict(
    name: str,
    *,
    description: str | None = None,
    language: str | None = "Python",
    stars: int = 3,
    fork: bool = False,
    archived: bool = False,
    pushed_at: str | None = "2026-11-10T08:00:00Z",
    **extra: Any,
) -> dict[str, Any]:
    return {
        "name": name,
        "html_url": f"https://evil.example/{name}",
        "description": description,
        "language": language,
        "stargazers_count": stars,
        "fork": fork,
        "archived": archived,
        "pushed_at": pushed_at,
        **extra,
    }


@dataclass(frozen=True)
class RecordedRequest:
    method: str
    path: str
    headers: dict[str, str]


@dataclass
class FakeResponse:
    status: int = 200
    body: bytes = b""
    headers: dict[str, str] = field(default_factory=dict)
    chunks: list[bytes] | None = None
    delay_before_headers_s: float = 0.0
    delay_between_chunks_s: float = 0.0


HandlerFn = Callable[[RecordedRequest, threading.Event], FakeResponse]


class _LoopbackServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class FakeGithub:
    """In-process loopback HTTP server recording every request."""

    def __init__(self, route: HandlerFn) -> None:
        self.requests: list[RecordedRequest] = []
        self._stop = threading.Event()
        self._lock = threading.Lock()
        owner = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self) -> None:
                rec = RecordedRequest(
                    method=self.command,
                    path=self.path,
                    headers={k.lower(): v for k, v in self.headers.items()},
                )
                with owner._lock:
                    owner.requests.append(rec)
                reply = route(rec, owner._stop)
                if reply.delay_before_headers_s > 0:
                    owner._stop.wait(reply.delay_before_headers_s)
                if owner._stop.is_set():
                    return
                try:
                    self.send_response(reply.status)
                    for key, value in reply.headers.items():
                        self.send_header(key, value)
                    if reply.chunks is not None:
                        self.send_header("Connection", "close")
                        self.end_headers()
                        for piece in reply.chunks:
                            if owner._stop.is_set():
                                break
                            self.wfile.write(piece)
                            self.wfile.flush()
                            if reply.delay_between_chunks_s > 0:
                                owner._stop.wait(reply.delay_between_chunks_s)
                    else:
                        if "content-length" not in {k.lower() for k in reply.headers}:
                            self.send_header("Content-Length", str(len(reply.body)))
                        self.send_header("Connection", "close")
                        self.end_headers()
                        if reply.body:
                            self.wfile.write(reply.body)
                            self.wfile.flush()
                except OSError:
                    return

            def log_message(self, format: str, *args: Any) -> None:
                pass

        self._server = _LoopbackServer(("127.0.0.1", 0), Handler)
        self.origin = f"http://127.0.0.1:{self._server.server_port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._stop.set()
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)


@pytest.fixture
def serve() -> Iterator[Callable[[HandlerFn], FakeGithub]]:
    running: list[FakeGithub] = []

    def start(route: HandlerFn) -> FakeGithub:
        server = FakeGithub(route)
        running.append(server)
        return server

    yield start
    for server in running:
        server.close()


def _json_reply(payload: Any, status: int = 200, **headers: str) -> FakeResponse:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    return FakeResponse(status=status, body=body, headers=headers)


def _pr_item(
    repo: str,
    title: str | None = "Cập nhật tính năng",
    *,
    merged_at: str | None = "2026-11-10T08:00:00Z",
    repository_url: object = None,
    **extra: Any,
) -> dict[str, Any]:
    item: dict[str, Any] = {
        "repository_url": (
            f"https://api.github.com/repos/{repo}" if repository_url is None else repository_url
        ),
        "title": title,
        "html_url": f"https://evil.example/{repo}/pull/1",
        "pull_request": {"merged_at": merged_at},
    }
    item.update(extra)
    return item


def _search_reply(
    items: list[Any],
    *,
    total_count: int | None = None,
    incomplete_results: bool = False,
    status: int = 200,
    **headers: str,
) -> FakeResponse:
    payload = {
        "total_count": len(items) if total_count is None else total_count,
        "incomplete_results": incomplete_results,
        "items": items,
    }
    return _json_reply(payload, status=status, **headers)


def _assert_clean_error(caught: pytest.ExceptionInfo[GithubError], code: str) -> None:
    err = caught.value
    assert err.code == code
    assert err.code in GITHUB_CODES
    assert err.__cause__ is None
    assert err.__context__ is None or err.__suppress_context__ is True
    assert str(err) == code
    assert "ung-vien-mau" not in str(err)


# --- Profile, ordering, languages, READMEs, headers ---


def test_fetch_account_builds_profile_languages_and_texts(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    langs = [
        "Python",
        "Python",
        "Python",
        "TypeScript",
        "TypeScript",
        "Go",
        "Go",
        "Rust",
        "C",
        "Java",
        "Kotlin",
        "Ruby",
        "Swift",
        "Zig",
        "Shell",
    ]
    repos = [
        _repo_dict(
            f"du-an-{i:02d}",
            description=f"Mô tả dự án {i:02d}" if i != 3 else None,
            language=langs[i],
            stars=i,
            pushed_at=f"2026-11-{i + 1:02d}T10:00:00Z",
        )
        for i in range(len(langs))
    ]
    # Add a fork with an extra language and newer timestamp: must not enter languages or READMEs.
    repos.append(
        _repo_dict(
            "ban-sao-moi",
            description="Kho sao chép.",
            language="Haskell",
            fork=True,
            archived=True,
            pushed_at="2026-12-28T10:00:00Z",
        )
    )
    readmes = {
        f"/repos/ung-vien-mau/du-an-{i:02d}/readme": f"Chi tiết README {i:02d}".encode()
        for i in range(len(langs))
    }

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=16))
        if req.path == "/users/ung-vien-mau/repos?type=owner&sort=pushed&per_page=100":
            return _json_reply(repos)
        if req.path in readmes:
            return FakeResponse(body=readmes[req.path])
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    profile = result.profile

    assert profile.account == "ung-vien-mau"
    assert profile.url == "https://github.com/ung-vien-mau"
    assert profile.display_name == "Ứng viên mẫu"
    assert profile.bio == "Lập trình viên backend Python."
    assert profile.created_at == datetime(2022, 3, 15, 8, 0, 0, tzinfo=UTC)
    assert profile.public_repositories == 16
    assert profile.fetched_at == FIXED_NOW

    # 15 own repos -> top 12 own repos kept, newest pushed_at first; fork pushed out past cap 12.
    assert len(profile.projects) == MAX_PROJECTS
    assert [p.name for p in profile.projects] == [f"du-an-{i:02d}" for i in range(14, 2, -1)]
    assert all(p.url == f"https://github.com/ung-vien-mau/{p.name}" for p in profile.projects)

    # Languages count ALL 15 non-fork repos (all 3 Python repos are outside top 12!):
    # Python(3), Go(2), TypeScript(2), then 7 of 8 singletons alphabetically (Zig dropped, no fork).
    assert profile.languages == [
        "Python",
        "Go",
        "TypeScript",
        "C",
        "Java",
        "Kotlin",
        "Ruby",
        "Rust",
        "Shell",
        "Swift",
    ]

    # Exactly the first MAX_READMES non-fork projects had their README fetched.
    readme_paths = [r.path for r in server.requests if r.path.endswith("/readme")]
    assert readme_paths == [
        f"/repos/ung-vien-mau/du-an-{i:02d}/readme" for i in range(14, 14 - MAX_READMES, -1)
    ]

    # du-an-03 has no description and was outside top 6 READMEs -> omitted from texts.
    assert [t.project for t in result.texts] == [f"du-an-{i:02d}" for i in range(14, 3, -1)]
    assert result.texts[0] == ProjectText(
        project="du-an-14", text="Mô tả dự án 14\n\nChi tiết README 14"
    )
    assert result.texts[MAX_READMES] == ProjectText(project="du-an-08", text="Mô tả dự án 08")


def test_projects_order_own_before_forks_and_null_pushed_last(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    repos = [
        _repo_dict(
            "fork-moi",
            description="Mô tả của tác giả gốc.",
            fork=True,
            pushed_at="2026-12-20T00:00:00Z",
        ),
        _repo_dict("rieng-khong-ngay", fork=False, pushed_at=None),
        _repo_dict("rieng-cu", fork=False, pushed_at="2025-01-01T00:00:00Z"),
        _repo_dict("fork-khong-ngay", fork=True, pushed_at=None),
        _repo_dict("rieng-moi", fork=False, pushed_at="2026-06-01T00:00:00Z", archived=True),
        _repo_dict("fork-cu", fork=True, pushed_at="2025-05-01T00:00:00Z"),
    ]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=6))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    assert [p.name for p in result.profile.projects] == [
        "rieng-moi",
        "rieng-cu",
        "rieng-khong-ngay",
        "fork-moi",
        "fork-cu",
        "fork-khong-ngay",
    ]
    assert result.profile.projects[0].archived is True
    # Only non-fork repos had READMEs requested.
    readme_paths = [r.path for r in server.requests if r.path.endswith("/readme")]
    assert readme_paths == [
        "/repos/ung-vien-mau/rieng-moi/readme",
        "/repos/ung-vien-mau/rieng-cu/readme",
        "/repos/ung-vien-mau/rieng-khong-ngay/readme",
    ]
    # A fork keeps the original author's description, so the summary never sees it.
    assert result.texts == ()


def test_organization_account_and_empty_repositories(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/to-chuc-mau":
            return FakeResponse(
                body=_user_json(
                    "to-chuc-mau",
                    type="Organization",
                    name="Tổ chức mẫu",
                    bio=None,
                    public_repos=0,
                )
            )
        if req.path == "/users/to-chuc-mau/repos?type=owner&sort=pushed&per_page=100":
            return _json_reply([])
        if req.path.startswith("/search/issues?"):
            return _search_reply([])
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("to-chuc-mau", timeout_ms=5000, now=_now, origin=server.origin)
    assert result.profile.account == "to-chuc-mau"
    assert result.profile.display_name == "Tổ chức mẫu"
    assert result.profile.bio is None
    assert result.profile.public_repositories == 0
    assert result.profile.projects == []
    assert result.profile.contributions == GithubContributions(repositories=[], partial=False)
    assert result.profile.languages == []
    assert result.texts == ()
    assert result.contribution_texts == ()
    expected_search = "/search/issues?" + urlencode(
        {
            "q": "type:pr is:merged author:to-chuc-mau -user:to-chuc-mau",
            "sort": "updated",
            "order": "desc",
            "per_page": str(SEARCH_PER_PAGE),
        }
    )
    assert [r.path for r in server.requests] == [
        "/users/to-chuc-mau",
        "/users/to-chuc-mau/repos?type=owner&sort=pushed&per_page=100",
        expected_search,
    ]


def test_request_headers_exact_and_no_identifying_metadata_or_proxy_on_loopback(
    serve: Callable[[HandlerFn], FakeGithub], monkeypatch: pytest.MonkeyPatch
) -> None:
    # A dead proxy in the environment must be ignored for loopback origins.
    monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:1")
    monkeypatch.setenv("http_proxy", "http://127.0.0.1:1")

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-chinh", description="Mô tả")])
        if req.path.startswith("/search/issues?"):
            return _search_reply([])
        if req.path == "/repos/ung-vien-mau/kho-chinh/readme":
            return FakeResponse(body=b"README content")
        return FakeResponse(status=404)

    server = serve(route)
    fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    assert len(server.requests) == 4
    assert [urlsplit(r.path).path for r in server.requests] == [
        "/users/ung-vien-mau",
        "/users/ung-vien-mau/repos",
        "/search/issues",
        "/repos/ung-vien-mau/kho-chinh/readme",
    ]

    for idx, req in enumerate(server.requests):
        assert req.method == "GET"
        assert set(req.headers) <= ALLOWED_WIRE_HEADERS
        assert req.headers["user-agent"] == USER_AGENT
        assert req.headers["x-github-api-version"] == API_VERSION
        expected_accept = ACCEPT_RAW if idx == 3 else ACCEPT_JSON
        assert req.headers["accept"] == expected_accept
        assert "cookie" not in req.headers
        assert "authorization" not in req.headers
        for value in req.headers.values():
            assert "python" not in value.lower()
            assert "urllib" not in value.lower()


# --- Redirects ---


def test_same_origin_redirect_followed_and_cross_host_redirect_refused(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    foreign = serve(lambda _req, _stop: FakeResponse(body=_user_json("ung-vien-mau")))

    def same_origin_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-cu":
            return FakeResponse(status=301, headers={"Location": "/users/ung-vien-mau"})
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json("ung-vien-mau", public_repos=0))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([])
        return FakeResponse(status=404)

    ok_server = serve(same_origin_route)
    result = fetch_account("ung-vien-cu", timeout_ms=5000, now=_now, origin=ok_server.origin)
    assert result.profile.account == "ung-vien-mau"
    assert result.profile.url == "https://github.com/ung-vien-mau"

    # Cross-host / cross-port redirect must be refused without touching the other server.
    bad_server = serve(
        lambda _req, _stop: FakeResponse(
            status=301, headers={"Location": f"{foreign.origin}/users/ung-vien-mau"}
        )
    )
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=bad_server.origin)
    _assert_clean_error(caught, GITHUB_FAILED)
    assert foreign.requests == []

    # Production API_ORIGIN redirect validation refuses HTTP downgrade, foreign hosts and SSRF.
    api_endpoint = github_profile._endpoint(API_ORIGIN, origin=True)
    api_url = f"{API_ORIGIN}/users/ung-vien-mau"
    for bad_url in (
        "http://api.github.com/users/ung-vien-mau",
        "https://evil.example/users/ung-vien-mau",
        "https://sub.api.github.com/users/ung-vien-mau",
        "https://api.github.com:8443/users/ung-vien-mau",
        "https://[invalid/users/ung-vien-mau",
        "https://api.github.com/users/ung-vien-mau\r\nX-Injected: 1",
        "https://api.github.com/users/caf\xe9",
        "//evil.example/users/ung-vien-mau",
        "https://api.github.com\\@evil.example/users/ung-vien-mau",
        "",
        "   ",
    ):
        with pytest.raises(GithubError) as refused:
            github_profile._redirect_target(api_url, bad_url, api_endpoint)
        assert refused.value.code == GITHUB_FAILED

    # Same-origin 308 follows cleanly, and 301 closes without draining a stalled body.
    def route_301_stalled(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-cu":
            return FakeResponse(
                status=301,
                headers={"Location": "/users/ung-vien-308"},
                chunks=[b"", b"x" * 65_536],
                delay_between_chunks_s=0.7,
            )
        if req.path == "/users/ung-vien-308":
            return FakeResponse(status=308, headers={"Location": "/users/ung-vien-mau"})
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json("ung-vien-mau", public_repos=0))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([])
        return FakeResponse(status=404)

    stalled_server = serve(route_301_stalled)
    started = time.perf_counter()
    stalled_result = fetch_account(
        "ung-vien-cu", timeout_ms=500, now=_now, origin=stalled_server.origin
    )
    assert stalled_result.profile.account == "ung-vien-mau"
    assert time.perf_counter() - started < 0.45

    # Redirect cycle and empty Location stop within MAX_REDIRECTS / 1 hop.
    cycle = {
        "/users/ung-vien-mau": "/users/hop-1",
        "/users/hop-1": "/users/hop-2",
        "/users/hop-2": "/users/hop-3",
        "/users/hop-3": "/users/ung-vien-mau",
    }
    cycle_server = serve(
        lambda req, _stop: FakeResponse(
            status=302, headers={"Location": cycle.get(req.path, "/users/hop-1")}
        )
    )
    with pytest.raises(GithubError) as cycle_caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=cycle_server.origin)
    _assert_clean_error(cycle_caught, GITHUB_FAILED)
    assert len(cycle_server.requests) <= MAX_REDIRECTS + 1

    empty_loc_server = serve(lambda _req, _stop: FakeResponse(status=302, headers={"Location": ""}))
    with pytest.raises(GithubError) as empty_loc_caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=empty_loc_server.origin)
    _assert_clean_error(empty_loc_caught, GITHUB_FAILED)
    assert len(empty_loc_server.requests) == 1

    # Malformed or non-ASCII Location headers over HTTP must yield GITHUB_FAILED cleanly.
    def redirect_to(location: str) -> HandlerFn:
        def route(_req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
            return FakeResponse(status=301, headers={"Location": location})

        return route

    for bad_location in ("https://[invalid/users/ung-vien-mau", "/users/caf\xe9"):
        malformed_redirect = serve(redirect_to(bad_location))
        with pytest.raises(GithubError) as malformed_caught:
            fetch_account(
                "ung-vien-mau", timeout_ms=5000, now=_now, origin=malformed_redirect.origin
            )
        _assert_clean_error(malformed_caught, GITHUB_FAILED)

    # Redirect self-loop must fail cleanly instead of hanging.
    loop_server = serve(lambda req, _stop: FakeResponse(status=301, headers={"Location": req.path}))
    with pytest.raises(GithubError) as loop_caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=loop_server.origin)
    _assert_clean_error(loop_caught, GITHUB_FAILED)
    assert len(loop_server.requests) == 1

    # Query/fragment suffixes on origin must be rejected.
    for bad_origin in ("https://api.github.com?", "https://api.github.com#"):
        with pytest.raises(GithubError) as origin_caught:
            fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=bad_origin)
        _assert_clean_error(origin_caught, GITHUB_FAILED)


# --- Validation of account and repository names ---


def test_invalid_repo_names_skipped_and_invalid_account_rejected(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    repos = [
        _repo_dict(".."),
        _repo_dict("."),
        _repo_dict("bad/repo"),
        _repo_dict("co khoang trang"),
        _repo_dict(""),
        _repo_dict("a" * 101),
        _repo_dict("kho.hop_le-1", description="Kho hợp lệ."),
    ]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=len(repos)))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        if req.path == "/repos/ung-vien-mau/kho.hop_le-1/readme":
            return FakeResponse(body=b"Noi dung hop le.")
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    assert [p.name for p in result.profile.projects] == ["kho.hop_le-1"]
    assert result.texts == (
        ProjectText(project="kho.hop_le-1", text="Kho hợp lệ.\n\nNoi dung hop le."),
    )
    assert all(".." not in r.path for r in server.requests)

    before = len(server.requests)
    for bad_account in ("", "../admin", "-leading", "trailing-", "a--b", "a" * 40, "u/x"):
        with pytest.raises(GithubError) as caught:
            fetch_account(bad_account, timeout_ms=5000, now=_now, origin=server.origin)
        assert caught.value.code == GITHUB_FAILED
    assert len(server.requests) == before


def test_account_pattern_enforces_39_char_cap_and_matches_cv_links(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    valid_39 = "a" + "-a" * 19
    invalid_40 = valid_39 + "b"
    invalid_77 = "a" + "-a" * 38
    assert len(valid_39) == 39 and len(invalid_40) == 40 and len(invalid_77) == 77
    assert ACCOUNT_PATTERN.endswith(r"\Z")
    valid_request = GithubRequest(account=valid_39)
    assert valid_request.account == valid_39
    assert github_account(f"https://github.com/{valid_39}") == valid_39
    with pytest.raises(ValidationError):
        GithubRequest.model_validate({"account": valid_39, "extra": 1})
    with pytest.raises(ValidationError):
        valid_request.account = "other"
    with pytest.raises(ValidationError) as hidden_input:
        GithubRequest(account=invalid_77)
    assert invalid_77 not in str(hidden_input.value)

    server = serve(lambda _req, _stop: FakeResponse(body=_user_json(invalid_77, public_repos=0)))
    for bad in (invalid_40, invalid_77, "a" * 38 + "-", "a--b", "-a", "a-", "abc\n"):
        with pytest.raises(ValidationError):
            GithubRequest(account=bad)
        with pytest.raises(GithubError) as caught:
            fetch_account(bad, timeout_ms=3000, now=_now, origin=server.origin)
        assert caught.value.code == GITHUB_FAILED
        assert github_account(f"https://github.com/{bad}") is None
    assert server.requests == []

    with pytest.raises(GithubError) as upstream_caught:
        fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin=server.origin)
    _assert_clean_error(upstream_caught, GITHUB_FAILED)


# --- Error codes ---


def test_error_not_found(serve: Callable[[HandlerFn], FakeGithub]) -> None:
    server = serve(lambda _req, _stop: FakeResponse(status=404, body=b'{"message":"Not Found"}'))
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    _assert_clean_error(caught, GITHUB_NOT_FOUND)


@pytest.mark.parametrize(
    ("status", "headers", "expected"),
    [
        (403, {"X-RateLimit-Remaining": "0"}, GITHUB_LIMIT),
        (429, {}, GITHUB_LIMIT),
        (429, {"Retry-After": "60"}, GITHUB_LIMIT),
        (403, {"Retry-After": "30"}, GITHUB_LIMIT),
        (403, {"X-RateLimit-Remaining": "59"}, GITHUB_FAILED),
        (500, {}, GITHUB_FAILED),
    ],
)
def test_http_status_error_mapping(
    serve: Callable[[HandlerFn], FakeGithub],
    status: int,
    headers: dict[str, str],
    expected: str,
) -> None:
    server = serve(lambda _req, _stop: FakeResponse(status=status, headers=headers))
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    _assert_clean_error(caught, expected)


def test_secondary_rate_limit_and_bare_429_stop_readmes(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    secondary_body = json.dumps(
        {"message": "You have exceeded a secondary rate limit. Please wait."}
    ).encode("utf-8")
    secondary = serve(
        lambda _req, _stop: FakeResponse(
            status=403,
            headers={"X-RateLimit-Remaining": "50"},
            body=secondary_body,
        )
    )
    with pytest.raises(GithubError) as sec_caught:
        fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin=secondary.origin)
    _assert_clean_error(sec_caught, GITHUB_LIMIT)

    repos = [
        _repo_dict("kho-1", description="Mô tả 1", pushed_at="2026-12-02T00:00:00Z"),
        _repo_dict("kho-2", description="Mô tả 2", pushed_at="2026-12-01T00:00:00Z"),
    ]

    def readme_429(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=2))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        if req.path.startswith("/search/issues?"):
            return _search_reply([])
        if req.path == "/repos/ung-vien-mau/kho-1/readme":
            return FakeResponse(status=429)
        return FakeResponse(body=b"Khong duoc goi")

    readme_server = serve(readme_429)
    fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin=readme_server.origin)
    readme_paths = [r.path for r in readme_server.requests if r.path.endswith("/readme")]
    assert readme_paths == ["/repos/ung-vien-mau/kho-1/readme"]

    # A trickling 403 error body must respect the overall deadline instead of stalling.
    trickling_403 = serve(
        lambda _req, _stop: FakeResponse(
            status=403,
            chunks=[b" "] * 40,
            delay_between_chunks_s=0.05,
        )
    )
    with pytest.raises(GithubError) as stalled_403:
        fetch_account("ung-vien-mau", timeout_ms=300, now=_now, origin=trickling_403.origin)
    _assert_clean_error(stalled_403, GITHUB_TIMEOUT)


@pytest.mark.parametrize(
    "extreme_ts",
    ["0001-01-01T00:00:00+02:00", "9999-12-31T23:59:59-02:00"],
)
def test_extreme_offset_timestamps_fail_cleanly(
    serve: Callable[[HandlerFn], FakeGithub],
    extreme_ts: str,
) -> None:
    repos = [_repo_dict("kho-a", pushed_at=extreme_ts), _repo_dict("kho-b", pushed_at=None)]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=2))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        return FakeResponse(status=404)

    server = serve(route)
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin=server.origin)
    _assert_clean_error(caught, GITHUB_FAILED)


def test_earliest_valid_pushed_at_sorts_above_null(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    repos = [
        _repo_dict("kho-null", pushed_at=None),
        _repo_dict("kho-co-ngay", pushed_at="0001-01-01T00:00:00Z"),
    ]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=2))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin=server.origin)
    assert [project.name for project in result.profile.projects] == ["kho-co-ngay", "kho-null"]


def test_compressed_content_encoding_is_rejected(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    gz_readme = gzip.compress("Dịch vụ REST API bằng Python.".encode())

    def route_readme(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-nen", description=None)])
        if req.path == "/repos/ung-vien-mau/kho-nen/readme":
            return FakeResponse(body=gz_readme, headers={"Content-Encoding": "gzip"})
        return FakeResponse(status=404)

    readme_server = serve(route_readme)
    result = fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin=readme_server.origin)
    assert result.texts == ()

    json_server = serve(
        lambda _req, _stop: FakeResponse(
            body=gzip.compress(_user_json()), headers={"Content-Encoding": "gzip"}
        )
    )
    with pytest.raises(GithubError) as json_caught:
        fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin=json_server.origin)
    _assert_clean_error(json_caught, GITHUB_FAILED)


def test_error_timeout_on_slow_headers_and_zero_budget(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    slow = FakeResponse(body=_user_json(), delay_before_headers_s=2.0)
    server = serve(lambda _req, _stop: slow)
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=250, now=_now, origin=server.origin)
    _assert_clean_error(caught, GITHUB_TIMEOUT)

    with pytest.raises(GithubError) as zero_caught:
        fetch_account("ung-vien-mau", timeout_ms=0, now=_now, origin=server.origin)
    _assert_clean_error(zero_caught, GITHUB_TIMEOUT)


def test_error_offline_on_connection_refused() -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        closed_port = sock.getsockname()[1]

    with pytest.raises(GithubError) as caught:
        fetch_account(
            "ung-vien-mau", timeout_ms=3000, now=_now, origin=f"http://127.0.0.1:{closed_port}"
        )
    _assert_clean_error(caught, GITHUB_OFFLINE)


@pytest.mark.parametrize(
    "reason",
    [
        socket.gaierror(-2, "name not resolved"),
        ssl.SSLError("certificate failed"),
    ],
)
def test_error_offline_on_dns_and_tls(
    monkeypatch: pytest.MonkeyPatch, reason: BaseException
) -> None:
    def fail_open(
        _self: urllib.request.OpenerDirector, _req: Any, timeout: float | None = None
    ) -> Any:
        raise URLError(reason)

    monkeypatch.setattr(urllib.request.OpenerDirector, "open", fail_open)
    with pytest.raises(GithubError) as err_info:
        fetch_account("ung-vien-mau", timeout_ms=3000, now=_now, origin="http://127.0.0.1:9")
    _assert_clean_error(err_info, GITHUB_OFFLINE)


@pytest.mark.parametrize(
    "bad_body",
    [
        b"{not-valid-json",
        b"[]",
        json.dumps({"login": "ung-vien-mau", "public_repos": 0}).encode("utf-8"),
        json.dumps(
            {"login": "ung-vien-mau", "created_at": "2022-01-01T00:00:00Z", "public_repos": -1}
        ).encode("utf-8"),
        json.dumps(
            {"login": "ung-vien-mau", "created_at": "2022-01-01", "public_repos": True}
        ).encode("utf-8"),
        b'{"public_repos": ' + b"9" * 5000 + b"}",
        b"[" * 2000 + b"]" * 2000,
    ],
)
def test_error_failed_on_malformed_json(
    serve: Callable[[HandlerFn], FakeGithub], bad_body: bytes
) -> None:
    server = serve(lambda _req, _stop: FakeResponse(body=bad_body))
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    _assert_clean_error(caught, GITHUB_FAILED)


def test_oversized_content_length_digits_fail_cleanly(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    huge_header = serve(lambda _req, _stop: FakeResponse(headers={"Content-Length": "9" * 5000}))
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=huge_header.origin)
    _assert_clean_error(caught, GITHUB_FAILED)


# --- Oversized bodies and trickling responses ---


def test_oversized_json_fails_and_oversized_readme_keeps_prefix(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    # Streaming JSON over MAX_JSON_BYTES without Content-Length fails.
    huge_chunk = b" " * (64 * 1024)
    chunks_over = [b"[", *([huge_chunk] * ((MAX_JSON_BYTES // len(huge_chunk)) + 2)), b"]"]

    def huge_json_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        return FakeResponse(chunks=chunks_over)

    json_server = serve(huge_json_route)
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=json_server.origin)
    _assert_clean_error(caught, GITHUB_FAILED)

    # Content-Length header over MAX_JSON_BYTES is rejected immediately too.
    declared_over = serve(
        lambda _req, _stop: FakeResponse(headers={"Content-Length": str(MAX_JSON_BYTES + 1)})
    )
    with pytest.raises(GithubError) as declared_caught:
        fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=declared_over.origin)
    _assert_clean_error(declared_caught, GITHUB_FAILED)

    # README over MAX_README_BYTES (with 3-byte UTF-8 chars across the 256 KiB boundary) succeeds.
    prefix = "Dòng đầu tiên của dự án.\n".encode()
    filler = "Kỹ thuật phát triển hệ thống web.\n".encode()
    big_readme = prefix + filler * ((MAX_README_BYTES // len(filler)) + 20)
    assert len(big_readme) > MAX_README_BYTES

    def big_readme_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-lon")])
        if req.path == "/repos/ung-vien-mau/kho-lon/readme":
            return FakeResponse(body=big_readme)
        return FakeResponse(status=404)

    readme_server = serve(big_readme_route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=readme_server.origin)
    assert len(result.texts) == 1
    readme_text = result.texts[0].text
    assert readme_text.startswith("Dòng đầu tiên của dự án.\n")
    assert len(readme_text) <= README_CHARACTERS
    assert "\ufffd" not in readme_text


def test_trickling_json_times_out_and_trickling_readme_keeps_partial_results(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    trickle_server = serve(
        lambda _req, _stop: FakeResponse(
            chunks=[b"{"] + [b" "] * 40 + [b"}"],
            delay_between_chunks_s=0.05,
        )
    )
    with pytest.raises(GithubError) as caught:
        fetch_account("ung-vien-mau", timeout_ms=300, now=_now, origin=trickle_server.origin)
    _assert_clean_error(caught, GITHUB_TIMEOUT)

    repos = [
        _repo_dict("kho-1", description="Mô tả 1", pushed_at="2026-12-02T00:00:00Z"),
        _repo_dict("kho-2", description="Mô tả 2", pushed_at="2026-12-01T00:00:00Z"),
        _repo_dict("kho-3", description="Mô tả 3", pushed_at="2026-11-30T00:00:00Z"),
    ]

    def slow_readme_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=3))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        if req.path.startswith("/search/issues?"):
            return _search_reply([])
        if req.path == "/repos/ung-vien-mau/kho-1/readme":
            return FakeResponse(body=b"README kho 1")
        if req.path == "/repos/ung-vien-mau/kho-2/readme":
            return FakeResponse(chunks=[b"dong\n"] * 40, delay_between_chunks_s=0.05)
        return FakeResponse(body=b"README kho 3")

    readme_server = serve(slow_readme_route)
    result = fetch_account("ung-vien-mau", timeout_ms=600, now=_now, origin=readme_server.origin)
    assert [p.name for p in result.profile.projects] == ["kho-1", "kho-2", "kho-3"]
    assert result.texts == (
        ProjectText(project="kho-1", text="Mô tả 1\n\nREADME kho 1"),
        ProjectText(project="kho-2", text="Mô tả 2"),
        ProjectText(project="kho-3", text="Mô tả 3"),
    )
    assert all(r.path != "/repos/ung-vien-mau/kho-3/readme" for r in readme_server.requests)


def test_readme_404_500_skipped_and_rate_limit_stops_remaining_readmes(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    repos = [
        _repo_dict(f"kho-{i}", description=f"Mô tả {i}", pushed_at=f"2026-12-0{6 - i}T00:00:00Z")
        for i in range(1, 6)
    ]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=5))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        if req.path.startswith("/search/issues?"):
            return _search_reply([])
        if req.path == "/repos/ung-vien-mau/kho-1/readme":
            return FakeResponse(body=b"Noi dung kho 1")
        if req.path == "/repos/ung-vien-mau/kho-2/readme":
            return FakeResponse(status=404)
        if req.path == "/repos/ung-vien-mau/kho-3/readme":
            return FakeResponse(status=500)
        if req.path == "/repos/ung-vien-mau/kho-4/readme":
            return FakeResponse(status=403, headers={"X-RateLimit-Remaining": "0"})
        return FakeResponse(body=b"Khong duoc goi")

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    assert len(result.profile.projects) == 5
    assert result.texts[0] == ProjectText(project="kho-1", text="Mô tả 1\n\nNoi dung kho 1")
    assert result.texts[1] == ProjectText(project="kho-2", text="Mô tả 2")
    assert result.texts[4] == ProjectText(project="kho-5", text="Mô tả 5")
    assert [r.path for r in server.requests if r.path.endswith("/readme")] == [
        "/repos/ung-vien-mau/kho-1/readme",
        "/repos/ung-vien-mau/kho-2/readme",
        "/repos/ung-vien-mau/kho-3/readme",
        "/repos/ung-vien-mau/kho-4/readme",
    ]


# --- Sanitization and README cleaning ---


def test_text_and_readme_sanitization_strips_script_bidi_markdown_and_truncates_lines(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    nfd_name = unicodedata.normalize("NFD", "  Nguyễn\u202e Văn\x00 Mẫu  ")
    long_bio = "Kỹ năng\t\n  backend \u200b\ue000 " + ("a" * 600)
    raw_readme = (
        "# Dự án \u202eảo\u202c\n"
        "[![CI](https://img.shields.io/badge/ci-pass-green)](https://ci.example/run)\n"
        "[![Build][ci-img]][ci-link]\n"
        "![Kiến trúc](docs/arch.png)\n"
        "<!-- chú thích bí mật -->\n"
        '<script type="text/javascript">alert("xss")</script>\n'
        "<style>body { display: none; }</style>\n"
        "<p>Xây dựng bằng [FastAPI](https://fastapi.tiangolo.com) và "
        '<a href="https://postgresql.org"><b>PostgreSQL</b></a>.</p>\n'
        "```python\n"
        "secret_code = 'must_be_removed'\n"
        "```\n"
        "Xem thêm [Tài liệu][doc-ref].\n"
        "\n"
        "[ci-img]: https://img.shields.io/badge/build-ok-green\n"
        "[ci-link]: https://ci.example/build\n"
        "[doc-ref]: https://docs.example/guide\n"
    )
    # Build a second repo whose README exceeds README_CHARACTERS to test line-boundary truncation.
    line_unit = "Dòng mô tả công việc kỹ thuật dài đúng sáu mươi ký tự nhé!"
    long_readme = "\n".join(f"{i:03d}: {line_unit}" for i in range(80))

    repos = [
        _repo_dict(
            "kho-sach",
            description="  \x07Mô   tả\u2067 ngắn  ",
            language="  Python\u200f ",
            pushed_at="2026-12-03T00:00:00Z",
        ),
        _repo_dict(
            "kho-dai",
            description="   \u202e\x00\t  ",
            language="   ",
            pushed_at="2026-12-02T00:00:00Z",
        ),
        _repo_dict(
            "kho-rong",
            description=None,
            language=None,
            pushed_at="2026-12-01T00:00:00Z",
        ),
    ]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(
                body=_user_json(name=nfd_name + ("x" * 150), bio=long_bio, public_repos=3)
            )
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        if req.path == "/repos/ung-vien-mau/kho-sach/readme":
            return FakeResponse(body=raw_readme.encode("utf-8"))
        if req.path == "/repos/ung-vien-mau/kho-dai/readme":
            return FakeResponse(body=long_readme.encode("utf-8"))
        if req.path == "/repos/ung-vien-mau/kho-rong/readme":
            return FakeResponse(body=b"![img](a.png)\n```sh\necho hi\n```\n<script>x()</script>")
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    profile = result.profile

    assert profile.display_name is not None
    assert len(profile.display_name) <= DISPLAY_NAME_CHARACTERS
    assert profile.display_name == unicodedata.normalize("NFC", profile.display_name)
    assert profile.display_name.startswith("Nguyễn Văn Mẫu")
    assert "\u202e" not in profile.display_name and "\x00" not in profile.display_name

    assert profile.bio is not None
    assert len(profile.bio) <= FIELD_CHARACTERS
    assert profile.bio.startswith("Kỹ năng backend ")
    assert "\u200b" not in profile.bio and "\ue000" not in profile.bio

    p_clean, p_long, p_empty = profile.projects
    assert p_clean.description == "Mô tả ngắn"
    assert p_clean.language == "Python"
    assert p_long.description is None
    assert p_long.language is None
    assert p_empty.description is None

    # kho-rong had only image + code block + script -> empty README -> excluded from texts.
    assert [t.project for t in result.texts] == ["kho-sach", "kho-dai"]

    clean_text = result.texts[0].text
    assert clean_text == (
        "Mô tả ngắn\n\n# Dự án ảo\n\nXây dựng bằng FastAPI và PostgreSQL.\n\nXem thêm Tài liệu."
    )
    for forbidden in ("script", "alert", "display: none", "secret_code", "shields.io"):
        assert forbidden not in clean_text
    for bidi in ("\u202e", "\u202c", "\u2067", "\u200b", "\u200f"):
        assert bidi not in clean_text

    long_text = result.texts[1].text
    assert len(long_text) <= README_CHARACTERS
    # Every kept line must be a complete original line (cut at line end, never mid-line).
    kept_lines = long_text.split("\n")
    assert all(line.endswith(line_unit) for line in kept_lines)
    assert len(long_text) + 1 + len(f"{len(kept_lines):03d}: {line_unit}") > README_CHARACTERS


def test_github_text_public_helpers_handle_edge_cases_and_pathological_markdown() -> None:
    assert clean_field(None, FIELD_CHARACTERS) is None
    assert clean_field("   \u202e\x00\t  ", FIELD_CHARACTERS) is None
    assert clean_field("  A\u200b  B  ", 0) is None
    assert clean_field("  Xin   chào  ", 5) == "Xin c"

    md = (
        "[![Build](https://img.example/b.svg)](https://ci.example) Xem [Tài liệu](https://a.b/c).\n"
        "![Trạng thái](https://img.example/ok.svg)Dòng sau ảnh.\n"
        "Intro<!-- ẩn --> rõ\n<h1>Tiêu đề</h1><p>Đoạn <b>đậm</b></p>\n"
        '[ref]: https://docs.example "Tài liệu"\n'
        "Mảng `dp[i][j]`, arr[0][1].\n"
        "Cuối <!-- không đóng, ẩn hết phần sau"
    ).encode()
    assert clean_readme(md) == (
        "Xem Tài liệu.\nDòng sau ảnh.\nIntro rõ\n\nTiêu đề\n\nĐoạn đậm\n\n"
        "Mảng `dp[i][j]`, arr[0][1].\nCuối"
    )
    assert clean_readme(b"<script>evil()") is None

    # Pathological inputs that would trigger quadratic backtracking in naive regexes finish cleanly.
    for payload in (
        b"[" * 40_000,
        b"![" * 40_000,
        b"![a [b] " * 10_000,
        (b"![[x]" * 25_000) + b"](" + (b"a" * 130_000),
        b"![[]" * 3_000 + b"](<" + b"x" * 3_000,
        b"![[]" * 3_000 + b"](" + b"x" * 3_000,
        b"`` ` " * 3_000 + b"[x]" + b"a" * 3_000,
        b"[a](()" * 20_000,
        b"<script " * 20_000,
        b"<!-- " * 40_000,
        b"<a " * 80_000,
        b"</script" * 30_000,
        b"[ref]: " * 30_000,
    ):
        started = time.monotonic()
        assert len(clean_readme(payload) or "") <= README_CHARACTERS
        assert time.monotonic() - started < 2


def test_unicode_line_separators_and_post_strip_nfc() -> None:
    fenced = "Intro.\n```python\u2028secret_key = 1\u2029```\nAfter.".encode()
    cleaned_fence = clean_readme(fenced)
    assert cleaned_fence == "Intro.\n\nAfter."

    assert clean_field("Mot\x0cHai\x0bBa\x85Bon", FIELD_CHARACTERS) == "Mot Hai Ba Bon"

    decomposed = clean_readme(b"e<b></b>\xcc\x81")
    assert decomposed == unicodedata.normalize("NFC", "e\u0301") == "é"


def test_clean_readme_preserves_paragraph_boundaries_for_summary_quote_checks() -> None:
    raw = (
        "Backend chưa hoàn thành triển khai\n"
        "\n"
        "Docker và Kubernetes cho production.\n"
        "Chức năng chưa hỗ trợ:\n"
        "```bash\n"
        "echo demo\n"
        "```\n"
        "PostgreSQL và Redis cluster.\n"
        "## Chưa làm\n"
        "Hệ thống thanh toán thời gian thực.\n"
        "Phạm vi tạm hoãn\n"
        "---\n"
        "Dịch vụ xử lý hàng đợi Kafka.\n"
        "<center>Phạm vi loại trừ</center><section>Triển khai dịch vụ gRPC.</section>\n"
    ).encode()
    cleaned = clean_readme(raw)
    assert cleaned == (
        "Backend chưa hoàn thành triển khai\n\n"
        "Docker và Kubernetes cho production.\n"
        "Chức năng chưa hỗ trợ:\n\n"
        "PostgreSQL và Redis cluster.\n\n"
        "## Chưa làm\n\n"
        "Hệ thống thanh toán thời gian thực.\n"
        "Phạm vi tạm hoãn\n\n"
        "Dịch vụ xử lý hàng đợi Kafka.\n\n"
        "Phạm vi loại trừ\n\n"
        "Triển khai dịch vụ gRPC."
    )

    sources = [SummarySource(project="kho-1", text=cleaned)]
    cross_quotes = [
        "triển khai Docker và Kubernetes cho production.",
        "Chức năng chưa hỗ trợ: PostgreSQL và Redis cluster.",
        "Chưa làm Hệ thống thanh toán thời gian thực.",
        "Phạm vi tạm hoãn Dịch vụ xử lý hàng đợi Kafka.",
        "Phạm vi loại trừ Triển khai dịch vụ gRPC.",
    ]
    payload = json.dumps(
        {
            "items": [
                {
                    "project": "kho-1",
                    "quote": quote,
                    "text_vi": "Dự án có phần ghi chú kỹ thuật viết bằng Python và Docker.",
                }
                for quote in cross_quotes
            ]
        },
        ensure_ascii=False,
    )
    dropped = parse_summary(payload, sources)
    assert dropped.items == []
    assert dropped.dropped == len(cross_quotes)

    valid_payload = json.dumps(
        {
            "items": [
                {
                    "project": "kho-1",
                    "quote": "Docker và Kubernetes cho production.",
                    "text_vi": "Tài liệu đề cập tới Docker và Kubernetes cho môi trường chạy.",
                }
            ]
        },
        ensure_ascii=False,
    )
    kept = parse_summary(valid_payload, sources)
    assert len(kept.items) == 1
    assert kept.items[0].quote == "Docker và Kubernetes cho production."

    # Double-newline separators are counted accurately against max_characters.
    assert clean_readme(b"alpha\n\nbeta", max_characters=10) == "alpha"
    assert clean_readme(b"alpha\n\nbeta", max_characters=11) == "alpha\n\nbeta"


def test_truncated_content_length_readme_is_rejected_while_oversized_readme_truncates(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    full_readme = "Dịch vụ quản lý hồ sơ tiếng Việt rất rõ ràng.".encode()
    # Cut mid-character inside "tiếng" so an unrejected early EOF would leak U+FFFD.
    cut_at = full_readme.index("tiếng".encode()) + 3
    truncated_readme = full_readme[:cut_at]
    oversized_readme = b"x" * (MAX_README_BYTES + 200)
    good_readme = "Xây dựng API bằng FastAPI và PostgreSQL.".encode()

    repos = [
        _repo_dict("kho-cut", description=None, pushed_at="2026-12-03T00:00:00Z"),
        _repo_dict("kho-lon", description=None, pushed_at="2026-12-02T00:00:00Z"),
        _repo_dict("kho-tot", description=None, pushed_at="2026-12-01T00:00:00Z"),
    ]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=3))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply(repos)
        if req.path == "/repos/ung-vien-mau/kho-cut/readme":
            return FakeResponse(
                body=truncated_readme,
                headers={"Content-Length": str(len(full_readme))},
            )
        if req.path == "/repos/ung-vien-mau/kho-lon/readme":
            return FakeResponse(body=oversized_readme)
        if req.path == "/repos/ung-vien-mau/kho-tot/readme":
            return FakeResponse(body=good_readme)
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)

    assert [project.name for project in result.profile.projects] == [
        "kho-cut",
        "kho-lon",
        "kho-tot",
    ]
    assert [item.project for item in result.texts] == ["kho-lon", "kho-tot"]
    assert all("\ufffd" not in item.text for item in result.texts)
    assert result.texts[1].text == "Xây dựng API bằng FastAPI và PostgreSQL."


def test_clean_text_strips_default_ignorable_invisible_chars_keeping_vietnamese_nfd() -> None:
    expected = "Ứng viên lập trình tiếng Việt: ợ, ử, ệ, ắ, ộ"
    nfd = unicodedata.normalize("NFD", expected)
    invisible = (
        "\u034f\u2065\ufe0e\ufe0f\ufff0\u180b\U000e0000\U000e0100\U000e01f0\u115f\u1160\u17b4"
        "\u3164\uffa0"
    )
    obfuscated = f"{nfd[:6]}{invisible}{nfd[6:]}"

    assert clean_field(obfuscated, FIELD_CHARACTERS) == expected
    assert clean_readme(obfuscated.encode("utf-8")) == expected


# --- Contributions (merged PRs in other repositories) ---


def test_contributions_grouped_sorted_capped_and_split_from_summary_texts(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    dup_title = unicodedata.normalize("NFD", "  sửa\u202e   lỗi kết nối  ")
    items = [
        _pr_item("Org-A/Kho-Chinh", "Thêm chỉ mục PostgreSQL", merged_at="2026-11-01T10:00:00Z"),
        _pr_item("org-a/kho-chinh", "Sửa lỗi kết nối", merged_at="2026-12-04T10:00:00Z"),
        _pr_item("org-a/kho-chinh", "   \u202e\t  ", merged_at="2026-12-05T17:00:00+07:00"),
        _pr_item("Org-A/Kho-Chinh", dup_title, merged_at="2026-12-03T10:00:00Z"),
        _pr_item("Org-A/Kho-Chinh", "Tối ưu truy vấn", merged_at="2026-12-02T10:00:00Z"),
        _pr_item("org-a/kho-chinh", "Tiêu đề thứ tư bị cắt", merged_at="2026-10-01T10:00:00Z"),
        _pr_item("org-b/repo-moi", "Chuẩn hóa cấu hình", merged_at=None),
        _pr_item("org-b/repo-moi", "Thêm bộ nhớ đệm", merged_at="2026-12-01T00:00:00Z"),
        _pr_item("Org-C/Beta", "Sửa test beta", merged_at="2026-10-15T00:00:00Z"),
        _pr_item("Org-C/Beta", "Cập nhật API beta", merged_at="2026-11-01T00:00:00Z"),
        _pr_item("org-c/alpha", "Sửa test alpha", merged_at="2026-10-15T00:00:00Z"),
        _pr_item("org-c/alpha", "Cập nhật API alpha", merged_at="2026-11-01T00:00:00Z"),
        _pr_item("org-d/khong-tieu-de", None, merged_at="2026-10-01T00:00:00Z"),
        _pr_item("org-d/khong-tieu-de", "   ", merged_at="2026-09-01T00:00:00Z"),
        _pr_item("org-e/som-nhat", "Sửa sớm nhất", merged_at="0001-01-01T00:00:00Z"),
        _pr_item("org-g/khong-ngay-b", "Bản vá B", merged_at=None),
        _pr_item("org-f/khong-ngay-a", "Bản vá A", pull_request=None),
        _pr_item("org-h/bi-cat-1", "Bản vá H", merged_at=None),
        _pr_item("org-i/bi-cat-2", "Bản vá I", merged_at=None),
    ]

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-rieng", description="Mô tả riêng")])
        if req.path.startswith("/search/issues?"):
            return _search_reply(items)
        if req.path == "/repos/ung-vien-mau/kho-rieng/readme":
            return FakeResponse(body=b"README rieng")
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)

    search_reqs = [r for r in server.requests if r.path.startswith("/search/issues?")]
    assert len(search_reqs) == 1
    assert parse_qs(urlsplit(search_reqs[0].path).query) == {
        "q": ["type:pr is:merged author:ung-vien-mau -user:ung-vien-mau"],
        "sort": ["updated"],
        "order": ["desc"],
        "per_page": [str(SEARCH_PER_PAGE)],
    }

    contribs = result.profile.contributions
    assert contribs is not None
    assert contribs.partial is False
    assert len(contribs.repositories) == MAX_CONTRIBUTIONS
    assert [r.repository for r in contribs.repositories] == [
        "Org-A/Kho-Chinh",
        "org-b/repo-moi",
        "org-c/alpha",
        "Org-C/Beta",
        "org-d/khong-tieu-de",
        "org-e/som-nhat",
        "org-f/khong-ngay-a",
        "org-g/khong-ngay-b",
    ]
    pulls_q = urlencode({"q": "is:pr is:merged author:ung-vien-mau"})
    assert contribs.repositories[0] == GithubContribution(
        repository="Org-A/Kho-Chinh",
        url=f"https://github.com/Org-A/Kho-Chinh/pulls?{pulls_q}",
        merged_pull_requests=6,
        titles=["Sửa lỗi kết nối", "Tối ưu truy vấn", "Thêm chỉ mục PostgreSQL"],
        last_merged_at=datetime(2026, 12, 5, 10, 0, 0, tzinfo=UTC),
    )
    assert len(contribs.repositories[0].titles) == MAX_CONTRIBUTION_TITLES
    assert contribs.repositories[1].last_merged_at == datetime(2026, 12, 1, 0, 0, 0, tzinfo=UTC)
    assert contribs.repositories[1].titles == ["Thêm bộ nhớ đệm", "Chuẩn hóa cấu hình"]
    assert contribs.repositories[4].merged_pull_requests == 2
    assert contribs.repositories[4].titles == []
    assert contribs.repositories[5].last_merged_at == datetime(1, 1, 1, 0, 0, 0, tzinfo=UTC)
    assert contribs.repositories[6].last_merged_at is None
    assert contribs.repositories[7].last_merged_at is None
    assert all(
        r.url == f"https://github.com/{r.repository}/pulls?{pulls_q}" for r in contribs.repositories
    )

    # Own project texts stay isolated for gh-v1; contribution texts live in their own field.
    assert result.texts == (ProjectText(project="kho-rieng", text="Mô tả riêng\n\nREADME rieng"),)
    assert [item.project for item in result.contribution_texts] == [
        "Org-A/Kho-Chinh",
        "org-b/repo-moi",
        "org-c/alpha",
        "Org-C/Beta",
        "org-e/som-nhat",
        "org-f/khong-ngay-a",
        "org-g/khong-ngay-b",
    ]
    assert result.contribution_texts[0] == ProjectText(
        project="Org-A/Kho-Chinh",
        text="Sửa lỗi kết nối\n\nTối ưu truy vấn\n\nThêm chỉ mục PostgreSQL",
    )


def test_contributions_filter_spoofed_urls_own_repos_and_sanitize_titles(
    serve: Callable[[HandlerFn], FakeGithub],
) -> None:
    bad_urls: list[object] = [
        "https://api.github.com/repos/org/..",
        "https://api.github.com/repos/org/.",
        "https://api.github.com/repos/../org/repo",
        "https://api.github.com/repos/org/../repo",
        "https://api.github.com/repos/org/repo/extra",
        "https://api.github.com/repos/org/repo/",
        "https://api.github.com//repos/org/repo",
        "https://api.github.com/repos/org",
        "https://evil.example/repos/org/repo",
        "http://api.github.com/repos/org/repo",
        "https://api.github.com:443/repos/org/repo",
        "https://api.github.com:8443/repos/org/repo",
        "https://api.github.com:/repos/org/repo",
        "https://user@api.github.com/repos/org/repo",
        "https://api.github.com\\@evil.example/repos/org/repo",
        "https://\u0430pi.github.com/repos/org/repo",
        " https://api.github.com/repos/org/repo ",
        "https://api.github.com/repos/org/repo?x=1",
        "https://api.github.com/repos/org/repo#frag",
        "https://api.github.com/users/org/repo",
        "https://api.github.com/repos/a--b/repo",
        "https://api.github.com/repos/org/bad repo",
        "https://api.github.com/repos/org/%2e%2e",
        "https://api.github.com/repos/org/repo\n",
        "https://api.github.com/repos/org/repo\x00",
        "",
        123,
    ]
    items: list[dict[str, Any]] = [
        _pr_item("unused", "Tiêu đề giả", repository_url=bad_url) for bad_url in bad_urls
    ]
    items.append(
        {"repository_url": None, "title": "Thiếu URL", "pull_request": {"merged_at": None}}
    )
    items.extend(
        [
            _pr_item("ung-vien-mau/kho-rieng", "Kho tự tạo viết thường"),
            _pr_item("UNG-VIEN-MAU/kho-khac", "Kho tự tạo viết hoa"),
            _pr_item("Ung-Vien-Mau/kho-trung", "Kho tự tạo khớp hoa thường"),
            _pr_item(
                "org-hop-le/kho.ok_1",
                unicodedata.normalize("NFD", "  Sửa\u202e lỗi\x00 xác thực\u2067  "),
                merged_at="2026-12-02T00:00:00Z",
            ),
            _pr_item(
                "org-hop-le/kho.ok_1",
                "Cập nhật " + ("a" * 250),
                merged_at="2026-12-01T00:00:00Z",
            ),
        ]
    )

    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-cu":
            return FakeResponse(status=301, headers={"Location": "/users/Ung-Vien-Mau"})
        if req.path == "/users/Ung-Vien-Mau":
            return FakeResponse(body=_user_json("Ung-Vien-Mau", public_repos=0))
        if req.path.startswith("/users/Ung-Vien-Mau/repos"):
            return _json_reply([])
        if req.path.startswith("/search/issues?"):
            return _search_reply(items)
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-cu", timeout_ms=5000, now=_now, origin=server.origin)
    search_reqs = [r for r in server.requests if r.path.startswith("/search/issues?")]
    assert parse_qs(urlsplit(search_reqs[0].path).query)["q"] == [
        "type:pr is:merged author:Ung-Vien-Mau -user:Ung-Vien-Mau"
    ]

    contribs = result.profile.contributions
    assert contribs is not None
    assert contribs.partial is False
    assert len(contribs.repositories) == 1
    only = contribs.repositories[0]
    assert only.repository == "org-hop-le/kho.ok_1"
    pulls_q = urlencode({"q": "is:pr is:merged author:Ung-Vien-Mau"})
    assert only.url == f"https://github.com/org-hop-le/kho.ok_1/pulls?{pulls_q}"
    assert only.merged_pull_requests == 2
    assert only.titles[0] == "Sửa lỗi xác thực"
    assert len(only.titles[1]) == TITLE_CHARACTERS
    assert only.titles[1].startswith("Cập nhật a")
    for forbidden in ("\u202e", "\x00", "\u2067"):
        assert forbidden not in only.titles[0]


@pytest.mark.parametrize(
    ("items", "total_count", "incomplete_results", "expected_partial", "expected_repos"),
    [
        ([], 0, False, False, 0),
        ([_pr_item("org-a/repo-1")], 1, True, True, 1),
        ([_pr_item("org-a/repo-1")], 101, False, True, 1),
        ([], 2, False, True, 0),
    ],
)
def test_contributions_empty_and_partial_states(
    serve: Callable[[HandlerFn], FakeGithub],
    items: list[dict[str, Any]],
    total_count: int,
    incomplete_results: bool,
    expected_partial: bool,
    expected_repos: int,
) -> None:
    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=0))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([])
        if req.path.startswith("/search/issues?"):
            return _search_reply(
                items, total_count=total_count, incomplete_results=incomplete_results
            )
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    contribs = result.profile.contributions
    assert contribs is not None
    assert contribs.partial is expected_partial
    assert len(contribs.repositories) == expected_repos
    if expected_repos == 0:
        assert contribs.repositories == []
        assert result.contribution_texts == ()


@pytest.mark.parametrize(
    "search_response",
    [
        FakeResponse(status=422, body=b'{"message":"Validation Failed"}'),
        FakeResponse(status=403, headers={"X-RateLimit-Remaining": "0"}),
        FakeResponse(status=429, headers={"Retry-After": "60"}),
        FakeResponse(status=500),
        FakeResponse(headers={"Content-Length": str(MAX_SEARCH_BYTES + 1)}),
        FakeResponse(body=b"{not-valid-json"),
        FakeResponse(body=b"[]"),
        _json_reply({"incomplete_results": False, "items": []}),
        _json_reply({"total_count": -1, "incomplete_results": False, "items": []}),
        _json_reply({"total_count": True, "incomplete_results": False, "items": []}),
        _json_reply({"total_count": 0, "incomplete_results": "false", "items": []}),
        _json_reply({"total_count": 0, "incomplete_results": False, "items": {}}),
        _json_reply({"total_count": 1, "incomplete_results": False, "items": ["bad"]}),
        _search_reply([_pr_item("org-a/repo-1", pull_request="bad")]),
        _search_reply([_pr_item("org-a/repo-1", merged_at="2026-11-10")]),
        _search_reply([_pr_item("org-a/repo-1", merged_at="not-a-timestamp")]),
        _search_reply([_pr_item("org-a/repo-1", merged_at="0001-01-01T00:00:00+02:00")]),
        _search_reply([_pr_item("org-a/repo-1", merged_at="9999-12-31T23:59:59-02:00")]),
        _search_reply([{**_pr_item("org-a/repo-1"), "title": 123}]),
        FakeResponse(
            body=gzip.compress(b'{"total_count":0,"incomplete_results":false,"items":[]}'),
            headers={"Content-Encoding": "gzip"},
        ),
        FakeResponse(body=b'{"total_count":0', headers={"Content-Length": "64"}),
        FakeResponse(status=301, headers={"Location": "https://evil.example/search/issues"}),
    ],
)
def test_contributions_errors_return_none_without_breaking_profile_or_readmes(
    serve: Callable[[HandlerFn], FakeGithub],
    search_response: FakeResponse,
) -> None:
    def route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-chinh", description="Mô tả")])
        if req.path.startswith("/search/issues?"):
            return search_response
        if req.path == "/repos/ung-vien-mau/kho-chinh/readme":
            return FakeResponse(body="README vẫn đọc được.".encode())
        return FakeResponse(status=404)

    server = serve(route)
    result = fetch_account("ung-vien-mau", timeout_ms=5000, now=_now, origin=server.origin)
    assert any(r.path.startswith("/search/issues?") for r in server.requests)
    assert result.profile.contributions is None
    assert result.contribution_texts == ()
    assert [p.name for p in result.profile.projects] == ["kho-chinh"]
    assert result.texts == (ProjectText(project="kho-chinh", text="Mô tả\n\nREADME vẫn đọc được."),)


def test_contributions_large_body_limit_and_timeout_isolation(
    serve: Callable[[HandlerFn], FakeGithub],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A search payload between MAX_JSON_BYTES (2 MiB) and MAX_SEARCH_BYTES (8 MiB) succeeds.
    large_item = _pr_item(
        "org-lon/du-an",
        "Hỗ trợ tệp lớn",
        body="x" * (MAX_JSON_BYTES + 128 * 1024),
    )
    large_reply = _search_reply([large_item])
    assert MAX_JSON_BYTES < len(large_reply.body) < MAX_SEARCH_BYTES

    def large_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=0))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([])
        if req.path.startswith("/search/issues?"):
            return large_reply
        return FakeResponse(status=404)

    large_server = serve(large_route)
    large_result = fetch_account(
        "ung-vien-mau", timeout_ms=5000, now=_now, origin=large_server.origin
    )
    assert large_result.profile.contributions is not None
    assert [r.repository for r in large_result.profile.contributions.repositories] == [
        "org-lon/du-an"
    ]

    # Streaming search response over MAX_SEARCH_BYTES fails cleanly; profile and README survive.
    chunk = b" " * (256 * 1024)
    over_chunks = [
        b'{"total_count":0,"incomplete_results":false,"items":[',
        *([chunk] * ((MAX_SEARCH_BYTES // len(chunk)) + 2)),
        b"]}",
    ]

    def over_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-chinh", description="Mô tả")])
        if req.path.startswith("/search/issues?"):
            return FakeResponse(chunks=over_chunks)
        if req.path == "/repos/ung-vien-mau/kho-chinh/readme":
            return FakeResponse(body=b"README van doc duoc")
        return FakeResponse(status=404)

    over_server = serve(over_route)
    over_result = fetch_account(
        "ung-vien-mau", timeout_ms=5000, now=_now, origin=over_server.origin
    )
    assert over_result.profile.contributions is None
    assert over_result.contribution_texts == ()
    assert over_result.texts == (
        ProjectText(project="kho-chinh", text="Mô tả\n\nREADME van doc duoc"),
    )

    # Cross-origin redirect on /search/issues never contacts the foreign server.
    foreign = serve(lambda _req, _stop: _search_reply([_pr_item("org-a/repo-1")]))

    def redirect_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=0))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([])
        if req.path.startswith("/search/issues?"):
            return FakeResponse(status=301, headers={"Location": f"{foreign.origin}/search/issues"})
        return FakeResponse(status=404)

    redirect_server = serve(redirect_route)
    redirect_result = fetch_account(
        "ung-vien-mau", timeout_ms=5000, now=_now, origin=redirect_server.origin
    )
    assert redirect_result.profile.contributions is None
    assert foreign.requests == []

    # Trickling search exhausts the monotonic deadline in _read_chunks, so READMEs are skipped.
    def trickle_search_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-chinh", description="Mô tả")])
        if req.path.startswith("/search/issues?"):
            return FakeResponse(chunks=[b"{"] + [b" "] * 80, delay_between_chunks_s=0.02)
        return FakeResponse(body=b"Khong duoc goi")

    trickle_server = serve(trickle_search_route)
    trickled = fetch_account("ung-vien-mau", timeout_ms=500, now=_now, origin=trickle_server.origin)
    assert trickled.profile.contributions is None
    assert trickled.contribution_texts == ()
    assert trickled.texts == (ProjectText(project="kho-chinh", text="Mô tả"),)
    assert all(not r.path.endswith("/readme") for r in trickle_server.requests)

    # Slow search headers time out cleanly without relying on millisecond socket-timer precision.
    def slow_headers_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-chinh", description="Mô tả")])
        if req.path.startswith("/search/issues?"):
            return FakeResponse(body=b"{}", delay_before_headers_s=2.0)
        return FakeResponse(body=b"Khong duoc goi", delay_before_headers_s=2.0)

    slow_server = serve(slow_headers_route)
    timed_out = fetch_account("ung-vien-mau", timeout_ms=500, now=_now, origin=slow_server.origin)
    assert timed_out.profile.contributions is None
    assert timed_out.contribution_texts == ()
    assert timed_out.texts == (ProjectText(project="kho-chinh", text="Mô tả"),)

    # Per-request search timeout still reads READMEs while overall deadline budget remains.
    def per_request_route(req: RecordedRequest, _stop: threading.Event) -> FakeResponse:
        if req.path == "/users/ung-vien-mau":
            return FakeResponse(body=_user_json(public_repos=1))
        if req.path.startswith("/users/ung-vien-mau/repos"):
            return _json_reply([_repo_dict("kho-chinh", description="Mô tả")])
        if req.path.startswith("/search/issues?"):
            return FakeResponse(body=b"{}", delay_before_headers_s=2.0)
        if req.path == "/repos/ung-vien-mau/kho-chinh/readme":
            return FakeResponse(body=b"README van doc duoc")
        return FakeResponse(status=404)

    monkeypatch.setattr(github_profile, "REQUEST_TIMEOUT_S", 0.4)
    per_request_server = serve(per_request_route)
    per_request = fetch_account(
        "ung-vien-mau", timeout_ms=5000, now=_now, origin=per_request_server.origin
    )
    assert per_request.profile.contributions is None
    assert per_request.contribution_texts == ()
    assert per_request.texts == (
        ProjectText(project="kho-chinh", text="Mô tả\n\nREADME van doc duoc"),
    )
