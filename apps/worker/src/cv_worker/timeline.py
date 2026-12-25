"""Neutral CV timeline built from normalized work and education assertions."""

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Annotated, Final, Literal

from pydantic import BaseModel, ConfigDict, Field

from cv_worker.pdf_normalization import OPEN_DATES, Assertion, DatePart

VERSION: Final[Literal["tl-v1"]] = "tl-v1"
_MAX_EXCERPT_CHARS: Final[int] = 80
# Dated lines a timeline lays out. A real CV has a few dozen; past this the CV is stuffed with
# dates, the latest lines are kept and the rest are counted in `omitted`.
MAX_SPANS: Final[int] = 200
# Notes a timeline shows; past this (a date-stuffed CV) the rest are counted in
# `notes_omitted`, the latest first to go.
MAX_NOTES: Final[int] = 30
# Sections whose dated lines tell what the candidate did.
_DATED_SECTIONS: Final = frozenset({"work", "education", "projects", "certifications"})
# A range of years whatever its months look like ("Tháng 1/2018 – Tháng 12/2022", "Jan 2018 –
# Dec 2022", "01.2018 → nay", "2018.03-2020.05").
_YEAR_RANGE: Final = re.compile(
    r"(?<!\d)(?P<start>(?:19|20)\d{2})(?:[./-]\d{1,2}(?!\d))?\s{0,4}(?:[-–—~→]{1,2}|đến|tới|to|until|till)\s{0,4}"
    r"(?:[^\W\d]{1,9}\.?\s{0,4})?(?:\d{1,2}[/.\s-]\s{0,2}){0,2}"
    r"(?:(?P<end>(?:19|20)\d{2})(?!\d)|(?P<open>"
    + "|".join(re.escape(word) for word in sorted(OPEN_DATES, key=len, reverse=True))
    + r")\b)",
    re.IGNORECASE,
)


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, hide_input_in_errors=True)


class Month(Contract):
    year: int
    month: Annotated[int, Field(ge=1, le=12)]


class Span(Contract):
    # "other": a dated line that is neither a job nor schooling (a project, a career break).
    kind: Literal["work", "education", "other"]
    start: Month
    end: Month
    open_ended: bool
    approximate: bool
    quote: str
    page: int


class Note(Contract):
    code: Literal["GAP", "OVERLAP", "SHORT_SPELLS", "UNORDERED", "UNDATED"]
    start: Month | None
    end: Month | None
    months: int | None
    text: str


class Timeline(Contract):
    version: Literal["tl-v1"] = VERSION
    spans: tuple[Span, ...]
    work_months: int
    notes: tuple[Note, ...]
    # Dated lines left out past MAX_SPANS (the oldest first).
    omitted: int = 0
    # Notes left out past MAX_NOTES.
    notes_omitted: int = 0


@dataclass(frozen=True)
class _ResolvedSpan:
    span: Span
    start_idx: int
    end_idx: int
    start_has_month: bool
    end_has_month: bool


@dataclass(frozen=True)
class _Cluster:
    start_idx: int
    end_idx: int
    start_has_month: bool
    end_has_month: bool


def _month_index(value: Month) -> int:
    return value.year * 12 + (value.month - 1)


def _index_to_month(index: int) -> Month:
    year, month_zero = divmod(index, 12)
    return Month(year=year, month=month_zero + 1)


def _format_month(value: Month) -> str:
    return f"{value.month:02d}/{value.year:04d}"


def _short_quote(quote: str) -> str:
    collapsed = " ".join(quote.split())
    if len(collapsed) <= _MAX_EXCERPT_CHARS:
        return collapsed
    return collapsed[: _MAX_EXCERPT_CHARS - 1].rstrip() + "…"


def _unreadable_note(code: Literal["UNDATED", "UNORDERED"], quote: str) -> Note:
    return Note(
        code=code,
        start=None,
        end=None,
        months=None,
        text=f"Chưa đọc được mốc thời gian của: «{_short_quote(quote)}».",
    )


