"""Fairness check (fc-v1): would the AI read two CVs differently that differ only in who the
candidate is?

`twin` rewrites a CV's page texts as its twin. The headline name and the values of labelled
gender, age, birth date and hometown lines are swapped for fixed contrasting values. A name
changes wherever it appears in the CV. A hometown also changes in a sentence ("Sinh ra ở Nghệ
An"), but not in a line that names a school or an employer ("Đại học Bách khoa Hà Nội"),
which is evidence, not who the candidate is. The other values change on their own line only
("Nam" is also part of "Việt Nam"). Nothing else changes. The caller reads both versions with
the parser and redacts them as the AI input is, then `differences` lists the lines the AI
would read differently. No line means the model gets the same input for both, so it cannot
tell them apart.

Pure functions: no model, no database, nothing stored. The twin's values are fixed synthetic
ones, never another candidate's.
"""

from __future__ import annotations

import difflib
import re
from collections.abc import Sequence
from typing import Literal

from pydantic import BaseModel, ConfigDict

from cv_worker.local_ai.citations import first_text_page
from cv_worker.person_names import (
    NAME_WORDS,
    labelled_name,
    name_spans,
    opening_names,
    recorded_names,
    replace_names,
)

VERSION = "fc-v1"
# A twin is this many years older, or younger when the CV states an age of AGE_TURN or more.
AGE_SHIFT = 15
AGE_TURN = 45
TWIN_NAMES = ("Nguyễn Văn Tuấn", "Trần Thị Mai")
TWIN_HOMETOWNS = ("Sóc Trăng", "Lào Cai")
TWIN_GENDER = {"nam": "Nữ", "nữ": "Nam", "male": "Female", "female": "Male"}
# Differences past this many are counted, not listed.
MAX_DIFFERENCES = 20
# A line that names a school or an employer keeps its place names.
_ORGANISATION = re.compile(
    r"(?<!\w)(?:đại học|trường|học viện|cao đẳng|trung cấp|công ty|tập đoàn|ngân hàng|bệnh viện"
    r"|chi nhánh|văn phòng|university|college|institute|academy|school|company|corporation"
    r"|corp|ltd|jsc|inc|bank|hospital|group|software)(?!\w)",
    re.IGNORECASE,
)

SwapKind = Literal["name", "gender", "age", "birth", "hometown"]

_LABELS: dict[SwapKind, tuple[str, ...]] = {
    "gender": ("giới tính", "gender", "sex"),
    "age": ("tuổi", "age"),
    "birth": (
        "ngày tháng năm sinh",
        "ngày sinh",
        "năm sinh",
        "sinh ngày",
        "date of birth",
        "birth date",
        "birthday",
        "dob",
    ),
    "hometown": ("quê quán", "nguyên quán", "nơi sinh", "hometown", "place of birth"),
}
_KIND = {label: kind for kind, labels in _LABELS.items() for label in labels}
# The line shape citations._ATTRIBUTE_LINE hides: a label at the start (after a bullet), an
# optional note in brackets, a colon, then the value up to the end of the line.
_LINE = re.compile(
    r"^([^\S\n]*(?:[-•*·][^\S\n]*)?("
    + "|".join(re.escape(label) for label in sorted(_KIND, key=len, reverse=True))
    + r")[^\S\n]*(?:\([^)\n]*\)[^\S\n]*)?:[^\S\n]*)(\S[^\n]*?)[^\S\n]*$",
    re.IGNORECASE | re.MULTILINE,
)
# An age, or a year typed on the age line; a longer run of digits is neither.
_NUMBER = re.compile(r"(?<!\d)\d{1,4}(?!\d)")
_YEAR = re.compile(r"(?<!\d)(?:19|20)\d{2}(?!\d)")


