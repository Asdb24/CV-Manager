"""Rule-based web link extraction from an admitted PDF. Never stored or sent to AI."""

from __future__ import annotations

import ipaddress
import re
import sys
import unicodedata
from collections.abc import Sequence
from typing import Literal
from urllib.parse import quote, urlsplit, urlunsplit

from cv_api import pdf_validation
from pydantic import ValidationError

from cv_worker import pdf_text
from cv_worker.pdf_extract import MAX_RESULT_BYTES, ExtractionError, run_child
from cv_worker.pdf_normalization import Contract
from cv_worker.pdf_text import MAX_SOURCE_PAGES, Page

LinkKind = Literal["github", "linkedin", "web"]
MAX_LINKS = 50
BARE_HOSTS = frozenset(
    {
        "github.com",
        "gitlab.com",
        "linkedin.com",
        "bitbucket.org",
        "behance.net",
    }
)
BARE_SUFFIXES = frozenset(
    {
        ".github.io",
        ".vercel.app",
        ".netlify.app",
    }
)
GITHUB_PAGES = frozenset(
    {
        "about",
        "advisories",
        "apps",
        "codespaces",
        "collections",
        "contact",
        "copilot",
        "customer-stories",
        "discussions",
        "education",
        "enterprise",
        "events",
        "explore",
        "features",
        "gist",
        "issues",
        "join",
        "login",
        "marketplace",
        "new",
        "notifications",
        "orgs",
        "pricing",
        "pulls",
        "search",
        "security",
        "settings",
        "signup",
        "site",
        "sponsors",
        "team",
        "topics",
        "trending",
        "users",
    }
)

_FORBIDDEN_URL_CHARS = frozenset(r"\"<>^`{}|")
_INVISIBLE_CHARS = "\u00ad\u200b\u200c\u200d\u2060\ufeff"
_STRIP_INVISIBLE = str.maketrans("", "", _INVISIBLE_CHARS)
_URL_DELIMITERS = "“”‘’«»‹›「」『』【】（）•·‣▪◦–—"
_PREFIX_STOP = frozenset("|" + _URL_DELIMITERS)
_DIRECT_BLOCKED_SCHEME = re.compile(
    r"(?<!\w)(?:https?|javascript|vbscript|data|mailto|tel|file|ftp):\Z",
    re.IGNORECASE,
)
_CONTAINER_BLOCKED_SCHEME = re.compile(
    r"(?<!\w)(?:javascript:|vbscript:|data:|file://|ftp://)",
    re.IGNORECASE,
)
_TRAILING_PUNCTUATION = ".,;:!?#)]}'…"
_HEX_DIGITS = frozenset("0123456789abcdef")
_FAKE_DOTS = frozenset("\u3002\uff61")
_FORBIDDEN_ESCAPES = re.compile(r"%0[0ad]", re.IGNORECASE)
_PERCENT_HEX = re.compile(r"%[0-9a-fA-F]{2}")
_KIND_ORDER: dict[LinkKind, int] = {"github": 0, "linkedin": 1, "web": 2}
_DNS_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\Z")
_GITHUB_ACCOUNT = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\Z")
_URL_CHAR = r'[^\s\\"<>^`{}|' + _URL_DELIMITERS + r"]"
_URL_TAIL = _URL_CHAR + "*"
_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
_BARE_HOSTS_ALT = "|".join(re.escape(host) for host in sorted(BARE_HOSTS))
_BARE_SUFFIXES_ALT = "|".join(re.escape(suffix.lstrip(".")) for suffix in sorted(BARE_SUFFIXES))
_HOST_TRAIL = r"(?![\w@\u2024\u3002\uff0e\uff61-]|\.\.?\w|:[A-Za-z0-9/@?#:_-])"
_BARE_HOST_END = r"(?::[0-9]{1,5})?/" + _URL_CHAR + r"+"
_BARE_SUFFIX_END = r"(?:(?::[0-9]{1,5})?(?:[/?#]" + _URL_TAIL + r")?)" + _HOST_TRAIL
_TEXT_LINK = re.compile(
    r"(?<![\w@\\=?#&])https?://"
    + _URL_CHAR
    + r"+|(?<![\w@./\\=?#&-])(?:"
    + r"www\."
    + _URL_CHAR
    + r"+|"
    + r"(?:"
    + _LABEL
    + r"\.)*(?:"
    + _BARE_HOSTS_ALT
    + r")"
    + _BARE_HOST_END
    + r"|(?:"
    + _LABEL
    + r"\.)+(?:"
    + _BARE_SUFFIXES_ALT
    + r")"
    + _BARE_SUFFIX_END
    + r")",
    re.IGNORECASE,
)