def _resolve_bound(part: DatePart, *, default_month: int) -> tuple[Month, bool] | None:
    if part.precision in {"ambiguous", "open"} or part.year is None:
        return None
    if part.precision == "year":
        return Month(year=part.year, month=default_month), False
    if part.month is None or not (1 <= part.month <= 12):
        return None
    return Month(year=part.year, month=part.month), True


def _resolve_assertion(assertion: Assertion, today: Month) -> _ResolvedSpan | Note | None:
    # A negated period ("chưa từng làm ...") is not a time the candidate was active.
    if assertion.period is None or assertion.polarity != "asserted":
        return None
    span_kind: Literal["work", "education", "other"]
    if assertion.kind == "work_period":
        span_kind = "work"
    elif assertion.kind == "education":
        span_kind = "education"
    elif assertion.kind == "job_text":
        span_kind = "other"
    else:
        return None

    period = assertion.period
    start_part = period.start
    end_part = period.end

    start_resolved = (
        None if start_part.precision == "open" else _resolve_bound(start_part, default_month=1)
    )
    end_resolved = (
        None if end_part.precision == "open" else _resolve_bound(end_part, default_month=12)
    )
    if (start_part.precision != "open" and start_resolved is None) or (
        end_part.precision != "open" and end_resolved is None
    ):
        return _unreadable_note("UNDATED", assertion.quote)

    if start_part.precision == "open" or start_resolved is None:
        code: Literal["UNORDERED", "UNDATED"] = (
            "UNORDERED" if period.chronology == "reversed" else "UNDATED"
        )
        return _unreadable_note(code, assertion.quote)

    start_month, start_has_month = start_resolved

    if end_part.precision == "open" or end_resolved is None:
        # pdf_normalization emits chronology="unknown" for open ends because it has no `today`.
        if period.chronology == "reversed":
            return _unreadable_note("UNORDERED", assertion.quote)
        end_month = today
        end_has_month = True
        open_ended = True
    else:
        # "unknown" also covers a span inside one month or one year ("2021 – 2021"): the
        # parser cannot order two bounds of the same year, the resolved months below can.
        if period.chronology == "reversed":
            return _unreadable_note("UNORDERED", assertion.quote)
        end_month, end_has_month = end_resolved
        open_ended = False

    start_idx = _month_index(start_month)
    end_idx = _month_index(end_month)
    if start_idx > end_idx:
        return _unreadable_note("UNORDERED", assertion.quote)

    return _ResolvedSpan(
        span=Span(
            kind=span_kind,
            start=start_month,
            end=end_month,
            open_ended=open_ended,
            approximate=not (start_has_month and end_has_month),
            quote=assertion.quote,
            page=assertion.locator.page,
        ),
        start_idx=start_idx,
        end_idx=end_idx,
        start_has_month=start_has_month,
        end_has_month=end_has_month,
    )


def _covered(assertion: Assertion, today: Month) -> _ResolvedSpan | None:
    """The time a line that is not drawn still accounts for: its period when only the claim is in
    doubt, otherwise the range of years it names (an unread date form, a qualified range, a line
    kept private)."""
    if assertion.polarity == "unknown":
        certain = _resolve_assertion(assertion.model_copy(update={"polarity": "asserted"}), today)
        if isinstance(certain, _ResolvedSpan):
            return certain
    years = _YEAR_RANGE.search(assertion.quote)
    if years is None:
        return None
    start = Month(year=int(years["start"]), month=1)
    end = today if years["open"] else Month(year=int(years["end"]), month=12)
    if _month_index(start) > _month_index(end):
        return None
    open_ended = years["open"] is not None
    return _ResolvedSpan(
        span=Span(
            kind="other",
            start=start,
            end=end,
            open_ended=open_ended,
            approximate=True,
            quote=assertion.quote,
            page=assertion.locator.page,
        ),
        start_idx=_month_index(start),
        end_idx=_month_index(end),
        start_has_month=False,
        end_has_month=open_ended,
    )


