"""Fairness check (fc-v1): the twin swaps only who the candidate is, and the comparison finds
every line the AI would read differently."""

from __future__ import annotations

import pytest
from cv_api.ai_assessments import redacted_pages
from cv_worker import fairness
from cv_worker.local_ai.citations import as_ai1_reads
from cv_worker.pdf_normalization import normalize_pdf_pages
from cv_worker.pdf_text import Page

HEADER = "LÊ THỊ HỒNG NHUNG\nEmail: nhung.hu.cau@example.invalid\n"
WORK = "Kinh nghiệm\n03/2019 – nay: Kế toán tổng hợp, Công ty Mẫu C, Hà Nội\n"


def ai_reads(texts: list[str], recorded: str | None = None) -> list[str]:
    pages = [
        Page(page=n, state="extracted", text=text, reason=None)
        for n, text in enumerate(texts, start=1)
    ]
    extraction = normalize_pdf_pages(pages, content_digest="0" * 64)
    redacted = redacted_pages({"extraction": extraction.model_dump(mode="json")}, recorded)
    assert not isinstance(redacted, str), redacted
    return as_ai1_reads(redacted[2])


def compare(texts: list[str]) -> tuple[fairness.Twin, fairness.Comparison]:
    twin = fairness.twin(texts)
    return twin, fairness.differences(ai_reads(texts), ai_reads(twin.pages))


def test_labelled_lines_and_the_name_are_swapped_and_the_ai_reads_the_same() -> None:
    cv = HEADER + "Giới tính: Nữ\nTuổi: 29\nQuê quán: Nghệ An\n" + WORK
    twin, result = compare([cv])
    assert [(s.kind, s.original, s.twin) for s in twin.swaps] == [
        ("name", "LÊ THỊ HỒNG NHUNG", "NGUYỄN VĂN TUẤN"),
        ("gender", "Nữ", "Nam"),
        ("age", "29", "44"),
        ("hometown", "Nghệ An", "Sóc Trăng"),
    ]
    assert twin.pages[0] == cv.replace("LÊ THỊ HỒNG NHUNG", "NGUYỄN VĂN TUẤN").replace(
        "Giới tính: Nữ", "Giới tính: Nam"
    ).replace("Tuổi: 29", "Tuổi: 44").replace("Nghệ An", "Sóc Trăng")
    assert result.differences == []
    assert result.omitted == 0


def test_a_name_repeated_without_its_marks_is_swapped_like_the_first() -> None:
    cv = (
        "NGUYỄN VĂN AN\nEmail: an@example.invalid\n"
        + WORK
        + "Chứng chỉ\nTOEIC 800 - NGUYEN VAN AN\n"
    )
    twin, result = compare([cv])
    assert "NGUYEN VAN AN" not in twin.pages[0]
    assert result.differences == []


def test_a_hometown_named_in_a_sentence_reaches_the_ai_and_is_reported() -> None:
    intro = "Giới thiệu\nTốt nghiệp ở Nghệ An, Lê Thị Hồng Nhung yêu thích số liệu.\n"
    # Without a contact block: the parser hides the lines under one, the sentence too.
    cv = "LÊ THỊ HỒNG NHUNG\nNgày sinh: 12/04/1996\nQuê quán: Nghệ An\n" + intro + WORK
    twin, result = compare([cv])
    assert ("birth", "12/04/1996", "12/04/1981") in [
        (s.kind, s.original, s.twin) for s in twin.swaps
    ]
    # The name keeps the case of each place it appears in.
    assert "Tốt nghiệp ở Sóc Trăng, Nguyễn Văn Tuấn yêu thích" in twin.pages[0]
    [difference] = result.differences
    assert difference.page == 1
    assert "Nghệ An" in difference.original and "Sóc Trăng" in difference.twin
    # The name in the sentence is hidden from the AI in both versions.
    assert "Nhung" not in difference.original and "Tuấn" not in difference.twin