class CvLink(Contract):
    kind: LinkKind
    url: str
    page: int
    account: str | None


class CvLinks(Contract):
    links: list[CvLink]
    omitted: int
    unread_pages: int = 0


def _is_ipv4_part(label: str) -> bool:
    if not label:
        return False
    if label.isascii() and label.isdigit():
        return True
    return label.startswith("0x") and all(ch in _HEX_DIGITS for ch in label[2:])


def _is_ip_host(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    return _is_ipv4_part(host.lower().rsplit(".", 1)[-1])


def _encode_part(value: str) -> str:
    # Normalize to NFC, uppercase existing %xx escapes, and percent-encode only non-ASCII
    # characters so existing escapes are never double-encoded.
    normalized = unicodedata.normalize("NFC", value)
    upper_hex = _PERCENT_HEX.sub(lambda match: match.group(0).upper(), normalized)
    if upper_hex.isascii():
        return upper_hex
    return "".join(quote(char, safe="") if ord(char) >= 128 else char for char in upper_hex)


def _prepare_text(text: str) -> str:
    cleaned = text.translate(_STRIP_INVISIBLE)
    if cleaned.isascii():
        return cleaned
    return "".join(" " if unicodedata.category(char) == "Co" else char for char in cleaned)


def _with_default_scheme(raw: str) -> str | None:
    if raw.startswith(("/", ":")):
        return None
    head = re.split(r"[/?#]", raw, maxsplit=1)[0]
    if ":" in head:
        prefix = head.split(":", 1)[0]
        if "." not in prefix:
            if prefix.lower() not in {"http", "https"} or not raw[len(prefix) :].startswith("://"):
                return None
            return raw
    return f"https://{raw}"


def normalized_url(address: str) -> str | None:
    """Normalize a candidate link to an ASCII `http://` or `https://` URL, or return `None`."""
    cleaned = address.translate(_STRIP_INVISIBLE)
    if any(unicodedata.category(char).startswith("C") for char in cleaned):
        return None
    raw = cleaned.strip()
    if not raw or len(raw) > pdf_validation.MAX_LINK_CHARACTERS:
        return None
    if any(char.isspace() or char in _FORBIDDEN_URL_CHARS for char in raw):
        return None
    if _FORBIDDEN_ESCAPES.search(raw) is not None:
        return None
    candidate = _with_default_scheme(raw)
    if candidate is None:
        return None
    try:
        parsed = urlsplit(candidate)
    except ValueError:
        return None
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"}:
        return None
    if (
        parsed.username is not None
        or parsed.password is not None
        or "@" in parsed.netloc
        or "[" in parsed.netloc
        or "]" in parsed.netloc
    ):
        return None
    try:
        port = parsed.port
    except ValueError:
        return None
    if ":" in parsed.netloc and port is None:
        return None
    if port is not None and not 1 <= port <= 65535:
        return None
    raw_host = parsed.hostname
    if not raw_host or raw_host.startswith(".") or raw_host.endswith("."):
        return None
    if not raw_host.isascii() and any(
        ch != "." and (ch in _FAKE_DOTS or "." in unicodedata.normalize("NFKC", ch))
        for ch in raw_host
    ):
        return None
    try:
        host = raw_host.encode("idna").decode("ascii").lower()
    except UnicodeError:
        return None
    if len(host) > 253 or "." not in host:
        return None
    if host == "localhost" or host.endswith(".localhost") or _is_ip_host(host):
        return None
    labels = host.split(".")
    if any(_DNS_LABEL.fullmatch(label) is None for label in labels):
        return None
    default_port = (scheme == "http" and port == 80) or (scheme == "https" and port == 443)
    netloc = host if port is None or default_port else f"{host}:{port}"
    result = urlunsplit(
        (
            scheme,
            netloc,
            _encode_part(parsed.path),
            _encode_part(parsed.query),
            _encode_part(parsed.fragment),
        )
    )
    return result if len(result) <= pdf_validation.MAX_LINK_CHARACTERS else None


def _kind(host: str, port: int | None = None) -> LinkKind:
    if port is not None:
        return "web"
    if host in {"github.com", "www.github.com"}:
        return "github"
    if host == "linkedin.com" or host.endswith(".linkedin.com"):
        return "linkedin"
    return "web"


def _account_from_path(path: str) -> str | None:
    segment = path.removeprefix("/").split("/", 1)[0]
    if not segment or _GITHUB_ACCOUNT.fullmatch(segment) is None:
        return None
    if segment.lower() in GITHUB_PAGES:
        return None
    return segment


def github_account(url: str) -> str | None:
    """Return the GitHub account name from a GitHub URL, or `None` for non-account pages."""
    clean = normalized_url(url)
    if clean is None:
        return None
    parsed = urlsplit(clean)
    if _kind(parsed.hostname or "", parsed.port) != "github":
        return None
    return _account_from_path(parsed.path)


def _strip_trailing(candidate: str) -> str:
    open_parens = candidate.count("(")
    close_parens = candidate.count(")")
    open_brackets = candidate.count("[")
    close_brackets = candidate.count("]")
    end = len(candidate)
    while end > 0 and candidate[end - 1] in _TRAILING_PUNCTUATION:
        last = candidate[end - 1]
        if last == ")":
            if open_parens >= close_parens:
                break
            close_parens -= 1
        elif last == "]":
            if open_brackets >= close_brackets:
                break
            close_brackets -= 1
        end -= 1
    return candidate[:end]


def _dedup_key(url: str, kind: LinkKind) -> tuple[str, str, str, str]:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").removeprefix("www.")
    port = f":{parsed.port}" if parsed.port is not None else ""
    path = parsed.path.rstrip("/")
    if kind == "github":
        path = path.lower()
    return (host + port, path, parsed.query, parsed.fragment)


def _prefix_form(url: str) -> str:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").removeprefix("www.")
    port = f":{parsed.port}" if parsed.port is not None else ""
    query = f"?{parsed.query}" if parsed.query else ""
    fragment = f"#{parsed.fragment}" if parsed.fragment else ""
    return f"{host}{port}{parsed.path}{query}{fragment}".lower()


def _next_line_token(text: str, start: int) -> tuple[str, int] | None:
    pos = start
    length = len(text)
    while pos < length and text[pos] != "\n" and text[pos].isspace():
        pos += 1
    if pos >= length or text[pos] != "\n":
        return None
    next_start = pos + 1
    while next_start < length and text[next_start] != "\n" and text[next_start].isspace():
        next_start += 1
    if next_start >= length or text[next_start] == "\n":
        return None
    limit = min(length, next_start + pdf_validation.MAX_LINK_CHARACTERS)
    token_end = next_start
    while (
        token_end < limit
        and not text[token_end].isspace()
        and text[token_end] not in _FORBIDDEN_URL_CHARS
        and text[token_end] not in _URL_DELIMITERS
    ):
        token_end += 1
    if token_end == next_start:
        return None
    return text[next_start:token_end], token_end


def _is_truncated_prefix(
    text: str,
    end: int,
    trailing: str,
    url: str,
    page_exact: set[str],
) -> bool:
    prefix = _prefix_form(url)
    base = prefix.rstrip("/")
    acc = prefix + (_encode_part(trailing).lower() if trailing else "")
    cursor = end
    for _ in range(2):
        step = _next_line_token(text, cursor)
        if step is None:
            return False
        raw_token, cursor = step
        if any(unicodedata.category(ch).startswith("C") for ch in raw_token):
            return False
        raw_encoded = _encode_part(raw_token).lower()
        candidate = (acc + raw_encoded).rstrip("/")
        if candidate != base and candidate in page_exact:
            return True
        clean_token = _strip_trailing(raw_token)
        if clean_token and clean_token != raw_token:
            trimmed = (acc + _encode_part(clean_token).lower()).rstrip("/")
            if trimmed != base and trimmed in page_exact:
                return True
        acc += raw_encoded
        if len(acc) > pdf_validation.MAX_LINK_CHARACTERS:
            return False
    return False


def find_links(pages: list[Page], targets: Sequence[tuple[int, str]]) -> CvLinks:
    """Combine PDF annotation targets and text links, normalize, deduplicate and sort them."""
    candidates: list[tuple[int, int, int, str]] = []
    annot_sets: dict[int, set[str]] = {}
    for index, (page, address) in enumerate(targets):
        if page < 1:
            continue
        url = normalized_url(address)
        if url is None:
            continue
        candidates.append((page, 0, index, url))
        annot_sets.setdefault(page, set()).add(_prefix_form(url).rstrip("/"))

    unread_pages = 0
    for page_item in pages:
        page_number = page_item["page"]
        if page_number < 1:
            continue
        if page_item["state"] != "extracted":
            if page_item["reason"] != "PAGE_LIMIT":
                unread_pages += 1
            continue
        text = _prepare_text(page_item["text"])
        page_annots = annot_sets.get(page_number)
        scan_pos = 0
        chunk_start = 0
        checked_until = 0
        chunk_blocked = False
        for index, match in enumerate(_TEXT_LINK.finditer(text)):
            start = match.start()
            while scan_pos < start:
                ch = text[scan_pos]
                if ch.isspace() or ch in _PREFIX_STOP:
                    chunk_start = scan_pos + 1
                    checked_until = chunk_start
                    chunk_blocked = False
                scan_pos += 1
            if not chunk_blocked and start > checked_until:
                probe_from = max(chunk_start, checked_until - 12)
                if _CONTAINER_BLOCKED_SCHEME.search(text, probe_from, start) is not None:
                    chunk_blocked = True
                checked_until = start
            if chunk_blocked or (
                start > chunk_start
                and text[start - 1] == ":"
                and _DIRECT_BLOCKED_SCHEME.search(text, max(chunk_start, start - 16), start)
                is not None
            ):
                continue
            scan_pos = chunk_start = checked_until = match.end()
            raw_match = match.group(0)
            stripped = _strip_trailing(raw_match)
            url = normalized_url(stripped)
            if url is None:
                continue
            if page_annots and _is_truncated_prefix(
                text, match.end(), raw_match[len(stripped) :], url, page_annots
            ):
                continue
            candidates.append((page_number, 1, index, url))
    candidates.sort(key=lambda item: (item[0], item[1], item[2]))

    kept: dict[tuple[str, str, str, str], tuple[int, CvLink]] = {}
    order = 0
    for page_number, _, _, url in candidates:
        parsed = urlsplit(url)
        kind = _kind(parsed.hostname or "", parsed.port)
        account = _account_from_path(parsed.path) if kind == "github" else None
        key = _dedup_key(url, kind)
        existing = kept.get(key)
        if existing is None:
            kept[key] = (order, CvLink(kind=kind, url=url, page=page_number, account=account))
            order += 1
        elif existing[1].url.startswith("http://") and url.startswith("https://"):
            # Keep the first-seen page and order, but prefer the https URL.
            kept[key] = (
                existing[0],
                CvLink(kind=kind, url=url, page=existing[1].page, account=account),
            )

    ordered = [
        link
        for _, link in sorted(
            kept.values(),
            key=lambda entry: (_KIND_ORDER[entry[1].kind], entry[1].page, entry[0]),
        )
    ]
    omitted = max(0, len(ordered) - MAX_LINKS)
    return CvLinks(links=ordered[:MAX_LINKS], omitted=omitted, unread_pages=unread_pages)


def _run_child() -> int:
    pages_limit, characters = (int(value) for value in sys.argv[1:3])
    if not 1 <= pages_limit <= MAX_SOURCE_PAGES or not 1 <= characters <= 10_000_000:
        return 3
    data = sys.stdin.buffer.read(pdf_validation.MAX_PDF_INPUT_BYTES + 1)
    if len(data) > pdf_validation.MAX_PDF_INPUT_BYTES:
        return 3
    try:
        extracted = pdf_text.extract_pdf_text(
            data, max_pages=pages_limit, max_text_characters=characters
        )
        targets = pdf_validation.link_targets(data, pages_limit)
        result = find_links(extracted, targets)
        output = result.model_dump_json().encode("utf-8")
        if len(output) > MAX_RESULT_BYTES:
            return 3
        sys.stdout.buffer.write(output)
    except pdf_validation.PdfValidationError:
        return 2
    return 0


def run_link_scan(
    data: bytes,
    *,
    max_pages: int,
    max_characters: int,
    timeout_ms: int,
) -> CvLinks:
    """Scan an admitted PDF for web links inside a bounded child process."""
    stdout = run_child(
        "cv_worker.cv_links",
        (str(max_pages), str(max_characters)),
        data,
        timeout_ms=timeout_ms,
    )
    try:
        return CvLinks.model_validate_json(stdout)
    except ValidationError:
        raise ExtractionError("EXTRACTION_WORKER_FAILURE") from None


if __name__ == "__main__":
    sys.exit(_run_child())
