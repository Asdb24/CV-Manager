"""Shared source budgeting, marker neutralization and verbatim quote checks for GitHub AI tasks.
Both `github_summary` (gh-v1) and `github_matches` (gm-v1) reuse every helper here."""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Sequence

from cv_foundation.settings import ClosedModel, LocalAISettings
from pydantic import StrictStr

from cv_worker.github_text import is_invisible, strip_invisible
from cv_worker.local_ai.ai1 import QUOTE_PATTERN, compact_grammar, instruction, schema_max_tokens
from cv_worker.local_ai.citations import normalize
from cv_worker.local_ai.prompts import neutralized, restored
from cv_worker.local_ai.supervisor import ModelRole, server_options

SOURCE_CHARACTERS = 15_000
QUOTE_MIN_CHARACTERS = 15
QUOTE_MAX_CHARACTERS = 300

# Explicit source boundaries; 3+ angle brackets inside source text are split apart.
PROJECT_START_OPEN = "<<<BAT_DAU_DU_AN:"
PROJECT_MARKER_CLOSE = ">>>"
PROJECT_END_MARKER = "<<<KET_THUC_DU_AN>>>"
_FORGED_MARKER = re.compile(r"<{3,}|>{3,}")
_NEUTRALIZED_MARKER = re.compile(r"<(?: <){2,}|>(?: >){2,}")
_MODEL_TAG = re.compile(r"<(/?(?:think|tool_call|tool_response))>", re.IGNORECASE)
_RESTORED_MODEL_TAG = re.compile(r"<\u2060(/?(?:think|tool_call|tool_response))>", re.IGNORECASE)
_BLANK_LINE = re.compile(r"\n[^\S\n]*\n")
_BIDI_RE = re.compile(r"[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]")
_CJK_RE = re.compile(
    r"[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]"
)
_SYNTAX_RE = re.compile(r"[\\_{}\[\]`|=]")
_FORBIDDEN_CATEGORIES = frozenset({"Cc", "Cs", "Co"})
_LINE_BREAKS = str.maketrans(
    {"\r": "\n", "\x0b": "\n", "\x0c": "\n", "\x85": "\n", "\u2028": "\n", "\u2029": "\n"}
)


class SummarySource(ClosedModel):
    project: StrictStr
    text: StrictStr


def sanitize_text(text: str) -> str:
    """Normalize line breaks and strip invisible or unsafe control/surrogate/private chars."""
    unix = text.replace("\r\n", "\n").translate(_LINE_BREAKS)
    return "".join(
        char
        for char in unix
        if char in "\n\t"
        or (not is_invisible(char) and unicodedata.category(char) not in _FORBIDDEN_CATEGORIES)
    )


def neutralize_text(text: str) -> str:
    safe = _MODEL_TAG.sub("<\u2060\\1>", neutralized(sanitize_text(text)))
    return _FORGED_MARKER.sub(lambda match: " ".join(match.group(0)), safe)


def restore_text(text: str) -> str:
    return _RESTORED_MODEL_TAG.sub(r"<\1>", restored(text))


def has_forbidden_text(raw: str, normalized: str) -> bool:
    return (
        _BIDI_RE.search(raw) is not None
        or _CJK_RE.search(normalized) is not None
        or _SYNTAX_RE.search(normalized) is not None
        or any(unicodedata.category(char) in _FORBIDDEN_CATEGORIES for char in raw)
    )


def has_forbidden_quote(raw: str) -> bool:
    return _BIDI_RE.search(raw) is not None or any(
        char not in "\n\t" and unicodedata.category(char) in _FORBIDDEN_CATEGORIES for char in raw
    )


def paragraphs(text: str) -> list[str]:
    cleaned = sanitize_text(text)
    return [normalized for chunk in _BLANK_LINE.split(cleaned) if (normalized := normalize(chunk))]


def _has_quotable(source_paras: Sequence[str]) -> bool:
    return any(
        len(paragraph) >= QUOTE_MIN_CHARACTERS and any(char.isalnum() for char in paragraph)
        for paragraph in source_paras
    )


def is_quotable(text: str) -> bool:
    return _has_quotable(paragraphs(text))


def _trim_text(text: str, limit: int) -> str:
    cut = text[:limit]
    for separator in ("\n", " "):
        boundary = cut.rfind(separator)
        if boundary >= limit // 2:
            return cut[:boundary].rstrip()
    return cut.rstrip()


def _fit_neutralized(text: str, limit: int) -> str:
    if limit <= 0:
        return ""
    if len(neutralize_text(text[:limit])) <= limit:
        return _trim_text(text, limit)
    low, high = 0, min(len(text), limit)
    while low < high:
        mid = (low + high + 1) // 2
        if len(neutralize_text(text[:mid])) <= limit:
            low = mid
        else:
            high = mid - 1
    return _trim_text(text, low)


