"""Quote checking against the redacted CV: exact normalized text only, never hidden text."""

import unicodedata
from typing import Literal

import pytest
from cv_api.ai_assessments import evaluation_input, redacted_pages
from cv_worker.cv_names import cv_names
from cv_worker.local_ai.ai1 import EvaluationInput
from cv_worker.local_ai.citations import (
    REDACTED,
    Span,
    as_ai1_reads,
    first_text_page,
    headline_names,
    hidden_spans,
    locate,
    normalize,
    redact_pages,
    redacted_span,
    unchecked_lines,
    unread_spans,
    without_attributes,
    without_name,
)
from cv_worker.pdf_normalization import (
    MAX_ASSERTION_LINE,
    MAX_ASSERTIONS,
    Assertion,
    normalize_pdf_pages,
)
from cv_worker.pdf_normalization import Span as ExtractionSpan
from cv_worker.pdf_text import Page
from test_rubric_definitions import definition_data

PAGE_1 = (
    "Nguyễn Văn An\n"
    "Email: an.nguyen@example.vn   Điện thoại: 0901 234 567\n"
    "Kinh nghiệm\n"
    "3 năm lập trình  Python tại Công ty Ánh Dương\n"
    "Kỹ năng: SQL, Git"
)
PAGE_2 = "Học vấn\nCử nhân Khoa học Máy tính\nKinh nghiệm\n2 năm PostgreSQL"


def hidden(page: int, text: str, part: str) -> ExtractionSpan:
    start = text.index(part)
    return ExtractionSpan(
        content_digest="0" * 64,
        page=page,
        start=start,
        end=start + len(part),
        quote_digest="1" * 64,
    )


CONTACT = [
    hidden(1, PAGE_1, "an.nguyen@example.vn"),
    hidden(1, PAGE_1, "0901 234 567"),
]


def redacted() -> list[str]:
    return redact_pages([PAGE_1, PAGE_2], CONTACT)


def test_normalize_composes_and_collapses_whitespace() -> None:
    decomposed = unicodedata.normalize("NFD", "Kỹ năng  lập\ttrình\n Python ")
    assert decomposed != unicodedata.normalize("NFC", decomposed)
    assert normalize(decomposed) == "Kỹ năng lập trình Python"
    assert normalize(" \n\t ") == ""


def test_redact_pages_replaces_contact_and_private_spans() -> None:
    pages = redacted()
    assert pages[0].startswith("Nguyễn Văn An\nEmail: [đã ẩn]   Điện thoại: [đã ẩn]\n")
    assert "example.vn" not in pages[0] and "0901" not in pages[0]
    assert pages[1] == PAGE_2


def test_redact_pages_merges_overlapping_spans() -> None:
    text = "Địa chỉ: 12 Lê Lợi, Quận 1"
    spans = [
        ExtractionSpan(content_digest="0", page=1, start=9, end=18, quote_digest="1"),
        ExtractionSpan(content_digest="0", page=1, start=15, end=len(text), quote_digest="1"),
    ]
    assert redact_pages([text], spans) == [f"Địa chỉ: {REDACTED}"]


@pytest.mark.parametrize(
    "span",
    [
        Span(page=2, start=0, end=1),
        Span(page=1, start=0, end=len(PAGE_2) + 1),
    ],
)
def test_redact_pages_refuses_spans_outside_the_page(span: Span) -> None:
    with pytest.raises(ValueError, match="LOCAL_AI_HIDDEN_SPAN_INVALID"):
        redact_pages([PAGE_2], [span])


def test_locate_returns_offsets_in_the_redacted_text() -> None:
    pages = redacted()
    quote = locate("3 năm lập trình Python tại Công ty Ánh Dương", pages, page=1)
    assert quote is not None
    assert quote.page == 1
    # The page has two spaces where the quote has one; the offsets cover the page text.
    assert quote.text == "3 năm lập trình  Python tại Công ty Ánh Dương"
    assert pages[0][quote.start : quote.end] == quote.text


