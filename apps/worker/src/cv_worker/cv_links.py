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
from pypdf import apply_configuration
from pypdf.errors import LimitReachedError
from pypdf.generic import ArrayObject, DictionaryObject, NameObject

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
        "apps",
        "collections",
        "contact",
        "customer-stories",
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
    }
)

_FORBIDDEN_URL_CHARS = frozenset(r"\"<>^`{}|")
_TRAILING_PUNCTUATION = ".,;:!?)]}>\"'»…"
_KIND_ORDER: dict[LinkKind, int] = {"github": 0, "linkedin": 1, "web": 2}
_DNS_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\Z")
_GITHUB_ACCOUNT = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\Z")
_URL_CHAR = r'[^\s\\"<>^`{}|]'
_URL_TAIL = _URL_CHAR + "*"
_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
_BARE_HOSTS_ALT = "|".join(re.escape(host) for host in sorted(BARE_HOSTS))
_BARE_SUFFIXES_ALT = "|".join(re.escape(suffix.lstrip(".")) for suffix in sorted(BARE_SUFFIXES))
_HOST_END = r"(?:(?::[0-9]{1,5})?(?:[/?#]" + _URL_TAIL + r")?)(?![A-Za-z0-9_-]|\.[A-Za-z0-9])"
_TEXT_LINK = re.compile(
    r"(?<![\w@./-])(?:"
    + r"https?://"
    + _URL_CHAR
    + r"+|www\."
    + _URL_CHAR
    + r"+|"
    + r"(?:"
    + _LABEL
    + r"\.)*(?:"
    + _BARE_HOSTS_ALT
    + r")"
    + _HOST_END
    + r"|(?:"
    + _LABEL
    + r"\.)+(?:"
    + _BARE_SUFFIXES_ALT
    + r")"
    + _HOST_END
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


def _is_ip_host(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    labels = host.split(".")
    if labels[-1].isdigit():
        return True
    return all(
        label.isdigit()
        or (
            label.startswith("0x")
            and len(label) > 2
            and all(ch in "0123456789abcdef" for ch in label[2:])
        )
        for label in labels
    )


def _encode_non_ascii(value: str) -> str:
    # Percent-encode only non-ASCII characters so existing %XX escapes are never double-encoded.
    return "".join(quote(char, safe="") if ord(char) >= 128 else char for char in value)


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
    if any(unicodedata.category(char).startswith("C") for char in address):
        return None
    raw = address.strip()
    if not raw or len(raw) > pdf_validation.MAX_LINK_CHARACTERS:
        return None
    if any(char.isspace() or char in _FORBIDDEN_URL_CHARS for char in raw):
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
    if _is_ip_host(raw_host):
        return None
    try:
        host = raw_host.encode("idna").decode("ascii").lower()
    except UnicodeError:
        return None
    if not host or len(host) > 253 or "." not in host:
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
            _encode_non_ascii(parsed.path),
            _encode_non_ascii(parsed.query),
            _encode_non_ascii(parsed.fragment),
        )
    )
    return result if len(result) <= pdf_validation.MAX_LINK_CHARACTERS else None


def _kind(host: str) -> LinkKind:
    if host in {"github.com", "www.github.com"}:
        return "github"
    if host == "linkedin.com" or host.endswith(".linkedin.com"):
        return "linkedin"
    return "web"


def github_account(url: str) -> str | None:
    """Return the GitHub account name from a GitHub URL, or `None` for non-account pages."""
    clean = normalized_url(url)
    if clean is None:
        return None
    parsed = urlsplit(clean)
    if _kind(parsed.hostname or "") != "github":
        return None
    segment = parsed.path.removeprefix("/").split("/", 1)[0]
    if not segment or _GITHUB_ACCOUNT.fullmatch(segment) is None:
        return None
    if segment.lower() in GITHUB_PAGES:
        return None
    return segment


def _strip_trailing(candidate: str) -> str:
    while candidate and candidate[-1] in _TRAILING_PUNCTUATION:
        if candidate[-1] == ")" and candidate.count("(") >= candidate.count(")"):
            break
        candidate = candidate[:-1]
    return candidate


def _dedup_key(url: str, kind: LinkKind) -> tuple[str, str, str, str]:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").lower().removeprefix("www.")
    port = f":{parsed.port}" if parsed.port is not None else ""
    path = parsed.path.rstrip("/")
    if kind == "github":
        path = path.lower()
    return (host + port, path, parsed.query, parsed.fragment)


def find_links(pages: list[Page], targets: Sequence[tuple[int, str]]) -> CvLinks:
    """Combine PDF annotation targets and text links, normalize, deduplicate and sort them."""
    candidates: list[tuple[int, int, int, str]] = []
    for index, (page, address) in enumerate(targets):
        if page >= 1:
            candidates.append((page, 0, index, address))
    for page_item in pages:
        if page_item["state"] != "extracted":
            continue
        page_number = page_item["page"]
        if page_number < 1:
            continue
        for index, match in enumerate(_TEXT_LINK.finditer(page_item["text"])):
            candidates.append((page_number, 1, index, _strip_trailing(match.group(0))))
    candidates.sort(key=lambda item: (item[0], item[1], item[2]))

    kept: dict[tuple[str, str, str, str], tuple[int, CvLink]] = {}
    order = 0
    for page_number, _, _, raw in candidates:
        url = normalized_url(raw)
        if url is None:
            continue
        host = (urlsplit(url).hostname or "").lower()
        kind = _kind(host)
        account = github_account(url) if kind == "github" else None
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
    return CvLinks(links=ordered[:MAX_LINKS], omitted=omitted)


def link_targets(data: bytes) -> list[tuple[int, str]]:
    """Read safe URI link targets from PDF `/Link` annotations, as (page, address) pairs."""
    diagnostics: list[str] = []
    token = pdf_validation._DURING_VALIDATION.set(diagnostics)
    targets: list[tuple[int, str]] = []
    try:
        with (
            apply_configuration(pdf_validation._CONFIGURATION),
            pdf_validation.strict_pdf_reader(data) as reader,
        ):
            count = pdf_validation._page_count(reader, MAX_SOURCE_PAGES)
            pdf_validation._inspect_objects(reader)
            if diagnostics or count == 0:
                raise pdf_validation.PdfValidationError("PDF_CORRUPT")
            for number, page in enumerate(reader.pages, 1):
                annotations = pdf_validation._resolve(page.get("/Annots"))
                if not isinstance(annotations, ArrayObject):
                    continue
                for entry in annotations:
                    annotation = pdf_validation._resolve(entry)
                    if not isinstance(annotation, DictionaryObject):
                        continue
                    subtype = pdf_validation._resolve(annotation.get("/Subtype"))
                    if not isinstance(subtype, NameObject) or subtype != "/Link":
                        continue
                    target = pdf_validation.link_target(annotation.get("/A"))
                    if target is not None:
                        targets.append((number, target))
    except pdf_validation.PdfValidationError:
        raise
    except (LimitReachedError, MemoryError, RecursionError):
        raise pdf_validation.PdfValidationError("PDF_COMPLEXITY_LIMIT") from None
    except Exception:
        raise pdf_validation.PdfValidationError("PDF_CORRUPT") from None
    finally:
        pdf_validation._DURING_VALIDATION.reset(token)
    return targets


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
        targets = [(page, address) for page, address in link_targets(data) if page <= pages_limit]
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