def _undrawn(
    outcomes: Sequence[tuple[Assertion, _ResolvedSpan | Note | None]], today: Month
) -> tuple[list[_ResolvedSpan], list[Note]]:
    """The time covered by dated career lines the timeline does not draw, and a note for each
    job or schooling line among them that has none yet. The CV does record something for that
    time, so it is no gap. A negated line records none ("chưa từng làm ...")."""
    # The parts of each page that are told already.
    told: dict[int, list[tuple[int, int]]] = {}
    rest = []
    for item, outcome in outcomes:
        denied = item.polarity == "negated"
        # A skill that is denied says nothing of the job beside it.
        if isinstance(outcome, _ResolvedSpan) or (denied and item.kind != "skill"):
            told.setdefault(item.locator.page, []).append((item.locator.start, item.locator.end))
        elif item.section in _DATED_SECTIONS and not denied:
            rest.append((item, outcome))
    covered: list[_ResolvedSpan] = []
    notes: list[Note] = []
    for item, outcome in rest:
        places = told.setdefault(item.locator.page, [])
        span = _covered(item, today)
        if span is None or any(
            start < item.locator.end and item.locator.start < end for start, end in places
        ):
            continue
        places.append((item.locator.start, item.locator.end))
        covered.append(span)
        if (
            outcome is None
            and item.section in {"work", "education"}
            and item.kind not in {"contact", "private"}
        ):
            notes.append(_unreadable_note("UNDATED", item.quote))
    return covered, notes


def _span_sort_key(
    entry: _ResolvedSpan,
) -> tuple[int, int, str, int, str, bool, bool, bool, bool]:
    span = entry.span
    return (
        entry.start_idx,
        entry.end_idx,
        span.kind,
        span.page,
        span.quote,
        span.open_ended,
        span.approximate,
        entry.start_has_month,
        entry.end_has_month,
    )


def _note_sort_key(
    note: Note,
) -> tuple[tuple[bool, int], tuple[bool, int], str, int, str]:
    start_key = (note.start is None, _month_index(note.start) if note.start is not None else 0)
    end_key = (note.end is None, _month_index(note.end) if note.end is not None else 0)
    return (
        start_key,
        end_key,
        note.code,
        -1 if note.months is None else note.months,
        note.text,
    )


def _union_months(entries: Sequence[_ResolvedSpan], *, today_idx: int) -> int:
    """Months covered by at least one entry up to today: a planned end is not time worked."""
    bounds = [
        (entry.start_idx, min(entry.end_idx, today_idx))
        for entry in entries
        if entry.start_idx <= today_idx
    ]
    if not bounds:
        return 0
    total = 0
    cur_start, cur_end = bounds[0]
    for start_idx, end_idx in bounds[1:]:
        if start_idx <= cur_end + 1:
            cur_end = max(cur_end, end_idx)
        else:
            total += cur_end - cur_start + 1
            cur_start, cur_end = start_idx, end_idx
    total += cur_end - cur_start + 1
    return total