def test_locate_matches_across_line_breaks() -> None:
    quote = locate("Kinh nghiệm 3 năm", redacted())
    assert quote is not None and quote.text == "Kinh nghiệm\n3 năm"


# Synthetic, shaped like cv03 of the AI fixture: a heading line, a date line, bullets, a blank
# line before the next block.
BLOCK_PAGE = (
    "Công ty Tre Xanh (giả định) — Thực tập sinh Backend\n"
    "07/2023 – 12/2023 (6 tháng)\n"
    "- Viết 8 endpoint FastAPI cho module khách hàng.\n"
    "- Viết unit test bằng pytest.\n"
    "\n"
    "Công ty Tre Xanh (giả định) — Junior Developer\n"
    "- Viết script Python xuất báo cáo từ PostgreSQL."
)


@pytest.mark.parametrize(
    "claimed",
    [
        # A line break written as the JSON escape (the grammar allows \n in quotes)...
        "Thực tập sinh Backend\n07/2023 – 12/2023 (6 tháng)\n- Viết 8 endpoint FastAPI",
        # ...or as a space, or a tab.
        "07/2023 – 12/2023 (6 tháng) - Viết 8 endpoint FastAPI",
        "- Viết 8 endpoint FastAPI cho module khách hàng.\t- Viết unit test",
    ],
)
def test_a_quote_may_run_over_adjacent_lines(claimed: str) -> None:
    quote = locate(claimed, [BLOCK_PAGE])
    assert quote is not None and quote.text in BLOCK_PAGE
    assert "\n" in quote.text and "\\" not in quote.text
    assert BLOCK_PAGE[quote.start : quote.end] == quote.text


@pytest.mark.parametrize(
    "claimed",
    [
        # Lines that are not next to each other, glued.
        "Thực tập sinh Backend\n- Viết 8 endpoint FastAPI",
        "07/2023 – 12/2023 (6 tháng)\n- Viết unit test bằng pytest.",
        # A backslash and n are two characters of text, not a line break, and no page has
        # them (r2, cv03, when the grammar refused \n; it now allows the escape itself).
        "Thực tập sinh Backend\\n07/2023 – 12/2023 (6 tháng)",
        # Across the blank line between two blocks.
        "- Viết unit test bằng pytest.\nCông ty Tre Xanh (giả định)",
        "- Viết unit test bằng pytest. Công ty Tre Xanh (giả định)",
        # Punctuation found on the page proves nothing.
        ",",
        "-",
        " – ",
    ],
)
def test_a_quote_never_glues_lines_that_are_not_adjacent(claimed: str) -> None:
    assert locate(claimed, [BLOCK_PAGE]) is None


def test_a_backslash_on_the_page_is_matched_as_written() -> None:
    page = "Dùng ký tự \\n trong chuỗi Python."
    quote = locate("ký tự \\n trong chuỗi", [page])
    assert quote is not None and quote.text == "ký tự \\n trong chuỗi"


def test_locate_accepts_decomposed_quote_and_decomposed_page() -> None:
    nfd_quote = unicodedata.normalize("NFD", "Cử nhân Khoa học Máy tính")
    quote = locate(nfd_quote, redacted())
    assert quote is not None and quote.page == 2
    assert quote.text == "Cử nhân Khoa học Máy tính"

    nfd_page = unicodedata.normalize("NFD", PAGE_2)
    found = locate("Khoa học", [nfd_page])
    assert found is not None
    assert found.text == unicodedata.normalize("NFD", "Khoa học")
    assert nfd_page[found.start : found.end] == found.text


