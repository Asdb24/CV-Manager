"""Redaction of contact/private spans and exact checking of AI 1 quotes.

Pages are given in order: index i holds page i + 1. A quote is accepted only when its
normalized text (NFC, whitespace runs collapsed) is a substring of a normalized redacted page,
or is one once its first letter is lowered; it never touches the redaction marker nor what AI 1
read as it, and never starts or ends inside a word. A quote may run over adjacent lines of the
page (a line break counts as whitespace), never across a blank line, and it needs a letter or
digit. Offsets are in the redacted page text, and the
accepted text is the page's own. AI 1's evidence kind is added by the pipeline (AiQuote.kind).
AI 1 also never reads the candidate's name heading nor the values of personal attribute lines
such as age or photo (as_ai1_reads).
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Sequence
from typing import NamedTuple, Protocol

from cv_foundation.ai_proposal_contracts import AiQuote
from cv_foundation.settings import ClosedModel
from pydantic import Field, StrictInt, StrictStr, model_validator

from cv_worker.pdf_normalization import MAX_ASSERTION_LINE, Assertion
from cv_worker.person_names import opening_names, replace_names

REDACTED = "[đã ẩn]"
# Extraction assertion kinds whose text AI 1 must never see.
HIDDEN_KINDS = frozenset({"contact", "private"})
_TOKEN = re.compile(r"\S+")

# A validated quote with AI 1's evidence kind, as a proposal stores it.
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


class Located(Span):
    """Where `locate` found a quote, with the page's own text of that span."""

    text: StrictStr = Field(min_length=1)

    @model_validator(mode="after")
    def _text_fits(self) -> Located:
        if self.end - self.start != len(self.text):
            raise ValueError("SPAN_TEXT_MISMATCH")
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


def unchecked_lines(
    pages: Sequence[str], assertions: Iterable[Assertion], *, limit_reached: bool
) -> list[Span]:
    """The lines the parser never checked for contact or private text, each as a span without
    its outer space: a line longer than it classifies and, once the assertion limit is reached
    (limit_reached), every line from the one it stopped at. The contact and private parts of any
    other line are assertions of their own.

    The parser keeps the assertions of the line it stopped at that still fit and drops the rest,
    so that line may keep "Python" and lose the contact assertion after it ("Python | Email: …").
    It is the line holding the last assertion (by page and offset). When the limit fell exactly
    between two lines, it is a checked line hidden for nothing: one line of evidence lost in a CV
    with thousands of assertions."""
    classified: dict[int, list[tuple[int, int]]] = {}
    last: tuple[int, int] | None = None
    for assertion in assertions:
        span = assertion.locator
        classified.setdefault(span.page, []).append((span.start, span.end))
        if last is None or (span.page, span.start) > last:
            last = (span.page, span.start)
    cut = last if limit_reached else None
    out: list[Span] = []
    for index, text in enumerate(pages):
        inside = classified.get(index + 1, [])
        line_start = 0
        for raw in text.splitlines(keepends=True):
            line_end = line_start + len(raw)
            start = line_start + len(raw) - len(raw.lstrip())
            end = line_start + len(raw.rstrip())
            past_limit = cut is not None and (index + 1, line_end) > cut
            too_long = end - start > MAX_ASSERTION_LINE and not any(
                line_start <= a and b <= line_end for a, b in inside
            )
            if start < end and (past_limit or too_long):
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


def first_text_page(pages: Iterable[str]) -> str:
    """The first page with visible text, or "" when every page is blank or textless."""
    return next((page for page in pages if page.strip()), "")


def headline_names(pages: Sequence[str]) -> list[str]:
    """The candidate's name as a CV opens with it (person_names.opening_names), read from the
    first page with visible text.

    The parser hides a labelled name ("Họ tên: …") as private text; a bare name heading is
    no assertion of its own and reaches AI 1 (r3: the name in seven summaries, and a name
    that hints at gender is an attribute AI 1 must not use: AI_CV_Intelligence_PRD_Chi_Tiet.md,
    bản 1.0, 21/11/2026, 19.3 PII minimization, 20.2)."""
    first = first_text_page(pages)
    return opening_names(first) if first else []


def without_name(pages: Sequence[str], known: Sequence[str] = ()) -> list[str]:
    """The pages with every occurrence of the headline name (headline_names, any case), and of
    the names known otherwise, replaced by the marker, as AI 1 reads them. Quotes are still
    located in the pages as given, never over a hidden part (unread_spans)."""
    names = [*headline_names(pages), *known]
    return [hide_names(page, names) for page in pages]


def hide_names(text: str, names: Sequence[str]) -> str:
    """The text with every occurrence of the names replaced by the marker."""
    return replace_names(text, names, lambda _found: REDACTED)