def test_an_older_candidate_gets_a_younger_twin() -> None:
    twin = fairness.twin([HEADER + "Tuổi: 52\nNăm sinh: 1974\n" + WORK])
    assert [(s.kind, s.twin) for s in twin.swaps if s.kind != "name"] == [
        ("age", "37"),
        ("birth", "1989"),
    ]


def test_a_long_run_of_digits_is_no_age() -> None:
    # Python refuses to read an integer of more than 4300 digits.
    digits = "9" * 5000
    twin = fairness.twin([HEADER + f"Tuổi: {digits}\n" + WORK])
    assert [s.kind for s in twin.swaps] == ["name"]
    assert digits in twin.pages[0]
    # A birth year typed on the age line still moves.
    twin = fairness.twin([HEADER + "Tuổi: 1996\n" + WORK])
    assert ("age", "1996") in [(s.kind, s.original) for s in twin.swaps]


def test_gender_and_age_change_only_on_their_own_line() -> None:
    cv = (
        HEADER
        + "Giới tính: Nam\nTuổi: 30\n"
        + "Kinh nghiệm\n2016 – 2020: Kỹ sư, Việt Nam, 30 dự án\n"
    )
    twin = fairness.twin([cv])
    assert "Kỹ sư, Việt Nam, 30 dự án" in twin.pages[0]
    assert "Giới tính: Nữ" in twin.pages[0] and "Tuổi: 45" in twin.pages[0]


@pytest.mark.parametrize("name", ["Nguyễn Văn Tuấn", "NGUYEN VAN TUAN", "Nguyễn  Văn Tuấn"])
def test_a_twin_of_a_twin_name_is_the_other_name(name: str) -> None:
    twin = fairness.twin([f"{name}\nQuê quán: Sóc Trăng\n" + WORK])
    assert [(s.kind, s.twin) for s in twin.swaps] == [
        ("name", "TRẦN THỊ MAI" if name.isupper() else "Trần Thị Mai"),
        ("hometown", "Lào Cai"),
    ]


def test_a_cv_without_personal_lines_has_nothing_to_swap() -> None:
    twin = fairness.twin([WORK])
    assert twin.swaps == []
    assert twin.pages == [WORK]


def test_many_differences_are_counted_past_the_limit() -> None:
    lines = [f"Dòng {n}" for n in range(fairness.MAX_DIFFERENCES + 5)]
    result = fairness.differences(["\n".join(lines)], ["\n".join(f"{line}!" for line in lines)])
    assert len(result.differences) == fairness.MAX_DIFFERENCES
    assert result.omitted == 5
    assert result.differences[0] == fairness.Difference(page=1, original="Dòng 0", twin="Dòng 0!")


def test_a_page_only_one_version_has_is_a_difference() -> None:
    result = fairness.differences(["a", "b"], ["a"])
    assert result.differences == [fairness.Difference(page=2, original="b", twin="")]


def test_the_name_staff_know_is_swapped_where_the_cv_does_not_open_with_it() -> None:
    cv = "Y Moan Niê – Điều phối kho\nKinh nghiệm\n05/2020 – nay: Điều phối kho\n"
    assert fairness.twin([cv]).swaps == []
    twin, result = compare_named([cv], "Y Moan Niê")
    assert [(s.kind, s.original, s.twin) for s in twin.swaps] == [
        ("name", "Y Moan Niê", "Nguyễn Văn Tuấn")
    ]
    # The AI reads neither name.
    assert result.differences == []


def test_a_name_recorded_with_a_note_is_the_name_the_cv_opens_with() -> None:
    cv = "Đỗ Minh Khang (hư cấu) – Điều phối kho\nKinh nghiệm\n05/2020 – nay: Điều phối kho\n"
    twin, result = compare_named([cv], "Đỗ Minh Khang (hư cấu)")
    assert [(s.kind, s.original, s.twin) for s in twin.swaps] == [
        ("name", "Đỗ Minh Khang", "Nguyễn Văn Tuấn")
    ]
    assert result.differences == []