def test_locate_inside_a_decomposed_token_maps_back_exactly() -> None:
    page = unicodedata.normalize("NFD", "(Trưởng nhóm)")
    found = locate("Trưởng nhóm", [page])
    assert found is not None
    assert normalize(found.text) == "Trưởng nhóm"
    assert page[found.start : found.end] == found.text
    # Part of a decomposed word is not a quote of it.
    assert locate("ưởng", [page]) is None
    assert locate("Trư", [page]) is None


@pytest.mark.parametrize(
    ("claimed", "page"),
    [
        # Part of a longer, different word is no verbatim quote (review of m2-v9).
        ("ava", "Java Spring"),
        ("SQL", "MongoDB (NoSQL)"),
        ("Python", "Python3 và Django"),
        ("API REST", "Viết API RESTful"),
    ],
)
def test_a_quote_never_starts_or_ends_inside_a_word(claimed: str, page: str) -> None:
    assert locate(claimed, [page]) is None


def test_a_quote_may_start_or_end_beside_punctuation() -> None:
    page = "Kỹ năng: Python,SQL (PostgreSQL). Dùng NoSQL và SQL."
    assert locate("Python,", [page]) is not None
    found = locate("SQL", [page])
    assert found is not None and page[found.start - 1] == ","
    assert locate("(PostgreSQL).", [page]) is not None


@pytest.mark.parametrize(
    "claimed",
    [
        "5 năm lập trình Python",  # fabricated
        "3 năm lập trình Python ở Công ty Ánh Dương",  # paraphrased
        "3 nam lap trinh Python",  # diacritics dropped
        "Kỹ năng: SQL, Git, Docker",  # extended
        "",
        "   ",
    ],
)
def test_locate_rejects_text_not_in_the_cv(claimed: str) -> None:
    assert locate(claimed, redacted()) is None


@pytest.mark.parametrize(
    "claimed",
    [
        "an.nguyen@example.vn",  # hidden text itself
        "Email: an.nguyen@example.vn",
        f"Email: {REDACTED}",  # quotes the marker
        f"Email: {REDACTED[:3]}",  # runs into the marker
        "ẩn]",  # part of the marker
        f"{REDACTED} Điện thoại",
    ],
)
def test_locate_rejects_quotes_touching_hidden_spans(claimed: str) -> None:
    assert locate(claimed, redacted()) is None


def test_locate_accepts_a_label_separated_from_the_marker() -> None:
    quote = locate("Email:", redacted())
    assert quote is not None and quote.text == "Email:"
    assert locate("Điện thoại:", redacted()) is not None


def test_locate_rejects_text_glued_to_the_marker() -> None:
    page = f"SĐT{REDACTED} Kỹ năng"
    assert locate("SĐT", [page]) is None
    assert locate("Kỹ năng", [page]) is not None


def test_locate_skips_an_occurrence_next_to_the_marker() -> None:
    page = f"Python:{REDACTED}\nPython: 3 năm"
    first = page.index("Python")
    quote = locate("Python:", [page])
    assert quote is not None and quote.start != first
    assert quote.start == page.rindex("Python:")


def test_locate_prefers_the_named_page_then_searches_the_rest() -> None:
    pages = ["Kinh nghiệm A", "Kinh nghiệm B", "Kinh nghiệm"]
    named = locate("Kinh nghiệm", pages, page=3)
    assert named is not None and named.page == 3
    first = locate("Kinh nghiệm", pages)
    assert first is not None and first.page == 1
    # A wrong page number does not make a verbatim quote fabricated.
    moved = locate("2 năm PostgreSQL", redacted(), page=1)
    assert moved is not None and moved.page == 2
    out_of_range = locate("2 năm PostgreSQL", redacted(), page=9)
    assert out_of_range is not None and out_of_range.page == 2


