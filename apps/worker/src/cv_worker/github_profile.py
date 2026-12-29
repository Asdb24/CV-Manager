"""Fetch a candidate's public GitHub profile, repositories and READMEs over HTTPS."""

from __future__ import annotations

import codecs
import errno
import http.client
import json
import re
import time
import unicodedata
import urllib.request
from collections import Counter
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit

from cv_foundation.github_contracts import ACCOUNT_PATTERN, GithubProfile, GithubProject

API_ORIGIN, API_HOST, WEB_ORIGIN = "https://api.github.com", "api.github.com", "https://github.com"
USER_AGENT, API_VERSION, REQUEST_TIMEOUT_S = "cv-manager", "2022-11-28", 10.0
ACCEPT_JSON, ACCEPT_RAW = "application/vnd.github+json", "application/vnd.github.raw+json"
MAX_JSON_BYTES, MAX_README_BYTES, READ_CHUNK_BYTES = 2 * 1024 * 1024, 256 * 1024, 16 * 1024
MAX_REDIRECTS, MAX_PROJECTS, MAX_READMES, MAX_LANGUAGES, REPOS_PER_PAGE = 5, 12, 6, 10, 100
DISPLAY_NAME_CHARACTERS, FIELD_CHARACTERS, README_CHARACTERS = 100, 500, 3000
GITHUB_NOT_FOUND, GITHUB_LIMIT = "GITHUB_NOT_FOUND", "GITHUB_LIMIT"
GITHUB_TIMEOUT, GITHUB_OFFLINE = "GITHUB_TIMEOUT", "GITHUB_OFFLINE"
GITHUB_FAILED = "GITHUB_FAILED"
GITHUB_CODES = frozenset(
    {GITHUB_NOT_FOUND, GITHUB_LIMIT, GITHUB_TIMEOUT, GITHUB_OFFLINE, GITHUB_FAILED}
)

_LOOPBACK, _PORTS = frozenset({"127.0.0.1", "::1", "localhost"}), {"http": 80, "https": 443}
_TIMEOUT_OS, _HTML_PASSES = frozenset({errno.ETIMEDOUT, 10060}), 4
_MIN_DT = datetime(1, 1, 2, tzinfo=UTC)
_ACCOUNT_RE, _REPO_RE = re.compile(ACCOUNT_PATTERN), re.compile(r"^[A-Za-z0-9._-]{1,100}$")
_BAD_REPOS, _DROP_CATS = frozenset({".", ".."}), frozenset({"Cc", "Cf", "Cs", "Co"})
_SPACE_RE, _HSPACE_RE = re.compile(r"\s+"), re.compile(r"[^\S\n]+")
_FENCE_RE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$")
_DROP_HTML_RE = re.compile(r"(?is)<!--(?:.*?-->|.*$)|<(script|style)\b[^>]*>(?:.*?</\1\s*>|.*$)")
_BLOCK_RE = re.compile(
    r"(?i)</?(?:article|blockquote|br|details|div|footer|h[1-6]|header|hr|li|ol|p|pre"
    r"|section|summary|table|tbody|td|th|thead|tr|ul)\b[^<>]*>"
)
_TAG_RE = re.compile(r"(?i)</?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*|/(?!/)[^<>]*)?>|<!DOCTYPE\b[^<>]*>")
_MD_URL = r"(?:<[^<>\n]*>|[^()\n]*(?:\([^()\n]*\)[^()\n]*)*)"
_MD_IMG_RE = re.compile(r"!\[(?:[^\[\]\n]|\[[^\]\n]*\])*\](?:\(" + _MD_URL + r"\)|\[[^\]\n]*\])")
_MD_LINK_RE = re.compile(r"\[([^\]\n]*)\](?:\(" + _MD_URL + r"\)|\[[^\]\n]*\])")
_MD_REF_RE = re.compile(
    r"(?m)^[ \t]{0,3}\[[^\]\n]+\]:[ \t]+(?:<[^<>\n]+>|https?://\S+|\S+\.\S+)"
    r"(?:[ \t]+(?:\x22[^\x22\n]*\x22|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$"
)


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