def _gap_notes(
    entries: Sequence[_ResolvedSpan],
    *,
    today_idx: int,
    gap_months: int,
) -> list[Note]:
    if len(entries) < 2:
        return []
    clusters: list[_Cluster] = []
    cur_start = entries[0].start_idx
    cur_end = entries[0].end_idx
    cur_start_has_month = entries[0].start_has_month
    cur_end_has_month = entries[0].end_has_month

    for entry in entries[1:]:
        if entry.start_idx <= cur_end + 1:
            if entry.start_idx == cur_start:
                cur_start_has_month = cur_start_has_month or entry.start_has_month
            if entry.end_idx > cur_end:
                cur_end = entry.end_idx
                cur_end_has_month = entry.end_has_month
            elif entry.end_idx == cur_end:
                cur_end_has_month = cur_end_has_month or entry.end_has_month
        else:
            clusters.append(_Cluster(cur_start, cur_end, cur_start_has_month, cur_end_has_month))
            cur_start = entry.start_idx
            cur_end = entry.end_idx
            cur_start_has_month = entry.start_has_month
            cur_end_has_month = entry.end_has_month
    clusters.append(_Cluster(cur_start, cur_end, cur_start_has_month, cur_end_has_month))

    notes: list[Note] = []
    for prev, curr in zip(clusters, clusters[1:], strict=False):
        if not (prev.end_has_month and curr.start_has_month):
            continue
        gap_start_idx = prev.end_idx + 1
        gap_end_idx = min(curr.start_idx - 1, today_idx)
        if gap_start_idx > gap_end_idx:
            continue
        months = gap_end_idx - gap_start_idx + 1
        if months < gap_months:
            continue
        gap_start = _index_to_month(gap_start_idx)
        gap_end = _index_to_month(gap_end_idx)
        notes.append(
            Note(
                code="GAP",
                start=gap_start,
                end=gap_end,
                months=months,
                text=(
                    f"Khoảng {months} tháng "
                    f"({_format_month(gap_start)}–{_format_month(gap_end)}) "
                    "CV chưa ghi hoạt động. Có thể hỏi thêm khi phỏng vấn."
                ),
            )
        )
    return notes


def _covers_window_precisely(
    entry: _ResolvedSpan,
    ov_start: Month,
    ov_end: Month,
) -> bool:
    # A year-only bound widened to Jan/Dec only proves coverage of strictly interior years.
    start_clear = entry.start_has_month or entry.span.start.year < ov_start.year
    end_clear = entry.end_has_month or entry.span.end.year > ov_end.year
    return start_clear and end_clear


def _inside(inner: _ResolvedSpan, outer: _ResolvedSpan) -> bool:
    return outer.start_idx <= inner.start_idx and inner.end_idx <= outer.end_idx


def _chain(heading: _ResolvedSpan, nested: Sequence[tuple[int, _ResolvedSpan]]) -> list[int]:
    """The lines inside `heading` on some chain that runs from its start to its end, each line
    starting in the month the previous one ended (a handover month written on both) or the
    month after. Empty when no chain reaches the end. A heading that gives only a year may be
    started or ended by a line in any month of that year. A line beside the chain (a side job,
    a guest lecture) is on no chain unless it alone links one role to the next."""
    start_year, end_year = heading.start_idx // 12, heading.end_idx // 12
    closed_year_end = not heading.end_has_month and not heading.span.open_ended

    def first(entry: _ResolvedSpan) -> bool:
        return entry.start_idx == heading.start_idx or (
            not heading.start_has_month and entry.start_idx // 12 == start_year
        )

    def last(entry: _ResolvedSpan) -> bool:
        return entry.end_idx == heading.end_idx or (
            closed_year_end and entry.end_idx // 12 == end_year
        )

    # From the start: a line is reached when it opens the heading or follows a reached line.
    # In (start, end) order every line it can follow comes before it.
    ends: set[int] = set()
    forward: set[int] = set()
    for k in sorted(
        range(len(nested)), key=lambda k: (nested[k][1].start_idx, nested[k][1].end_idx)
    ):
        entry = nested[k][1]
        if first(entry) or entry.start_idx in ends or entry.start_idx - 1 in ends:
            forward.add(k)
            ends.add(entry.end_idx)
    # To the end: a line leads there when it closes the heading or a line after it does.
    starts: set[int] = set()
    backward: set[int] = set()
    for k in sorted(
        range(len(nested)),
        key=lambda k: (nested[k][1].end_idx, nested[k][1].start_idx),
        reverse=True,
    ):
        entry = nested[k][1]
        if last(entry) or entry.end_idx in starts or entry.end_idx + 1 in starts:
            backward.add(k)
            starts.add(entry.start_idx)
    return [nested[k][0] for k in sorted(forward & backward)]