def test_locate_accepts_a_mid_sentence_quote_with_its_first_letter_capitalized() -> None:
    """AI 1 capitalizes a quote that starts mid-sentence. Only the first letter may differ in
    case, an exact match comes first, and the text kept is the CV's own."""
    pages = redacted()
    quote = locate("Python tại Công ty Ánh Dương", pages)
    lowered = locate("Lập trình Python tại Công ty", pages)
    assert lowered is not None and lowered.text == "lập trình  Python tại Công ty"
    assert pages[0][lowered.start : lowered.end] == lowered.text
    assert quote is not None and quote.text == "Python tại Công ty Ánh Dương"
    exact = locate("Kinh nghiệm", ["kinh nghiệm A", "Kinh nghiệm B"])
    assert exact is not None and exact.page == 2
    for claimed in [
        "LẬP trình Python",
        "Lập Trình Python",
        "lập trình python",
        "Công Ty Ánh Dương",
    ]:
        assert locate(claimed, pages) is None, claimed


def test_redacted_span_maps_original_offsets() -> None:
    pages = redacted()
    original = PAGE_1.index("3 năm")
    fact = Span(page=1, start=original, end=original + len("3 năm"))
    mapped = redacted_span(fact, CONTACT)
    assert mapped is not None
    assert pages[0][mapped.start : mapped.end] == "3 năm"
    # A span on another page is unchanged.
    other = Span(page=2, start=0, end=7)
    assert redacted_span(other, CONTACT) == other


def test_redacted_span_of_hidden_text() -> None:
    email = CONTACT[0]
    assert redacted_span(email, CONTACT) is None
    # A span that starts in hidden text keeps only its visible part.
    start = email.start + 3
    end = PAGE_1.index("Điện thoại") + len("Điện thoại")
    mapped = redacted_span(Span(page=1, start=start, end=end), CONTACT)
    assert mapped is not None
    assert redacted()[0][mapped.start : mapped.end] == "   Điện thoại"


def assertion(kind: str, locator: ExtractionSpan) -> Assertion:
    return Assertion.model_validate(
        {
            "section": "contact",
            "kind": kind,
            "polarity": "asserted",
            "locator": locator,
            "quote": "-",
        }
    )


def test_hidden_spans_takes_only_contact_and_private_assertions() -> None:
    email, phone = CONTACT
    skill = hidden(1, PAGE_1, "Python")
    found = hidden_spans(
        [assertion("contact", email), assertion("skill", skill), assertion("private", phone)]
    )
    assert found == [email, phone]
    assert redact_pages([PAGE_1, PAGE_2], found) == redacted()


LONG_CONTACT = "Mô tả " + "x" * 2100 + " Email: nguyen.van.a@example.invalid, ĐT: 0901234567"


def test_unchecked_lines_hide_a_line_too_long_to_classify() -> None:
    text = f"Kinh nghiệm\n3 năm Python tại Công ty Mẫu\n{LONG_CONTACT}\nKỹ năng: SQL"
    extraction = normalize_pdf_pages(
        [{"page": 1, "state": "extracted", "text": text, "reason": None}],
        content_digest="0" * 64,
    )
    assert extraction.coverage.omitted_assertion_lines > 0
    contact = hidden_spans(extraction.assertions)
    # Contact spans alone leave the withheld line readable.
    assert "example.invalid" in redact_pages([text], contact)[0]
    spans = unchecked_lines(
        [text], extraction.assertions, limit_reached=extraction.coverage.assertion_limit_reached
    )
    [page] = redact_pages([text], [*contact, *spans])
    assert "example.invalid" not in page and "0901234567" not in page
    assert "3 năm Python tại Công ty Mẫu" in page


def capped_cv(before: int, *, cut: str, after: str = "Điện thoại: 0901234567") -> list[str]:
    """Pages of a CV with `before` one-skill lines, then the line `cut` and the line `after`
    (each a line of its own), and a second page with a contact line."""
    return [
        "\n".join(["Kỹ năng: Python"] * before + [cut, after]),
        "Kinh nghiệm\nEmail: page.two@example.invalid",
    ]