def _endpoint(url: str, *, origin: bool = False) -> tuple[str, str, int]:
    parsed = urlsplit(url)
    try:
        port = parsed.port
    except ValueError:
        raise GithubError(GITHUB_FAILED) from None
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in _PORTS or not host or "@" in parsed.netloc or port == 0:
        raise GithubError(GITHUB_FAILED)
    ep = (parsed.scheme, host, port or _PORTS[parsed.scheme])
    if origin and (
        url != url.strip() or parsed.path not in {"", "/"} or parsed.query or parsed.fragment
    ):
        raise GithubError(GITHUB_FAILED)
    if origin and host not in _LOOPBACK and ep != ("https", API_HOST, 443):
        raise GithubError(GITHUB_FAILED)
    return ep


class _GithubRedirects(urllib.request.HTTPRedirectHandler):
    max_redirections = MAX_REDIRECTS

    def __init__(self, endpoint: tuple[str, str, int], deadline: float) -> None:
        self._endpoint, self._deadline = endpoint, deadline

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        if time.monotonic() >= self._deadline:
            raise GithubError(GITHUB_TIMEOUT)
        if _endpoint(newurl) != self._endpoint:
            raise GithubError(GITHUB_FAILED)
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None:
            new.remove_header("Authorization")
            new.remove_header("Cookie")
        return new


