"""Fetch a candidate's public GitHub profile, repositories and READMEs over HTTPS."""

from __future__ import annotations

import errno
import http.client
import json
import re
import time
import urllib.request
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, NamedTuple
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urljoin, urlsplit

from cv_foundation.github_contracts import ACCOUNT_PATTERN, GithubProfile, GithubProject

from cv_worker import github_text
from cv_worker.github_text import clean_field, clean_readme

API_ORIGIN = "https://api.github.com"
API_HOST = "api.github.com"
WEB_ORIGIN = "https://github.com"
USER_AGENT = "cv-manager"
API_VERSION = "2022-11-28"
REQUEST_TIMEOUT_S = 10.0
ACCEPT_JSON = "application/vnd.github+json"
ACCEPT_RAW = "application/vnd.github.raw+json"

MAX_JSON_BYTES = 2 * 1024 * 1024
MAX_README_BYTES = 256 * 1024
READ_CHUNK_BYTES = 16 * 1024
MAX_REDIRECTS = 5
MAX_PROJECTS = 12
MAX_READMES = 6
MAX_LANGUAGES = 10
REPOS_PER_PAGE = 100

DISPLAY_NAME_CHARACTERS = 100
FIELD_CHARACTERS = 500
README_CHARACTERS = github_text.README_CHARACTERS

GITHUB_NOT_FOUND = "GITHUB_NOT_FOUND"
GITHUB_LIMIT = "GITHUB_LIMIT"
GITHUB_TIMEOUT = "GITHUB_TIMEOUT"
GITHUB_OFFLINE = "GITHUB_OFFLINE"
GITHUB_FAILED = "GITHUB_FAILED"
GITHUB_CODES = frozenset(
    {
        GITHUB_NOT_FOUND,
        GITHUB_LIMIT,
        GITHUB_TIMEOUT,
        GITHUB_OFFLINE,
        GITHUB_FAILED,
    }
)

_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost"})
_DEFAULT_PORTS = {"http": 80, "https": 443}
_WINDOWS_TIMEOUT_ERROR = 10060
_TIMEOUT_ERRNOS = frozenset({errno.ETIMEDOUT, _WINDOWS_TIMEOUT_ERROR})
_RATE_LIMIT_STATUSES = frozenset({403, 429})
_MIN_PUSHED_AT = datetime(1, 1, 2, tzinfo=UTC)
_ACCOUNT_RE = re.compile(ACCOUNT_PATTERN)
_REPOSITORY_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
_FORBIDDEN_REPO_NAMES = frozenset({".", ".."})


class GithubError(RuntimeError):
    """Stable failure code from reading GitHub; never carries an account name, URL or body."""

    def __init__(self, code: str) -> None:
        if code not in GITHUB_CODES:
            raise ValueError("GITHUB_CODE_INVALID")
        self.code = code
        super().__init__(code)


@dataclass(frozen=True)
class ProjectText:
    project: str
    text: str


@dataclass(frozen=True)
class FetchedAccount:
    profile: GithubProfile
    texts: tuple[ProjectText, ...]


class _Endpoint(NamedTuple):
    scheme: str
    host: str
    port: int


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _has_control_char(value: str) -> bool:
    return any(ord(char) < 32 or ord(char) == 127 for char in value)