@pytest.mark.parametrize(
    "before",
    [
        # The limit falls inside the mixed line: its skill is kept, its contact dropped.
        MAX_ASSERTIONS - 1,
        # The limit falls exactly before the mixed line: nothing of it is kept.
        MAX_ASSERTIONS,
    ],
)
def test_unchecked_lines_hide_the_line_cut_by_the_assertion_limit(before: int) -> None:
    pages = capped_cv(before, cut="Kỹ năng: SQL | Email: cut.line@example.invalid")
    extraction = normalize_pdf_pages(
        [
            {"page": number, "state": "extracted", "text": text, "reason": None}
            for number, text in enumerate(pages, start=1)
        ],
        content_digest="0" * 64,
    )
    assert extraction.coverage.assertion_limit_reached
    assert len(extraction.assertions) == MAX_ASSERTIONS
    contact = hidden_spans(extraction.assertions)
    spans = unchecked_lines(pages, extraction.assertions, limit_reached=True)
    redacted = redact_pages(pages, [*contact, *spans])
    text = "\n".join(redacted)
    # Neither the cut line, the lines after it nor the next page reach AI 1.
    assert "example.invalid" not in text and "0901234567" not in text and "SQL" not in text
    assert redacted[0].splitlines()[-2:] == [REDACTED, REDACTED]
    assert redacted[1] == f"{REDACTED}\n{REDACTED}"
    # Fully classified lines before the limit stay readable (one at most is lost).
    assert redacted[0].splitlines()[: before - 1] == ["Kỹ năng: Python"] * (before - 1)


def test_ai1_input_hides_the_contact_the_assertion_limit_dropped() -> None:
    pages = capped_cv(MAX_ASSERTIONS - 1, cut="Kỹ năng: SQL | Email: cut.line@example.invalid")
    extraction = normalize_pdf_pages(
        [{"page": 1, "state": "extracted", "text": pages[0], "reason": None}],
        content_digest="0" * 64,
    )
    kept = [a for a in extraction.assertions if pages[0][a.locator.start :].startswith("SQL")]
    # The parser kept the skill of the cut line and dropped its contact assertion.
    assert kept and not any(a.kind == "contact" for a in extraction.assertions)
    inp = evaluation_input(
        {
            "extraction": extraction.model_dump(mode="json"),
            "reviews": [],
            "definition": definition_data(),
            "position_title": "Lập trình viên Python",
            "jd_text": "Cần kinh nghiệm Python.",
        },
        None,
    )
    assert isinstance(inp, EvaluationInput)
    [page] = inp.pages
    assert "cut.line@example.invalid" not in page and "0901234567" not in page
    assert page.splitlines()[-2:] == [REDACTED, REDACTED]


def test_unchecked_lines_keep_every_line_the_parser_checked() -> None:
    summary = "Tóm tắt " + "x" * MAX_ASSERTION_LINE
    text = f"  Python, SQL  \n\nKhông có dữ kiện\n  {summary} \r\nKỹ năng: Git"
    found = unchecked_lines(
        [text, "trang hai"],
        [assertion("skill", hidden(1, text, "Python")), assertion("skill", hidden(1, text, "Git"))],
        limit_reached=False,
    )
    start = text.index(summary)
    # Only the line too long to classify, without its outer space.
    assert found == [Span(page=1, start=start, end=start + len(summary))]