class _Client:
    def __init__(self, origin: str, deadline: float) -> None:
        endpoint = _endpoint(origin, origin=True)
        self.base, self.deadline = origin.rstrip("/"), deadline
        handlers: list[urllib.request.BaseHandler] = [_GithubRedirects(endpoint, deadline)]
        if endpoint[1] in _LOOPBACK:
            handlers.append(urllib.request.ProxyHandler({}))  # loopback bypasses Windows proxy
        self._opener = urllib.request.build_opener(*handlers)
        self._opener.addheaders = []

    def _remaining(self) -> float:
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise GithubError(GITHUB_TIMEOUT)
        return min(left, REQUEST_TIMEOUT_S)

    def get(self, url: str, *, raw: bool = False, not_found: bool = False) -> tuple[bytes, bool]:
        accept, limit = (ACCEPT_RAW, MAX_README_BYTES) if raw else (ACCEPT_JSON, MAX_JSON_BYTES)
        headers = {"User-Agent": USER_AGENT, "X-GitHub-Api-Version": API_VERSION, "Accept": accept}
        request = urllib.request.Request(url, headers=headers, method="GET")  # noqa: S310
        try:
            with self._opener.open(request, timeout=self._remaining()) as resp:  # noqa: S310
                if resp.status != 200:
                    raise GithubError(GITHUB_FAILED)
                size = (resp.headers.get("content-length") or "").strip()
                if not raw and size.isascii() and size.isdigit() and int(size) > limit:
                    raise GithubError(GITHUB_FAILED)
                read: Callable[[int], bytes] = getattr(resp, "read1", resp.read)
                sock = getattr(getattr(getattr(resp, "fp", None), "raw", None), "_sock", None)
                chunks, total = list[bytes](), 0
                while (need := limit - total if raw else limit + 1 - total) > 0:
                    left = self._remaining()
                    if sock is not None and not resp.isclosed():
                        with suppress(OSError):
                            sock.settimeout(left)
                    if not (chunk := read(min(READ_CHUNK_BYTES, need))):
                        break
                    total += len(chunk)
                    if not raw and total > limit:
                        raise GithubError(GITHUB_FAILED)
                    chunks.append(chunk)
                if time.monotonic() > self.deadline:
                    raise GithubError(GITHUB_TIMEOUT)
                return b"".join(chunks), raw and total >= limit
        except GithubError:
            raise
        except HTTPError as error:
            status, hdrs = error.code, error.headers
            error.close()
            if status == 404 and not_found:
                raise GithubError(GITHUB_NOT_FOUND) from None
            rem = (hdrs.get("x-ratelimit-remaining") or "").strip() if hdrs is not None else ""
            retry = (hdrs.get("retry-after") or "").strip() if hdrs is not None else ""
            if status in {403, 429} and (rem == "0" or retry):
                raise GithubError(GITHUB_LIMIT) from None
            raise GithubError(GITHUB_FAILED) from None
        except http.client.HTTPException:
            raise GithubError(GITHUB_FAILED) from None
        except OSError as error:
            r = error.reason if isinstance(error, URLError) else error
            winerr = getattr(r, "winerror", None)
            timed = isinstance(r, TimeoutError) or (
                isinstance(r, OSError) and (r.errno in _TIMEOUT_OS or winerr in _TIMEOUT_OS)
            )
            raise GithubError(GITHUB_TIMEOUT if timed else GITHUB_OFFLINE) from None

    def json(self, url: str, *, not_found: bool = False) -> Any:
        data, _ = self.get(url, not_found=not_found)
        try:
            return json.loads(data.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise GithubError(GITHUB_FAILED) from None


def _strip_unsafe(text: str) -> str:
    unix = text.replace("\r\n", "\n").replace("\r", "\n")
    kept = "".join(c for c in unix if c in "\n\t" or unicodedata.category(c) not in _DROP_CATS)
    return unicodedata.normalize("NFC", kept)


def _clean_field(value: object, max_chars: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise GithubError(GITHUB_FAILED)
    return _SPACE_RE.sub(" ", _strip_unsafe(value)).strip()[:max_chars].rstrip() or None


def _clean_readme(raw: bytes, *, truncated: bool) -> str | None:
    decoded = codecs.getincrementaldecoder("utf-8")("replace").decode(raw, final=not truncated)
    src, fence = list[str](), ""
    for line in _strip_unsafe(decoded).split("\n"):
        m = _FENCE_RE.match(line)
        if not fence and m and not (m.group(1)[0] == "`" and "`" in m.group(2)):
            fence = m.group(1)
        elif not fence:
            src.append(line)
        elif m and not m.group(2).strip() and m.group(1).startswith(fence):
            fence = ""
    text = "\n".join(src)
    for _ in range(_HTML_PASSES):
        cleaned = _TAG_RE.sub("", _BLOCK_RE.sub("\n", _DROP_HTML_RE.sub("", text)))
        if cleaned == text:
            break
        text = cleaned
    text = _MD_REF_RE.sub("", _MD_LINK_RE.sub(r"\1", _MD_IMG_RE.sub("", text)))
    kept, length = list[str](), 0
    for raw_line in text.split("\n"):
        if not (line := _HSPACE_RE.sub(" ", raw_line).strip()):
            continue
        added = len(line) + bool(kept)
        if length + added > README_CHARACTERS:
            if not kept and (cut := line[:README_CHARACTERS].rstrip()):
                kept.append(cut)
            break
        kept.append(line)
        length += added
    return "\n".join(kept) or None


def _timestamp(value: object) -> datetime:
    try:
        parsed = datetime.fromisoformat(value) if isinstance(value, str) else None
    except ValueError:
        parsed = None
    if parsed is None or parsed.tzinfo is None:
        raise GithubError(GITHUB_FAILED)
    return parsed


def _uint(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise GithubError(GITHUB_FAILED)
    return value


def _parse_projects(raw_repos: Any, quoted: str) -> tuple[list[GithubProject], list[str]]:
    if not isinstance(raw_repos, list):
        raise GithubError(GITHUB_FAILED)
    projects, seen, lang_counts = list[GithubProject](), set[str](), Counter[str]()
    for item in raw_repos:
        if not isinstance(item, dict):
            raise GithubError(GITHUB_FAILED)
        name = item.get("name")
        if not isinstance(name, str) or name in _BAD_REPOS or _REPO_RE.fullmatch(name) is None:
            continue
        if (key := name.casefold()) in seen:
            continue
        seen.add(key)
        fork, archived = item.get("fork", False), item.get("archived", False)
        if not isinstance(fork, bool) or not isinstance(archived, bool):
            raise GithubError(GITHUB_FAILED)
        language = _clean_field(item.get("language"), DISPLAY_NAME_CHARACTERS)
        if not fork and language is not None:
            lang_counts[language] += 1
        project = GithubProject(
            name=name,
            url=f"{WEB_ORIGIN}/{quoted}/{quote(name, safe='')}",
            description=_clean_field(item.get("description"), FIELD_CHARACTERS),
            language=language,
            stars=_uint(item.get("stargazers_count", 0)),
            fork=fork,
            archived=archived,
            pushed_at=_timestamp(v) if (v := item.get("pushed_at")) is not None else None,
        )
        projects.append(project)
    projects.sort(key=lambda p: p.pushed_at or _MIN_DT, reverse=True)
    projects.sort(key=lambda p: p.fork)
    ordered = sorted(lang_counts.items(), key=lambda x: (-x[1], x[0]))
    return projects[:MAX_PROJECTS], [lang for lang, _ in ordered[:MAX_LANGUAGES]]


def fetch_account(
    account: str,
    *,
    timeout_ms: int,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    origin: str = API_ORIGIN,
) -> FetchedAccount:
    """Fetch a public GitHub account, its recent repositories and top non-fork READMEs."""
    if not isinstance(account, str) or _ACCOUNT_RE.fullmatch(account) is None:
        raise GithubError(GITHUB_FAILED)
    if isinstance(timeout_ms, bool) or timeout_ms <= 0:
        raise GithubError(GITHUB_TIMEOUT)
    api = _Client(origin, time.monotonic() + timeout_ms / 1000)
    user = api.json(f"{api.base}/users/{quote(account, safe='')}", not_found=True)
    login = user.get("login") if isinstance(user, dict) else None
    if not isinstance(login, str) or not _ACCOUNT_RE.fullmatch(login):
        raise GithubError(GITHUB_FAILED)
    created_at, public_repos = _timestamp(user.get("created_at")), _uint(user.get("public_repos"))
    display_name = _clean_field(user.get("name"), DISPLAY_NAME_CHARACTERS)
    bio = _clean_field(user.get("bio"), FIELD_CHARACTERS)
    quoted = quote(login, safe="")
    repos_url = f"{api.base}/users/{quoted}/repos?type=owner&sort=pushed&per_page={REPOS_PER_PAGE}"
    projects, languages = _parse_projects(api.json(repos_url), quoted)
    readmes: dict[str, str] = {}
    for project in [item for item in projects if not item.fork][:MAX_READMES]:
        url = f"{api.base}/repos/{quoted}/{quote(project.name, safe='')}/readme"
        try:
            data, trunc = api.get(url, raw=True)
        except GithubError as error:
            if error.code in {GITHUB_TIMEOUT, GITHUB_LIMIT}:
                break
            continue
        if (cleaned := _clean_readme(data, truncated=trunc)) is not None:
            readmes[project.name] = cleaned
    texts = tuple(
        ProjectText(project=project.name, text="\n\n".join(parts))
        for project in projects
        if (parts := [p for p in (project.description, readmes.get(project.name)) if p])
    )
    profile = GithubProfile(
        account=login,
        url=f"{WEB_ORIGIN}/{quoted}",
        display_name=display_name,
        bio=bio,
        created_at=created_at,
        public_repositories=public_repos,
        projects=projects,
        languages=languages,
        fetched_at=now(),
    )
    return FetchedAccount(profile=profile, texts=texts)