def _endpoint(url: str, *, origin: bool = False) -> _Endpoint:
    if not isinstance(url, str) or not url.isascii() or _has_control_char(url):
        raise GithubError(GITHUB_FAILED)
    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError:
        raise GithubError(GITHUB_FAILED) from None
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in _DEFAULT_PORTS or not host or "@" in parsed.netloc or port == 0:
        raise GithubError(GITHUB_FAILED)
    endpoint = _Endpoint(
        scheme=parsed.scheme,
        host=host,
        port=port or _DEFAULT_PORTS[parsed.scheme],
    )
    if origin and (
        url != url.strip()
        or "?" in url
        or "#" in url
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise GithubError(GITHUB_FAILED)
    if (
        origin
        and host not in _LOOPBACK_HOSTS
        and endpoint != _Endpoint("https", API_HOST, _DEFAULT_PORTS["https"])
    ):
        raise GithubError(GITHUB_FAILED)
    return endpoint


class _GithubRequest(urllib.request.Request):
    """GET request carrying redirect hop history without dynamic attribute mutation."""

    def __init__(
        self,
        url: str,
        *,
        headers: dict[str, str],
        origin_req_host: str | None = None,
        unverifiable: bool = False,
        redirect_hops: int = 0,
        redirect_seen: frozenset[str] = frozenset(),
    ) -> None:
        super().__init__(
            url,
            headers=headers,
            origin_req_host=origin_req_host,
            unverifiable=unverifiable,
            method="GET",
        )
        self.redirect_hops = redirect_hops
        self.redirect_seen = redirect_seen or frozenset({self.full_url})


class _GithubRedirects(urllib.request.HTTPRedirectHandler):
    """Follow redirects only within the same scheme, host and port, without credentials."""

    max_redirections = MAX_REDIRECTS

    def __init__(self, endpoint: _Endpoint, deadline: float) -> None:
        self._endpoint = endpoint
        self._deadline = deadline

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> _GithubRequest | None:
        if time.monotonic() >= self._deadline:
            raise GithubError(GITHUB_TIMEOUT) from None
        if _endpoint(newurl) != self._endpoint:
            raise GithubError(GITHUB_FAILED) from None
        base = super().redirect_request(req, fp, code, msg, headers, newurl)
        if base is None:
            return None
        base.remove_header("Authorization")
        base.remove_header("Cookie")
        hops = req.redirect_hops + 1 if isinstance(req, _GithubRequest) else 1
        seen = (
            req.redirect_seen | {base.full_url}
            if isinstance(req, _GithubRequest)
            else frozenset({req.full_url, base.full_url})
        )
        return _GithubRequest(
            base.full_url,
            headers=dict(base.headers),
            origin_req_host=base.origin_req_host,
            unverifiable=base.unverifiable,
            redirect_hops=hops,
            redirect_seen=seen,
        )

    def http_error_302(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
    ) -> Any:
        try:
            if headers is None:
                raise GithubError(GITHUB_FAILED) from None
            location = headers.get("location")
            if (
                not isinstance(location, str)
                or not location
                or not location.isascii()
                or _has_control_char(location)
            ):
                raise GithubError(GITHUB_FAILED) from None
            try:
                resolved_url = urljoin(req.full_url, location).replace(" ", "%20")
            except ValueError:
                raise GithubError(GITHUB_FAILED) from None
            hops = req.redirect_hops if isinstance(req, _GithubRequest) else 0
            seen = (
                req.redirect_seen if isinstance(req, _GithubRequest) else frozenset({req.full_url})
            )
            if hops >= self.max_redirections or resolved_url in seen:
                raise GithubError(GITHUB_FAILED) from None
            redirected = self.redirect_request(req, fp, code, msg, headers, resolved_url)
            if redirected is None:
                raise GithubError(GITHUB_FAILED) from None
            remaining = self._deadline - time.monotonic()
            if remaining <= 0:
                raise GithubError(GITHUB_TIMEOUT) from None
        finally:
            if fp is not None:
                fp.close()
        return self.parent.open(  # noqa: S310
            redirected,
            timeout=min(remaining, REQUEST_TIMEOUT_S),
        )

    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


def _http_error_code(error: HTTPError, *, allow_not_found: bool) -> str:
    try:
        status = error.code
        headers = error.headers
    finally:
        error.close()
    if status == 404 and allow_not_found:
        return GITHUB_NOT_FOUND
    remaining = (headers.get("x-ratelimit-remaining") or "").strip() if headers is not None else ""
    retry_after = (headers.get("retry-after") or "").strip() if headers is not None else ""
    if status in _RATE_LIMIT_STATUSES and (remaining == "0" or bool(retry_after)):
        return GITHUB_LIMIT
    return GITHUB_FAILED


def _transport_error_code(error: OSError) -> str:
    cause: object = error.reason if isinstance(error, URLError) else error
    if isinstance(cause, TimeoutError):
        return GITHUB_TIMEOUT
    if isinstance(cause, OSError):
        winerror = getattr(cause, "winerror", None)
        if cause.errno in _TIMEOUT_ERRNOS or winerror in _TIMEOUT_ERRNOS:
            return GITHUB_TIMEOUT
    return GITHUB_OFFLINE


def _map_error_code(
    error: HTTPError | http.client.HTTPException | OSError,
    *,
    allow_not_found: bool,
) -> str:
    if isinstance(error, HTTPError):
        return _http_error_code(error, allow_not_found=allow_not_found)
    if isinstance(error, http.client.HTTPException):
        return GITHUB_FAILED
    return _transport_error_code(error)


class _Client:
    """Minimal HTTPS GET client enforcing a shared deadline, byte caps and redirect isolation."""

    def __init__(self, origin: str, deadline: float) -> None:
        endpoint = _endpoint(origin, origin=True)
        self.base = origin.rstrip("/")
        self.deadline = deadline
        handlers: list[urllib.request.BaseHandler] = [_GithubRedirects(endpoint, deadline)]
        if endpoint.host in _LOOPBACK_HOSTS:
            # Loopback test servers bypass any Windows system proxy.
            handlers.append(urllib.request.ProxyHandler({}))
        self._opener = urllib.request.build_opener(*handlers)
        self._opener.addheaders = []

    def _remaining_seconds(self) -> float:
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise GithubError(GITHUB_TIMEOUT)
        return remaining

    def _open_request(self, url: str, *, accept: str) -> Any:
        timeout_seconds = min(self._remaining_seconds(), REQUEST_TIMEOUT_S)
        headers = {
            "User-Agent": USER_AGENT,
            "X-GitHub-Api-Version": API_VERSION,
            "Accept": accept,
        }
        request = _GithubRequest(url, headers=headers)
        return self._opener.open(request, timeout=timeout_seconds)  # noqa: S310

    def _read_bounded(
        self,
        response: Any,
        *,
        limit: int,
        allow_truncate: bool,
    ) -> tuple[bytes, bool]:
        if response.status != 200:
            raise GithubError(GITHUB_FAILED)
        declared_size = (response.headers.get("content-length") or "").strip()
        if not allow_truncate and declared_size.isascii() and declared_size.isdigit():
            digits = declared_size.lstrip("0") or "0"
            if len(digits) > len(str(limit)) or int(digits) > limit:
                raise GithubError(GITHUB_FAILED)

        read_chunk: Callable[[int], bytes] = getattr(response, "read1", response.read)
        max_bytes = limit if allow_truncate else limit + 1
        chunks: list[bytes] = []
        total_bytes = 0
        while total_bytes < max_bytes:
            self._remaining_seconds()
            chunk = read_chunk(min(READ_CHUNK_BYTES, max_bytes - total_bytes))
            if not chunk:
                break
            total_bytes += len(chunk)
            if not allow_truncate and total_bytes > limit:
                raise GithubError(GITHUB_FAILED)
            chunks.append(chunk)
        if time.monotonic() > self.deadline:
            raise GithubError(GITHUB_TIMEOUT)
        return b"".join(chunks), allow_truncate and total_bytes >= limit

    def get(
        self,
        url: str,
        *,
        raw: bool = False,
        not_found: bool = False,
    ) -> tuple[bytes, bool]:
        """Fetch a response body within its byte limit and the shared deadline.

        Each request opens with `min(remaining, REQUEST_TIMEOUT_S)` as its socket timeout and
        checks the deadline between read chunks. Because the socket timeout is not tightened
        mid-stream, a stalled read may overshoot the deadline by at most one read timeout.
        """
        if raw:
            accept = ACCEPT_RAW
            limit = MAX_README_BYTES
        else:
            accept = ACCEPT_JSON
            limit = MAX_JSON_BYTES
        try:
            with self._open_request(url, accept=accept) as response:
                return self._read_bounded(response, limit=limit, allow_truncate=raw)
        except GithubError:
            raise
        except (HTTPError, http.client.HTTPException, OSError) as error:
            raise GithubError(_map_error_code(error, allow_not_found=not_found)) from None

    def json(self, url: str, *, not_found: bool = False) -> Any:
        data, _ = self.get(url, not_found=not_found)
        try:
            return json.loads(data.decode("utf-8"))
        except (UnicodeDecodeError, ValueError, RecursionError):
            raise GithubError(GITHUB_FAILED) from None


def _optional_field(value: object, max_characters: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise GithubError(GITHUB_FAILED)
    return clean_field(value, max_characters)


def _parse_timestamp(value: object) -> datetime:
    if not isinstance(value, str):
        raise GithubError(GITHUB_FAILED)
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        raise GithubError(GITHUB_FAILED) from None
    if parsed.tzinfo is None:
        raise GithubError(GITHUB_FAILED)
    return parsed


def _parse_non_negative_int(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise GithubError(GITHUB_FAILED)
    return value


def _parse_projects(raw_repos: Any, quoted_login: str) -> tuple[list[GithubProject], list[str]]:
    if not isinstance(raw_repos, list):
        raise GithubError(GITHUB_FAILED)
    projects: list[GithubProject] = []
    seen_names: set[str] = set()
    language_counts: Counter[str] = Counter()
    for item in raw_repos:
        if not isinstance(item, dict):
            raise GithubError(GITHUB_FAILED)
        name = item.get("name")
        if (
            not isinstance(name, str)
            or name in _FORBIDDEN_REPO_NAMES
            or _REPOSITORY_RE.fullmatch(name) is None
        ):
            continue
        name_key = name.casefold()
        if name_key in seen_names:
            continue
        seen_names.add(name_key)
        fork = item.get("fork", False)
        archived = item.get("archived", False)
        if not isinstance(fork, bool) or not isinstance(archived, bool):
            raise GithubError(GITHUB_FAILED)
        language = _optional_field(item.get("language"), DISPLAY_NAME_CHARACTERS)
        if not fork and language is not None:
            language_counts[language] += 1
        raw_pushed_at = item.get("pushed_at")
        pushed_at = _parse_timestamp(raw_pushed_at) if raw_pushed_at is not None else None
        projects.append(
            GithubProject(
                name=name,
                url=f"{WEB_ORIGIN}/{quoted_login}/{quote(name, safe='')}",
                description=_optional_field(item.get("description"), FIELD_CHARACTERS),
                language=language,
                stars=_parse_non_negative_int(item.get("stargazers_count", 0)),
                fork=fork,
                archived=archived,
                pushed_at=pushed_at,
            )
        )
    projects.sort(
        key=lambda project: (project.pushed_at is not None, project.pushed_at or _MIN_PUSHED_AT),
        reverse=True,
    )
    projects.sort(key=lambda project: project.fork)
    ordered_languages = sorted(language_counts.items(), key=lambda entry: (-entry[1], entry[0]))
    top_languages = [language for language, _ in ordered_languages[:MAX_LANGUAGES]]
    return projects[:MAX_PROJECTS], top_languages


def _fetch_readmes(
    client: _Client,
    quoted_login: str,
    projects: list[GithubProject],
) -> dict[str, str]:
    readmes: dict[str, str] = {}
    own_projects = [project for project in projects if not project.fork]
    for project in own_projects[:MAX_READMES]:
        url = f"{client.base}/repos/{quoted_login}/{quote(project.name, safe='')}/readme"
        try:
            data, truncated = client.get(url, raw=True)
        except GithubError as error:
            if error.code in {GITHUB_TIMEOUT, GITHUB_LIMIT}:
                break
            continue
        cleaned = clean_readme(data, truncated=truncated)
        if cleaned is not None:
            readmes[project.name] = cleaned
    return readmes


def _project_texts(
    projects: list[GithubProject],
    readmes: dict[str, str],
) -> tuple[ProjectText, ...]:
    texts: list[ProjectText] = []
    for project in projects:
        parts = [part for part in (project.description, readmes.get(project.name)) if part]
        if parts:
            texts.append(ProjectText(project=project.name, text="\n\n".join(parts)))
    return tuple(texts)


def fetch_account(
    account: str,
    *,
    timeout_ms: int,
    now: Callable[[], datetime] = _utc_now,
    origin: str = API_ORIGIN,
) -> FetchedAccount:
    """Fetch a public GitHub account, its recent repositories and top non-fork READMEs.

    `timeout_ms` sets the overall deadline across all requests. Each request opens with a socket
    timeout of `min(remaining, REQUEST_TIMEOUT_S)` and checks the deadline between read chunks;
    because the socket timeout is not tightened mid-stream, a stalled response may overshoot the
    deadline by at most one read timeout.
    """
    if not isinstance(account, str) or _ACCOUNT_RE.fullmatch(account) is None:
        raise GithubError(GITHUB_FAILED)
    if isinstance(timeout_ms, bool) or not isinstance(timeout_ms, int) or timeout_ms <= 0:
        raise GithubError(GITHUB_TIMEOUT)
    try:
        timeout_seconds = timeout_ms / 1000
    except OverflowError:
        raise GithubError(GITHUB_FAILED) from None
    client = _Client(origin, time.monotonic() + timeout_seconds)
    user = client.json(f"{client.base}/users/{quote(account, safe='')}", not_found=True)
    login = user.get("login") if isinstance(user, dict) else None
    if not isinstance(login, str) or _ACCOUNT_RE.fullmatch(login) is None:
        raise GithubError(GITHUB_FAILED)
    created_at = _parse_timestamp(user.get("created_at"))
    public_repos = _parse_non_negative_int(user.get("public_repos"))
    display_name = _optional_field(user.get("name"), DISPLAY_NAME_CHARACTERS)
    bio = _optional_field(user.get("bio"), FIELD_CHARACTERS)

    quoted_login = quote(login, safe="")
    repos_url = (
        f"{client.base}/users/{quoted_login}/repos?type=owner&sort=pushed&per_page={REPOS_PER_PAGE}"
    )
    projects, languages = _parse_projects(client.json(repos_url), quoted_login)
    readmes = _fetch_readmes(client, quoted_login, projects)
    profile = GithubProfile(
        account=login,
        url=f"{WEB_ORIGIN}/{quoted_login}",
        display_name=display_name,
        bio=bio,
        created_at=created_at,
        public_repositories=public_repos,
        projects=projects,
        languages=languages,
        fetched_at=now(),
    )
    return FetchedAccount(profile=profile, texts=_project_texts(projects, readmes))