def summary_sources(texts: Sequence[SummarySource]) -> list[SummarySource]:
    """Keep quotable source texts in order up to `SOURCE_CHARACTERS` (after neutralization)."""
    kept: list[SummarySource] = []
    seen: set[str] = set()
    remaining = SOURCE_CHARACTERS
    for source in texts:
        project = " ".join(sanitize_text(source.project).split())
        text = sanitize_text(source.text).strip()
        if not project or project in seen or not is_quotable(text):
            continue
        neutral_len = len(neutralize_text(text))
        if neutral_len <= remaining:
            kept.append(SummarySource(project=project, text=text))
            seen.add(project)
            remaining -= neutral_len
            if remaining == 0:
                break
            continue
        if remaining >= QUOTE_MIN_CHARACTERS:
            trimmed = _fit_neutralized(text, remaining)
            if is_quotable(trimmed):
                kept.append(SummarySource(project=project, text=trimmed))
        break
    return kept


def _safe_name(project: str) -> str:
    name = " ".join(neutralize_text(project).split())
    return f"{name} " if name.endswith(("|", ">")) else name


def source_blocks(sources: Sequence[SummarySource]) -> str:
    """Frame each source between explicit neutralized boundary markers."""
    return "\n\n".join(
        f"{PROJECT_START_OPEN} {_safe_name(source.project)}"
        f"{PROJECT_MARKER_CLOSE}\n{neutralize_text(source.text)}\n{PROJECT_END_MARKER}"
        for source in sources
    )


def source_paragraphs(sources: Sequence[SummarySource]) -> dict[str, list[str]]:
    """Map each normalized source name (first quotable wins) to its normalized paragraphs."""
    by_source: dict[str, list[str]] = {}
    for source in sources:
        name = " ".join(sanitize_text(source.project).split())
        if not name or name in by_source:
            continue
        source_paras = paragraphs(source.text)
        if _has_quotable(source_paras):
            by_source[name] = source_paras
    return by_source


def json_string_schema(least: int, most: int, pattern: str) -> dict[str, object]:
    return {"type": "string", "minLength": least, "maxLength": most, "pattern": pattern}


def quote_schema() -> dict[str, object]:
    return json_string_schema(QUOTE_MIN_CHARACTERS, QUOTE_MAX_CHARACTERS, QUOTE_PATTERN)


def list_schema(
    field: str, item_properties: dict[str, object], max_items: int
) -> dict[str, object]:
    item: dict[str, object] = {
        "type": "object",
        "properties": item_properties,
        "required": list(item_properties),
        "additionalProperties": False,
    }
    items = {"type": "array", "items": item, "minItems": 0, "maxItems": max_items}
    return {
        "type": "object",
        "properties": {field: items},
        "required": [field],
        "additionalProperties": False,
    }


def chat_request(
    system: str, user: str, schema: dict[str, object], *, seed: int
) -> tuple[dict[str, object], int]:
    """One chat request: greedy decoding, fixed seed, thinking off and compact JSON grammar."""
    max_tokens = schema_max_tokens(schema)
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    request: dict[str, object] = {
        "messages": messages,
        "temperature": 0,
        "top_k": 1,
        "seed": seed,
        "max_tokens": max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
        "grammar": compact_grammar(schema),
        "cache_prompt": False,
    }
    return request, max_tokens


def _word_char(char: str) -> bool:
    return char.isalnum() or unicodedata.combining(char) != 0


def _splits_a_word(text: str, start: int, end: int) -> bool:
    starts_inside = start > 0 and _word_char(text[start - 1]) and _word_char(text[start])
    ends_inside = end < len(text) and _word_char(text[end - 1]) and _word_char(text[end])
    return starts_inside or ends_inside


def quote_in_paragraphs(quote: str, source_paras: Sequence[str]) -> bool:
    if not any(char.isalnum() for char in quote):
        return False
    for paragraph in source_paras:
        start = paragraph.find(quote)
        while start != -1:
            end = start + len(quote)
            if not _splits_a_word(paragraph, start, end):
                return True
            start = paragraph.find(quote, start + 1)
    return False


def resolve_quote(quote: str, source_paras: Sequence[str]) -> str | None:
    if quote_in_paragraphs(quote, source_paras):
        return quote
    unspaced = _NEUTRALIZED_MARKER.sub(lambda match: match.group(0).replace(" ", ""), quote)
    if unspaced != quote and quote_in_paragraphs(unspaced, source_paras):
        return unspaced
    return None


def verified_quote(raw: str, source_paras: Sequence[str]) -> str | None:
    """Restore, sanitize and verify `raw` verbatim in `source_paras`, refusing instructions."""
    if not QUOTE_MIN_CHARACTERS <= len(raw) <= QUOTE_MAX_CHARACTERS:
        return None
    restored_raw = restore_text(raw)
    quote = normalize(strip_invisible(restored_raw))
    if has_forbidden_quote(restored_raw) or not (
        QUOTE_MIN_CHARACTERS <= len(quote) <= QUOTE_MAX_CHARACTERS
    ):
        return None
    matched = resolve_quote(quote, source_paras)
    if matched is None or len(matched) < QUOTE_MIN_CHARACTERS or instruction(matched):
        return None
    return matched


def request_digest(
    prompt_version: str, request: dict[str, object], settings: LocalAISettings
) -> str:
    """SHA-256 of a prompt version, probe request and AI 1's server options."""
    value = {
        "prompt_version": prompt_version,
        "request": request,
        "server": server_options(settings, ModelRole.AI1),
    }
    canonical = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