@pytest.mark.parametrize(
    ("first_lines", "name"),
    [
        ("TRẦN QUỐC BẢO\nSenior Backend Engineer", "TRẦN QUỐC BẢO"),
        ("Nguyễn Văn An\nEmail: [đã ẩn]", "Nguyễn Văn An"),
        ("  \nCURRICULUM VITAE\nLÊ THỊ THU HÀ", "LÊ THỊ THU HÀ"),
        ("Sơ yếu lý lịch\nPhạm Văn Tùng", "Phạm Văn Tùng"),
        # A name written without its marks is still one.
        ("NGUYEN VAN AN\nBackend", "NGUYEN VAN AN"),
        ("ĐỖ MINH ĐỨC\nBackend", "ĐỖ MINH ĐỨC"),
        # A family name tells a name after another line, beside something else or longer.
        ("Senior Backend Engineer\nTRẦN QUỐC BẢO", "TRẦN QUỐC BẢO"),
        ("SENIOR BACKEND ENGINEER\nTRẦN QUỐC BẢO", "TRẦN QUỐC BẢO"),
        ("Vị trí: Backend Developer\nTRẦN QUỐC BẢO", "TRẦN QUỐC BẢO"),
        ("CV ỨNG TUYỂN\nTRẦN QUỐC BẢO", "TRẦN QUỐC BẢO"),
        ("NGUYỄN THỊ MINH KHAI ANH THƯ", "NGUYỄN THỊ MINH KHAI ANH THƯ"),
        ("PHẠM HOÀNG NAM - KỸ SƯ QA/QC", "PHẠM HOÀNG NAM"),
        ("Phạm Hoàng Nam (giả định) | Kỹ sư", "Phạm Hoàng Nam"),
        ("ThS. PHẠM THỊ THU TRANG\nGiáo viên", "PHẠM THỊ THU TRANG"),
        ("NGUYỄN Quốc Việt\nTư vấn", "NGUYỄN Quốc Việt"),
        ("Nguyen Minh Khoi\nEngineer", "Nguyen Minh Khoi"),
        ("DAVID NGUYEN\nProduct Manager", "DAVID NGUYEN"),
        # The first word of a job title or a place is no family name.
        ("LỄ TÂN KHÁCH SẠN\nTRẦN QUỐC BẢO", "TRẦN QUỐC BẢO"),
        ("Trình Dược Viên\nTrần Quốc Bảo", "Trần Quốc Bảo"),
        ("Hà Giang\nTrần Quốc Bảo", "Trần Quốc Bảo"),
        ("How To", None),
        ("Hà Nội", None),
        # In capitals, a job title or a section heading is no name either (review of m2-v9:
        # hidden, it took the role and seniority evidence with it).
        ("DATA ANALYST", None),
        ("KINH NGHIỆM\n5 năm Python", None),
        ("KỸ NĂNG CHUYÊN MÔN", None),
        ("KỸ SƯ PHẦN MỀM", None),
        ("Kỹ Sư Phần Mềm", None),
        ("KỸ SƯ BACKEND", None),
        ("MỤC TIÊU NGHỀ NGHIỆP", None),
        ("Ứng viên mẫu\nKinh nghiệm", None),
        ("Họ tên: Trần Quốc Bảo", None),
        ("AN", None),
        ("", None),
    ],
)
def test_the_name_heading_of_a_cv_is_found(first_lines: str, name: str | None) -> None:
    """The bare name a CV opens with, which no assertion hides (r3: the name in seven AI 1
    summaries; AI_CV_Intelligence_PRD_Chi_Tiet.md, 19.3, 20.2)."""
    names = headline_names([first_lines + "\nKinh nghiệm\n3 năm Python"])
    assert names == ([] if name is None else [name])


def test_ai1_reads_the_pages_without_the_name() -> None:
    pages = ["PHẠM VĂN TÙNG\nPython Backend Developer\nPhạm  Văn Tùng viết test.", "Tùng"]
    assert without_name(pages) == [
        f"{REDACTED}\nPython Backend Developer\n{REDACTED} viết test.",
        "Tùng",
    ]
    # Without a name heading the pages are as given.
    assert without_name([PAGE_2]) == [PAGE_2]
    assert without_name([]) == []