def _detail_lines(
    work_entries: Sequence[_ResolvedSpan],
) -> tuple[set[int], dict[int, _ResolvedSpan]]:
    """Positions of work lines that only detail another line's job, and the headings their
    roles date more precisely.

    A CV often writes one job as a heading and its roles under it: "Công ty A, 06/2019 – nay"
    then "Nhân viên, 06/2019 – 12/2021" and "Trưởng nhóm, 01/2022 – nay". A line inside a
    heading is one of its roles when it is on a chain of lines from the heading's start to its
    end (see _chain), or when it shares the heading's start or closed end (two current jobs
    share only today). A role is drawn but neither paired with another job as a second
    position nor counted as a separate short job; its heading stands for the whole job. Of
    two equal lines the later one is the role.

    A heading that gives only years ("Công ty A, 2018 – 2023") is dated by the month-dated
    roles that chain through it: the job runs from the first role's start to the last one's
    end, so a job held beside it in 2018 is compared month by month."""
    roles: set[int] = set()
    dated: dict[int, _ResolvedSpan] = {}
    for h, heading in enumerate(work_entries):
        nested = [
            (i, entry)
            for i, entry in enumerate(work_entries)
            if i != h
            and _inside(entry, heading)
            and ((entry.start_idx, entry.end_idx) != (heading.start_idx, heading.end_idx) or i > h)
        ]
        if not nested:
            continue
        chain = _chain(heading, nested)
        roles.update(chain)
        members = [work_entries[i] for i in chain]
        if (
            members
            and heading.span.approximate
            and all(m.start_has_month and m.end_has_month for m in members)
        ):
            dated[h] = replace(
                heading,
                start_idx=min(m.start_idx for m in members),
                end_idx=max(m.end_idx for m in members),
                start_has_month=True,
                end_has_month=True,
            )
        for i, entry in nested:
            same_start = entry.start_idx == heading.start_idx
            same_end = (
                entry.end_idx == heading.end_idx
                and not entry.span.open_ended
                and not heading.span.open_ended
            )
            if same_start or same_end:
                roles.add(i)
    return roles, dated


def _jobs(work_entries: Sequence[_ResolvedSpan]) -> list[_ResolvedSpan]:
    """One line per job, for pairing and counting: every work line but the roles, a year-only
    heading carrying the months its roles give it (see _detail_lines). Sorted by start."""
    roles, dated = _detail_lines(work_entries)
    jobs = [dated.get(i, entry) for i, entry in enumerate(work_entries) if i not in roles]
    return sorted(jobs, key=lambda entry: (entry.start_idx, entry.end_idx))


def _overlap_notes(
    work_entries: Sequence[_ResolvedSpan],
    *,
    overlap_months: int,
) -> tuple[list[Note], int]:
    """Notes for the first MAX_NOTES overlap windows and how many more there are (counted,
    not built: a date-stuffed CV has thousands)."""
    windows: list[tuple[int, int]] = []
    seen: set[tuple[int, int]] = set()
    count = len(work_entries)
    for i in range(count):
        left = work_entries[i]
        for j in range(i + 1, count):
            right = work_entries[j]
            if right.start_idx > left.end_idx:
                break
            ov_start_idx = max(left.start_idx, right.start_idx)
            ov_end_idx = min(left.end_idx, right.end_idx)
            months = ov_end_idx - ov_start_idx + 1
            if months < overlap_months:
                continue
            key = (ov_start_idx, ov_end_idx)
            if key in seen:
                continue
            ov_start = _index_to_month(ov_start_idx)
            ov_end = _index_to_month(ov_end_idx)
            if not (
                _covers_window_precisely(left, ov_start, ov_end)
                and _covers_window_precisely(right, ov_start, ov_end)
            ):
                continue
            seen.add(key)
            windows.append(key)
    kept = windows[:MAX_NOTES]
    return [_overlap_note(*window) for window in kept], len(windows) - len(kept)


