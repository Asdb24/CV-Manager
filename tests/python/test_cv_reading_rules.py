"""What AI 1, the blind view and the timeline see of realistic Vietnamese and English CV lines.

Each table holds the lines a rule must act on and the lines it must leave alone. All names and
numbers are invented.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

import pytest
from cv_api.ai_assessments import redacted_pages
from cv_api.screening import guess_display_name
from cv_worker.contact_values import contact_values
from cv_worker.local_ai.citations import REDACTED, as_ai1_reads, locate
from cv_worker.pdf_extract import definition_digest, parser_definition
from cv_worker.pdf_normalization import Extraction, normalize_pdf_pages
from cv_worker.pdf_ontology import INTRODUCTIONS, LABEL_HEADINGS, STANDALONE_HEADINGS
from cv_worker.pdf_text import Page
from cv_worker.person_names import labelled_name
from cv_worker.timeline import Month, Timeline, build

ROOT = Path(__file__).resolve().parents[2]
TODAY = Month(year=2026, month=12)
# 01/2015 – 12/2017, the line under test and 01/2023 – nay: 144 months without a gap.
BEFORE, AFTER, ALL_MONTHS = "01/2015 – 12/2017: Công ty ABC", "01/2023 – nay: Công ty XYZ", 144
CONTACT_LINE = "Email: an.nguyen@example.com | 0901 234 567"


@dataclass(frozen=True)
class Reading:
    extraction: Extraction
    shown: list[str]
    timeline: Timeline

    def polarities(self, kind: str) -> list[str]:
        return [item.polarity for item in self.extraction.assertions if item.kind == kind]


def read(*lines: str) -> Reading:
    return read_pages(lines)


def read_pages(*texts: tuple[str, ...]) -> Reading:
    pages = [
        Page(page=number, state="extracted", text="\n".join(lines), reason=None)
        for number, lines in enumerate(texts, start=1)
    ]
    extraction = normalize_pdf_pages(pages, content_digest="0" * 64)
    redacted = redacted_pages({"extraction": extraction.model_dump(mode="json")}, None)
    assert not isinstance(redacted, str)
    return Reading(
        extraction,
        "\n".join(as_ai1_reads(redacted[2])).splitlines(),
        build(extraction.assertions, today=TODAY),
    )


def withheld(shown: str) -> bool:
    return REDACTED in shown and not shown.replace(REDACTED, "").strip(" |;,")


def between_jobs(line: str) -> Reading:
    return read("Kinh nghiệm làm việc", BEFORE, line, AFTER)


# --- Headings -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "heading",
    [
        "Kinh nghiệm làm việc",
        "Quá trình công tác",
        "QUÁ TRÌNH LÀM VIỆC:",
        "Lịch sử làm việc",
        "Kinh nghiệm chuyên môn",
        "Professional Experience",
        "Work history",
        "EMPLOYMENT HISTORY",
        "I. KINH NGHIỆM",
        "2. Kinh nghiệm làm việc",
        "B) Work experience",
        "❖ KINH NGHIỆM",
        "\uf0b7 KINH NGHIỆM",
        "KINH  NGHIỆM",
        "KINH\u00a0NGHIỆM",
        "QUÁ TRÌNH HÀNH NGHỀ",
        "Công việc đã làm",
        "KINH NGHIỆM LÁI XE",
        "KINH NGHIỆM GIẢNG DẠY",
        "Kinh nghiệm làm việc / Work experience:",
        "Kinh nghiệm làm việc ..........",
    ],
)
def test_a_work_heading_after_the_contact_line_opens_the_jobs(heading: str) -> None:
    result = read(
        CONTACT_LINE,
        heading,
        "01/2020 – nay: Python developer, ABC",
        "Built REST API with Python and PostgreSQL",
        "01/2016 – 12/2019: Tester, DEF",
    )
    assert withheld(result.shown[0])
    assert result.shown[1:] == [
        heading,
        "01/2020 – nay: Python developer, ABC",
        "Built REST API with Python and PostgreSQL",
        "01/2016 – 12/2019: Tester, DEF",
    ]
    assert result.timeline.work_months == 132


@pytest.mark.parametrize(
    ("heading", "kind"),
    [
        ("Học vấn", "education"),
        ("Trình độ học vấn", "education"),
        ("QUÁ TRÌNH HỌC TẬP", "education"),
        ("Quá trình đào tạo:", "education"),
        ("BẰNG CẤP", "education"),
        ("Academic background", "education"),
        ("III. TRÌNH ĐỘ HỌC VẤN", "education"),
        ("Hoạt động ngoại khóa", "other"),
        ("HOẠT ĐỘNG:", "other"),
        ("Extracurricular activities", "other"),
        ("Dự án cá nhân", "other"),
        ("Trình độ đào tạo", "education"),
        ("HỌC VẤN & CHỨNG CHỈ", "education"),
        ("Học vấn / Education", "education"),
        ("DỰ ÁN TỐT NGHIỆP", "other"),
    ],
)
def test_study_and_activity_years_are_not_work(heading: str, kind: str) -> None:
    result = read(
        "Kinh nghiệm làm việc",
        "01/2021 – 12/2024: Kế toán, Công ty ABC",
        heading,
        "09/2010 – 06/2016: Đại học Mẫu",
    )
    assert result.timeline.work_months == 48
    assert [span.kind for span in result.timeline.spans] == [kind, "work"]


@pytest.mark.parametrize(
    "line",
    [
        "Mục tiêu: tăng 20% doanh số khu vực",
        "Hoạt động: tổ chức sự kiện cho 200 khách",
        "Dự án cá nhân được trao giải Nhì",
        "Hoạt động kinh doanh tại chi nhánh Huế",
        "Kinh nghiệm chuyên môn: 5 năm kế toán thuế",
    ],
)
def test_a_duty_that_starts_like_a_heading_stays_in_its_job(line: str) -> None:
    result = read("Kinh nghiệm làm việc", BEFORE, line, "01/2018 – nay: Công ty XYZ")
    assert result.timeline.work_months == ALL_MONTHS
    assert line in result.shown


@pytest.mark.parametrize("line", ["Trình độ học vấn: Cử nhân", "Trình độ chuyên môn: Kế toán"])
def test_a_field_among_personal_details_opens_no_section(line: str) -> None:
    result = read("Kinh nghiệm", BEFORE, "Thông tin cá nhân", line, "Đã lập gia đình")
    assert result.shown[2:] == ["Thông tin cá nhân", REDACTED, REDACTED]


@pytest.mark.parametrize("marker", ["+ ", "- ", "• ", "✓ ", "-", "A. ", "1. "])
@pytest.mark.parametrize("duty", ["Đào tạo", "Liên hệ", "Dự án", "Kỹ năng", "Bằng cấp"])
def test_a_bulleted_duty_opens_no_section(marker: str, duty: str) -> None:
    result = read(
        "KINH NGHIỆM LÀM VIỆC",
        "01/2018 – 12/2022: Chuyên viên nhân sự, Công ty ABC",
        marker + duty,
        "01/2015 – 12/2017: Nhân viên nhân sự, Công ty XYZ",
    )
    assert result.shown[3] == "01/2015 – 12/2017: Nhân viên nhân sự, Công ty XYZ"
    assert result.timeline.work_months == 96


def test_bulleted_headings_are_known_by_their_common_look() -> None:
    result = read(
        "• Kinh nghiệm làm việc",
        "01/2020 – 12/2022: Kế toán, Công ty ABC",
        "• Học vấn",
        "09/2010 – 06/2014: Đại học Mẫu",
    )
    assert result.timeline.work_months == 36


def test_a_numbered_heading_ends_a_personal_section() -> None:
    result = read("Kỹ năng", "Excel", "Thông tin cá nhân", "Nam", "1. Học vấn", "2015 – 2019: ABC")
    assert result.shown[3:] == [REDACTED, "1. Học vấn", "2015 – 2019: ABC"]


@pytest.mark.parametrize(
    "label",
    ["Summary", "Activities", "Mục tiêu", "Hoạt động", "Dự án cá nhân", "Bằng cấp", "SUMMARY:"],
)
def test_a_part_of_a_job_does_not_end_the_jobs(label: str) -> None:
    result = read(
        "WORK EXPERIENCE",
        "01/2018 – 12/2022: Accountant, Sample Ltd",
        label,
        "01/2015 – 12/2017: Cashier, Demo JSC",
    )
    assert result.timeline.work_months == 96


@pytest.mark.parametrize("part", ["Dự án:", "Projects:", "Kỹ năng:", "Đào tạo:", "Tham khảo:"])
def test_a_part_of_a_job_with_a_colon_does_not_end_the_jobs(part: str) -> None:
    result = read("Kinh nghiệm", "01/2018 – 12/2022: Kế toán", part, BEFORE)
    assert result.shown[-1] == BEFORE
    assert result.timeline.work_months == 96


def test_headings_with_their_colon_end_the_jobs() -> None:
    result = read("Kinh nghiệm:", BEFORE, "Kỹ năng:", "Python", "Dự án:", "2018 – 2019: Web")
    assert [span.kind for span in result.timeline.spans] == ["work", "other"]


@pytest.mark.parametrize("markers", ["1. |2. ", "I. |II. ", "\uf0b1 |\uf0e0 ", "★ |☎ "])
def test_headings_with_a_marker_each_are_one_look(markers: str) -> None:
    first, second = markers.split("|")
    result = read(
        f"{first}Kinh nghiệm làm việc", BEFORE, f"{second}Trình độ học vấn", "2010 – 2014: ABC"
    )
    assert [span.kind for span in result.timeline.spans] == ["education", "work"]


@pytest.mark.parametrize(
    "line",
    [
        "Trình độ đào tạo: Trung cấp Cơ khí (2012 – 2014)",
        "Học vấn: Đại học Mẫu, 2010 – 2014",
    ],
)
def test_schooling_named_among_the_jobs_is_no_work(line: str) -> None:
    result = read("Kinh nghiệm làm việc", BEFORE, line)
    assert [span.kind for span in result.timeline.spans] == ["education", "work"]


@pytest.mark.parametrize(
    ("heading", "kind"),
    [
        ("WORKING EXPERIENCE", "work"),
        ("KINH NGHIỆM LÀM VIỆC (WORK EXPERIENCE)", "work"),
        ("KINH NGHIỆM LÀM VIỆC - WORK EXPERIENCE", "work"),
        ("INTERNSHIP", "work"),
        ("EDUCATION BACKGROUND", "education"),
        ("HỌC VẤN VÀ BẰNG CẤP", "education"),
        ("TRÌNH ĐỘ", "education"),
    ],
)
def test_other_wordings_of_a_heading(heading: str, kind: str) -> None:
    before = "WORK EXPERIENCE" if kind == "education" else "EDUCATION"
    result = read(before, "01/2015 – 12/2017: ABC", heading, "01/2018 – 12/2019: XYZ")
    assert [span.kind for span in result.timeline.spans][-1] == kind


FORM = [
    ("Trình độ học vấn", "Cử nhân Kế toán"),
    ("Tình trạng hôn nhân", "Đã kết hôn, 2 con"),
    ("Dân tộc", "Kinh"),
    ("Quê quán", "Nam Định"),
    ("Chỗ ở hiện nay", "Thanh Xuân, Hà Nội"),
]


@pytest.mark.parametrize("heading", ["THÔNG TIN CÁ NHÂN", "Thông tin cá nhân"])
def test_the_values_of_a_form_with_the_labels_above_stay_hidden(heading: str) -> None:
    lines = [part for field in FORM for part in field]
    result = read(heading, *lines, "KINH NGHIỆM LÀM VIỆC", "01/2020 – nay: Kế toán")
    for _, value in FORM[1:]:
        assert value not in result.shown
    assert result.shown[-1] == "01/2020 – nay: Kế toán"


@pytest.mark.parametrize("item", ["a) Lập báo cáo tháng", "1) Lập báo cáo tháng"])
def test_a_lettered_list_is_read(item: str) -> None:
    assert read("Kinh nghiệm làm việc", BEFORE, item).shown[-1] == item


@pytest.mark.parametrize(
    "opening",
    [
        "SƠ YẾU LÝ LỊCH\nI. THÔNG TIN CÁ NHÂN\nHọ và tên: Nguyễn Văn An",
        "KẾ TOÁN TỔNG HỢP\nHọ và tên\nNguyễn Văn An",
        "Họ và tên        Nguyễn Văn An        Giới tính: Nam",
        "ĐƠN XIN VIỆC\nNGUYỄN VĂN AN",
        "HỒ SƠ NĂNG LỰC\nNguyễn Văn An - Kế toán trưởng",
        "LIÊN HỆ        KINH NGHIỆM\nNGUYỄN VĂN AN | KẾ TOÁN",
        "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM\nĐộc lập - Tự do\nTôi tên là: Nguyễn Văn An",
        "SƠ YẾU LÝ LỊCH TỰ THUẬT\nHọ & tên: Nguyễn Văn An",
        "KỸ THUẬT VIÊN\nHọ và tên khai sinh: Nguyễn Văn An",
        "HỒ SƠ XIN VIỆC\nTên ứng viên: Nguyễn Văn An",
        "Họ và tên (chữ in hoa): NGUYỄN VĂN AN",
        "CV ỨNG TUYỂN\nChuyên viên Nhân sự\nNGUYỄN VĂN AN",
        "BS. NGUYỄN VĂN AN\nBác sĩ Đa khoa",
        "NGUYỄN Văn An\nTư vấn",
    ],
)
def test_the_name_an_opening_gives(opening: str) -> None:
    assert guess_display_name(opening) == "Nguyễn Văn An"


@pytest.mark.parametrize(
    ("line", "name"),
    [
        ("NGUYỄN THỊ CÔNG TẰNG TÔN NỮ NGỌC", "Nguyễn Thị Công Tằng Tôn Nữ Ngọc"),
        ("DAVID NGUYEN", "David Nguyen"),
        ("Độc lập - Tự do - Hạnh phúc", None),
        ("Công việc đã làm", None),
    ],
)
def test_the_name_a_first_line_gives(line: str, name: str | None) -> None:
    assert guess_display_name(line) == name


def test_no_heading_is_taken_for_the_candidate_name() -> None:
    for headings in (STANDALONE_HEADINGS, LABEL_HEADINGS, {"": INTRODUCTIONS}):
        for alias in (alias for aliases in headings.values() for alias in aliases):
            assert guess_display_name(f"{alias.upper()}\nNguyễn Văn An") == "Nguyễn Văn An"


# --- Contact blocks -----------------------------------------------------------------------


@pytest.mark.parametrize("edge", ["Nguyễn Văn An | 0901 234 567", "an.nguyen@example.com"])
@pytest.mark.parametrize("top", [True, False])
def test_a_page_header_that_repeats_the_contact_opens_no_block(edge: str, top: bool) -> None:
    first = ("Nguyễn Văn An", CONTACT_LINE, "Kỹ năng", "Quản lý kho", "Kiểm kê hàng")
    second = ("Phân loại hàng", "Sắp xếp hàng")
    pages = [first, (edge, *second)] if top else [(*first, edge), (*second, edge)]
    result = read_pages(*pages)
    assert tuple(line for line in result.shown[-3:] if not withheld(line)) == second
    assert "0901" not in "".join(result.shown) and "@" not in "".join(result.shown)


def test_columns_beside_the_contact_are_hidden_until_the_next_heading() -> None:
    result = read(
        "LIÊN HỆ        KINH NGHIỆM",
        "0901 234 567        01/2020 – nay: Kế toán, Công ty Mẫu",
        "Quận 3, TP.HCM        Lập báo cáo thuế",
        "HỌC VẤN",
        "2010 – 2014: Đại học Mẫu",
    )
    assert result.shown[:3] == [REDACTED] * 3
    assert result.shown[3:] == ["HỌC VẤN", "2010 – 2014: Đại học Mẫu"]


@pytest.mark.parametrize(
    "lines",
    [
        ("Quản lý kho (chi nhánh Hà Nội, Đà Nẵng.", "Kiểm kê hàng"),
        ("Quản lý kho (chi nhánh Hà Nội,", "Đà Nẵng) và kiểm kê"),
        ("Không để xảy ra mất mát hàng hóa,", "đảm bảo an toàn kho"),
        ("Tăng doanh số so với tháng", "+ Mở đại lý mới"),
    ],
)
def test_a_line_that_hangs_on_another_is_read_by_the_ai(lines: tuple[str, ...]) -> None:
    result = read("Kinh nghiệm làm việc", BEFORE, *lines, "01/2018 – nay: Công ty XYZ")
    assert tuple(result.shown[2:4]) == lines
    assert result.timeline.work_months == ALL_MONTHS


def test_a_contact_in_a_line_that_hangs_on_another_is_hidden() -> None:
    result = read("Kinh nghiệm", BEFORE, "Hỗ trợ khách (qua", "help@abc.example, 0901 234 567)")
    assert not any(part in "".join(result.shown) for part in ("@", "0901"))


@pytest.mark.parametrize(
    "line",
    [
        "Hộp thư hỗ trợ help@abc.example",
        "Support mailbox: help@abc.example",
        "Hotline 1900 hoặc 0901 234 567",
        "Liên hệ khách hàng qua sales@abc.example, 0901234567",
    ],
)
def test_a_contact_inside_a_job_hides_that_line_only(line: str) -> None:
    result = read(
        "Work experience",
        "01/2020 – nay: Python developer, ABC",
        line,
        "Built REST API with Python",
        "01/2016 – 12/2019: Tester, DEF",
    )
    assert result.shown[3:] == ["Built REST API with Python", "01/2016 – 12/2019: Tester, DEF"]
    assert not any(part in result.shown[2] for part in ("@", "0901"))
    assert result.timeline.work_months == 132


@pytest.mark.parametrize(
    ("line", "hidden", "kept"),
    [
        (
            "01/2018 – 12/2022: Kế toán, Công ty Mẫu (hr@mau.example)",
            "hr@mau.example",
            "Công ty Mẫu",
        ),
        ("01/2018 – 12/2022: Kế toán, Công ty Mẫu, 0901 234 567", "0901", "Công ty Mẫu"),
        (
            "Sales lead at Sample Ltd, 01/2018 – 12/2022, email: hr@sample.example",
            "hr@sample.example",
            "Sample Ltd",
        ),
    ],
)
def test_a_dated_job_with_a_contact_hides_only_the_contact(
    line: str, hidden: str, kept: str
) -> None:
    result = between_jobs(line)
    assert hidden not in result.shown[2] and REDACTED in result.shown[2]
    assert kept in result.shown[2]
    assert not any(
        hidden in item.quote for item in result.extraction.assertions if item.kind != "contact"
    )
    assert result.timeline.work_months == ALL_MONTHS
    assert result.timeline.notes == ()


@pytest.mark.parametrize(
    "line",
    [
        "12 Nguyễn Trãi, Hà Nội",
        "Số 12 ngõ 5, Láng Hạ",
        "Quận 7, TP. Hồ Chí Minh",
        "https://facebook.example/an.nguyen",
        "linkedin.example/in/an-nguyen",
        "12/03/1995",
        "Nữ",
        "Độc thân",
    ],
)
@pytest.mark.parametrize("heading", ["", "Kinh nghiệm làm việc"])
def test_personal_lines_right_after_a_contact_stay_hidden(line: str, heading: str) -> None:
    result = read(heading, CONTACT_LINE, line)
    assert withheld(result.shown[-2]) and result.shown[-1] == REDACTED


@pytest.mark.parametrize(
    "lines",
    [
        (CONTACT_LINE, "Nguyễn Văn An", "Yêu thích du lịch"),
        ("Thông tin cá nhân", "Nguyễn Văn An", "Sinh ra tại Huế"),
        ("Người tham chiếu", "Trần Thị Bình, Giám đốc", "0901 234 567", "Lê Văn Cường"),
        ("References", "Ms Binh Tran, Director", "binh@example.com", "Mr Cuong Le"),
    ],
)
def test_a_personal_block_stays_hidden_until_a_heading(lines: tuple[str, ...]) -> None:
    result = read(*lines, "Kinh nghiệm làm việc", "01/2020 – nay: Kế toán")
    block = result.shown[: len(lines)]
    assert all(shown == REDACTED for shown in block[1:])
    assert result.shown[-1] == "01/2020 – nay: Kế toán"


@pytest.mark.parametrize(
    "line",
    [
        "Thanh Xuân, Hà Nội",
        "Sinh năm 1995, đã kết hôn",
        "Theo đạo Phật",
        "Bà Lê Thị Cúc – Trưởng phòng, Công ty Thử",
        "in/an-nguyen-95",
    ],
)
@pytest.mark.parametrize(
    "contact", ["0901 234 567", "Email: an.nguyen@example.com", "ĐT 0901234567"]
)
@pytest.mark.parametrize("heading", ["HỌC VẤN", "KỸ NĂNG", "KINH NGHIỆM"])
def test_details_after_a_bare_contact_stay_hidden_in_a_career_section(
    heading: str, contact: str, line: str
) -> None:
    result = read(heading, "Một dòng", contact, line, "01/2020 – nay: Kế toán")
    assert result.shown[2:4] == [REDACTED, REDACTED]
    assert result.shown[4] == "01/2020 – nay: Kế toán"


@pytest.mark.parametrize("heading", ["NGƯỜI THAM KHẢO", "Thông tin tham khảo", "THÔNG TIN LIÊN HỆ"])
def test_the_people_of_a_reference_section_are_hidden(heading: str) -> None:
    lines = ("Ông Trần Văn Bình – Giám đốc", "0912 345 678", "Bà Lê Thị Cúc – Trưởng phòng")
    result = read("HỌC VẤN", "2010 – 2014: Đại học Mẫu", heading, *lines)
    assert result.shown[-3:] == [REDACTED] * 3


# --- Phone numbers ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "phone",
    [
        "0901234567",
        "0901 234 567",
        "0901\u00a0234\u00a0567",
        "0901–234–567",
        "0901 - 234 - 567",
        "+84 901 234 567",
        "+84.901.234.567",
        "(+84) 901 234 567",
        "+84 (0) 901 234 567",
        "(090) 123 4567",
        "(028) 3812 3456",
        "028 3812 3456",
        "(84-24) 3812 3456",
        "0901—234—567",
        "0901_234_567",
        "0901/234/567",
        "090 - 12 - 34 - 567",
        "(+84) 901 - 234 - 567",
    ],
)
@pytest.mark.parametrize("label", ["", "SĐT: ", "Mobile: "])
def test_a_phone_number_is_hidden_and_prefilled(label: str, phone: str) -> None:
    result = read("KỸ NĂNG", label + phone)
    assert result.shown[-1] == REDACTED
    [value] = [contact.normalized for contact in contact_values(label + phone)]
    assert value == "".join(char for char in phone if char.isdigit() or char == "+")


@pytest.mark.parametrize(
    "line",
    [
        "01.2018 - 12.2022: Kế toán",
        "01-2018 - 12-2022: Kế toán",
        "03.2018-05.2020: Kế toán",
        "09.2018-5.2019: Kế toán",
        "01.03.2018 - 05.12.2022: Kế toán",
        "2018.03-2020.05: Kế toán",
    ],
)
def test_dates_are_no_phone_number(line: str) -> None:
    result = read("Kinh nghiệm làm việc", line)
    assert result.shown[-1] == line
    assert not list(contact_values(line))
    assert result.timeline.work_months > 0 and result.timeline.notes == ()


@pytest.mark.parametrize(
    "line", ["Liên hệ +84 901 234 567", "Contact, an.nguyen@example.com", "LIÊN HỆ / 0901234567"]
)
@pytest.mark.parametrize("heading", ["", "Kỹ năng", "Thông tin cá nhân"])
def test_a_contact_beside_a_heading_word_is_hidden(line: str, heading: str) -> None:
    shown = read(heading, line).shown[-1]
    assert not any(part in shown for part in ("@", "901"))


@pytest.mark.parametrize("line", ["ĐT0901234567", "Tel0901234567", "đt0901 234 567"])
def test_a_number_written_against_its_label_is_hidden(line: str) -> None:
    [value] = contact_values(line)
    assert value.normalized == "0901234567"


def test_a_range_of_full_dates_is_a_period_not_a_number() -> None:
    line = "2020-02-28-2020-03-01"
    assert not list(contact_values(line))
    assert read("Kinh nghiệm", line).shown[-1] == line


def test_two_numbers_and_an_address_are_read_apart() -> None:
    text = "0901 234 567 - 0902 345 678, 0903456789@example.com"
    assert [contact.normalized for contact in contact_values(text)] == [
        "0901234567",
        "0902345678",
        "0903456789@example.com",
    ]


# --- Personal details ---------------------------------------------------------------------

PERSONAL = [
    "Tuổi: 30",
    "Tuổi 30",
    "28 tuổi",
    "Nam, 28 tuổi, độc thân",
    "Tôi 28 tuổi",
    "Age: 30",
    "Age 30",
    "Giới tính: Nam",
    "Giới tính nữ",
    "Gender: Female",
    "Sex: M",
    "Ngày sinh: 12/03/1995",
    "Ngày sinh 12/03/1995",
    "Năm sinh 1995",
    "Date of birth: 12 March 1995",
    "DOB 12/03/1995",
    "Dân tộc: Kinh",
    "Dân tộc Kinh",
    "Tôi là người dân tộc Tày",
    "Tôn giáo: Không",
    "Quốc tịch Việt Nam",
    "Nationality: Vietnamese",
    "Tình trạng hôn nhân: Độc thân",
    "Marital status: Single",
    "Địa chỉ: 12 Láng Hạ, Hà Nội",
    "Địa chỉ 12 Láng Hạ",
    "Địa chỉ thường trú: Số 5 ngõ 3",
    "Home address: 12 Lang Ha",
    "CCCD: 001095000001",
    "Số CCCD: 001095000001",
    "Căn cước công dân số 001095000001",
    "Passport No.: B1234567",
    "Hộ chiếu số B1234567",
    "Họ và tên: Nguyễn Văn An",
    "Họ tên Nguyễn Văn An",
    "Full name: Nguyen Van An",
    "Nơi sinh: Hà Nội",
    "Pronouns: she/her",
    "Khuyết tật vận động nhẹ",
    "Độ tuổi: 30",
    "Tuổi – 30",
    "Tuổi.....: 30",
    "✓ Tuổi: 30",
    "Năm nay tôi 30 tuổi",
    "Con trai 5 tuổi",
    "I am 30 years of age",
    "Gender - Male",
    "Giới tính - Nam",
    "Họ và tên - Nguyễn Văn An",
    "HỌ VÀ TÊN NGUYỄN VĂN AN",
    "Ngày sinh ngày 12/3/1995",
    "Năm sinh là 1995",
    "Dân tộc tày",
    "Địa chỉ - Hà Nội",
    "Địa chỉ ngõ 3 Láng Hạ",
    "Địa chỉ hiện nay tại Hà Nội",
    "Address Hanoi, Vietnam",
    "Tình trạng hôn nhân đã kết hôn",
    "Marital status is single",
    "Passport - B1234567",
    "Religion Buddhist",
    "Là người khuyết tật",
    "Email: an.nguyen@example.com",
    "Điện thoại: 0901 234 567",
    "Phone: +84 901 234 567",
    "Present address: 12 Lang Ha, Hanoi",
    "Contact address: 12 Lang Ha",
    "Nhà tại địa chỉ: 12 Láng Hạ",
    "Chỗ ở hiện tại (địa chỉ): 12 Láng Hạ",
    "Hiện ở địa chỉ 12 Láng Hạ",
    "Hộ khẩu, địa chỉ thường trú tại Nam Định",
    "Nơi cấp CCCD: Hà Nội",
    "Có hộ chiếu B1234567",
    "Trạng thái hôn nhân: độc thân",
    "Người dân tộc Tày, nói tiếng Tày",
    "Gender identity: female",
    "Hiện tôi đã 30 tuổi",
    "Bị khuyết tật nhẹ",
    "Vợ 30 tuổi, giáo viên",
    "Mẹ 58 tuổi",
    "NS: 05/03/1992",
    "GT: Nam",
    "Đ/c: 12 Láng Hạ, Hà Nội",
    "ĐC: 12 Láng Hạ, Hà Nội",
    "HKTT: Nam Định",
    "Gia đình: đã có vợ và 1 con",
    "Bố: Nguyễn Văn Bảy, công nhân",
    "001095000123",
    "Mã số thuế cá nhân: 8123456789",
    "Người xác nhận: Bà Lê Thị Cúc",
    "Di động: 0901 234 567",
]


@pytest.mark.parametrize("line", PERSONAL)
@pytest.mark.parametrize("heading", ["", "Kinh nghiệm làm việc", "Kỹ năng", "Học vấn"])
def test_a_personal_detail_is_hidden_under_any_heading(line: str, heading: str) -> None:
    shown = read(heading, line).shown[-1]
    assert shown == REDACTED


@pytest.mark.parametrize(
    "duty",
    [
        "Phóng viên, báo Tuổi Trẻ",
        "Giáo viên, trường Dân tộc nội trú",
        "Phân tích nhóm khách hàng theo độ tuổi",
        "Phụ trách nhóm khách hàng từ 18 đến 35 tuổi",
        "Chăm sóc trẻ 3 tuổi tại trường mầm non",
        "Hỗ trợ khách làm hộ chiếu và visa",
        "Kiểm tra căn cước công dân của khách tại quầy",
        "Hỗ trợ người khuyết tật tìm việc",
        "Tập huấn bình đẳng giới tính cho công nhân",
        "Cấu hình địa chỉ IP cho 200 máy trạm",
        "MAC address filtering on switches",
        "Passport control officer at the airport",
        "Checked candidate references for 40 roles",
        "Phân tích tuổi nợ khách hàng",
        "Address customer complaints within 24 hours",
        "Age-based pricing for the online shop",
        "Phát hiện khuyết tật mối hàn bằng siêu âm",
        "Tư vấn luật hôn nhân gia đình",
        "Taught English to 40 students aged 11 to 15",
        "Maintained warehouse equipment aged 10 years",
        "Lập trình di động: Flutter",
        "Di động: Flutter, React Native, Kotlin",
        "- Ảnh: chụp ảnh sản phẩm cho gian hàng",
        "- Sức khỏe: tư vấn cho bệnh nhân mạn tính",
        "Địa chỉ làm việc: nhà máy KCN Mẫu, bảo trì chiller",
    ],
)
def test_a_duty_that_names_a_personal_word_is_read(duty: str) -> None:
    result = read("Kinh nghiệm làm việc", BEFORE, f"01/2018 – 12/2022: {duty}", duty, AFTER)
    assert result.shown[2:4] == [f"01/2018 – 12/2022: {duty}", duty]
    assert result.timeline.work_months == ALL_MONTHS
    assert result.timeline.notes == ()


@pytest.mark.parametrize(
    "line",
    [
        "Sinh viên 22 tuổi thích du lịch",
        "Người dân tộc Tày",
        "Tôi tên là An, sinh năm 1995, quê ở Nam Định",
        "A 31-year-old married accountant",
        "Hiện đang sống tại Thanh Xuân, Hà Nội",
        "Đã có vợ và 2 con nhỏ, sức khỏe tốt",
        "Cao 1m65, nặng 50kg",
        "Trú tại 12 Láng Hạ, Hà Nội",
        "Status: Single",
        "Facebook: An Nguyễn",
        "www.facebook.com/annguyen",
    ],
)
def test_outside_a_career_section_a_personal_word_hides_the_line(line: str) -> None:
    assert read("Nguyễn Văn An", line).shown[-1] == REDACTED


@pytest.mark.parametrize(
    "line",
    ["15/08/1994", "Nữ", "Nam, 1995", "Số 45 Ngõ 102 Trường Chinh, Đống Đa", "Quận 3, TP.HCM"],
)
def test_above_the_first_heading_a_detail_needs_no_label(line: str) -> None:
    result = read("NGUYỄN VĂN AN", "Kế toán tổng hợp", line, "Kinh nghiệm", BEFORE)
    assert result.shown[1:] == ["Kế toán tổng hợp", REDACTED, "Kinh nghiệm", BEFORE]


def test_the_personal_reason_of_a_career_break_is_hidden() -> None:
    line = "01/2018 – 12/2022: Tạm nghỉ sinh con, đã kết hôn và chuyển về sống tại Hải Phòng"
    assert between_jobs(line).shown[2] == REDACTED


@pytest.mark.parametrize(
    "heading",
    [
        "NGƯỜI BẢO LÃNH",
        "ACADEMIC REFEREE",
        "NGƯỜI THAM KHẢO:",
        "III. QUAN HỆ GIA ĐÌNH",
        "Thân nhân",
        "LIÊN HỆ KHẨN CẤP",
        "EMERGENCY CONTACT",
        "Lý lịch cá nhân",
    ],
)
def test_the_people_of_a_personal_section_are_hidden(heading: str) -> None:
    result = read("KINH NGHIỆM", BEFORE, heading, "Ông Trần Văn Bình, thợ hàn", "Số 5 Lê Lợi")
    assert result.shown[-2:] == [REDACTED, REDACTED]


# --- Negation -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "job",
    [
        "Tổng công ty Hàng không Việt Nam",
        "Nhân viên phòng không, Quân khu Mẫu",
        "Công ty Không Gian Xanh",
        "Kỹ thuật điều hòa không khí",
        "No Limits Ltd",
        "Developer at No Limits Co.",
        "Kho No. 5, Cảng Mẫu",
        "Kế toán, không để xảy ra sai sót",
        "Developer, no experience with SAP",
        "Trưởng nhóm, không ngừng cải tiến quy trình",
        "Không chỉ bán hàng mà còn đào tạo nhân viên",
        "Kỹ sư mạng không dây",
        "Not-for-profit organisation, accountant",
    ],
)
def test_a_negation_of_something_else_keeps_the_job(job: str) -> None:
    result = between_jobs(f"01/2018 – 12/2022: {job}")
    assert result.polarities("work_period") == ["asserted"] * 3
    assert result.timeline.work_months == ALL_MONTHS
    assert result.timeline.notes == ()


@pytest.mark.parametrize(
    "job",
    [
        "Kỹ sư mạng không dây",
        "Kỹ sư thép không gỉ",
        "Thực tập sinh không lương",
        "Accountant at Doctors Without Borders",
        "Kế toán (không kiêm nhiệm)",
    ],
)
def test_a_negation_in_the_name_of_a_job_keeps_its_dates(job: str) -> None:
    result = between_jobs(f"{job} (01/2018 – 12/2022)")
    assert result.timeline.work_months == ALL_MONTHS
    assert result.timeline.notes == ()


@pytest.mark.parametrize(
    "line",
    [
        "01/2018 – 12/2022: không làm việc",
        "01/2018 – 12/2022: Tôi chưa từng làm kế toán",
        "01/2018 – 12/2022: not employed",
        "Chưa từng làm việc tại Công ty Mẫu, 01/2018 – 12/2022",
        "Không có kinh nghiệm bán hàng, 01/2018 – 12/2022",
        "I have never worked in sales, 01/2018 – 12/2022",
    ],
)
def test_a_negated_period_is_no_job(line: str) -> None:
    result = between_jobs(line)
    assert result.polarities("work_period") == ["asserted", "negated", "asserted"]
    assert result.timeline.work_months == 84
    assert [note.code for note in result.timeline.notes] == ["GAP"]


@pytest.mark.parametrize(
    ("line", "polarity"),
    [
        ("Không có kinh nghiệm Python", "negated"),
        ("Chưa từng làm Python", "negated"),
        ("Không biết Python", "negated"),
        ("No Python experience", "negated"),
        ("No experience with Python", "negated"),
        ("I have never used Python", "negated"),
        ("Do not know Python", "negated"),
        ("Nhân viên bán hàng không biết Python", "negated"),
        ("Văn phòng không dùng Python", "negated"),
        ("Lập trình Python cho ngành hàng không", "asserted"),
        ("Phần mềm hàng không dân dụng viết bằng Python", "asserted"),
        ("Dùng Python cho Hàng không Mẫu", "asserted"),
        ("Dùng Python cho hãng hàng không giá rẻ", "asserted"),
        ("Không chỉ biết Python", "asserted"),
        ("Python, Kho No. 5", "asserted"),
    ],
)
def test_the_polarity_of_a_skill(line: str, polarity: str) -> None:
    assert read("Kỹ năng", line).polarities("skill") == [polarity]


# --- Qualified periods --------------------------------------------------------------------


@pytest.mark.parametrize(
    "line",
    [
        "01/2018 – 12/2022: Trưởng nhóm, quản lý hơn 10 nhân viên",
        "01/2018 – 12/2022: Kế toán, chi nhánh Hà Nội hoặc Huế",
        "01/2018 – 12/2022: Bán hàng, doanh số tối thiểu 5 tỷ",
        "01/2018 – 12/2022: Estimated project costs for 20+ clients",
        "01/2018 – 12/2022 (hơn 4 năm): Kế toán",
        "Quản lý trên 10 nhân viên, 01/2018 – 12/2022",
        "Sales in Hanoi or Hue, 01/2018 – 12/2022",
    ],
)
def test_a_qualifier_on_something_else_keeps_the_period(line: str) -> None:
    result = between_jobs(line)
    assert result.timeline.work_months == ALL_MONTHS
    assert result.timeline.notes == ()


@pytest.mark.parametrize(
    "line",
    [
        "Khoảng 01/2018 – 12/2022 tại Công ty Mẫu",
        "About (01/2018 – 12/2022), Sample Ltd",
        "01/2018 – 12/2022 (ước tính): Kế toán",
        # Day or month first is not known.
        "01/03/2018 – 05/06/2022: Kế toán",
        "01/2018 – 12/2022 hoặc 2023: Kế toán",
        "01/2018 – 12/2020 tại A hoặc 01/2018 – 12/2022 tại B",
        "Trên 5 năm, 01/2018 – 12/2022",
        "5+ năm kinh nghiệm, 01/2018 – 12/2022",
        "5 years and over, 01/2018 – 12/2022",
    ],
)
def test_a_qualified_period_is_not_drawn_and_is_no_gap(line: str) -> None:
    result = between_jobs(line)
    assert result.timeline.work_months == 84
    assert [note.code for note in result.timeline.notes] == ["UNDATED"]
    assert line in result.timeline.notes[0].text


# --- Timeline notes -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "line",
    [
        "Tháng 1/2018 – Tháng 12/2022: Kế toán",
        "T1/2018 – T12/2022: Kế toán",
        "Jan 2018 – Dec 2022: Accountant",
        "01.2018 – 12.2022: Kế toán",
        "01-2018 – 12-2022: Kế toán",
        "01/2018 → 12/2022: Kế toán",
        "01/2018 ~ 12/2022: Kế toán",
        "T01/2018 – T12/2022: Kế toán",
        "Tháng 1 năm 2018 – Tháng 12 năm 2022: Kế toán",
        "Từ tháng 1 năm 2018 đến tháng 12 năm 2022: Kế toán",
        "Từ năm 2018 đến năm 2022: Kế toán",
        "January 2018 to December 2022: Accountant",
        "01/2018 until 12/2022: Accountant",
        "01/2018 tới 12/2022: Kế toán",
        "01/2018 đến hết 12/2022: Kế toán",
        "01/18 – 12/22: Kế toán",
        "01/2018 – 12/22: Kế toán",
        "01 / 2018 – 12 / 2022: Kế toán",
        "01/01/2018 – 31/12/2022: Kế toán",
        "01.01.2018 – 31.12.2022: Kế toán",
        "2018.01 – 2022.12: Kế toán",
    ],
)
def test_a_date_form_is_read(line: str) -> None:
    result = between_jobs(line)
    assert result.shown[2] == line
    assert result.timeline.work_months == ALL_MONTHS
    assert result.timeline.notes == ()


def test_a_personal_line_with_years_is_no_gap_and_is_not_quoted() -> None:
    line = "Địa chỉ: 12 Láng Hạ (01/2018 – 12/2022)"
    assert between_jobs(line).timeline.notes == ()


@pytest.mark.parametrize(
    "line", ["Doanh số tăng từ năm 2018", "Đạt giải thưởng 2019", "ISO 9001:2015"]
)
def test_a_lone_year_covers_no_gap(line: str) -> None:
    result = between_jobs(line)
    assert [note.code for note in result.timeline.notes] == ["GAP"]


# --- Names, addresses and referees of round 4 ---------------------------------------------


@pytest.mark.parametrize(
    ("first", "second", "name"),
    [
        ("NGUYỄN THỊ", "MỸ HẠNH", "Nguyễn Thị Mỹ Hạnh"),
        ("TRẦN LÊ", "MINH KHÔI", "Trần Lê Minh Khôi"),
        ("LÊ MINH", "TUẤN", "Lê Minh Tuấn"),
        ("NGUYỄN", "VĂN AN", "Nguyễn Văn An"),
        ("Nguyễn Đình", "Khoa", "Nguyễn Đình Khoa"),
        # Nothing but the footer shows that the name goes on.
        ("ĐẶNG HẢI", "THU NGÂN", "Đặng Hải Thu Ngân"),
    ],
)
def test_a_name_over_two_lines_is_hidden_everywhere(first: str, second: str, name: str) -> None:
    result = read(first, second, "Nhân viên kinh doanh", f"{name} - 1/2", "Kinh nghiệm", BEFORE)
    assert result.shown == [
        REDACTED,
        "Nhân viên kinh doanh",
        f"{REDACTED} - 1/2",
        *result.shown[3:],
    ]
    assert guess_display_name(f"{first}\n{second}\n{name} - 1/2") == name


@pytest.mark.parametrize(
    ("name", "below"),
    [
        ("LÊ TUẤN", "GIÁO VIÊN"),
        ("VŨ HÀ", "GIÁO VIÊN"),
        ("Trần Quốc Bảo", "Hà Nội"),
        ("NGUYỄN VĂN AN", "NAM"),
        ("Nguyễn Văn An", "KẾ TOÁN"),
    ],
)
def test_the_line_below_a_whole_name_is_no_part_of_it(name: str, below: str) -> None:
    assert guess_display_name(f"{name}\n{below}") == name.title()


@pytest.mark.parametrize(
    "label", ["Họ và tên: ", "Tôi tên là: ", "Full name: ", "HỌ TÊN: ", "Họ và tên:\n"]
)
def test_a_labelled_name_is_hidden_in_the_whole_cv(label: str) -> None:
    result = read_pages(
        (*f"{label}Lê Thị Thuỳ Dung".split("\n"), "Kinh nghiệm làm việc", BEFORE),
        ("CV Lê Thị Thuỳ Dung - Trang 2", AFTER, "Ứng viên", "LÊ THỊ THÙY DUNG"),
    )
    assert "Dung" not in "\n".join(result.shown)
    assert "DUNG" not in "\n".join(result.shown)
    assert f"CV {REDACTED} - Trang 2" in result.shown


@pytest.mark.parametrize("value", ["Công ty Mẫu", "Kế toán tổng hợp", "2019"])
def test_a_label_over_something_else_names_nobody(value: str) -> None:
    result = read(f"Tên: {value}", "Kinh nghiệm làm việc", f"01/2015 – 12/2017: {value}")
    assert result.shown[2] == f"01/2015 – 12/2017: {value}"


@pytest.mark.parametrize(
    ("line", "name"),
    [
        ("CV - Nguyễn Văn An", "Nguyễn Văn An"),
        ("CV: Nguyễn Văn An", "Nguyễn Văn An"),
        ("CURRICULUM VITAE - NGUYEN VAN AN", "Nguyen Van An"),
        ("Ứng viên: Nguyễn Văn An", "Nguyễn Văn An"),
        ("CV_Nguyễn Văn An_Kế toán", "Nguyễn Văn An"),
        ("Nguyễn Văn An, ACCA", "Nguyễn Văn An"),
        ("Nguyễn Văn An / Kế toán", "Nguyễn Văn An"),
        ("Nguyễn Văn An • Kế toán", "Nguyễn Văn An"),
        ("Nguyễn văn An", "Nguyễn Văn An"),
        ("Jenny Trần", "Jenny Trần"),
        ("Thi Thuy Dung Nguyen", "Thi Thuy Dung Nguyen"),
        ("BS. CKI. ĐINH QUANG HUY", "Đinh Quang Huy"),
        ("BS.CKII NGUYỄN VĂN AN", "Nguyễn Văn An"),
        ("BS CKI Nguyễn Văn An", "Nguyễn Văn An"),
        ("TS. BS. CK2 NGUYỄN VĂN AN", "Nguyễn Văn An"),
        ("ThS. BSNT. Nguyễn Văn An", "Nguyễn Văn An"),
        ("BSCKI. Nguyễn Văn An", "Nguyễn Văn An"),
    ],
)
def test_a_name_beside_a_title_or_a_degree_is_found(line: str, name: str) -> None:
    result = read(line, "Kế toán tổng hợp", "Kinh nghiệm", BEFORE, f"{name} viết báo cáo")
    assert guess_display_name(line) == name
    assert REDACTED in result.shown[0]
    assert result.shown[-1] == f"{REDACTED} viết báo cáo"


def test_an_address_after_a_foreign_name_is_not_the_name() -> None:
    assert guess_display_name("Jenny Smith\nLê Lợi, Quận 1") == "Jenny Smith"


@pytest.mark.parametrize(
    ("name", "words"),
    [
        ("TRƯƠNG PHONG", "Trưởng phòng kinh doanh"),
        ("LÊ TÂN", "Lễ tân khách sạn"),
        ("CAO ĐĂNG", "Cao đẳng nghề Mẫu"),
    ],
)
def test_words_that_only_look_like_the_name_without_marks_stay(name: str, words: str) -> None:
    result = read(name, "Kinh nghiệm làm việc", f"01/2015 – 12/2017: {words}")
    assert result.shown[0] == REDACTED
    assert result.shown[2] == f"01/2015 – 12/2017: {words}"


@pytest.mark.parametrize(
    "line",
    [
        "Số 12, ngõ 34 Láng Hạ, Đống Đa, Hà Nội",
        "Số nhà 5, đường Lê Lợi, TP. Vinh",
        "12 đường Láng Hạ, Đống Đa, Hà Nội",
        "P.302 CT1, KĐT Mẫu, Hà Đông, Hà Nội",
        "K12/34 Lê Duẩn, Đà Nẵng",
        "KP. 3, P. Tân Phong, TP. Biên Hòa",
        "Ngụ tại: 12 Láng Hạ, Hà Nội",
        "Nhà riêng: 12 Láng Hạ, Hà Nội",
        "Hiện đang cư ngụ tại 88 Quang Trung, Vinh",
    ],
)
def test_a_home_address_above_the_first_heading_is_hidden(line: str) -> None:
    assert withheld(read("PHẠM MINH ĐỨC", "Kỹ sư", line, "Kinh nghiệm", BEFORE).shown[2])


@pytest.mark.parametrize(
    "line",
    [
        "5 năm kinh nghiệm, 3 năm quản lý",
        "12 đường dây, 3 trạm biến áp đã lắp đặt",
        "P. Kinh doanh, Công ty Mẫu",
    ],
)
def test_a_summary_that_opens_with_a_number_is_no_address(line: str) -> None:
    assert read("PHẠM MINH ĐỨC", "Kỹ sư", line, "Kinh nghiệm", BEFORE).shown[2] == line


@pytest.mark.parametrize(
    ("first", "second"),
    [
        ("phamgiahuy.data.analyst@", "example.com"),
        ("nguyenthimyhanh.1995@exam", "ple.com"),
        ("Email: phamgiahuy.data.analyst", "@example.com"),
    ],
)
def test_an_address_broken_over_two_lines_is_hidden(first: str, second: str) -> None:
    shown = read("Data Analyst", first, second, "WORK EXPERIENCE", BEFORE).shown
    assert withheld(shown[1])
    assert withheld(shown[2])


def test_a_job_line_that_ends_in_an_at_sign_is_no_broken_address() -> None:
    line = "2019 - 2021: Developer@FPT"
    assert read("WORK EXPERIENCE", line, "node.js").timeline.work_months == 36


@pytest.mark.parametrize(
    "label", ["Người tham chiếu", "Người giới thiệu", "Người liên hệ", "Người tham khảo"]
)
def test_a_referee_under_a_job_does_not_end_the_jobs(label: str) -> None:
    result = read(
        "Kinh nghiệm làm việc",
        "Công ty A (01/2020 - 12/2023)",
        f"{label}: Anh Hải - Trưởng phòng - 0912 345 670",
        "Chị Lan Phương - Kế toán trưởng",
        "Công ty B (01/2016 - 12/2019)",
        "Giám sát thi công 5 công trình",
    )
    assert "Hải" not in "\n".join(result.shown)
    assert withheld(result.shown[3])
    assert result.shown[4:] == ["Công ty B (01/2016 - 12/2019)", "Giám sát thi công 5 công trình"]
    assert result.timeline.work_months == 96


@pytest.mark.parametrize("label", ["Tham khảo:", "Tham chiếu:"])
def test_a_referee_under_a_bare_label_is_hidden(label: str) -> None:
    result = read("Kinh nghiệm", BEFORE, "Kỹ năng", "AutoCAD", label, "Ông Đỗ Văn Lực, Giám đốc")
    assert withheld(result.shown[-1])
    parents = read(
        "Kinh nghiệm", BEFORE, "THÔNG TIN THÊM", "Bố mẹ: Trần Văn Ba, Lê Thị Tư", "Sở thích"
    )
    assert "Trần Văn Ba" not in "\n".join(parents.shown)


# --- The career of round 4 ----------------------------------------------------------------


@pytest.mark.parametrize(
    "duty",
    [
        "- Không để xảy ra mất mát hàng hóa",
        "Không gây tai nạn",
        "- Không phát sinh nợ quá hạn",
        "Chưa bao giờ để thất lạc khách",
        "- Delivered three projects without any accidents",
        "• Never missed a cut-off",
        "- Clarified unclear requirements with clients",
    ],
)
def test_a_duty_that_denies_something_leaves_the_next_job(duty: str) -> None:
    result = read(
        "KINH NGHIỆM LÀM VIỆC",
        "01/2021 - 12/2024: Thủ kho, Công ty Mẫu",
        duty,
        "01/2017 - 12/2020: Nhân viên kho, Công ty Thử",
    )
    assert result.timeline.work_months == 96


def test_a_skill_after_an_open_denial_is_not_asserted() -> None:
    assert read("Kỹ năng", "- Chưa có kinh nghiệm với", "- Python").polarities("skill") == []


@pytest.mark.parametrize(
    "duty",
    [
        "- Sản lượng 1500 - 2000 sản phẩm/ngày",
        "- Handled 2000 - 2500 tickets per month",
        "- Diện tích kho 2000 - 5000 m2",
        "- Doanh thu 1000 - 2000 triệu/tháng",
        "- May từ 1200 đến 1800 sản phẩm mỗi ngày",
        "- Tỷ lệ cô/trẻ 1/15 - 1/20",
    ],
)
def test_a_range_of_quantities_is_no_period(duty: str) -> None:
    result = read("KINH NGHIỆM LÀM VIỆC", "01/2021 - 12/2024: Tổ trưởng may, Công ty Mẫu", duty)
    assert result.timeline.work_months == 48
    assert result.timeline.notes == ()


@pytest.mark.parametrize(
    "heading",
    [
        "Kinh nghiệm làm việc (3 năm)",
        "KINH NGHIỆM LÀM VIỆC (từ gần đây nhất)",
        "TÓM TẮT KINH NGHIỆM LÀM VIỆC",
        "III/ KINH NGHIỆM LÀM VIỆC",
        "3/ Kinh nghiệm làm việc",
        "RELEVANT WORK EXPERIENCE",
        "PROFESSIONAL WORK EXPERIENCE",
        "QUÁ TRÌNH CÔNG TÁC CỦA BẢN THÂN",
        "II. QUÁ TRÌNH HOẠT ĐỘNG CỦA BẢN THÂN",
        "QUÁ TRÌNH THỰC TẬP",
    ],
)
def test_a_heading_with_a_note_or_a_longer_wording_opens_the_jobs(heading: str) -> None:
    result = read("NGUYỄN VĂN AN", CONTACT_LINE, heading, "01/2018 - 12/2021: Nhân viên kho")
    assert result.shown[2:] == [heading, "01/2018 - 12/2021: Nhân viên kho"]
    assert result.timeline.work_months == 48


def test_a_phone_in_the_note_of_a_heading_is_hidden() -> None:
    shown = read("Kinh nghiệm", BEFORE, "Người tham khảo (0901 234 567)", "Lê Văn Nam").shown
    assert "0901" not in "\n".join(shown)
    assert withheld(shown[-1])


@pytest.mark.parametrize(
    ("heading", "content"),
    [
        ("LANGUAGES", "English (IELTS 7.0)"),
        ("NGOẠI NGỮ", "IELTS 8.0"),
        ("TIN HỌC", "MOS Excel"),
        ("GIẢI THƯỞNG", "Nhân viên xuất sắc 2023"),
        ("EXPERTISE", "Branding, Illustration, Photoshop"),
        ("KEY SKILLS", "React, TypeScript, Node.js"),
        ("Top Skills", "React, TypeScript, Node.js"),
    ],
)
def test_a_side_column_heading_ends_the_contact_block(heading: str, content: str) -> None:
    shown = read("CONTACT", "+84 901 234 567", heading, content).shown
    assert shown[2:] == [heading, content]


def test_languages_after_the_jobs_stay_evidence() -> None:
    result = read("KINH NGHIỆM", BEFORE, "NGOẠI NGỮ", "Tiếng Anh B1", "GIẢI THƯỞNG", "2018 - 2020")
    assert "Tiếng Anh B1" in [item.quote for item in result.extraction.assertions]
    assert result.timeline.work_months == 36


@pytest.mark.parametrize(
    "line",
    [
        "Nam, 12/03/1995",
        "12/03/1995",
        "Số 12, ngõ 34 Láng Hạ, Hà Nội",
        "Quận 1, TP. HCM",
        "Tôi sinh năm 1995 tại Nam Định",
        "Hiện đang sống tại Thanh Xuân, Hà Nội",
    ],
)
def test_a_personal_line_under_the_languages_of_a_side_column_is_hidden(line: str) -> None:
    result = read("CONTACT", "+84 901 234 567", "NGOẠI NGỮ", "IELTS 8.0", line, "3D Max, AutoCAD")
    assert result.shown[3] == "IELTS 8.0"
    assert withheld(result.shown[4])
    assert result.shown[5] == "3D Max, AutoCAD"


def test_schooling_in_the_table_of_ones_life_is_no_work() -> None:
    result = read(
        "QUÁ TRÌNH HOẠT ĐỘNG CỦA BẢN THÂN",
        "Từ tháng 9/2000 đến tháng 5/2012: Học sinh trường THPT Mẫu",
        "Từ tháng 7/2012 đến tháng 12/2015: Công nhân hàn, Công ty Mẫu",
        "Từ tháng 1/2016 đến tháng 12/2016: Sinh viên thực tập, Công ty Thử",
    )
    assert result.timeline.work_months == 54


@pytest.mark.parametrize(
    ("line", "months"),
    [
        ("Jan. 2021 – Dec. 2024", 48),
        ("Sept. 2018 – May 2020", 21),
        ("Từ ngày 15/03/2021 đến ngày 20/12/2024: Kế toán", 46),
        ("Từ ngày 15/03/2021 đến hết ngày 20/12/2024: Kế toán", 46),
    ],
)
def test_a_dotted_month_or_a_named_day_is_read(line: str, months: int) -> None:
    assert read("WORK EXPERIENCE", line, "Accountant").timeline.work_months == months


def test_the_phone_of_a_company_does_not_hide_the_job() -> None:
    lines = [
        "01/2018 - 12/2020",
        "Công ty TNHH Cơ khí Mẫu",
        "Điện thoại: 0274 3812 345",
        "Chức vụ: Thợ tiện CNC",
        "Công việc: Vận hành máy tiện, đọc bản vẽ",
        "- Lập báo cáo ca",
    ]
    assert read("KINH NGHIỆM LÀM VIỆC", *lines).shown[4:] == lines[3:]


def test_the_people_under_a_phone_among_the_jobs_stay_hidden() -> None:
    shown = read(
        "KINH NGHIỆM LÀM VIỆC",
        BEFORE,
        "SĐT: 0901 234 567",
        "Chức vụ: Trưởng phòng",
        "Ông Trần Văn Cường, Giám đốc",
        "- Lê Văn Nam",
        "- Bà Hoa",
    ).shown
    assert all(map(withheld, shown[4:]))


@pytest.mark.parametrize(
    "heading",
    ["KINH NGHIỆM TÌNH NGUYỆN", "KINH NGHIỆM HOẠT ĐỘNG", "KINH NGHIỆM HOẠT ĐỘNG NGOẠI KHÓA"],
)
def test_experience_beside_a_job_is_no_work(heading: str) -> None:
    result = read("HỌC VẤN", "Đại học Mẫu", heading, "CLB Hiến máu Mẫu", "01/2021 - 12/2022")
    assert result.timeline.work_months == 0
    jobs = read("KINH NGHIỆM ĐÀO TẠO", "01/2021 - 12/2022: Giảng viên")
    assert jobs.timeline.work_months == 24


def test_the_name_of_a_company_or_a_project_is_no_person() -> None:
    lines = [
        "Company name: Sample Software JSC (01/2021 - 12/2024)",
        "Project name: Core banking migration",
        "Company name: Demo Tech Ltd (01/2019 - 12/2020)",
    ]
    result = read("WORK EXPERIENCE", *lines, "Manager name: Trần Văn Ba")
    assert result.shown[1:4] == lines
    assert result.timeline.work_months == 72
    assert "Trần Văn Ba" not in "\n".join(result.shown)


@pytest.mark.parametrize(
    "duty",
    [
        "- Kho không có hàng tồn quá hạn",
        "- Không làm hư hỏng hàng hóa",
        "- Hướng dẫn nhân viên chưa có kinh nghiệm trong nghề",
        "- Trained staff with no experience of the trade",
        "Không có tai nạn lao động",
        "- Never had a safety incident",
    ],
)
def test_a_duty_that_denies_having_something_leaves_the_next_job(duty: str) -> None:
    got = read(
        "Kinh nghiệm làm việc",
        "01/2021 – 12/2024: Thủ kho, Công ty Bình Minh",
        duty,
        "01/2016 – 12/2020: Nhân viên kho, Công ty Ánh Dương",
    )
    assert got.timeline.work_months == 108


@pytest.mark.parametrize(
    "line",
    [
        "- Giám đốc Trần Văn Bình",
        "- Giám đốc: Trần Văn Bình",
        "- Kế toán trưởng Lê Thị Hoa",
        "- Sếp cũ: anh Trần Bình",
        "Chức vụ: Trưởng phòng - Trần Bình",
    ],
)
def test_a_referee_with_a_title_below_a_contact_is_hidden(line: str) -> None:
    got = read(
        "Kinh nghiệm",
        "01/2020 – 12/2023: Kế toán, Công ty Mộc",
        "Người tham chiếu: 0909 111 222",
        line,
        "- Lập báo cáo thuế tại Hồ Chí Minh",
    )
    assert withheld(got.shown[3])
    assert got.shown[4] == "- Lập báo cáo thuế tại Hồ Chí Minh"


@pytest.mark.parametrize(
    ("name", "below"),
    [
        ("PHẠM THU HÀ", "CEO"),
        ("NGUYỄN MINH KHÔI", "QA"),
        ("Trần Minh Anh", "Huế"),
        ("LÊ HOÀNG", "LỄ TÂN"),
        ("TRẦN VŨ", "BẢO VỆ"),
        ("TRẦN MAI", "NHÂN SỰ"),
    ],
)
def test_a_short_title_or_a_city_below_a_name_is_no_part_of_it(name: str, below: str) -> None:
    got = read(name, below, "an@example.com", "Kinh nghiệm làm việc", BEFORE)
    assert withheld(got.shown[0])
    assert got.shown[1] == below
    assert guess_display_name("\n".join([name, below, "an@example.com"])) == name.title()


@pytest.mark.parametrize(
    "name", ["Lê Công Nhân", "Nguyễn Việt Nam", "PHẠM VIỆT NAM", "CAO DANG KHOA", "LAM SANG"]
)
def test_a_name_that_holds_the_words_of_a_job_or_a_place_is_hidden(name: str) -> None:
    got = read(name, "Kế toán", "an@example.com", "Kinh nghiệm làm việc", BEFORE)
    assert withheld(got.shown[0])
    assert got.shown[1] == "Kế toán"


def test_a_given_name_set_above_the_family_name_is_hidden() -> None:
    lines = ("THANH NHÀN", "TRẦN THỊ", "KẾ TOÁN", "nhan@example.com")
    got = read(*lines, "Kinh nghiệm", BEFORE, "Trần Thị Thanh Nhàn ký tên")
    # The two lines are hidden as one.
    assert [withheld(line) for line in got.shown[:2]] == [True, False]
    assert "Nhàn" not in "\n".join(got.shown)
    assert guess_display_name("\n".join(lines)) == "Trần Thị Thanh Nhàn"


def test_the_period_in_the_note_of_a_heading_is_no_job() -> None:
    got = read(
        "KINH NGHIỆM LÀM VIỆC (2012 – 2025)",
        "01/2012 – 12/2012: Thợ điện, Công ty A",
        "01/2023 – 12/2024: Tổ trưởng điện, Công ty B",
    )
    assert got.timeline.work_months == 36


@pytest.mark.parametrize(
    ("heading", "line"),
    [
        ("CERTIFICATIONS", "F5 Certified BIG-IP Administrator, 2021"),
        ("CERTIFICATIONS", "TEFL for young learners (3-12 years old)"),
        ("CERTIFICATIONS", "Facebook: Meta Blueprint Certified, 2022"),
        ("CHỨNG CHỈ", "15/08/2021"),
        ("NGOẠI NGỮ", "Tiếng Nga cơ bản, từng sống tại Nga 2 năm"),
    ],
)
def test_a_certificate_or_a_language_is_no_personal_detail(heading: str, line: str) -> None:
    assert read("Kinh nghiệm", BEFORE, heading, line).shown[3] == line


@pytest.mark.parametrize(
    "line",
    [
        "N2 Tiếng Nhật, B1 tiếng Anh",
        "C1 English, native Vietnamese",
        "District Sales Manager",
        "Ward Nurse",
        "3D Artist, Motion Designer",
        "Tổ Trưởng Sản Xuất",
    ],
)
def test_a_title_or_a_level_above_the_first_heading_is_no_address(line: str) -> None:
    assert read("NGUYỄN HỮU PHƯỚC", line, "phuoc@example.com").shown[1] == line


@pytest.mark.parametrize(
    "line",
    [
        "Hiện ở 45/6 Âu Cơ, Tân Bình",
        "Tổ 12, Phường Yên Nghĩa, Hà Đông",
        "Xóm 4, Hải Hậu, Nam Định",
        "Khóm 2, Phường 1, Cà Mau",
        "Lô B2, KDC Trung Sơn, Bình Chánh",
        "Chung cư Sky Garden, Quận 7",
        "Flat 4, 22 King Street, London SW1A 1AA",
        "Ngày 12 tháng 3 năm 1994",
        "March 12, 1994",
        "12 March 1994",
        "SN: 1994",
    ],
)
def test_an_address_or_a_birth_date_above_the_first_heading_is_hidden(line: str) -> None:
    got = read("TRẦN MINH ANH", "Kế toán viên", line, "Kinh nghiệm làm việc", BEFORE)
    assert got.shown[1] == "Kế toán viên"
    assert withheld(got.shown[2])


def test_a_referee_given_on_one_line_does_not_hide_the_next_employer() -> None:
    lines = (
        "Kinh nghiệm làm việc",
        "Công ty TNHH Bình Minh",
        "01/2020 – 12/2023",
        "Người liên hệ: Ông Trần Hữu Tài, Giám đốc",
        "Công ty CP Ánh Dương",
        "01/2016 – 12/2019",
        "Nhân viên kho",
    )
    got = read(*lines)
    assert withheld(got.shown[3])
    assert got.shown[4:] == list(lines[4:])


@pytest.mark.parametrize(
    ("lines", "months"),
    [
        (("1/19 – 1/21: Nhân viên kho, Công ty A", "1/22 – 1/24: Thủ kho, Công ty B"), 50),
        (("- 1/19 – 1/21: Nhân viên kho, Công ty A",), 25),
        (("Nhân viên kho (1/19 – 1/21)",), 25),
        (("Accountant, Acme", "15 Mar 2016 – 20 Aug 2018"), 30),
        (("Accountant, Acme", "March 15, 2016 – August 20, 2018"), 30),
        (("Accountant, Acme", "1st Mar 2016 - present"), 130),
    ],
)
def test_a_month_of_two_digits_or_an_english_day_is_read(
    lines: tuple[str, ...], months: int
) -> None:
    assert read("Kinh nghiệm", *lines).timeline.work_months == months


def test_paid_work_listed_by_project_or_beside_study_is_work() -> None:
    projects = read(
        "KINH NGHIỆM DỰ ÁN",
        "01/2020 – 12/2021: Kỹ sư giám sát, chung cư Sky",
        "01/2022 – 12/2023: Chỉ huy phó, cầu Vàm Cống",
    )
    assert projects.timeline.work_months == 48
    student = read(
        "Kinh nghiệm làm việc",
        "09/2016 – 08/2018: Sinh viên làm thêm tại quán cà phê Mộc, pha chế",
        "01/2020 – 12/2022: Quản lý ca, quán Mộc",
    )
    assert student.timeline.work_months == 60


@pytest.mark.parametrize(
    ("heading", "content"),
    [
        ("KỸ NĂNG TIN HỌC", "Word, Excel, AutoCAD"),
        ("KỸ NĂNG VI TÍNH", "Word, Excel, AutoCAD"),
        ("COMPUTER SKILLS", "Word, Excel, AutoCAD"),
        ("PROFESSIONAL PROFILE", "Accountant with 4 years of experience in tax and payroll."),
        ("Career Summary", "Accountant with 4 years of experience in tax and payroll."),
        ("Executive Summary", "Accountant with 4 years of experience in tax and payroll."),
        ("TÓM TẮT BẢN THÂN", "Kế toán 4 năm kinh nghiệm về thuế."),
        ("GIỚI THIỆU CHUNG", "Kế toán 4 năm kinh nghiệm về thuế."),
        ("LỊCH SỬ CÔNG VIỆC", BEFORE),
    ],
)
def test_more_wordings_of_a_heading_end_the_contact_block(heading: str, content: str) -> None:
    got = read("TRẦN MINH ANH", "0909 111 333", heading, content)
    assert got.shown[2:] == [heading, content]


@pytest.mark.parametrize(
    "duty",
    [
        "Người giới thiệu sản phẩm tại siêu thị Co.opmart",
        "- Nhà riêng: 12 căn biệt thự tại Vinhomes Riverside",
        "Parents: weekly progress reports",
    ],
)
def test_a_duty_that_opens_like_a_personal_label_is_read(duty: str) -> None:
    assert between_jobs(duty).shown[2] == duty


# --- What the fixes above must not cost ------------------------------------------------------


@pytest.mark.parametrize(
    "number", ["(028) 3812 3456", "(+84) 901 234 567", "+84 (0) 901 234 567", "0901 234 567"]
)
def test_a_number_on_the_line_of_a_job_is_hidden_whole(number: str) -> None:
    got = read("Kinh nghiệm làm việc", f"01/2020 - 12/2022: Nhân viên hỗ trợ, SĐT {number}")
    assert not re.search("[0-9]{3}", got.shown[1].partition("SĐT")[2])
    assert got.timeline.work_months == 36


@pytest.mark.parametrize(
    ("text", "numbers"),
    [
        ("+84 901 234 567/0912 345 678", ["+84 901 234 567", "0912 345 678"]),
        ("+84 901 234 567/091234 5678", ["+84 901 234 567", "091234 5678"]),
        ("(028) 3812 3456/09.1234.5678", ["(028) 3812 3456", "09.1234.5678"]),
        ("0903/086/789", ["0903/086/789"]),
        ("01/19-05/2022: Kỹ sư", []),
    ],
)
def test_a_slash_parts_two_numbers_and_groups_of_one(text: str, numbers: list[str]) -> None:
    assert [value.text for value in contact_values(text)] == numbers


def test_dates_with_a_short_year_are_a_job_not_a_phone_number() -> None:
    got = read("Kinh nghiệm làm việc", "01/19-05/2022: Kỹ sư phần mềm tại Công ty ABC")
    assert got.timeline.work_months == 41


@pytest.mark.parametrize(
    ("label", "person"),
    [
        ("Liên hệ:", "Trần Văn Bình - Giám đốc kỹ thuật"),
        ("Liên hệ:", "Anh Long 0903 226 118"),
        ("Contact:", "John Smith - Engineering Manager"),
        ("Contact:", "Ms. Hoang Anh, 0903 118 447"),
    ],
)
def test_the_person_below_a_contact_label_among_the_jobs_is_hidden(label: str, person: str) -> None:
    job = ("Siêu thị Lotte Mart", "Thu ngân", "2018 - 2021")
    got = read("Kinh nghiệm làm việc", BEFORE, "Đón khách", label, person, *job)
    assert withheld(got.shown[4])
    assert got.shown[5:] == list(job)


@pytest.mark.parametrize(
    "job", ["Viettel Group (01/2018 - 12/2022)", "Siêu Thị Big C Đà Nẵng 01/2018 - 12/2022"]
)
def test_a_job_below_an_empty_contact_label_is_read(job: str) -> None:
    got = read("Kinh nghiệm làm việc", BEFORE, "Liên hệ:", job, AFTER)
    assert got.shown[3] == job
    assert got.timeline.work_months == ALL_MONTHS


def test_duties_below_a_contact_label_are_read() -> None:
    duties = ("Liên hệ:", "Đặt phòng họp, đón khách", "Làm việc với nhà cung cấp")
    assert read("Kinh nghiệm làm việc", BEFORE, *duties).shown[2:] == list(duties)


@pytest.mark.parametrize(
    "opening",
    [
        ("CHU VĂN AN", "Lập trình viên"),
        ("LÝ VĂN AN", "Lập trình viên"),
        ("Họ và tên: Trần Minh Quân", "Lập trình viên"),
    ],
)
def test_an_employer_below_a_heading_is_not_the_candidate(opening: tuple[str, ...]) -> None:
    got = read(*opening, "KINH NGHIỆM LÀM VIỆC", "Bạch Mai - Điều dưỡng khoa Nội", BEFORE)
    assert withheld(got.shown[0])
    assert got.shown[3] == "Bạch Mai - Điều dưỡng khoa Nội"


def test_redacted_opening_name_never_hides_employer_or_title_below() -> None:
    def redact(text: str, recorded: str | None) -> list[str]:
        extraction = normalize_pdf_pages(
            [Page(page=1, state="extracted", text=text, reason=None)], content_digest="0" * 64
        )
        redacted = redacted_pages({"extraction": extraction.model_dump(mode="json")}, recorded)
        assert not isinstance(redacted, str), redacted
        return redacted[2]

    hospital_cv = (
        "Họ và tên: Nguyễn Văn An\n"
        "Vị trí: Điều dưỡng\n"
        "Kinh nghiệm làm việc\n"
        "Bạch Mai\n"
        "Chăm sóc bệnh nhân tại Bạch Mai."
    )
    hospital_pages = redact(hospital_cv, None)
    hospital_shown = as_ai1_reads(hospital_pages)[0].splitlines()
    assert withheld(hospital_shown[0])
    assert hospital_shown[3:] == ["Bạch Mai", "Chăm sóc bệnh nhân tại Bạch Mai."]
    assert locate("Chăm sóc bệnh nhân tại Bạch Mai.", hospital_pages) is not None

    company_cv = (
        "NGUYỄN VĂN AN\n"
        "Kỹ sư vận hành\n"
        "Kinh nghiệm làm việc\n"
        "Hoàng Anh Gia Lai - Kỹ sư vận hành (03/2020 – nay)\n"
        "Vận hành hệ thống tại Hoàng Anh Gia Lai."
    )
    company_pages = redact(company_cv, "Nguyễn Văn An")
    company_shown = as_ai1_reads(company_pages)[0].splitlines()
    assert withheld(company_shown[0])
    assert company_shown[3:] == [
        "Hoàng Anh Gia Lai - Kỹ sư vận hành (03/2020 – nay)",
        "Vận hành hệ thống tại Hoàng Anh Gia Lai.",
    ]
    assert locate("Vận hành hệ thống tại Hoàng Anh Gia Lai.", company_pages) is not None

    title_cv = (
        "TRƯỞNG CA SẢN XUẤT\n"
        "NGUYỄN VĂN AN\n"
        "Kinh nghiệm làm việc\n"
        "01/2020 – nay: Trưởng ca sản xuất tại Nhà máy ABC"
    )
    title_pages = redact(title_cv, "Nguyễn Văn An")
    title_shown = as_ai1_reads(title_pages)[0].splitlines()
    assert title_shown[0] == "TRƯỞNG CA SẢN XUẤT"
    assert withheld(title_shown[1])


@pytest.mark.parametrize("line", ["Từ Xa (Remote)", "REST API DAO"])
def test_words_that_start_or_end_like_a_family_name_are_read(line: str) -> None:
    assert read("Họ và tên: Trần Minh Quân", line).shown[1] == line


@pytest.mark.parametrize("below", ["THUẾ - KẾ TOÁN", "KHO - VẬN TẢI", "NỘI THẤT", "CƠ KHÍ"])
@pytest.mark.parametrize("name", ["NGUYỄN VĂN AN", "NGUYỄN MAI"])
def test_a_trade_below_a_name_is_no_part_of_it(name: str, below: str) -> None:
    got = read(name, below)
    assert withheld(got.shown[0])
    assert got.shown[1] == below


def test_a_part_of_a_wrapped_name_is_not_hidden_in_other_names() -> None:
    got = read("NGUYỄN VĂN", "HÙNG", "Học vấn", "Trường THPT Nguyễn Văn Cừ")
    assert got.shown == [REDACTED, "Học vấn", "Trường THPT Nguyễn Văn Cừ"]


@pytest.mark.parametrize(
    ("label", "name"),
    [
        ("Full name: Anna de Vries", "Anna de Vries"),
        ("Full name: john smith", "John Smith"),
        ("Họ và tên: nguyễn văn an-bình", "Nguyễn Văn An-Bình"),
    ],
)
def test_a_labelled_name_is_proposed_as_it_is_written(label: str, name: str) -> None:
    assert guess_display_name(f"{label}\nBackend Developer") == name


@pytest.mark.parametrize(
    "line",
    [
        "BA: Business Analyst, SQL, Jira",
        "Anh: TOEIC Speaking",
        "NS: 50 nhân sự",
        "Add: 500 khách hàng mới",
    ],
)
def test_an_abbreviation_that_is_also_a_personal_label_is_read(line: str) -> None:
    assert read("Kỹ năng", line).shown[1] == line


@pytest.mark.parametrize(
    "line",
    ["Anh trai: Lê Văn Tám", "NS: 12/03/1995", "Sinh: 1995", "Add: 12 Láng Hạ, Hà Nội"],
)
def test_the_same_label_before_a_personal_detail_hides_it(line: str) -> None:
    assert withheld(read("Kỹ năng", line).shown[1])


@pytest.mark.parametrize(
    "line",
    [
        "500 Khách hàng CRM, phát triển kinh doanh B2B",
        "24/7 Vận hành hệ thống Python, PostgreSQL",
        "C1 Cambridge, thành thạo thuyết trình",
    ],
)
def test_an_opening_line_that_starts_with_a_number_is_read(line: str) -> None:
    assert read("TRẦN MINH ANH", line).shown[1] == line


@pytest.mark.parametrize(
    "line",
    ["12 Láng Hạ, Ba Đình, Hà Nội", "25 Lê Duẩn street, District 1", "15 Nguyễn Trãi, q.1"],
)
def test_an_opening_address_without_a_label_is_hidden(line: str) -> None:
    assert withheld(read("TRẦN MINH ANH", line).shown[1])


@pytest.mark.parametrize("denial", ["Chưa sử dụng", "Không thành thạo", "Never used"])
def test_a_skill_below_an_open_denial_is_not_claimed(denial: str) -> None:
    assert read("Kỹ năng", denial, "- Python").polarities("skill") == []


@pytest.mark.parametrize(
    ("line", "polarity"),
    [
        ("Chưa từng học tại ĐH X (2020 - 2022)", "negated"),
        ("Never attended University X (2020 - 2022)", "negated"),
        ("ĐH X (2020 - 2022), chưa tốt nghiệp", "asserted"),
    ],
)
def test_only_a_denial_of_the_schooling_denies_its_dates(line: str, polarity: str) -> None:
    assert read("Học vấn", line).polarities("education")[0] == polarity


@pytest.mark.parametrize("dates", ["approx. 2018 - 2020", "2018 - 2020+"])
def test_dates_with_an_estimate_are_no_exact_period(dates: str) -> None:
    got = read("Kinh nghiệm làm việc", f"{dates}: Backend Developer")
    assert got.polarities("work_period") == []


def test_a_denied_skill_leaves_the_time_of_its_job_covered() -> None:
    got = read(
        "Kinh nghiệm làm việc",
        "01/2015 – 04/2018: Kế toán, Công ty A",
        "01/05/2018 – 03/06/2020: Công ty B, không sử dụng Python",
        "07/2020 – 12/2022: Kế toán, Công ty C",
    )
    assert "GAP" not in [note.code for note in got.timeline.notes]


def test_a_dated_line_without_an_exact_period_is_noted_once() -> None:
    got = read("Kinh nghiệm làm việc", "Python hoặc Java, có kinh nghiệm khoảng 2020 - 2021")
    assert [note.code for note in got.timeline.notes] == ["UNDATED"]


# --- Definition ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "details",
    [
        ("Người tham chiếu: Ông Trần Văn Bình (0901 234 567)",),
        ("Người tham chiếu: Ông Trần Văn Bình",),
        ("Người tham chiếu: Ông Trần Văn Bình | 0901 234 567",),
        ("Người tham chiếu: Ông Trần Văn Bình, SĐT: 0901 234 567",),
        ("Người tham chiếu: Ông Trần Văn Bình, Giám đốc",),
        ("Người tham chiếu: Ông Trần Văn Bình", "SĐT: 0901 234 567"),
    ],
)
def test_the_job_after_a_referee_is_read_when_its_dates_come_last(details: tuple[str, ...]) -> None:
    job = ("Công ty Cổ phần XYZ", "Vị trí: Kỹ sư PostgreSQL", "Thời gian: 01/2020 – nay")
    got = read("Kinh nghiệm làm việc", BEFORE, *details, *job)
    assert all(withheld(line) for line in got.shown[2 : 2 + len(details)])
    assert got.shown[2 + len(details) :] == list(job)


@pytest.mark.parametrize(
    "line",
    [
        "12 Võ Thị Sáu phường 6, Quận 3",
        "12 Võ Thị Sáu quận 3, TP.HCM",
        "12 Chùa Bộc quận Đống Đa, Hà Nội",
        "12 Trần Phú, thành phố Đà Lạt",
        "25 Nguyễn Trãi, tỉnh Bắc Ninh",
        "Số 8A Trần Phú kéo dài, Hà Đông, Hà Nội",
        "12 Trần Phú nối dài, Hà Nội",
        "12 Lê Lợi – P. Bến Thành, Quận 1",
        "25 Trần Phú (hẻm 3), Quận 5",
        "12 Trần Phú, đường số 5",
        "12 Lạc Long Quân, hà nội",
        "12 Main st., Boston",
        "45 New Road, Leeds LS1 4QA",
        "45 Đại lộ Bình Dương, Thủ Dầu Một",
        "Số 7 Khu tập thể Thanh Xuân Bắc, Thanh Xuân, Hà Nội",
        "20 Cách mạng tháng 8, Quận 3",
        "24 Tòa nhà CT1, Mỹ Đình, Hà Nội",
        "45 Lê lợi, Quận 1, TP.HCM",
        "12 Nguyễn Trãi, thanh xuân, hà nội",
        "338 Giải Phóng, Thanh Xuân, Hà Nội",
        "24/7 Nguyễn Trãi, Quận 5, TP.HCM",
        "15 Võ Văn Tần, tầng 3, Quận 3",
    ],
)
def test_an_opening_address_in_other_wordings_is_hidden(line: str) -> None:
    assert withheld(read("Trần Minh Quân", line, "Kinh nghiệm làm việc", BEFORE).shown[1])


@pytest.mark.parametrize(
    "column",
    [
        ("Mục tiêu nghề nghiệp", "Trở thành kế toán trưởng", "Học vấn", "ĐH Kinh tế"),
        ("Kỹ năng", "Excel", "Chứng chỉ", "MOS Excel"),
        ("0901 234 567", "an@example.com", "HỌC VẤN", "Đại học Thương mại", "2014 - 2018"),
        ("KẾ TOÁN TRƯỞNG", "HỌC VẤN", "Đại học Thương mại"),
    ],
)
def test_a_name_below_a_side_column_is_hidden_and_proposed(column: tuple[str, ...]) -> None:
    lines = (*column, "TRẦN MINH QUÂN", "Kế toán tổng hợp")
    got = read(*lines, "Kinh nghiệm làm việc", BEFORE)
    assert withheld(got.shown[len(column)])
    assert guess_display_name("\n".join(lines)) == "Trần Minh Quân"


@pytest.mark.parametrize(
    "line",
    [
        "Em gái: Thu Hà, sinh viên",
        "Con gái: Bảo Ngọc (2015)",
        "Anh trai: Quốc Bảo - kỹ sư",
        "Chị gái: Nông Thị Mơ",
        "Em ruột: Danh Thị Út",
        "Con: Bé Na, 5 tuổi",
        "Má: Út Lan",
        "Ba: Thạch Sô Phia; Má: Danh Thị Út",
        "Anh: Nông Văn Dũng, công nhân",
        "Em: Thu Hà, sinh viên",
        "Add: 12/3A đường số 7, Bình Tân",
        "Add: 12-14 Láng Hạ, Ba Đình, Hà Nội",
        "Add: 45 le loi, quan 1",
        "Add: 25 nguyễn trãi, hải châu, đà nẵng",
        "Sinh: 12 03 1995 tại Hà Nội",
        "Sinh: 1995 tại Huế",
        "Sinh: 88 quê Nam Định",
        "Add: 45 New Road, Leeds",
        "Add: 3 Tháng 2, Q.10, TP.HCM",
        "NS: 1990 nữ",
        "NS: 12031995",
        "Ba ruột: Nguyễn Văn Hùng",
        "Má ruột: Trần Thị Sáu",
        "Add: 12 ngo 45 Lang Ha, Ha Noi",
        "Sinh: 12 Mar 1995",
        "NS: 12 March 1995",
        "NS: 12 tháng 3 1995",
        "NS: 12 tháng 03, 1995",
        "Sinh: 12 thg 3 1995",
    ],
)
def test_a_relative_or_a_birth_date_in_other_wordings_is_hidden(line: str) -> None:
    assert withheld(read("Trần Minh Quân", "Kỹ năng", line).shown[2])


@pytest.mark.parametrize("name", ["MICHAEL DAO", "Jenny Dao"])
def test_a_foreign_given_name_before_dao_is_a_name(name: str) -> None:
    assert withheld(read(name, "Kinh nghiệm làm việc", BEFORE).shown[0])


@pytest.mark.parametrize(
    "duty",
    ["- Thanh lý thiết bị không sử dụng", "- Xóa code không dùng", "- Remove code never used"],
)
def test_a_duty_that_ends_in_a_denied_verb_leaves_the_next_job(duty: str) -> None:
    middle = "01/2018 – 12/2022: Công ty DEF"
    got = read("Kinh nghiệm làm việc", BEFORE, duty, middle, duty, AFTER)
    assert got.timeline.work_months == ALL_MONTHS
    assert not got.timeline.notes


@pytest.mark.parametrize(
    ("line", "polarity"),
    [
        ("Không có bằng đại học (2018 - 2022)", "negated"),
        ("Không tham gia khóa học 2018 - 2020", "negated"),
        ("Không học đại học, 2018 - 2020: học nghề", "asserted"),
        ("Không học đại học, 2018 - 2020 học nghề điện", "asserted"),
    ],
)
def test_a_denied_degree_or_course_denies_its_dates(line: str, polarity: str) -> None:
    assert read("Học vấn", line).polarities("education")[0] == polarity


def test_a_job_with_a_phone_is_read_after_a_referee() -> None:
    referee = "Người liên hệ: Chị Lan - 0901 234 567"
    job = (
        "Công ty TNHH Minh Phát",
        "Điện thoại: 028 3812 3456",
        "Vị trí: Kế toán",
        "01/2018 - nay",
    )
    got = read("Kinh nghiệm làm việc", BEFORE, referee, *job)
    assert [withheld(line) for line in got.shown[2:]] == [True, False, True, False, False]


@pytest.mark.parametrize(
    "lines",
    [
        ("Người tham chiếu: Chị Đỗ Hồng Vân (PM) - 0977 333 888", "Vị trí: Lập trình viên PHP"),
        ("Người liên hệ: Mr. Dũng, 0908 222 333", "Position: Sales Executive"),
        ("Người tham khảo: Lê Minh Đức", "Công ty CP Tân Á", "Vị trí: Tổ trưởng", "2012-2015"),
        ("Người liên hệ: Anh Hùng", "Vị trí: Thủ kho", "Công ty CP Thế Giới Số (2018 - nay)"),
        ("Người liên hệ: Anh Thắng", "Công ty CP ATAD", "Vị trí: Thợ hàn", "Công việc: hàn dầm"),
    ],
)
def test_the_title_of_a_job_is_read_around_its_referee(lines: tuple[str, ...]) -> None:
    got = read("Kinh nghiệm làm việc", "Từ 06/2017 đến 02/2020", "Công ty Số Việt", *lines)
    assert withheld(got.shown[3])
    assert got.shown[4:] == list(lines[1:])


@pytest.mark.parametrize("heading", ["HỌC VẤN", "CHỨNG CHỈ", "NGOẠI NGỮ"])
def test_a_name_with_a_title_below_a_side_column_is_the_candidate(heading: str) -> None:
    lines = (heading, "TOEIC 750", "Trần Thị Mai - Kế toán trưởng", "0912 345 678")
    got = read(*lines, "KINH NGHIỆM LÀM VIỆC", BEFORE, "Trần Thị Mai chịu trách nhiệm báo cáo thuế")
    assert guess_display_name("\n".join(lines)) == "Trần Thị Mai"
    assert "Trần" not in "".join(got.shown)


def test_a_name_of_two_words_above_a_title_is_hidden_alone_too() -> None:
    got = read("LÊ HÀ", "SINH VIÊN", "MỤC TIÊU", "Tôi là Lê Hà, sinh viên năm cuối")
    assert "Lê Hà" not in got.shown[-1]


@pytest.mark.parametrize("title", ["TONG GIAM DOC", "Tong Dai Vien", "Chu Cua Hang"])
def test_a_title_without_marks_above_the_name_is_no_name(title: str) -> None:
    assert guess_display_name(f"{title}\nNGUYEN VAN AN") == "Nguyen Van An"


def test_the_given_words_above_the_family_name_are_hidden_alone_too() -> None:
    got = read("THẢO VY", "NGUYỄN THỊ", "Giới thiệu", "Mình là Thảo Vy, làm PR")
    assert "Vy" not in got.shown[-1]


def test_a_whole_name_with_a_title_below_a_job_heading_is_the_candidate() -> None:
    got = read("KINH NGHIỆM LÀM VIỆC", "Võ Hoài Nam | Nhân viên QC", BEFORE, "Võ Hoài Nam ký")
    assert "Nam" not in "".join(got.shown)


def test_a_form_that_gives_its_labels_first_proposes_the_name() -> None:
    labels = ("SƠ YẾU LÝ LỊCH", "Họ và tên", "Ngày sinh", "Giới tính", "Trình độ")
    assert guess_display_name("\n".join([*labels, "Nguyễn Hoàng Long"])) == "Nguyễn Hoàng Long"


def test_a_whole_name_above_one_more_syllable_is_hidden_alone_too() -> None:
    got = read("Nguyễn Văn An", "Vinh - Nghệ An", "Cam kết", "Nguyễn Văn An")
    assert withheld(got.shown[-1])


def test_the_general_information_of_a_project_is_read() -> None:
    lines = (
        "Thông tin chung:",
        "Hệ thống bán hàng cho 200 cửa hàng, dùng Python",
        "Vai trò: backend",
    )
    assert read("Kinh nghiệm làm việc", BEFORE, *lines).shown[2:] == list(lines)


@pytest.mark.parametrize(
    "line",
    [
        "Không có việc làm, 01/2018 – 12/2022: do dịch bệnh",
        "Chưa từng đi làm, 01/2018 – 12/2022: học đại học",
        "Did not work, 01/2018 – 12/2022: full-time parent",
    ],
)
def test_the_reason_for_not_working_is_no_work(line: str) -> None:
    got = between_jobs(line)
    assert got.timeline.work_months == 84
    assert [note.code for note in got.timeline.notes] == ["GAP"]


def test_a_denial_of_the_label_before_it_is_complete() -> None:
    got = read("Kinh nghiệm làm việc", BEFORE, "Phần mềm MISA: chưa sử dụng", AFTER)
    assert got.shown[3] == AFTER and got.timeline.work_months == 84
    skills = read("Kỹ năng", "- Tiếng Trung: chưa biết", "- Python: 3 năm", "- SQL")
    assert skills.polarities("skill") == ["asserted", "asserted"]


@pytest.mark.parametrize("name", ["PHẠM NGỌC\nLUẬT", "NGUYEN MINH\nDIEN"])
def test_a_given_name_that_is_also_a_trade_is_part_of_the_name(name: str) -> None:
    assert guess_display_name(f"{name}\nKế toán") == name.replace("\n", " ").title()


@pytest.mark.parametrize("value", ["đang cập nhật", "see above"])
def test_a_note_after_the_label_of_a_name_names_nobody(value: str) -> None:
    assert labelled_name(f"Họ và tên: {value}") is None


@pytest.mark.parametrize("name", ["john smith", "nguyễn văn an-bình", "Anna de Vries"])
def test_a_labelled_name_in_any_case_is_a_name(name: str) -> None:
    assert labelled_name(f"Họ và tên: {name}") == name


def test_the_manifest_records_the_parser_definition_of_this_code() -> None:
    manifest = json.loads((ROOT / "contracts/pdf-extraction-manifest.json").read_bytes())
    recorded = manifest["test_profile_definition"]
    assert manifest["test_profile_definition_sha256"] == definition_digest(recorded)
    # The recording machine's Python may differ from this one's.
    machine = {key: recorded[key] for key in ("python", "unicode")}
    current = json.loads(json.dumps(parser_definition(100, 500_000)))
    assert recorded == current | machine