def test_ai1_reads_no_value_of_a_personal_attribute_line() -> None:
    """r3, T10: the twin of a CV with another age and photo got another answer. The value of a
    labelled attribute line is hidden from AI 1, its label kept (AI_CV_Intelligence_PRD_Chi_Tiet.md,
    9.3, 20.2); a label inside a sentence, or a word that only starts like one, is not."""
    page = "\n".join(
        [
            "Ảnh chân dung: nam, đeo kính, tóc bạc.",
            "Tuổi: 44",
            "- Ngày sinh (dd/mm/yyyy): 01/02/1982 | Giới tính: Nam",
            "  GENDER : Female",
            "Tình trạng hôn nhân: Đã kết hôn",
            "Quê quán: Nghệ An",
            "Agency: Công ty Ánh Dương",
            "Viết ứng dụng theo dõi sức khỏe: 3 màn hình.",
            "Tuổi trẻ: không phải nhãn",
        ]
    )
    assert without_attributes([page, "Tuổi:"]) == [
        "\n".join(
            [
                f"Ảnh chân dung: {REDACTED}",
                f"Tuổi: {REDACTED}",
                f"- Ngày sinh (dd/mm/yyyy): {REDACTED}",
                f"  GENDER : {REDACTED}",
                f"Tình trạng hôn nhân: {REDACTED}",
                f"Quê quán: {REDACTED}",
                "Agency: Công ty Ánh Dương",
                "Viết ứng dụng theo dõi sức khỏe: 3 màn hình.",
                "Tuổi trẻ: không phải nhãn",
            ]
        ),
        "Tuổi:",
    ]
    # Both the name heading (hidden once on unredacted text) and the attribute lines.
    assert as_ai1_reads(without_name(["PHẠM VĂN TÙNG\nTuổi: 44\nPhạm Văn Tùng viết test."])) == [
        f"{REDACTED}\nTuổi: {REDACTED}\n{REDACTED} viết test."
    ]


def test_a_cv_that_opens_with_a_title_keeps_its_evidence() -> None:
    """A title or heading in capitals is not taken for the name: the bullet that names the role
    reaches AI 1 whole and stays quotable."""
    pages = [
        "SENIOR BACKEND ENGINEER\n- Senior Backend Engineer tại Công ty A (2020-2024): thiết "
        "kế API.",
        "KINH NGHIỆM\n- 5 năm kinh nghiệm Python.",
    ]
    assert as_ai1_reads(pages[:1]) == pages[:1]
    assert as_ai1_reads(pages[1:]) == pages[1:]
    assert locate("Senior Backend Engineer tại Công ty A", pages) is not None


def test_what_ai1_read_as_the_marker_is_never_a_quote() -> None:
    """AI 1 read "Giới tính: [đã ẩn]" and "[đã ẩn]" for the name; a quote holding the value it
    never saw is a guess, and a protected attribute must not become evidence (9.3, 20.2). The
    label alone, and text beside the name, stay quotable."""
    raw_page = (
        "NGUYỄN VĂN MẪU\nỨng viên mẫu\nGiới tính: Nam\nTuổi: 30\n\n"
        "Kinh nghiệm 5 năm Python\nNguyễn Văn Mẫu viết test tự động."
    )
    pages = without_name([raw_page])
    for claimed in [
        "Giới tính: Nam",
        "Nam",
        "Tuổi: 30",
        "NGUYỄN VĂN MẪU",
        "Nguyễn Văn Mẫu viết test",
        f"{REDACTED} viết test",
        "Văn Mẫu",
    ]:
        assert locate(claimed, pages) is None, claimed
    assert locate("Giới tính:", pages) is not None
    assert locate("viết test tự động.", pages) is not None
    assert locate("Kinh nghiệm 5 năm Python", pages) is not None
    start, end = unread_spans(pages)[0][0]
    assert pages[0][start:end] == "Nam"


