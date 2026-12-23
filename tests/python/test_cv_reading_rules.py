"""What AI 1, the blind view and the timeline see of realistic Vietnamese and English CV lines.

Each table holds the lines a rule must act on and the lines it must leave alone. All names and
numbers are invented.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import pytest
from cv_api.ai_assessments import redacted_pages
from cv_api.screening import guess_display_name
from cv_worker.contact_values import contact_values
from cv_worker.local_ai.citations import REDACTED, as_ai1_reads
from cv_worker.pdf_extract import definition_digest, parser_definition
from cv_worker.pdf_normalization import Extraction, normalize_pdf_pages
from cv_worker.pdf_ontology import INTRODUCTIONS, LABEL_HEADINGS, STANDALONE_HEADINGS
from cv_worker.pdf_text import Page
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
    page = Page(page=1, state="extracted", text="\n".join(lines), reason=None)
    extraction = normalize_pdf_pages([page], content_digest="0" * 64)
    redacted = redacted_pages({"extraction": extraction.model_dump(mode="json")})
    assert not isinstance(redacted, str)
    return Reading(
        extraction,
        "\n".join(as_ai1_reads(redacted[2])).splitlines(),
        build(extraction.assertions, today=TODAY),
    )


def withheld(shown: str) -> bool:
    return REDACTED in shown and not shown.replace(REDACTED, "").strip(" |")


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
    result = read("Thông tin cá nhân", line, "Đã lập gia đình")
    assert result.shown == ["Thông tin cá nhân", REDACTED, REDACTED]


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
    ],
)
def test_the_name_an_opening_gives(opening: str) -> None:
    assert guess_display_name(opening) == "Nguyễn Văn An"


def test_no_heading_is_taken_for_the_candidate_name() -> None:
    for headings in (STANDALONE_HEADINGS, LABEL_HEADINGS, {"": INTRODUCTIONS}):
        for alias in (alias for aliases in headings.values() for alias in aliases):
            assert guess_display_name(f"{alias.upper()}\nNguyễn Văn An") == "Nguyễn Văn An"


# --- Contact blocks -----------------------------------------------------------------------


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
    assert [note.code for note in result.timeline.notes] == ["UNDATED"]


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
    ],
)
def test_outside_a_career_section_a_personal_word_hides_the_line(line: str) -> None:
    assert read("Nguyễn Văn An", line).shown[-1] == REDACTED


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
    ],
)
def test_an_unread_date_form_is_told_and_is_no_gap(line: str) -> None:
    result = between_jobs(line)
    assert result.timeline.work_months == 84
    assert [note.code for note in result.timeline.notes] == ["UNDATED"]


def test_a_personal_line_with_years_is_no_gap_and_is_not_quoted() -> None:
    line = "Địa chỉ: 12 Láng Hạ (01/2018 – 12/2022)"
    assert between_jobs(line).timeline.notes == ()


@pytest.mark.parametrize(
    "line", ["Doanh số tăng từ năm 2018", "Đạt giải thưởng 2019", "ISO 9001:2015"]
)
def test_a_lone_year_covers_no_gap(line: str) -> None:
    result = between_jobs(line)
    assert [note.code for note in result.timeline.notes] == ["GAP"]


# --- Definition ---------------------------------------------------------------------------


def test_the_manifest_records_the_parser_definition_of_this_code() -> None:
    manifest = json.loads((ROOT / "contracts/pdf-extraction-manifest.json").read_bytes())
    recorded = manifest["test_profile_definition"]
    assert manifest["test_profile_definition_sha256"] == definition_digest(recorded)
    # The recording machine's Python may differ from this one's.
    machine = {key: recorded[key] for key in ("python", "unicode")}
    current = json.loads(json.dumps(parser_definition(100, 500_000)))
    assert recorded == current | machine