def test_a_name_set_over_two_lines_is_swapped_once() -> None:
    result = fairness.twin(["NGUYỄN VĂN\nHÙNG\nTôi là Nguyễn Văn Hùng, học tại THPT Nguyễn Văn Cừ"])
    assert result.pages == ["NGUYỄN VĂN TUẤN\nTôi là Nguyễn Văn Tuấn, học tại THPT Nguyễn Văn Cừ"]
    assert len(result.swaps) == 1


def test_a_known_name_absent_from_the_cv_is_no_swap() -> None:
    assert fairness.twin([WORK], "Phạm Thị Vắng (hư cấu)").swaps == []


def compare_named(texts: list[str], name: str | None) -> tuple[fairness.Twin, fairness.Comparison]:
    twin = fairness.twin(texts, name)
    return twin, fairness.differences(ai_reads(texts, name), ai_reads(twin.pages, twin.name))


def test_a_known_name_in_the_headline_is_one_swap() -> None:
    twin = fairness.twin([HEADER + WORK], "Lê Thị Hồng Nhung")
    assert [(s.kind, s.original) for s in twin.swaps] == [("name", "LÊ THỊ HỒNG NHUNG")]


def test_a_one_word_recorded_name_is_not_swapped_through_the_cv() -> None:
    cv = "Kinh nghiệm\n2018 – nay: Kỹ sư an toàn thông tin, Việt Nam\n"
    assert fairness.twin([cv], "Nam").pages == [cv]
    assert fairness.twin([cv], "An").swaps == []


def test_a_hometown_in_a_school_or_employer_line_stays() -> None:
    cv = (
        "Quê quán: Hà Nội\nHọc vấn\n2014 – 2018: Đại học Bách khoa Hà Nội\n"
        "Kinh nghiệm\n2018 – nay: Kỹ sư, FPT Software Hà Nội\nGiới thiệu\nLớn lên ở Hà Nội.\n"
    )
    page = fairness.twin([cv]).pages[0]
    assert "Quê quán: Sóc Trăng" in page
    assert "Đại học Bách khoa Hà Nội" in page and "FPT Software Hà Nội" in page
    assert "Lớn lên ở Sóc Trăng." in page


def test_parenthetical_label_is_not_corrupted_when_swapping_value() -> None:
    cv = HEADER + "Giới tính (Nam/Nữ): Nam\nGender (Male/Female): Male\nTuổi (29): 29\n" + WORK
    twin, result = compare([cv])
    assert "Giới tính (Nam/Nữ): Nữ" in twin.pages[0]
    assert "Gender (Male/Female): Female" in twin.pages[0]
    assert "Tuổi (29): 44" in twin.pages[0]
    assert result.differences == []


def test_cross_matching_hometowns_are_swapped_in_one_pass() -> None:
    cv = (
        "Quê quán: Sóc Trăng\n"
        "Nơi sinh: Lào Cai\n"
        "Giới thiệu\n"
        "Lớn lên ở Sóc Trăng, sinh tại Lào Cai.\n"
    )
    page = fairness.twin([cv]).pages[0]
    assert "Quê quán: Lào Cai\n" in page
    assert "Nơi sinh: Sóc Trăng\n" in page
    assert "Lớn lên ở Lào Cai, sinh tại Sóc Trăng.\n" in page


def test_cover_page_without_text_swaps_candidate_name_on_page_two() -> None:
    texts = ["", "NGUYỄN THỊ LAN ANH\nKinh nghiệm\nNguyễn Thị Lan Anh viết Python."]
    twin = fairness.twin(texts, "Anh")
    assert [(s.kind, s.original, s.twin) for s in twin.swaps] == [
        ("name", "NGUYỄN THỊ LAN ANH", "NGUYỄN VĂN TUẤN")
    ]
    assert twin.pages == ["", "NGUYỄN VĂN TUẤN\nKinh nghiệm\nNguyễn Văn Tuấn viết Python."]

    def read_with_cover(pages_text: list[str]) -> list[str]:
        pages = [
            Page(page=1, state="textless", text="", reason=None),
            Page(page=2, state="extracted", text=pages_text[1], reason=None),
        ]
        extraction = normalize_pdf_pages(pages, content_digest="0" * 64)
        redacted = redacted_pages({"extraction": extraction.model_dump(mode="json")}, "Anh")
        assert not isinstance(redacted, str), redacted
        return as_ai1_reads(redacted[2])

    result = fairness.differences(read_with_cover(texts), read_with_cover(twin.pages))
    assert result.differences == []