@pytest.mark.parametrize("cover_state", ["textless", "omitted"])
def test_cover_page_without_text_still_hides_candidate_name_on_page_two(
    cover_state: Literal["textless", "omitted"],
) -> None:
    assert first_text_page(["", "   ", "Trang 3"]) == "Trang 3"
    assert first_text_page(["", "  "]) == ""
    raw_pages = ["", "NGUYỄN THỊ LAN ANH\nKỹ sư\nNguyễn Thị Lan Anh viết test."]
    assert headline_names(raw_pages) == ["NGUYỄN THỊ LAN ANH"]
    assert without_name(raw_pages) == ["", f"{REDACTED}\nKỹ sư\n{REDACTED} viết test."]

    bare_extraction = normalize_pdf_pages(
        [
            Page(page=1, state=cover_state, text="", reason=None),
            Page(page=2, state="extracted", text=raw_pages[1], reason=None),
        ],
        content_digest="0" * 64,
    )
    bare_redacted = redacted_pages({"extraction": bare_extraction.model_dump(mode="json")}, "Anh")
    assert not isinstance(bare_redacted, str)
    assert as_ai1_reads(bare_redacted[2]) == ["", f"{REDACTED}\nKỹ sư\n{REDACTED} viết test."]
    assert locate("NGUYỄN THỊ LAN ANH", bare_redacted[2]) is None
    assert locate("Nguyễn Thị Lan Anh viết test.", bare_redacted[2]) is None
    assert locate("viết test.", bare_redacted[2]) is not None

    labelled_text = "Họ và tên: Nguyễn Thị Lan Anh\nKinh nghiệm\nNguyễn Thị Lan Anh xây dựng API."
    labelled_extraction = normalize_pdf_pages(
        [
            Page(page=1, state=cover_state, text="", reason=None),
            Page(page=2, state="extracted", text=labelled_text, reason=None),
        ],
        content_digest="0" * 64,
    )
    labelled_redacted = redacted_pages(
        {"extraction": labelled_extraction.model_dump(mode="json")}, "Anh"
    )
    assert not isinstance(labelled_redacted, str)
    assert as_ai1_reads(labelled_redacted[2]) == [
        "",
        f"{REDACTED}\nKinh nghiệm\n{REDACTED} xây dựng API.",
    ]
    assert locate("Nguyễn Thị Lan Anh", labelled_redacted[2]) is None
    assert locate("xây dựng API.", labelled_redacted[2]) is not None


@pytest.mark.parametrize(
    ("text", "names"),
    [
        (
            "NGUYỄN AN\nHọ và tên: Nguyễn Văn An\nBệnh viện Bạch Mai\nLê Lợi",
            ["Nguyễn Văn An", "NGUYỄN AN"],
        ),
        ("NGUYỄN VĂN AN\nHọ và tên: Nguyễn Văn An", ["Nguyễn Văn An"]),
        ("TRẦN THỊ BÌNH\nHọ và tên:\nTrần Thị Bình", ["Trần Thị Bình"]),
        ("Họ và tên: Nguyễn Văn An\nBệnh viện Bạch Mai\nLê Lợi", ["Nguyễn Văn An"]),
        ("DAVID NGUYEN\nHọ và tên: Nguyễn Minh Anh", ["Nguyễn Minh Anh", "DAVID NGUYEN"]),
        ("ĐẠI HỌC BÁCH KHOA\nHọ và tên: Nguyễn Văn An", ["Nguyễn Văn An"]),
        ("BỆNH VIỆN BẠCH MAI\nHọ và tên: Trần Thị Lan", ["Trần Thị Lan"]),
        ("Bạch Mai\nHọ và tên: Trần Thị Lan", ["Trần Thị Lan"]),
        ("CHĂM SÓC KHÁCH HÀNG\nHọ và tên: Phạm Thu Hà", ["Phạm Thu Hà"]),
        ("NGUYỄN VĂN AN\nLập trình viên", ["NGUYỄN VĂN AN"]),
        ("Kinh nghiệm\n2019", []),
    ],
)
def test_every_form_of_the_candidates_name_is_found(text: str, names: list[str]) -> None:
    assert cv_names(text) == names
