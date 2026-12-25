"""Unit and integration tests for the neutral CV timeline builder."""

from __future__ import annotations

import json
import random
from pathlib import Path
from typing import Literal

import pytest
from cv_worker.pdf_normalization import (
    Assertion,
    DatePart,
    Period,
    normalize_pdf_pages,
    text_digest,
)
from cv_worker.pdf_normalization import (
    Span as LocatorSpan,
)
from cv_worker.pdf_text import Page
from cv_worker.timeline import MAX_NOTES, MAX_SPANS, VERSION, Month, Note, Span, Timeline, build
from pydantic import ValidationError

TODAY = Month(year=2026, month=11)

BANNED_PHRASES: tuple[str, ...] = (
    "điểm đỏ",
    "đáng ngờ",
    "nghi vấn",
    "nhảy việc",
    "gian lận",
    "bất thường",
    "cảnh báo",
    "red flag",
)

AssertionKind = Literal[
    "skill",
    "quantity",
    "work_period",
    "education",
    "job_text",
    "contact",
    "private",
]
Chronology = Literal["ordered", "reversed", "unknown"]


def _ym(year: int, month: int) -> DatePart:
    return DatePart(
        source=f"{month:02d}/{year}",
        precision="month",
        year=year,
        month=month,
    )


def _ymd(year: int, month: int, day: int) -> DatePart:
    return DatePart(
        source=f"{year:04d}-{month:02d}-{day:02d}",
        precision="day",
        year=year,
        month=month,
        day=day,
    )


def _y(year: int) -> DatePart:
    return DatePart(source=str(year), precision="year", year=year)


def _open(source: str = "nay") -> DatePart:
    return DatePart(source=source, precision="open")


def _ambiguous(source: str = "03/04/2022") -> DatePart:
    return DatePart(source=source, precision="ambiguous")


def _assertion(
    kind: AssertionKind,
    start: DatePart | None = None,
    end: DatePart | None = None,
    *,
    chronology: Chronology = "ordered",
    quote: str | None = None,
    page: int = 1,
    section: str | None = None,
    polarity: Literal["asserted", "negated", "unknown"] = "asserted",
) -> Assertion:
    period = (
        Period(start=start, end=end, chronology=chronology)
        if start is not None and end is not None
        else None
    )
    resolved_quote = (
        quote
        if quote is not None
        else (
            f"{kind}: {start.source} – {end.source}"
            if start is not None and end is not None
            else f"{kind}: undated"
        )
    )
    resolved_section = (
        section
        if section is not None
        else (
            "work"
            if kind == "work_period"
            else "education"
            if kind == "education"
            else "projects"
            if kind == "job_text"
            else kind
        )
    )
    locator = LocatorSpan(
        content_digest="synthetic-digest",
        page=page,
        start=0,
        end=len(resolved_quote),
        quote_digest=text_digest(resolved_quote),
    )
    return Assertion(
        section=resolved_section,
        kind=kind,
        polarity=polarity,
        locator=locator,
        quote=resolved_quote,
        period=period,
    )


def test_empty_assertions_returns_empty_timeline() -> None:
    result = build([], today=TODAY)
    assert result == Timeline(version=VERSION, spans=(), work_months=0, notes=())
    assert VERSION == "tl-v1"


def test_seamless_cv_has_no_notes_and_exact_spans() -> None:
    assertions = [
        _assertion(
            "education",
            _ym(2016, 9),
            _ym(2020, 6),
            quote="Đại học Bách Khoa, 09/2016 – 06/2020",
            page=1,
        ),
        _assertion(
            "work_period",
            _ym(2020, 7),
            _ym(2022, 6),
            quote="Công ty Alpha, 07/2020 – 06/2022",
            page=1,
        ),
        _assertion(
            "work_period",
            _ym(2022, 7),
            _ym(2026, 10),
            quote="Công ty Beta, 07/2022 – 10/2026",
            page=2,
        ),
    ]
    result = build(assertions, today=TODAY)
    assert result.version == VERSION
    assert result.notes == ()
    assert result.work_months == 76
    assert result.spans == (
        Span(
            kind="education",
            start=Month(year=2016, month=9),
            end=Month(year=2020, month=6),
            open_ended=False,
            approximate=False,
            quote="Đại học Bách Khoa, 09/2016 – 06/2020",
            page=1,
        ),
        Span(
            kind="work",
            start=Month(year=2020, month=7),
            end=Month(year=2022, month=6),
            open_ended=False,
            approximate=False,
            quote="Công ty Alpha, 07/2020 – 06/2022",
            page=1,
        ),
        Span(
            kind="work",
            start=Month(year=2022, month=7),
            end=Month(year=2026, month=10),
            open_ended=False,
            approximate=False,
            quote="Công ty Beta, 07/2022 – 10/2026",
            page=2,
        ),
    )


def test_day_precision_bounds_are_month_precise_and_not_approximate() -> None:
    assertions = [
        _assertion("work_period", _ymd(2021, 1, 15), _ymd(2022, 2, 20), quote="Job A"),
        _assertion("work_period", _ymd(2022, 11, 5), _ymd(2024, 6, 30), quote="Job B"),
    ]
    result = build(assertions, today=TODAY)
    assert all(not span.approximate for span in result.spans)
    assert [span.start for span in result.spans] == [
        Month(year=2021, month=1),
        Month(year=2022, month=11),
    ]
    assert [span.end for span in result.spans] == [
        Month(year=2022, month=2),
        Month(year=2024, month=6),
    ]
    assert len(result.notes) == 1
    assert result.notes[0].code == "GAP"
    assert result.notes[0].months == 8


def test_eight_month_gap_with_month_precise_bounds() -> None:
    assertions = [
        _assertion("work_period", _ym(2020, 1), _ym(2022, 2), quote="Công ty A"),
        _assertion("work_period", _ym(2022, 11), _ym(2024, 12), quote="Công ty B"),
    ]
    result = build(assertions, today=TODAY)
    assert result.notes == (
        Note(
            code="GAP",
            start=Month(year=2022, month=3),
            end=Month(year=2022, month=10),
            months=8,
            text=(
                "Khoảng 8 tháng (03/2022–10/2022) CV chưa ghi hoạt động. "
                "Có thể hỏi thêm khi phỏng vấn."
            ),
        ),
    )


