"""Redaction of contact/private spans and exact checking of AI 1 quotes.

Pages are given in order: index i holds page i + 1. A quote is accepted only when its
normalized text (NFC, whitespace runs collapsed) is a substring of a normalized redacted page,
and it never touches the redaction marker. Offsets are in the redacted page text.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Sequence
from typing import NamedTuple, Protocol

from cv_foundation.ai_proposal_contracts import AiQuote
from cv_foundation.settings import ClosedModel
from pydantic import Field, StrictInt, model_validator

from cv_worker.pdf_normalization import Assertion

REDACTED = "[đã ẩn]"
# Extraction assertion kinds whose text AI 1 must never see.
HIDDEN_KINDS = frozenset({"contact", "private"})
_TOKEN = re.compile(r"\S+")

Quote = AiQuote


class Locator(Protocol):
    """Page and offsets of a Phase 15 extraction span (1-based page, end exclusive)."""

    @property
    def page(self) -> int: ...
    @property
    def start(self) -> int: ...
    @property
    def end(self) -> int: ...


class Span(ClosedModel):
    page: StrictInt = Field(ge=1)
    start: StrictInt = Field(ge=0)
    end: StrictInt

    @model_validator(mode="after")
    def _ordered(self) -> Span:
        if self.end <= self.start:
            raise ValueError("SPAN_EMPTY")
        return self


def _merged(hidden: Sequence[Locator]) -> dict[int, list[tuple[int, int]]]:
    """Hidden spans per page, sorted, with overlapping or touching spans joined."""
    by_page: dict[int, list[tuple[int, int]]] = {}
    for span in hidden:
        by_page.setdefault(span.page, []).append((span.start, span.end))
    merged: dict[int, list[tuple[int, int]]] = {}
    for page, spans in by_page.items():
        out: list[tuple[int, int]] = []
        for start, end in sorted(spans):
            if out and start <= out[-1][1]:
                out[-1] = (out[-1][0], max(out[-1][1], end))
            else:
                out.append((start, end))
        merged[page] = out
    return merged


def hidden_spans(assertions: Iterable[Assertion]) -> list[Locator]:
    """Locators of the contact and private assertions of a Phase 15 extraction."""
    return [assertion.locator for assertion in assertions if assertion.kind in HIDDEN_KINDS]


def unclassified_lines(pages: Sequence[str], assertions: Iterable[Assertion]) -> list[Span]:
    """Every non-blank line that holds no whole assertion, as a span without its outer space.

    When the parser withheld lines from classification (mixed or uncertain columns, an
    over-long or wrapped line, the assertion limit), it never decided whether they hold
    contact or private text, and they produce no assertion. A line holding an assertion was
    classified, so its contact and private parts are assertions of their own."""
    classified: dict[int, list[tuple[int, int]]] = {}
    for assertion in assertions:
        span = assertion.locator
        classified.setdefault(span.page, []).append((span.start, span.end))
    out: list[Span] = []
    for index, text in enumerate(pages):
        inside = classified.get(index + 1, [])
        line_start = 0
        for raw in text.splitlines(keepends=True):
            line_end = line_start + len(raw)
            start = line_start + len(raw) - len(raw.lstrip())
            end = line_start + len(raw.rstrip())
            if start < end and not any(line_start <= a and b <= line_end for a, b in inside):
                out.append(Span(page=index + 1, start=start, end=end))
            line_start = line_end
    return out


def redact_pages(pages: Sequence[str], hidden: Sequence[Locator]) -> list[str]:
    """Replace every hidden span with the marker. A span outside its page is refused, since
    text that cannot be located cannot be proven hidden."""
    for span in hidden:
        if not 1 <= span.page <= len(pages) or not (
            0 <= span.start < span.end <= len(pages[span.page - 1])
        ):
            raise ValueError("LOCAL_AI_HIDDEN_SPAN_INVALID")
    out = list(pages)
    for page, spans in _merged(hidden).items():
        text = pages[page - 1]
        parts: list[str] = []
        last = 0
        for start, end in spans:
            parts += [text[last:start], REDACTED]
            last = end
        parts.append(text[last:])
        out[page - 1] = "".join(parts)
    return out


def redacted_span(span: Locator, hidden: Sequence[Locator]) -> Span | None:
    """Map a span of the original page text onto the redacted page text. The hidden parts
    shrink to the marker; None when nothing of the span stays visible."""
    spans = _merged(hidden).get(span.page, [])

    def shift(offset: int, *, is_start: bool) -> int:
        moved = 0
        for start, end in spans:
            inside = start <= offset < end if is_start else start < offset <= end
            if inside:
                # Clamp to the visible side of the marker.
                return start + moved + (len(REDACTED) if is_start else 0)
            if end <= offset:
                moved += len(REDACTED) - (end - start)
        return offset + moved

    start = shift(span.start, is_start=True)
    end = shift(span.end, is_start=False)
    if end <= start:
        return None
    return Span(page=span.page, start=start, end=end)


def normalize(text: str) -> str:
    """NFC, then every whitespace run becomes one space; leading/trailing space is dropped."""
    return " ".join(unicodedata.normalize("NFC", text).split())


class _Token(NamedTuple):
    raw_start: int
    raw: str
    norm_start: int
    norm: str


def _tokens(text: str) -> tuple[str, list[_Token]]:
    tokens: list[_Token] = []
    cursor = 0
    for match in _TOKEN.finditer(text):
        norm = unicodedata.normalize("NFC", match.group())
        tokens.append(_Token(match.start(), match.group(), cursor, norm))
        cursor += len(norm) + 1
    return " ".join(token.norm for token in tokens), tokens


def _raw_offset(token: _Token, chars: int) -> int | None:
    """Raw offset of the first `chars` normalized characters of a token, if one exists."""
    if token.raw == token.norm:
        return token.raw_start + chars
    target = token.norm[:chars]
    for length in range(len(token.raw) + 1):
        if unicodedata.normalize("NFC", token.raw[:length]) == target:
            return token.raw_start + length
    return None


def _token_at(tokens: list[_Token], offset: int) -> _Token:
    return next(t for t in reversed(tokens) if t.norm_start <= offset)


def _find(target: str, text: str) -> tuple[int, int] | None:
    norm, tokens = _tokens(text)
    markers = [m.span() for m in re.finditer(re.escape(REDACTED), norm)]
    position = norm.find(target)
    while position != -1:
        end = position + len(target)
        # Touching (adjacent or overlapping) the marker is refused: the quote could
        # continue into hidden text.
        if not any(position <= m_end and m_start <= end for m_start, m_end in markers):
            first = _token_at(tokens, position)
            last = _token_at(tokens, end - 1)
            raw_start = _raw_offset(first, position - first.norm_start)
            raw_end = _raw_offset(last, end - last.norm_start)
            if (
                raw_start is not None
                and raw_end is not None
                and normalize(text[raw_start:raw_end]) == target
            ):
                return raw_start, raw_end
        position = norm.find(target, position + 1)
    return None


def locate(quote: str, pages: Sequence[str], *, page: int | None = None) -> Quote | None:
    """The quote's place in the redacted pages, searching the page AI 1 named first."""
    target = normalize(quote)
    if not target:
        return None
    order = list(range(len(pages)))
    if page is not None and 1 <= page <= len(pages):
        order.remove(page - 1)
        order.insert(0, page - 1)
    for index in order:
        found = _find(target, pages[index])
        if found is not None:
            start, end = found
            return Quote(page=index + 1, start=start, end=end, text=pages[index][start:end])
    return None