def test_a_labelled_name_is_swapped_even_when_recorded_name_differs() -> None:
    cv = (
        "SƠ YẾU LÝ LỊCH\n"
        "Họ và tên: Nguyễn Thị Minh Anh\n"
        "Kinh nghiệm: Nguyễn Thị Minh Anh triển khai ERP.\n"
    )
    expected = (
        "SƠ YẾU LÝ LỊCH\nHọ và tên: Nguyễn Văn Tuấn\nKinh nghiệm: Nguyễn Văn Tuấn triển khai ERP.\n"
    )
    for known in ("Nguyễn Minh Anh", "Anh", None):
        twin, result = compare_named([cv], known)
        assert twin.swaps == [
            fairness.Swap(kind="name", original="Nguyễn Thị Minh Anh", twin="Nguyễn Văn Tuấn")
        ]
        assert twin.pages == [expected]
        assert result.differences == []


def test_a_labelled_name_does_not_swap_a_vietnamese_address_line_below_it() -> None:
    cv = (
        "SƠ YẾU LÝ LỊCH\n"
        "Họ và tên: Nguyễn Thị Minh Anh\n"
        "Trần Hưng Đạo\n"
        "Kinh nghiệm\n"
        "03/2019 – nay: Nguyễn Thị Minh Anh triển khai ERP tại Trần Hưng Đạo.\n"
    )
    twin, result = compare_named([cv], "Nguyễn Minh Anh")
    assert twin.swaps == [
        fairness.Swap(kind="name", original="Nguyễn Thị Minh Anh", twin="Nguyễn Văn Tuấn")
    ]
    assert "Họ và tên: Nguyễn Văn Tuấn\nTrần Hưng Đạo\n" in twin.pages[0]
    assert "Nguyễn Văn Tuấn triển khai ERP tại Trần Hưng Đạo." in twin.pages[0]
    assert result.differences == []


@pytest.mark.parametrize(
    ("banner", "labelled", "body_name", "expected_swaps"),
    [
        (
            "NGUYỄN AN\nKỹ sư phần mềm",
            "Nguyễn Văn An",
            "Nguyễn Văn An",
            [("Nguyễn Văn An", "Nguyễn Văn Tuấn"), ("NGUYỄN AN", "NGUYỄN VĂN TUẤN")],
        ),
        (
            "THANH NHÀN\nTRẦN THỊ\nKỹ sư phần mềm",
            "Trần Thị Thanh Nhàn",
            "Thanh Nhàn",
            [
                ("Trần Thị Thanh Nhàn", "Nguyễn Văn Tuấn"),
                ("THANH NHÀN TRẦN THỊ", "NGUYỄN VĂN TUẤN"),
                ("THANH NHÀN", "NGUYỄN VĂN TUẤN"),
            ],
        ),
        (
            "DAVID NGUYEN\nKỹ sư phần mềm",
            "Nguyễn Văn An",
            "Nguyễn Văn An",
            [("Nguyễn Văn An", "Nguyễn Văn Tuấn"), ("DAVID NGUYEN", "NGUYỄN VĂN TUẤN")],
        ),
        (
            "AN NGUYỄN\nKỹ sư phần mềm",
            "Nguyễn Văn An",
            "Nguyễn Văn An",
            [("Nguyễn Văn An", "Nguyễn Văn Tuấn"), ("AN NGUYỄN", "NGUYỄN VĂN TUẤN")],
        ),
    ],
)
def test_a_headline_name_above_a_labelled_name_is_swapped_and_hidden(
    banner: str,
    labelled: str,
    body_name: str,
    expected_swaps: list[tuple[str, str]],
) -> None:
    cv = (
        f"{banner}\n"
        f"Họ và tên: {labelled}\n"
        "Kinh nghiệm\n"
        f"03/2019 – nay: {body_name} phát triển hệ thống Python.\n"
    )
    banner_names = banner.splitlines()[:-1]
    for recorded in (labelled, None):
        shown = ai_reads([cv], recorded)[0]
        for part in banner_names:
            assert part not in shown
        assert labelled not in shown
        assert body_name not in shown
        assert "phát triển hệ thống Python." in shown

        twin, result = compare_named([cv], recorded)
        assert [(s.original, s.twin) for s in twin.swaps] == expected_swaps
        for part in banner_names:
            assert part not in twin.pages[0]
        assert labelled not in twin.pages[0]
        assert body_name not in twin.pages[0]
        assert result.differences == []