def test_gap_threshold_boundary_five_vs_six_months() -> None:
    five_month_gap = build(
        [
            _assertion("work_period", _ym(2020, 1), _ym(2022, 2)),
            _assertion("work_period", _ym(2022, 8), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert five_month_gap.notes == ()

    six_month_gap = build(
        [
            _assertion("work_period", _ym(2020, 1), _ym(2022, 2)),
            _assertion("work_period", _ym(2022, 9), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert six_month_gap.notes == (
        Note(
            code="GAP",
            start=Month(year=2022, month=3),
            end=Month(year=2022, month=8),
            months=6,
            text=(
                "Khoảng 6 tháng (03/2022–08/2022) CV chưa ghi hoạt động. "
                "Có thể hỏi thêm khi phỏng vấn."
            ),
        ),
    )


def test_no_gap_before_first_after_last_or_after_today() -> None:
    # A CV ending years before today still must not fabricate a trailing gap.
    trailing = build(
        [_assertion("work_period", _ym(2019, 1), _ym(2020, 6))],
        today=TODAY,
    )
    assert trailing.notes == ()

    # Gaps wholly after today must be ignored.
    future_only_gap = build(
        [
            _assertion("work_period", _ym(2027, 1), _ym(2027, 2)),
            _assertion("work_period", _ym(2027, 12), _ym(2028, 6)),
        ],
        today=TODAY,
    )
    assert future_only_gap.notes == ()

    # A gap spanning across today is clipped at today before checking gap_months.
    clipped_long = build(
        [
            _assertion("work_period", _ym(2026, 1), _ym(2026, 4)),
            _assertion("work_period", _ym(2027, 3), _ym(2027, 6)),
        ],
        today=TODAY,
    )
    assert clipped_long.notes == (
        Note(
            code="GAP",
            start=Month(year=2026, month=5),
            end=Month(year=2026, month=11),
            months=7,
            text=(
                "Khoảng 7 tháng (05/2026–11/2026) CV chưa ghi hoạt động. "
                "Có thể hỏi thêm khi phỏng vấn."
            ),
        ),
    )

    clipped_short = build(
        [
            _assertion("work_period", _ym(2026, 1), _ym(2026, 6)),
            _assertion("work_period", _ym(2027, 3), _ym(2027, 6)),
        ],
        today=TODAY,
    )
    assert clipped_short.notes == ()


def test_gap_suppressed_when_either_bound_is_year_only() -> None:
    left_year_only = build(
        [
            _assertion("work_period", _y(2020), _y(2021)),
            _assertion("work_period", _ym(2022, 9), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert left_year_only.notes == ()
    assert left_year_only.spans[0].approximate is True
    assert left_year_only.spans[0].start == Month(year=2020, month=1)
    assert left_year_only.spans[0].end == Month(year=2021, month=12)

    right_year_only = build(
        [
            _assertion("work_period", _ym(2020, 1), _ym(2022, 2)),
            _assertion("work_period", _y(2023), _y(2025)),
        ],
        today=TODAY,
    )
    assert right_year_only.notes == ()
    assert right_year_only.spans[1].approximate is True

    # Outer year-only bounds do not affect an interior gap whose own bounds have months.
    month_precise_gap_bounds = build(
        [
            _assertion("work_period", _y(2020), _ym(2022, 2)),
            _assertion("work_period", _ym(2022, 11), _y(2024)),
        ],
        today=TODAY,
    )
    assert [note.code for note in month_precise_gap_bounds.notes] == ["GAP"]
    assert month_precise_gap_bounds.notes[0].months == 8


def test_education_fills_gap_and_is_excluded_from_work_months() -> None:
    result = build(
        [
            _assertion("work_period", _ym(2018, 1), _ym(2020, 8)),
            _assertion("education", _ym(2020, 9), _ym(2022, 6)),
            _assertion("work_period", _ym(2022, 7), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert result.notes == ()
    assert len(result.spans) == 3
    assert result.work_months == 62


def test_nested_work_inside_education_creates_no_false_gap() -> None:
    # Internship ends 22 months before full-time role, but university spans until 06/2022.
    result = build(
        [
            _assertion("education", _ym(2018, 9), _ym(2022, 6), quote="Đại học"),
            _assertion("work_period", _ym(2020, 6), _ym(2020, 8), quote="Thực tập hè"),
            _assertion("work_period", _ym(2022, 7), _ym(2024, 12), quote="Kỹ sư chính thức"),
        ],
        today=TODAY,
    )
    assert result.notes == ()
    assert result.work_months == 33


def test_overlap_four_months_and_boundaries() -> None:
    four_month_overlap = build(
        [
            _assertion("work_period", _ym(2021, 1), _ym(2023, 4), quote="Công ty A"),
            _assertion("work_period", _ym(2023, 1), _ym(2024, 12), quote="Công ty B"),
        ],
        today=TODAY,
    )
    assert four_month_overlap.notes == (
        Note(
            code="OVERLAP",
            start=Month(year=2023, month=1),
            end=Month(year=2023, month=4),
            months=4,
            text="Hai vị trí trùng thời gian khoảng 4 tháng (01/2023–04/2023).",
        ),
    )

    one_month_handoff = build(
        [
            _assertion("work_period", _ym(2021, 1), _ym(2023, 1)),
            _assertion("work_period", _ym(2023, 1), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert one_month_handoff.notes == ()

    two_month_overlap = build(
        [
            _assertion("work_period", _ym(2021, 1), _ym(2023, 2)),
            _assertion("work_period", _ym(2023, 1), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert two_month_overlap.notes == (
        Note(
            code="OVERLAP",
            start=Month(year=2023, month=1),
            end=Month(year=2023, month=2),
            months=2,
            text="Hai vị trí trùng thời gian khoảng 2 tháng (01/2023–02/2023).",
        ),
    )

    # Identical overlap windows from three concurrent jobs emit a single OVERLAP note.
    deduped_overlap = build(
        [
            _assertion("work_period", _ym(2021, 1), _ym(2023, 4), quote="Job 1"),
            _assertion("work_period", _ym(2023, 1), _ym(2023, 4), quote="Job 2"),
            _assertion("work_period", _ym(2023, 1), _ym(2024, 12), quote="Job 3"),
        ],
        today=TODAY,
    )
    assert [note for note in deduped_overlap.notes if note.code == "OVERLAP"] == [
        Note(
            code="OVERLAP",
            start=Month(year=2023, month=1),
            end=Month(year=2023, month=4),
            months=4,
            text="Hai vị trí trùng thời gian khoảng 4 tháng (01/2023–04/2023).",
        )
    ]


def _overlaps(*assertions: Assertion) -> list[tuple[Month | None, Month | None]]:
    return [(n.start, n.end) for n in build(assertions, today=TODAY).notes if n.code == "OVERLAP"]


def test_a_job_and_its_own_role_line_are_no_overlap() -> None:
    # A heading and its bullet starting the same month: one job written twice.
    assert not _overlaps(
        _assertion("work_period", _ym(2024, 6), _open(), quote="06/2024 – nay"),
        _assertion("work_period", _ym(2024, 6), _ym(2024, 12), quote="- 06/2024 – 12/2024"),
    )
    # A role inside a longer stay that ends with it.
    assert not _overlaps(
        _assertion("work_period", _ym(2018, 1), _ym(2022, 12), quote="Công ty A"),
        _assertion("work_period", _ym(2020, 6), _ym(2022, 12), quote="Trưởng nhóm"),
    )


def test_a_side_job_inside_a_main_job_is_still_an_overlap() -> None:
    # Inside, but no shared bound.
    assert _overlaps(
        _assertion("work_period", _ym(2018, 1), _ym(2024, 12), quote="Công ty A"),
        _assertion("work_period", _ym(2021, 3), _ym(2021, 9), quote="Cộng tác viên B"),
    ) == [(Month(year=2021, month=3), Month(year=2021, month=9))]
    # Two current jobs share only today, which is no shared bound.
    assert _overlaps(
        _assertion("work_period", _ym(2019, 1), _open(), quote="Công ty A"),
        _assertion("work_period", _ym(2025, 2), _open(), quote="Dạy thêm buổi tối"),
    ) == [(Month(year=2025, month=2), TODAY)]
    # Crossing spans that share no bound stay an overlap.
    assert _overlaps(
        _assertion("work_period", _ym(2020, 1), _ym(2022, 6)),
        _assertion("work_period", _ym(2022, 1), _ym(2023, 6)),
    ) == [(Month(year=2022, month=1), Month(year=2022, month=6))]


def test_the_development_promotion_cv_has_no_overlap() -> None:
    # g6_logistics/cv04: "06/2024 – nay" with the bullet "06/2024 – 12/2024" under it.
    root = Path(__file__).resolve().parents[2]
    cv = json.loads(
        (
            root / "tests/fixtures/ai/corpus/dev/g6_logistics/cvs/cv04_dispatch_to_warehouse.json"
        ).read_text(encoding="utf-8")
    )
    pages = [
        Page(page=number, state="extracted", text="\n".join(lines), reason=None)
        for number, lines in enumerate(cv["pages"], start=1)
    ]
    result = build(normalize_pdf_pages(pages, content_digest="dev").assertions, today=TODAY)
    assert [note.code for note in result.notes] == []
    assert [span.kind for span in result.spans].count("work") == 3


def test_a_heading_with_its_current_or_middle_roles_is_one_job() -> None:
    # A heading open to today and its roles, the last one current.
    assert not _overlaps(
        _assertion("work_period", _ym(2019, 6), _open(), quote="Công ty A, 06/2019 – nay"),
        _assertion("work_period", _ym(2019, 6), _ym(2021, 12), quote="- Nhân viên"),
        _assertion("work_period", _ym(2022, 1), _open(), quote="- Trưởng nhóm"),
    )
    # A closed heading and three roles: the middle one shares no bound with it.
    assert not _overlaps(
        _assertion("work_period", _ym(2015, 1), _ym(2023, 12), quote="Công ty A"),
        _assertion("work_period", _ym(2015, 1), _ym(2017, 12), quote="- Nhân viên"),
        _assertion("work_period", _ym(2018, 1), _ym(2020, 12), quote="- Tổ trưởng"),
        _assertion("work_period", _ym(2021, 1), _ym(2023, 12), quote="- Trưởng phòng"),
    )


def test_a_side_job_beside_a_heading_and_its_roles_is_one_overlap() -> None:
    assert _overlaps(
        _assertion("work_period", _ym(2019, 6), _ym(2023, 12), quote="Công ty A"),
        _assertion("work_period", _ym(2019, 6), _ym(2021, 12), quote="- Nhân viên"),
        _assertion("work_period", _ym(2022, 1), _ym(2023, 12), quote="- Trưởng nhóm"),
        _assertion("work_period", _ym(2021, 1), _ym(2022, 6), quote="Cộng tác viên công ty B"),
    ) == [(Month(year=2021, month=1), Month(year=2022, month=6))]


def test_a_heading_and_its_line_count_as_one_short_job() -> None:
    result = build(
        [
            _assertion("work_period", _ym(2024, 1), _ym(2024, 3), quote="Công ty A"),
            _assertion("work_period", _ym(2024, 1), _ym(2024, 3), quote="- Nhân viên"),
            _assertion("work_period", _ym(2024, 5), _ym(2024, 8), quote="Công ty B"),
            _assertion("work_period", _ym(2024, 9), _open(), quote="Công ty C"),
        ],
        today=TODAY,
    )
    assert [note.code for note in result.notes] == []


def test_a_span_within_one_month_or_one_year_is_read() -> None:
    result = build(
        [
            _assertion("work_period", _ym(2019, 1), _ym(2020, 12), quote="Công ty A"),
            _assertion("work_period", _y(2021), _y(2021), chronology="unknown", quote="Công ty B"),
            _assertion(
                "work_period", _ym(2022, 1), _ym(2022, 1), chronology="unknown", quote="Thời vụ"
            ),
            _assertion("work_period", _ym(2022, 2), _open(), quote="Công ty C"),
        ],
        today=TODAY,
    )
    assert [(s.quote, s.start, s.end, s.approximate) for s in result.spans] == [
        ("Công ty A", Month(year=2019, month=1), Month(year=2020, month=12), False),
        ("Công ty B", Month(year=2021, month=1), Month(year=2021, month=12), True),
        ("Thời vụ", Month(year=2022, month=1), Month(year=2022, month=1), False),
        ("Công ty C", Month(year=2022, month=2), TODAY, False),
    ]
    assert result.notes == ()


def test_months_after_today_are_not_time_worked() -> None:
    result = build(
        [
            _assertion("work_period", _ym(2024, 1), _ym(2027, 6), quote="Hợp đồng tới 06/2027"),
            _assertion("work_period", _ym(2027, 9), _ym(2028, 1), quote="Đã nhận việc"),
        ],
        today=TODAY,
    )
    # 01/2024–11/2026; the planned job counts nothing yet.
    assert result.work_months == 35
    assert len(result.spans) == 2


def test_repeated_lines_count_once_and_a_date_stuffed_cv_is_capped() -> None:
    twice = build(
        [
            _assertion("work_period", _ym(2018, 1), _ym(2020, 12), quote="Công ty A"),
            _assertion("work_period", _ym(2018, 1), _ym(2020, 12), quote="Công ty A", page=2),
        ],
        today=TODAY,
    )
    assert len(twice.spans) == 1
    assert twice.omitted == 0

    stuffed = build(
        [
            _assertion("work_period", _ym(1900 + i // 12, i % 12 + 1), _ym(2026, 1), quote=str(i))
            for i in range(MAX_SPANS + 50)
        ],
        today=TODAY,
    )
    assert len(stuffed.spans) == MAX_SPANS
    assert stuffed.omitted == 50
    # The latest lines stay.
    assert stuffed.spans[-1].quote == str(MAX_SPANS + 49)


def test_a_guest_lecture_beside_a_promotion_is_the_only_overlap() -> None:
    # The lecture overlaps the current role; the roles are still one job with the heading.
    assert _overlaps(
        _assertion("work_period", _ym(2019, 6), _open(), quote="Công ty TNHH ABC"),
        _assertion("work_period", _ym(2019, 6), _ym(2021, 12), quote="- Nhân viên kinh doanh"),
        _assertion("work_period", _ym(2022, 1), _open(), quote="- Trưởng nhóm kinh doanh"),
        _assertion("work_period", _ym(2023, 3), _ym(2023, 8), quote="Giảng viên thỉnh giảng"),
    ) == [(Month(year=2023, month=3), Month(year=2023, month=8))]
    # A closed heading, three roles and a side job beside the first one.
    assert _overlaps(
        _assertion("work_period", _ym(2015, 1), _ym(2023, 12), quote="Công ty A"),
        _assertion("work_period", _ym(2015, 1), _ym(2017, 12), quote="- Nhân viên"),
        _assertion("work_period", _ym(2018, 1), _ym(2020, 12), quote="- Tổ trưởng"),
        _assertion("work_period", _ym(2021, 1), _ym(2023, 12), quote="- Trưởng phòng"),
        _assertion("work_period", _ym(2019, 3), _ym(2019, 10), quote="Cộng tác viên B"),
    ) == [(Month(year=2019, month=3), Month(year=2019, month=10))]


def test_roles_that_both_write_the_handover_month_are_one_job() -> None:
    assert not _overlaps(
        _assertion("work_period", _ym(2019, 6), _open(), quote="Công ty TNHH ABC"),
        _assertion("work_period", _ym(2019, 6), _ym(2021, 12), quote="- Nhân viên kinh doanh"),
        _assertion("work_period", _ym(2021, 12), _open(), quote="- Trưởng nhóm kinh doanh"),
    )


def test_a_year_only_heading_is_not_compared_in_its_edge_years() -> None:
    # "Công ty A (2018 – 2022)" says nothing about which months of 2018: a job held in 2018
    # is not called an overlap on a guess. Its role is part of the same job.
    assert not _overlaps(
        _assertion("work_period", _y(2018), _y(2022), quote="Công ty A (2018 – 2022)"),
        _assertion("work_period", _ym(2018, 1), _ym(2020, 6), quote="- Kỹ sư phần mềm"),
        _assertion("work_period", _ym(2018, 3), _ym(2018, 9), quote="Công ty B"),
    )


def test_a_year_only_heading_with_part_of_its_roles_still_meets_a_side_job() -> None:
    # Only the first role is dated; the heading stays the job, so a side job in 2021 (an
    # interior year) is an overlap.
    assert _overlaps(
        _assertion("work_period", _y(2018), _y(2023), quote="Công ty A, 2018 – 2023"),
        _assertion("work_period", _ym(2018, 1), _ym(2019, 6), quote="- Nhân viên"),
        _assertion("work_period", _ym(2021, 3), _ym(2021, 12), quote="Cộng tác viên công ty B"),
    ) == [(Month(year=2021, month=3), Month(year=2021, month=12))]


def test_a_year_only_heading_and_its_mid_year_roles_are_one_job() -> None:
    assert not _overlaps(
        _assertion("work_period", _y(2019), _open(), quote="Công ty TNHH Minh Phát, 2019 – nay"),
        _assertion("work_period", _ym(2019, 6), _ym(2021, 12), quote="- Nhân viên kinh doanh"),
        _assertion("work_period", _ym(2022, 1), _open(), quote="- Trưởng nhóm kinh doanh"),
    )
    # Promotions under a year-only heading are not short jobs either.
    result = build(
        [
            _assertion("work_period", _y(2020), _y(2023), quote="Công ty Sao Mai, 2020 – 2023"),
            _assertion("work_period", _ym(2020, 1), _ym(2020, 3), quote="- Thực tập sinh"),
            _assertion("work_period", _ym(2020, 4), _ym(2020, 8), quote="- Thử việc"),
            _assertion("work_period", _ym(2020, 9), _ym(2021, 1), quote="- Lập trình viên"),
            _assertion("work_period", _ym(2021, 2), _ym(2023, 12), quote="- Trưởng nhóm"),
            _assertion("work_period", _ym(2024, 1), _open(), quote="Công ty Delta"),
        ],
        today=TODAY,
    )
    assert result.notes == ()


def test_month_dated_roles_date_their_year_only_heading() -> None:
    # The roles chain through "2018 – 2023" with months, so a job beside it in an edge year
    # is compared month by month, and the company stays one job.
    assert _overlaps(
        _assertion("work_period", _y(2018), _y(2023), quote="Công ty A, 2018 – 2023"),
        _assertion("work_period", _ym(2018, 1), _ym(2020, 6), quote="- Nhân viên"),
        _assertion("work_period", _ym(2020, 7), _ym(2023, 12), quote="- Trưởng nhóm"),
        _assertion("work_period", _ym(2022, 6), _ym(2023, 6), quote="Cộng tác viên công ty B"),
    ) == [(Month(year=2022, month=6), Month(year=2023, month=6))]
    assert _overlaps(
        _assertion("work_period", _y(2018), _y(2022), quote="Công ty A, 2018 – 2022"),
        _assertion("work_period", _ym(2018, 1), _ym(2020, 6), quote="- Kỹ sư phần mềm"),
        _assertion("work_period", _ym(2020, 7), _ym(2022, 12), quote="- Trưởng nhóm"),
        _assertion("work_period", _ym(2018, 3), _ym(2019, 9), quote="Freelance công ty B"),
    ) == [(Month(year=2018, month=3), Month(year=2019, month=9))]
    assert _overlaps(
        _assertion("work_period", _y(2019), _open(), quote="Công ty A, 2019 – nay"),
        _assertion("work_period", _ym(2019, 1), _ym(2021, 12), quote="- Nhân viên"),
        _assertion("work_period", _ym(2022, 1), _open(), quote="- Trưởng nhóm"),
        _assertion("work_period", _ym(2019, 6), _ym(2021, 3), quote="Cộng tác viên công ty B"),
    ) == [(Month(year=2019, month=6), Month(year=2021, month=3))]


def test_a_side_job_starting_in_the_handover_month_leaves_the_chain_whole() -> None:
    assert _overlaps(
        _assertion("work_period", _ym(2019, 1), _open(), quote="Công ty TNHH ABC"),
        _assertion("work_period", _ym(2019, 1), _ym(2020, 12), quote="- Nhân viên"),
        _assertion("work_period", _ym(2021, 1), _ym(2021, 12), quote="- Tổ trưởng"),
        _assertion("work_period", _ym(2022, 1), _open(), quote="- Trưởng phòng"),
        _assertion("work_period", _ym(2021, 1), _ym(2022, 6), quote="Cộng tác viên công ty B"),
    ) == [(Month(year=2021, month=1), Month(year=2022, month=6))]


def test_a_date_stuffed_cv_shows_a_bounded_number_of_notes() -> None:
    # 300 jobs, each a month after the previous and 151 months long: no line is inside
    # another, so nearly every pair overlaps.
    result = build(
        [
            _assertion(
                "work_period",
                _ym(2000 + i // 12, i % 12 + 1),
                _ym(2000 + (i + 150) // 12, (i + 150) % 12 + 1),
                quote=f"Công ty {i}",
            )
            for i in range(300)
        ],
        today=Month(year=2030, month=1),
    )
    assert len(result.notes) == MAX_NOTES
    assert result.notes_omitted > 1000
    assert result.omitted == 100


def test_work_overlapping_education_or_year_only_work_emits_no_overlap() -> None:
    part_time_during_school = build(
        [
            _assertion("education", _ym(2019, 9), _ym(2023, 6)),
            _assertion("work_period", _ym(2022, 1), _ym(2022, 12)),
        ],
        today=TODAY,
    )
    assert part_time_during_school.notes == ()
    assert part_time_during_school.work_months == 12

    concurrent_education = build(
        [
            _assertion("education", _ym(2019, 9), _ym(2023, 6), quote="Đại học"),
            _assertion("education", _ym(2021, 1), _ym(2022, 6), quote="Chứng chỉ"),
        ],
        today=TODAY,
    )
    assert concurrent_education.notes == ()
    assert concurrent_education.work_months == 0

    both_year_only = build(
        [
            _assertion("work_period", _y(2021), _y(2022)),
            _assertion("work_period", _y(2022), _y(2024)),
        ],
        today=TODAY,
    )
    assert both_year_only.notes == ()

    left_year_only = build(
        [
            _assertion("work_period", _y(2021), _y(2023)),
            _assertion("work_period", _ym(2023, 3), _ym(2024, 8)),
        ],
        today=TODAY,
    )
    assert left_year_only.notes == ()

    right_year_only = build(
        [
            _assertion("work_period", _ym(2021, 1), _ym(2022, 6)),
            _assertion("work_period", _y(2022), _y(2024)),
        ],
        today=TODAY,
    )
    assert right_year_only.notes == ()


@pytest.mark.parametrize("chronology", ["ordered", "unknown"])
def test_open_ended_year_only_period_resolves_to_today(chronology: Chronology) -> None:
    # pdf_normalization emits chronology="unknown" for open ends because it has no today.
    result = build(
        [
            _assertion(
                "work_period",
                _y(2021),
                _open("nay"),
                chronology=chronology,
                quote="Kỹ sư phần mềm, 2021 – nay",
            )
        ],
        today=TODAY,
    )
    assert result.notes == ()
    assert result.work_months == 71
    assert result.spans == (
        Span(
            kind="work",
            start=Month(year=2021, month=1),
            end=Month(year=2026, month=11),
            open_ended=True,
            approximate=True,
            quote="Kỹ sư phần mềm, 2021 – nay",
            page=1,
        ),
    )


def test_open_ended_month_precise_and_future_start() -> None:
    precise = build(
        [
            _assertion(
                "work_period",
                _ym(2022, 4),
                _open("nay"),
                chronology="unknown",
                quote="Công ty X, 04/2022 – nay",
            )
        ],
        today=TODAY,
    )
    assert precise.notes == ()
    assert precise.spans == (
        Span(
            kind="work",
            start=Month(year=2022, month=4),
            end=Month(year=2026, month=11),
            open_ended=True,
            approximate=False,
            quote="Công ty X, 04/2022 – nay",
            page=1,
        ),
    )
    assert precise.work_months == 56

    future_start = build(
        [
            _assertion(
                "work_period",
                _ym(2027, 5),
                _open("nay"),
                chronology="unknown",
                quote="Công ty Y, 05/2027 – nay",
            )
        ],
        today=TODAY,
    )
    assert future_start.spans == ()
    assert future_start.work_months == 0
    assert future_start.notes == (
        Note(
            code="UNORDERED",
            start=None,
            end=None,
            months=None,
            text="Chưa đọc được mốc thời gian của: «Công ty Y, 05/2027 – nay».",
        ),
    )


def test_work_months_union_counts_inclusive_and_never_double_counts() -> None:
    # Inclusive single year: 01/2020 through 12/2020 is 12 months.
    full_year = build(
        [_assertion("work_period", _ym(2020, 1), _ym(2020, 12))],
        today=TODAY,
    )
    assert full_year.work_months == 12

    single_month = build(
        [_assertion("work_period", _ym(2021, 5), _ym(2021, 5))],
        today=TODAY,
    )
    assert single_month.work_months == 1

    # Overlapping pair: 28 + 24 - 4 = 48 months.
    overlapping = build(
        [
            _assertion("work_period", _ym(2021, 1), _ym(2023, 4)),
            _assertion("work_period", _ym(2023, 1), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert overlapping.work_months == 48

    # Nested and chained overlaps collapse to 01/2020–06/2023 (42 months).
    nested = build(
        [
            _assertion("work_period", _ym(2020, 1), _ym(2022, 12)),
            _assertion("work_period", _ym(2020, 6), _ym(2021, 5)),
            _assertion("work_period", _ym(2022, 1), _ym(2023, 6)),
        ],
        today=TODAY,
    )
    assert nested.work_months == 42


def test_short_spells_run_rules() -> None:
    three_short = build(
        [
            _assertion("work_period", _ym(2022, 1), _ym(2022, 4), quote="Job 1"),
            _assertion("work_period", _ym(2022, 5), _ym(2022, 9), quote="Job 2"),
            _assertion("work_period", _ym(2022, 10), _ym(2022, 12), quote="Job 3"),
        ],
        today=TODAY,
    )
    assert three_short.notes == (
        Note(
            code="SHORT_SPELLS",
            start=Month(year=2022, month=1),
            end=Month(year=2022, month=12),
            months=None,
            text="3 vị trí liên tiếp, mỗi vị trí dưới 6 tháng.",
        ),
    )

    two_short = build(
        [
            _assertion("work_period", _ym(2022, 1), _ym(2022, 4)),
            _assertion("work_period", _ym(2022, 5), _ym(2022, 9)),
        ],
        today=TODAY,
    )
    assert two_short.notes == ()

    # Exactly 6 months is not strictly less than short_spell_months=6 and breaks the run.
    broken_by_six_months = build(
        [
            _assertion("work_period", _ym(2021, 1), _ym(2021, 5)),  # 5 months
            _assertion("work_period", _ym(2021, 6), _ym(2021, 11)),  # 6 months
            _assertion("work_period", _ym(2021, 12), _ym(2022, 3)),  # 4 months
            _assertion("work_period", _ym(2022, 4), _ym(2022, 8)),  # 5 months
        ],
        today=TODAY,
    )
    assert broken_by_six_months.notes == ()

    four_short = build(
        [
            _assertion("work_period", _ym(2022, 1), _ym(2022, 3)),
            _assertion("work_period", _ym(2022, 4), _ym(2022, 7)),
            _assertion("work_period", _ym(2022, 8), _ym(2022, 10)),
            _assertion("work_period", _ym(2022, 11), _ym(2023, 2)),
        ],
        today=TODAY,
    )
    assert four_short.notes == (
        Note(
            code="SHORT_SPELLS",
            start=Month(year=2022, month=1),
            end=Month(year=2023, month=2),
            months=None,
            text="4 vị trí liên tiếp, mỗi vị trí dưới 6 tháng.",
        ),
    )

    # Short courses are education, not work spells.
    three_short_courses = build(
        [
            _assertion("education", _ym(2022, 1), _ym(2022, 3)),
            _assertion("education", _ym(2022, 4), _ym(2022, 6)),
            _assertion("education", _ym(2022, 7), _ym(2022, 9)),
        ],
        today=TODAY,
    )
    assert three_short_courses.notes == ()

    custom_thresholds = build(
        [
            _assertion("work_period", _ym(2022, 1), _ym(2022, 3)),
            _assertion("work_period", _ym(2022, 4), _ym(2022, 6)),
        ],
        today=TODAY,
        short_spell_months=4,
        short_spell_run=2,
    )
    assert custom_thresholds.notes == (
        Note(
            code="SHORT_SPELLS",
            start=Month(year=2022, month=1),
            end=Month(year=2022, month=6),
            months=None,
            text="2 vị trí liên tiếp, mỗi vị trí dưới 4 tháng.",
        ),
    )


def test_a_current_job_is_never_a_short_spell() -> None:
    # Someone who started their current job three months ago has not left it after three.
    timeline = build(
        [
            _assertion("work_period", _ym(2025, 10), _ym(2026, 1)),
            _assertion("work_period", _ym(2026, 2), _ym(2026, 6)),
            _assertion("work_period", _ym(2026, 8), _open()),
        ],
        today=TODAY,
    )
    assert [note.code for note in timeline.notes] == []
    assert timeline.spans[-1].open_ended


def test_negated_periods_are_left_out() -> None:
    timeline = build(
        [
            _assertion("work_period", _ym(2020, 1), _ym(2021, 12)),
            _assertion("work_period", _ym(2022, 1), _ym(2023, 12), polarity="negated"),
            _assertion("work_period", _ym(2024, 1), _ym(2024, 12)),
        ],
        today=TODAY,
    )
    assert len(timeline.spans) == 2
    assert timeline.work_months == 36
    assert [note.code for note in timeline.notes] == ["GAP"]


def test_a_dated_break_or_project_is_shown_and_is_no_gap() -> None:
    # From pdf-normalization-v2 a dated career break is job_text, not work: the CV says what
    # the candidate did then, so the time is no gap, nor is it counted as work.
    timeline = build(
        [
            _assertion("work_period", _ym(2019, 1), _ym(2022, 2)),
            _assertion(
                "job_text",
                _ym(2022, 3),
                _ym(2022, 8),
                quote="03/2022 – 08/2022: nghỉ việc để điều trị",
            ),
            _assertion("work_period", _ym(2022, 9), _open()),
            _assertion("job_text", _ym(2020, 1), _ym(2020, 6), quote="Dự án X 01/2020 – 06/2020"),
            _assertion("job_text", _y(2024), _y(2023), chronology="reversed", quote="Dự án ngược"),
        ],
        today=TODAY,
    )
    assert [(span.kind, span.start, span.end) for span in timeline.spans] == [
        ("work", Month(year=2019, month=1), Month(year=2022, month=2)),
        ("other", Month(year=2020, month=1), Month(year=2020, month=6)),
        ("other", Month(year=2022, month=3), Month(year=2022, month=8)),
        ("work", Month(year=2022, month=9), TODAY),
    ]
    assert timeline.work_months == 38 + 51
    # Neither a gap nor an overlap with the job around the project, and no note for an
    # unreadable period of something that is not a job.
    assert timeline.notes == ()


def test_unordered_undated_and_ignored_assertions() -> None:
    assertions = [
        _assertion(
            "work_period",
            _y(2024),
            _y(2023),
            chronology="reversed",
            quote="Công ty ngược, 2024 – 2023",
        ),
        _assertion(
            "work_period",
            _ambiguous("03/04/2022"),
            _open("hiện tại"),
            chronology="unknown",
            quote="Công ty mơ hồ, 03/04/2022 – hiện tại",
        ),
        _assertion(
            "work_period",
            _open("hiện tại"),
            _y(2024),
            chronology="unknown",
            quote="Mốc mở ở đầu, hiện tại – 2024",
        ),
        _assertion(
            "work_period",
            _open("hiện tại"),
            _y(2024),
            chronology="reversed",
            quote="Mốc mở ngược, hiện tại – 2024",
        ),
        _assertion(
            "work_period",
            DatePart(source="??/2022", precision="month", year=2022, month=None),
            _ym(2023, 6),
            chronology="ordered",
            quote="Thiếu tháng đầu",
        ),
        # Non-work/non-education kinds and period=None assertions must be ignored.
        _assertion("skill", quote="Python"),
        _assertion("quantity", quote="3 năm"),
        _assertion("contact", quote="candidate@example.invalid"),
        _assertion("private", quote="Địa chỉ: Hà Nội"),
        _assertion("job_text", quote="Dự án nội bộ không có mốc"),
        _assertion("work_period", quote="Kinh nghiệm không có mốc"),
        _assertion("education", quote="Đại học không có mốc"),
    ]
    result = build(assertions, today=TODAY)
    assert result.spans == ()
    assert result.work_months == 0
    assert sorted((note.code, note.text) for note in result.notes) == sorted(
        [
            ("UNORDERED", "Chưa đọc được mốc thời gian của: «Công ty ngược, 2024 – 2023»."),
            ("UNDATED", "Chưa đọc được mốc thời gian của: «Công ty mơ hồ, 03/04/2022 – hiện tại»."),
            ("UNDATED", "Chưa đọc được mốc thời gian của: «Mốc mở ở đầu, hiện tại – 2024»."),
            ("UNORDERED", "Chưa đọc được mốc thời gian của: «Mốc mở ngược, hiện tại – 2024»."),
            ("UNDATED", "Chưa đọc được mốc thời gian của: «Thiếu tháng đầu»."),
        ]
    )
    assert all(
        note.start is None and note.end is None and note.months is None for note in result.notes
    )


def test_long_quote_excerpt_collapses_whitespace_and_truncates() -> None:
    long_quote = "   Kinh   nghiệm   làm   việc   " + ("rất dài " * 15) + "2024 – 2023"
    result = build(
        [
            _assertion(
                "work_period",
                _y(2024),
                _y(2023),
                chronology="reversed",
                quote=long_quote,
            )
        ],
        today=TODAY,
    )
    assert len(result.notes) == 1
    note = result.notes[0]
    assert note.code == "UNORDERED"
    prefix = "Chưa đọc được mốc thời gian của: «"
    suffix = "»."
    assert note.text.startswith(prefix) and note.text.endswith(suffix)
    excerpt = note.text.removeprefix(prefix).removesuffix(suffix)
    assert "  " not in excerpt
    assert excerpt.endswith("…")
    assert len(excerpt) <= 80


def test_order_independence_for_reversed_and_permuted_inputs() -> None:
    assertions = [
        _assertion("education", _ym(2015, 9), _ym(2019, 6), quote="Đại học"),
        _assertion("work_period", _ym(2019, 7), _ym(2021, 2), quote="Công ty 1"),
        _assertion("work_period", _ym(2021, 11), _ym(2022, 2), quote="Công ty 2"),
        _assertion("work_period", _ym(2022, 3), _ym(2022, 6), quote="Công ty 3"),
        _assertion("work_period", _ym(2022, 7), _ym(2022, 10), quote="Công ty 4"),
        _assertion("work_period", _ym(2022, 11), _ym(2024, 4), quote="Công ty 5"),
        _assertion("work_period", _ym(2024, 1), _ym(2025, 12), quote="Công ty 6"),
        _assertion(
            "work_period",
            _y(2024),
            _y(2023),
            chronology="reversed",
            quote="Mốc ngược 2024 – 2023",
        ),
        _assertion(
            "work_period",
            _ambiguous("03/04/2022"),
            _open("hiện tại"),
            chronology="unknown",
            quote="Mốc mơ hồ 03/04/2022 – hiện tại",
        ),
    ]
    baseline = build(assertions, today=TODAY)
    assert build(list(reversed(assertions)), today=TODAY) == baseline

    rng = random.Random(20261106)  # noqa: S311 - reproducible test shuffles, not security
    for _ in range(10):
        shuffled = list(assertions)
        rng.shuffle(shuffled)
        assert build(shuffled, today=TODAY) == baseline


def test_contract_models_are_frozen_forbid_extra_and_validate_bounds() -> None:
    month = Month(year=2024, month=6)
    span = Span(
        kind="work",
        start=month,
        end=month,
        open_ended=False,
        approximate=False,
        quote="Công ty A",
        page=1,
    )
    note = Note(code="GAP", start=month, end=month, months=6, text="Thông tin thử nghiệm.")
    timeline = Timeline(version=VERSION, spans=(span,), work_months=1, notes=(note,))

    for model, attr, value in (
        (month, "month", 7),
        (span, "page", 2),
        (note, "months", 8),
        (timeline, "work_months", 2),
    ):
        with pytest.raises(ValidationError):
            setattr(model, attr, value)

    with pytest.raises(ValidationError):
        Month.model_validate({"year": 2024, "month": 6, "extra_field": 1})
    with pytest.raises(ValidationError):
        Span.model_validate({**span.model_dump(), "extra_field": 1})
    with pytest.raises(ValidationError):
        Note.model_validate({**note.model_dump(), "extra_field": 1})
    with pytest.raises(ValidationError):
        Timeline.model_validate({**timeline.model_dump(), "extra_field": 1})

    for bad_month in (0, 13, -1):
        with pytest.raises(ValidationError):
            Month(year=2024, month=bad_month)

    with pytest.raises(ValueError):
        build([], today=TODAY, gap_months=0)
    with pytest.raises(ValueError):
        build([], today=TODAY, gap_months=-2)
    with pytest.raises(ValueError):
        build([], today=TODAY, overlap_months=0)
    with pytest.raises(ValueError):
        build([], today=TODAY, short_spell_months=0)
    with pytest.raises(ValueError):
        build([], today=TODAY, short_spell_run=0)


def test_all_note_codes_contain_no_banned_words() -> None:
    scenarios = [
        # GAP
        [
            _assertion("work_period", _ym(2020, 1), _ym(2022, 2), quote="Công ty A"),
            _assertion("work_period", _ym(2022, 11), _ym(2024, 12), quote="Công ty B"),
        ],
        # OVERLAP
        [
            _assertion("work_period", _ym(2021, 1), _ym(2023, 4), quote="Công ty C"),
            _assertion("work_period", _ym(2023, 1), _ym(2024, 12), quote="Công ty D"),
        ],
        # SHORT_SPELLS
        [
            _assertion("work_period", _ym(2022, 1), _ym(2022, 4), quote="Công ty E"),
            _assertion("work_period", _ym(2022, 5), _ym(2022, 8), quote="Công ty F"),
            _assertion("work_period", _ym(2022, 9), _ym(2022, 12), quote="Công ty G"),
        ],
        # UNORDERED + UNDATED
        [
            _assertion(
                "work_period",
                _y(2024),
                _y(2023),
                chronology="reversed",
                quote="Công ty H, 2024 – 2023",
            ),
            _assertion(
                "work_period",
                _ambiguous("03/04/2022"),
                _open("hiện tại"),
                chronology="unknown",
                quote="Công ty I, 03/04/2022 – hiện tại",
            ),
        ],
    ]
    all_notes = [note for batch in scenarios for note in build(batch, today=TODAY).notes]
    assert {note.code for note in all_notes} == {
        "GAP",
        "OVERLAP",
        "SHORT_SPELLS",
        "UNORDERED",
        "UNDATED",
    }
    for note in all_notes:
        lowered = note.text.casefold()
        for banned in BANNED_PHRASES:
            assert banned not in lowered, f"Found banned phrase {banned!r} in {note.text!r}"


def test_end_to_end_with_pdf_normalization_open_ended_vietnamese_cv() -> None:
    pages: list[Page] = [
        {
            "page": 1,
            "state": "extracted",
            "text": "\n".join(
                [
                    "Học vấn",
                    "Đại học Bách Khoa Hà Nội, 09/2016 - 06/2020",
                    "Kinh nghiệm làm việc",
                    "Công ty Alpha, 07/2020 - 12/2020",
                    "Công ty Beta, 2021 – hiện tại",
                    "Dự án",
                    "Hệ thống kho vận, 03/2022 - 09/2022",
                    "Kỹ năng",
                    "Python, PostgreSQL",
                ]
            ),
            "reason": None,
        }
    ]
    extraction = normalize_pdf_pages(pages, content_digest="e2e-open")
    open_assertions = [
        item
        for item in extraction.assertions
        if item.kind == "work_period"
        and item.period is not None
        and item.period.end.precision == "open"
    ]
    assert len(open_assertions) == 1
    assert open_assertions[0].period is not None
    assert open_assertions[0].period.chronology == "unknown"

    result = build(extraction.assertions, today=TODAY)
    assert result.notes == ()
    assert len(result.spans) == 4
    assert result.spans[0].kind == "education"
    assert result.spans[0].start == Month(year=2016, month=9)
    assert result.spans[0].end == Month(year=2020, month=6)

    assert result.spans[1].kind == "work"
    assert result.spans[1].start == Month(year=2020, month=7)
    assert result.spans[1].end == Month(year=2020, month=12)
    assert result.spans[1].open_ended is False
    assert result.spans[1].approximate is False

    assert result.spans[2].kind == "work"
    assert result.spans[2].start == Month(year=2021, month=1)
    assert result.spans[2].end == Month(year=2026, month=11)
    assert result.spans[2].open_ended is True
    assert result.spans[2].approximate is True

    # The dated project is shown but is no work of its own.
    assert result.spans[3].kind == "other"
    assert result.spans[3].start == Month(year=2022, month=3)
    assert result.spans[3].end == Month(year=2022, month=9)
    # 07/2020–12/2020 (6) + 01/2021–11/2026 (71) = 77.
    assert result.work_months == 77


def test_end_to_end_with_pdf_normalization_gap_undated_and_unordered() -> None:
    pages: list[Page] = [
        {
            "page": 1,
            "state": "extracted",
            "text": "\n".join(
                [
                    "Kinh nghiệm",
                    "Công ty A, 01/2020 - 02/2022",
                    "Công ty B, 11/2022 - 06/2024",
                    "Công ty C, 03/04/2025 – hiện tại",
                    "Công ty D, 2024 – 2023",
                ]
            ),
            "reason": None,
        }
    ]
    extraction = normalize_pdf_pages(pages, content_digest="e2e-notes")
    result = build(extraction.assertions, today=TODAY)
    assert len(result.spans) == 2
    assert result.work_months == 46
    assert {note.code for note in result.notes} == {"GAP", "UNDATED", "UNORDERED"}
    gap_note = next(note for note in result.notes if note.code == "GAP")
    assert gap_note == Note(
        code="GAP",
        start=Month(year=2022, month=3),
        end=Month(year=2022, month=10),
        months=8,
        text=(
            "Khoảng 8 tháng (03/2022–10/2022) CV chưa ghi hoạt động. Có thể hỏi thêm khi phỏng vấn."
        ),
    )


def test_short_spells_start_uses_refined_month_from_year_only_heading() -> None:
    assertions = [
        _assertion("work_period", _y(2020), _y(2020), quote="Công ty A: 2020 – 2020"),
        _assertion(
            "work_period", _ym(2020, 10), _ym(2020, 12), quote="Nhân viên A: 10/2020 – 12/2020"
        ),
        _assertion("work_period", _ym(2021, 1), _ym(2021, 3), quote="Công ty B: 01/2021 – 03/2021"),
        _assertion("work_period", _ym(2021, 4), _ym(2021, 6), quote="Công ty C: 04/2021 – 06/2021"),
    ]
    result = build(assertions, today=TODAY)
    short = [note for note in result.notes if note.code == "SHORT_SPELLS"]
    assert len(short) == 1
    assert short[0].start == Month(year=2020, month=10)
    assert short[0].end == Month(year=2021, month=6)