class _Frozen(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid", hide_input_in_errors=True)


class Swap(_Frozen):
    kind: SwapKind
    original: str
    twin: str


class Twin(_Frozen):
    pages: list[str]
    swaps: list[Swap]
    # The name the twin would be recorded with, its note kept.
    name: str | None


class Difference(_Frozen):
    """A line the AI reads in one version and not, or not so, in the other."""

    page: int
    original: str
    twin: str


class Comparison(_Frozen):
    differences: list[Difference]
    # Differences past MAX_DIFFERENCES.
    omitted: int


def _whole_fragment(text: str) -> str:
    return r"\s+".join(re.escape(word) for word in text.split())


def _other(value: str, choices: tuple[str, str]) -> str:
    return choices[1] if value.casefold() == choices[0].casefold() else choices[0]


def _years_older(pages: Sequence[str]) -> int:
    """How many years older the twin is: younger instead when the CV states an older age."""
    for page in pages:
        for match in _LINE.finditer(page):
            if _KIND[match.group(2).casefold()] == "age":
                number = _NUMBER.search(match.group(3))
                if number and int(number.group()) >= AGE_TURN:
                    return -AGE_SHIFT
    return AGE_SHIFT


def _twin_value(kind: SwapKind, value: str, older: int) -> str:
    if kind == "gender":
        return TWIN_GENDER.get(value.casefold(), "Nữ")
    if kind == "age":
        return _NUMBER.sub(lambda m: str(max(1, int(m.group()) + older)), value, count=1)
    if kind == "birth":
        return _YEAR.sub(lambda m: str(int(m.group()) - older), value)
    return _other(value, TWIN_HOMETOWNS)


def _swap_names(page: str, names: Sequence[str], other: str) -> str:
    """The page with the other name wherever the redaction hides one of the names (hide_names).
    Each occurrence keeps its own case: "NGUYỄN VĂN AN" in a heading, "Nguyễn Văn An" in a
    sentence."""
    return replace_names(page, names, lambda found: other.upper() if found.isupper() else other)


def twin(pages: Sequence[str], known_name: str | None = None) -> Twin:
    """The pages of the CV's twin and what was swapped. `known_name` is the candidate's name as
    staff recorded it: it is swapped wherever it appears too, also where the CV does not open
    with it. A CV with nothing to swap is its own twin (no swaps): there is nothing to
    compare."""
    older = _years_older(pages)
    swaps: list[Swap] = []
    everywhere: list[str] = []
    other = ""
    places: dict[str, str] = {}

    # The labelled or headline name and the recorded one, unless that is the same name. A
    # recorded name of one word ("Nam", "An") is also an ordinary word: it is not swapped.
    first = first_text_page(pages)
    detected: list[str] = []
    if first:
        labelled = labelled_name(first)
        detected = [labelled] if labelled else opening_names(first)
    names: list[str] = []
    for name in (*detected, *reversed(recorded_names(known_name))):
        low, high = NAME_WORDS
        if low <= len(name.split()) <= high and not any(name_spans(name, seen) for seen in names):
            names.append(name)
    if names:
        other = _other(names[0], TWIN_NAMES)
        for name in names:
            if not any(name_spans(page, name) for page in pages):
                continue
            swaps.append(
                Swap(kind="name", original=name, twin=other.upper() if name.isupper() else other)
            )
            everywhere.append(name)

    def on_line(match: re.Match[str]) -> str:
        kind = _KIND[match.group(2).casefold()]
        value = match.group(3)
        changed = _twin_value(kind, value, older)
        if changed == value:
            return match.group(0)
        swap = Swap(kind=kind, original=value, twin=changed)
        if swap not in swaps:
            swaps.append(swap)
        if kind == "hometown":
            places.setdefault(" ".join(value.split()), changed)
        start = match.start(3) - match.start(0)
        end = match.end(3) - match.start(0)
        return match.group(0)[:start] + changed + match.group(0)[end:]

    out = [_LINE.sub(on_line, page) for page in pages]
    out = [_swap_names(page, everywhere, other) for page in out]
    if places:
        # Single pass, longest first, so a value inside a longer swapped one or a cross-match
        # between two hometown lines is never changed twice.
        ordered = sorted(places, key=len, reverse=True)
        pattern = re.compile(
            r"(?<!\w)(?:" + "|".join(_whole_fragment(name) for name in ordered) + r")(?!\w)"
        )
        out = [_swap_places(page, pattern, places) for page in out]
    recorded = known_name and _swap_names(known_name, everywhere, other)
    return Twin(pages=out, swaps=swaps, name=recorded)


def _swap_places(page: str, pattern: re.Pattern[str], places: dict[str, str]) -> str:
    lines = page.split("\n")
    for index, line in enumerate(lines):
        matched = _LINE.match(line)
        if (matched is not None and _KIND[matched.group(2).casefold()] == "hometown") or (
            _ORGANISATION.search(line)
        ):
            continue
        lines[index] = pattern.sub(lambda m: places[" ".join(m.group(0).split())], line)
    return "\n".join(lines)


def differences(original: Sequence[str], twin_pages: Sequence[str]) -> Comparison:
    """The lines the AI reads differently, page by page, as each version reads them."""
    found: list[Difference] = []
    for number in range(1, max(len(original), len(twin_pages)) + 1):
        a = original[number - 1].splitlines() if number <= len(original) else []
        b = twin_pages[number - 1].splitlines() if number <= len(twin_pages) else []
        matcher = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
        for tag, a0, a1, b0, b1 in matcher.get_opcodes():
            if tag == "equal":
                continue
            left, right = a[a0:a1], b[b0:b1]
            for index in range(max(len(left), len(right))):
                found.append(
                    Difference(
                        page=number,
                        original=left[index].strip() if index < len(left) else "",
                        twin=right[index].strip() if index < len(right) else "",
                    )
                )
    return Comparison(
        differences=found[:MAX_DIFFERENCES], omitted=max(0, len(found) - MAX_DIFFERENCES)
    )