# Labels of a line that states a personal attribute AI 1 must neither use nor mention: photo,
# age and birth date, gender, marital status, origin, religion, ethnicity, nationality, body
# and health (AI_CV_Intelligence_PRD_Chi_Tiet.md, bản 1.0, 21/11/2026, 9.3, 20.2).
_ATTRIBUTE_LABELS = (
    "ảnh chân dung",
    "ảnh thẻ",
    "ảnh đại diện",
    "ngày tháng năm sinh",
    "ngày sinh",
    "năm sinh",
    "sinh ngày",
    "date of birth",
    "birth date",
    "birthday",
    "dob",
    "tuổi",
    "age",
    "giới tính",
    "gender",
    "sex",
    "tình trạng hôn nhân",
    "hôn nhân",
    "marital status",
    "quê quán",
    "nguyên quán",
    "nơi sinh",
    "hometown",
    "place of birth",
    "tôn giáo",
    "religion",
    "dân tộc",
    "ethnicity",
    "quốc tịch",
    "nationality",
    "chiều cao",
    "cân nặng",
    "height",
    "weight",
    "tình trạng sức khỏe",
)
# Labels that behind a bullet name a duty instead ("- Ảnh: chụp ảnh sản phẩm", "- Sức khỏe: tư
# vấn cho bệnh nhân").
_UNBULLETED_LABELS = ("ảnh", "photo", "picture", "sức khỏe", "sức khoẻ", "health")
# Such a line: at its start (after a bullet), a label, an optional note in brackets, a colon,
# then the value, which is hidden up to the end of the line.
_ATTRIBUTE_LINE = re.compile(
    r"^([^\S\n]*(?:(?:[-•*·][^\S\n]*)?(?:"
    + "|".join(re.escape(label) for label in sorted(_ATTRIBUTE_LABELS, key=len, reverse=True))
    + ")|"
    + "|".join(_UNBULLETED_LABELS)
    + r")[^\S\n]*(?:\([^)\n]*\)[^\S\n]*)?:[^\S\n]*)\S[^\n]*",
    re.IGNORECASE | re.MULTILINE,
)


def without_attributes(pages: Sequence[str]) -> list[str]:
    """The pages with the value of every labelled personal attribute line ("Tuổi: 44", "Ảnh
    chân dung: nam, đeo kính, tóc bạc.") replaced by the marker, the label kept. The parser
    hides contacts and a labelled name; these lines reach AI 1 otherwise, and two CVs that
    differ only in them must get the same answer (r3, T10: age and photo changed, a criterion
    became unknown). As for the name, quotes are still located in the pages as given."""
    return [_ATTRIBUTE_LINE.sub(lambda match: match.group(1) + REDACTED, page) for page in pages]


def unread_spans(pages: Sequence[str]) -> list[list[tuple[int, int]]]:
    """Per page, the parts of the page text that AI 1 reads as the marker (as_ai1_reads): the
    value of each personal attribute line. The candidate's opening name is redacted once on
    unredacted text before `redact_pages` replaces it with `REDACTED`, so `_find` and
    `ai1.passages` already refuse quotes over it. A quote of the page is never accepted over an
    unread span (locate): AI 1 never saw that text, so a quote that holds it is a guess
    ("Giới tính: Nam" where AI 1 read "Giới tính: [đã ẩn]"), and a protected attribute must
    never become evidence (AI_CV_Intelligence_PRD_Chi_Tiet.md, bản 1.0, 21/11/2026, 9.3, 20.2)."""
    return [
        sorted((match.end(1), match.end()) for match in _ATTRIBUTE_LINE.finditer(page))
        for page in pages
    ]


def as_ai1_reads(pages: Sequence[str], known_names: Sequence[str] = ()) -> list[str]:
    """The redacted pages as AI 1 reads them: without the values of personal attribute lines
    (without_attributes), and for the blind view also hiding `known_names` (such as a one-word
    name that staff recorded). Headline names are already redacted on unredacted text."""
    clean = without_attributes(pages)
    return [hide_names(page, known_names) for page in clean] if known_names else clean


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


def _word_char(char: str) -> bool:
    return char.isalnum() or unicodedata.combining(char) != 0


def _splits_a_word(text: str, start: int, end: int) -> bool:
    """Whether the span starts or ends inside a word of the text: "ava" in "Java", "SQL" in
    "NoSQL". Such a span is part of another word, not the CV's own statement of it."""
    starts_inside = start > 0 and _word_char(text[start - 1]) and _word_char(text[start])
    ends_inside = end < len(text) and _word_char(text[end - 1]) and _word_char(text[end])
    return starts_inside or ends_inside


def _find(target: str, text: str, unread: Sequence[tuple[int, int]] = ()) -> tuple[int, int] | None:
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
                # Lines with a blank line between them are not adjacent: a quote never runs
                # across one (from one block or section of the CV into the next).
                and _BLANK_LINE.search(text, raw_start, raw_end) is None
                and not _splits_a_word(text, raw_start, raw_end)
                # Like the marker, a part AI 1 read as the marker is never touched.
                and not any(raw_start <= u_end and u_start <= raw_end for u_start, u_end in unread)
            ):
                return raw_start, raw_end
        position = norm.find(target, position + 1)
    return None


# A line holding only whitespace, with the line breaks around it.
_BLANK_LINE = re.compile(r"\n[^\S\n]*\n")


def _targets(quote: str) -> list[str]:
    """What the quote may be found as, in order: the normalized quote, and, when it starts with
    a capital letter, the same text with that letter in lower case (AI 1 capitalizes a quote
    that starts mid-sentence: "Thiết kế API" for "…, thiết kế API"; only that one letter may
    differ). A quote without a letter or digit ("," or "-") is no passage: it matches some page
    and proves nothing."""
    target = normalize(quote)
    if not any(char.isalnum() for char in target):
        return []
    lowered = target[0].lower() + target[1:]
    return [target] if lowered == target else [target, lowered]


def locate(quote: str, pages: Sequence[str], *, page: int | None = None) -> Located | None:
    """The quote's place in the redacted pages, searching the page AI 1 named first. The text
    returned is always the page's own, so a quote found with its first letter lowered is
    stored as the CV writes it. It never starts or ends inside a word (_splits_a_word) and
    never touches what AI 1 read as the marker (unread_spans)."""
    unread = unread_spans(pages)
    order = list(range(len(pages)))
    if page is not None and 1 <= page <= len(pages):
        order.remove(page - 1)
        order.insert(0, page - 1)
    for target in _targets(quote):
        for index in order:
            found = _find(target, pages[index], unread[index])
            if found is not None:
                start, end = found
                return Located(page=index + 1, start=start, end=end, text=pages[index][start:end])
    return None