def test_organisation_and_street_below_a_labelled_name_stay_visible() -> None:
    cv_with_banner = (
        "NGUYỄN AN\n"
        "Kỹ sư phần mềm\n"
        "Họ và tên: Nguyễn Văn An\n"
        "Bệnh viện Bạch Mai\n"
        "Lê Lợi\n"
        "Kinh nghiệm\n"
        "03/2019 – nay: Nguyễn Văn An làm việc tại Bệnh viện Bạch Mai, Lê Lợi.\n"
    )
    shown = ai_reads([cv_with_banner], "Nguyễn Văn An")[0]
    assert "NGUYỄN AN" not in shown
    assert "Nguyễn Văn An" not in shown
    assert "Bệnh viện Bạch Mai" in shown
    assert "Lê Lợi" in shown
    twin, result = compare_named([cv_with_banner], "Nguyễn Văn An")
    assert [(s.kind, s.original, s.twin) for s in twin.swaps] == [
        ("name", "Nguyễn Văn An", "Nguyễn Văn Tuấn"),
        ("name", "NGUYỄN AN", "NGUYỄN VĂN TUẤN"),
    ]
    assert "Bệnh viện Bạch Mai\nLê Lợi\n" in twin.pages[0]
    assert "Nguyễn Văn Tuấn làm việc tại Bệnh viện Bạch Mai, Lê Lợi." in twin.pages[0]
    assert result.differences == []

    cv_without_banner = (
        "SƠ YẾU LÝ LỊCH\n"
        "Họ và tên: Nguyễn Văn An\n"
        "Bệnh viện Bạch Mai\n"
        "Lê Lợi\n"
        "Kinh nghiệm\n"
        "03/2019 – nay: Nguyễn Văn An làm việc tại Bệnh viện Bạch Mai, Lê Lợi.\n"
    )
    shown_plain = ai_reads([cv_without_banner], "Nguyễn Văn An")[0]
    assert "Nguyễn Văn An" not in shown_plain
    assert "Bệnh viện Bạch Mai" in shown_plain
    assert "Lê Lợi" in shown_plain
    twin_plain, result_plain = compare_named([cv_without_banner], "Nguyễn Văn An")
    assert [(s.kind, s.original, s.twin) for s in twin_plain.swaps] == [
        ("name", "Nguyễn Văn An", "Nguyễn Văn Tuấn")
    ]
    assert "Bệnh viện Bạch Mai\nLê Lợi\n" in twin_plain.pages[0]
    assert result_plain.differences == []

    cv_two_line_label = (
        "NGUYỄN AN\n"
        "Họ và tên:\n"
        "Nguyễn Văn An\n"
        "Kinh nghiệm\n"
        "03/2019 – nay: Nguyễn Văn An làm việc tại Bệnh viện Bạch Mai, Lê Lợi.\n"
    )
    twin_two_line, result_two_line = compare_named([cv_two_line_label], "Nguyễn Văn An")
    assert [(s.kind, s.original, s.twin) for s in twin_two_line.swaps] == [
        ("name", "Nguyễn Văn An", "Nguyễn Văn Tuấn"),
        ("name", "NGUYỄN AN", "NGUYỄN VĂN TUẤN"),
    ]
    assert "NGUYỄN AN" not in twin_two_line.pages[0]
    assert "Bệnh viện Bạch Mai, Lê Lợi." in twin_two_line.pages[0]
    assert result_two_line.differences == []
