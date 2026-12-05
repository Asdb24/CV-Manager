"""Periods of current jobs, career breaks, positional words and section headings in Vietnamese CVs.

Each case comes from the 24 development CVs (tests/fixtures/ai/corpus/dev), where the timeline
review (G6, 04/12/2026) found the parser losing or misfiling the period.
"""

from __future__ import annotations

from cv_worker.pdf_normalization import Assertion, Extraction, normalize_pdf_pages
from cv_worker.pdf_text import Page


def _normalized(*lines: str) -> Extraction:
    page = Page(page=1, state="extracted", text="\n".join(lines), reason=None)
    return normalize_pdf_pages([page], content_digest="0" * 64)


def _dated(extraction: Extraction) -> list[Assertion]:
    return [item for item in extraction.assertions if item.period is not None]


def test_a_current_job_ending_nay_keeps_its_period() -> None:
    extraction = _normalized(
        "KINH NGHIỆM LÀM VIỆC",
        "Công ty Cổ phần Mẫu, 04/2022 – nay",
        "Công ty TNHH Mẫu, 2019 đến nay",
        "Cửa hàng Mẫu, 01/2018 – Hiện nay",
        "Sample Ltd, 2016 – now",
    )
    dated = _dated(extraction)
    assert [item.kind for item in dated] == ["work_period"] * 4
    assert [
        (item.period.start.source, item.period.end.precision) for item in dated if item.period
    ] == [
        ("04/2022", "open"),
        ("2019", "open"),
        ("01/2018", "open"),
        ("2016", "open"),
    ]


def test_a_career_break_is_not_a_work_period() -> None:
    extraction = _normalized(
        "KINH NGHIỆM LÀM VIỆC",
        "03/2022 – 08/2022: nghỉ việc để điều trị và phục hồi sau phẫu thuật cột sống.",
        "07/2019 – 12/2019: tạm nghỉ 6 tháng để chăm con nhỏ.",
        "11/2023 – 05/2024: Tạm nghỉ làm để chăm sóc gia đình.",
        "01/2020 – 12/2022: giảm tỷ lệ nghỉ việc của nhà máy từ 12% xuống 7%.",
    )
    dated = _dated(extraction)
    assert [(item.kind, item.period.start.source) for item in dated if item.period] == [
        ("job_text", "03/2022"),
        ("job_text", "07/2019"),
        ("job_text", "11/2023"),
        ("work_period", "01/2020"),
    ]


def test_a_positional_word_does_not_qualify_a_period() -> None:
    # "trên bàn thực hành" is "on the bench", not "over N"; "dưới sự hướng dẫn" is "under the
    # guidance of". Before a number the same words still qualify it ("Trên 5 năm").
    extraction = _normalized(
        "HỌC VẤN",
        "Khóa Điện công nghiệp, 03/2025 – 08/2025: đấu mạch sao – tam giác trên bàn thực hành.",
        "Thực tập 06/2024 – 08/2024 dưới sự hướng dẫn của kỹ sư trưởng.",
        "Trên 5 năm, 2018 – 2023",
        "Hơn 3 năm kế toán, 2019 – 2022",
    )
    dated = _dated(extraction)
    assert [(item.kind, item.period.start.source) for item in dated if item.period] == [
        ("education", "03/2025"),
        ("education", "06/2024"),
    ]


def test_a_qualifier_still_bounds_a_number_behind_punctuation() -> None:
    # Codex review of PR #28: "About (5 years)" and "Khoảng: 5 năm" are approximate, so the
    # duration must stay source text and never become an exact 60 months.
    extraction = _normalized(
        "KINH NGHIỆM LÀM VIỆC",
        "About (5 years) of experience",
        "Khoảng: 5 năm kinh nghiệm",
        "Trên ~3 năm quản lý kho",
        'Hơn "2" năm bán hàng',
        # A bound after the number, with words after it (second Codex review of PR #28).
        "5 years and over working with Python",
        "5 years or above in accounting",
        "4 năm hoặc hơn ở vị trí kế toán",
    )
    assert [item.quantity for item in extraction.assertions if item.quantity] == []


def test_more_vietnamese_section_headings() -> None:
    extraction = _normalized(
        "KINH NGHIỆM LÀM VIỆC",
        "Công ty Mẫu, 04/2022 – nay",
        "DỰ ÁN TIÊU BIỂU",
        "Ví điện tử Mẫu (2022 – nay)",
        "CHỨNG CHỈ VÀ KHÓA HỌC",
        "Kế toán trưởng doanh nghiệp, 2018 – 2019",
        "HỌC VẤN",
        "Khóa học: Excel nâng cao, 2020 – 2021",
        "Đại học Mẫu, 2014 – 2018",
    )
    by_start = {
        item.period.start.source: (item.section, item.kind)
        for item in _dated(extraction)
        if item.period
    }
    # "Khóa học:" is a label inside education, not a heading of its own.
    assert by_start == {
        "04/2022": ("work", "work_period"),
        "2022": ("projects", "job_text"),
        "2018": ("certifications", "job_text"),
        "2020": ("education", "education"),
        "2014": ("education", "education"),
    }
    assert extraction.coverage.sections["projects"] == "observed"
    assert extraction.coverage.sections["certifications"] == "observed"