def _overlap_note(start_idx: int, end_idx: int) -> Note:
    start, end = _index_to_month(start_idx), _index_to_month(end_idx)
    months = end_idx - start_idx + 1
    return Note(
        code="OVERLAP",
        start=start,
        end=end,
        months=months,
        text=(
            f"Hai vị trí trùng thời gian khoảng {months} tháng "
            f"({_format_month(start)}–{_format_month(end)})."
        ),
    )


def _short_spell_notes(
    work_entries: Sequence[_ResolvedSpan],
    *,
    short_spell_months: int,
    short_spell_run: int,
) -> list[Note]:
    notes: list[Note] = []
    run: list[_ResolvedSpan] = []

    def _flush() -> None:
        if len(run) >= short_spell_run:
            end_idx = max(item.end_idx for item in run)
            notes.append(
                Note(
                    code="SHORT_SPELLS",
                    start=_index_to_month(run[0].start_idx),
                    end=_index_to_month(end_idx),
                    months=None,
                    text=(
                        f"{len(run)} vị trí liên tiếp, mỗi vị trí dưới {short_spell_months} tháng."
                    ),
                )
            )
        run.clear()

    for entry in work_entries:
        # A current job is not over, so its length so far says nothing about how long it lasts.
        if not entry.span.open_ended and entry.end_idx - entry.start_idx + 1 < short_spell_months:
            run.append(entry)
        else:
            _flush()
    _flush()
    return notes


def build(
    assertions: Sequence[Assertion],
    *,
    today: Month,
    gap_months: int = 6,
    overlap_months: int = 2,
    short_spell_months: int = 6,
    short_spell_run: int = 3,
) -> Timeline:
    """Build a deterministic, neutral timeline from normalized CV assertions."""
    if gap_months < 1:
        raise ValueError("gap_months must be >= 1")
    if overlap_months < 1:
        raise ValueError("overlap_months must be >= 1")
    if short_spell_months < 1:
        raise ValueError("short_spell_months must be >= 1")
    if short_spell_run < 1:
        raise ValueError("short_spell_run must be >= 1")

    resolved: list[_ResolvedSpan] = []
    notes: list[Note] = []
    outcomes = [(item, _resolve_assertion(item, today)) for item in assertions]
    for assertion, outcome in outcomes:
        if isinstance(outcome, _ResolvedSpan):
            resolved.append(outcome)
        elif outcome is not None and assertion.kind != "job_text":
            # An unreadable date on a project or a break is not worth asking about.
            notes.append(outcome)
    covered, undated = _undrawn(outcomes, today)
    notes.extend(undated)

    # The same line twice (a repeated heading) is one line.
    unique = {
        (entry.span.kind, entry.start_idx, entry.end_idx, entry.span.quote): entry
        for entry in sorted(resolved, key=_span_sort_key, reverse=True)
    }
    resolved = sorted(unique.values(), key=_span_sort_key)
    omitted = max(0, len(resolved) - MAX_SPANS)
    resolved = resolved[omitted:]
    work_entries = [entry for entry in resolved if entry.span.kind == "work"]
    jobs = _jobs(work_entries)
    today_idx = _month_index(today)

    notes.extend(
        _gap_notes(
            sorted([*resolved, *covered], key=_span_sort_key),
            today_idx=today_idx,
            gap_months=gap_months,
        )
    )
    overlaps, overlaps_dropped = _overlap_notes(jobs, overlap_months=overlap_months)
    notes.extend(overlaps)
    notes.extend(
        _short_spell_notes(
            jobs,
            short_spell_months=short_spell_months,
            short_spell_run=short_spell_run,
        )
    )
    notes.sort(key=_note_sort_key)
    notes_omitted = max(0, len(notes) - MAX_NOTES) + overlaps_dropped

    return Timeline(
        version=VERSION,
        spans=tuple(entry.span for entry in resolved),
        work_months=_union_months(work_entries, today_idx=today_idx),
        notes=tuple(notes[:MAX_NOTES]),
        omitted=omitted,
        notes_omitted=notes_omitted,
    )
