"""Phase 15 parser subprocess, provenance, coverage and exact normalization."""

from fractions import Fraction
from hashlib import sha256
from io import BytesIO
from pathlib import Path

import pytest
from cv_worker.pdf_extract import ExtractionError, canonical_result, run_pdf_extraction
from cv_worker.pdf_normalization import Extraction, skill_signals, text_digest
from cv_worker.pdf_text import _hides_text, _writes_vertically, extract_pdf_text
from pdf_extraction_samples import EXPECTED, SAMPLES, text_pdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    BooleanObject,
    DictionaryObject,
    FloatObject,
    NameObject,
    NumberObject,
    PdfObject,
)
from test_pdf_validation import synthetic_pdf

# Synthetic CVs exported by Microsoft Word and printed by Chromium, metadata without authors.
PRODUCER_FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "pdf"


def with_last_page(data: bytes, **entries: PdfObject) -> bytes:
    """Set page dictionary entries, or resources under the `ExtGState` and `Shading` keys."""
    writer = PdfWriter(clone_from=PdfReader(BytesIO(data)))
    page = writer.pages[-1]
    for key, value in entries.items():
        if key in {"ExtGState", "Shading"}:
            resources = page["/Resources"].get_object()
            assert isinstance(resources, DictionaryObject)
            resources[NameObject(f"/{key}")] = value
        else:
            page[NameObject(f"/{key}")] = value
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def parse(data: bytes, pages: int = 10, characters: int = 25_000) -> Extraction:
    return run_pdf_extraction(
        data,
        content_digest=sha256(data).hexdigest(),
        max_pages=pages,
        max_characters=characters,
        timeout_ms=15_000,
    )


@pytest.mark.parametrize("group", SAMPLES)
@pytest.mark.parametrize("alternate", [False, True])
def test_six_groups_with_vietnamese_text_and_layout(group: str, alternate: bool) -> None:
    skills, period = SAMPLES[group]
    data = text_pdf(
        [
            ("Kỹ năng", skills, "Kinh nghiệm", period, "Học vấn", "Chương trình tổng hợp"),
            ("Kỹ năng", "Email: synthetic@example.invalid; Python", "Địa chỉ: dữ liệu mẫu"),
        ],
        alternate=alternate,
    )
    first, second = parse(data), parse(data)
    assert first == second
    assert canonical_result(first) == canonical_result(second)
    assert first.state == "complete"
    assert first.coverage.sections == {
        "contact": "absent",
        "skills": "repeated",
        "work": "observed",
        "education": "observed",
        "projects": "absent",
        "certifications": "absent",
    }
    assert [(record.alias, record.polarity) for record in skill_signals(first)] == list(
        EXPECTED[group]
    )
    assert all("quote" not in signal.model_dump() for signal in skill_signals(first))
    assert any(
        item.kind == "contact" and item.normalized_value == "synthetic@example.invalid"
        for item in first.assertions
    )
    assert any(item.kind == "private" for item in first.assertions)
    assert any(item.kind == "education" for item in first.assertions)
    for item in first.assertions:
        source = first.pages[item.locator.page - 1]["text"]
        assert source[item.locator.start : item.locator.end] == item.quote
        assert item.locator.quote_digest == text_digest(item.quote)
        assert item.provenance == "unconfirmed_source" and item.semantic_support == "unassessed"
    assert set(first.model_dump()) == {"state", "pages", "assertions", "coverage"}


def test_dates_and_quantities_keep_precision_and_independent_periods() -> None:
    parsed = parse(
        text_pdf(
            [
                (
                    "Kinh nghiệm",
                    "1.999 years; 2 years; 1,50 tháng; 4 weeks; 7 days",
                    "2020-02-28 – 2020-03-01",
                    "2020-03-01 – 2020-03-01",
                    "2020-03-01 – 2021-01-01",
                    "2020-02-29 – 2020-03-04",
                    "2021-07 – 2023-07",
                    "2021-2022",
                    "2022 – 2022",
                    "03/04/2022 – hiện tại",
                    "2023-02-29 – 2023-03-01",
                    "2024 – 2023",
                    "Kỹ năng",
                    "Python; chưa từng Python; chưa rõ SQL",
                )
            ]
        )
    )
    quantities = [item.quantity for item in parsed.assertions if item.quantity is not None]
    assert [quantity.source_value for quantity in quantities] == ["1.999", "2", "1,50", "4", "7"]
    below, boundary, months, weeks, days = quantities
    assert below.months_numerator is not None and below.months_denominator is not None
    assert Fraction(int(below.months_numerator), int(below.months_denominator)) == Fraction(
        5997, 250
    )
    assert Fraction(int(below.months_numerator), int(below.months_denominator)) < 24
    assert boundary.months_numerator == "24" and boundary.months_denominator == "1"
    assert (months.decimal_value, months.decimal_places, months.source_unit) == ("1.50", 2, "tháng")
    assert weeks.months_numerator is None and days.months_numerator is None
    periods = [item.period for item in parsed.assertions if item.period is not None]
    assert [item.elapsed_days for item in periods[:4]] == [2, 0, 306, 4]
    assert all(item.elapsed_days is None for item in periods[4:])
    assert [item.chronology for item in periods[4:]] == [
        "ordered",
        "ordered",
        "unknown",
        "unknown",
        "unknown",
        "reversed",
    ]
    assert periods[4].start.precision == "month" and periods[5].start.precision == "year"
    assert periods[7].start.precision == "ambiguous" and periods[7].end.precision == "open"
    assert parsed.coverage.reference_date is None
    assert [(item.alias, item.polarity) for item in skill_signals(parsed)] == [
        ("python", "asserted"),
        ("python", "negated"),
        ("sql", "unknown"),
    ]


def test_page_limits_textless_and_text_limits_distinguish_partial() -> None:
    source = text_pdf([("Kỹ năng", "Python"), (), *[("Học vấn", "Mẫu")] * 18])
    parsed = parse(source, pages=2)
    assert parsed.state == "partial"
    assert (
        parsed.coverage.processed_pages,
        parsed.coverage.textless_pages,
        parsed.coverage.omitted_pages,
    ) == (1, 1, 18)
    assert parsed.pages[1]["reason"] == "NO_TEXT_LAYER"
    assert all(page["reason"] == "PAGE_LIMIT" and not page["text"] for page in parsed.pages[2:])
    assert parsed.coverage.sections["education"] == "unknown"
    assert parse(source, characters=1).pages[0]["reason"] == "TEXT_LIMIT"
    readable = parse(text_pdf([("Không có mục nhận dạng",)]))
    assert readable.state == "complete" and not readable.assertions
    assert parse(text_pdf([()])).state == "unreadable"


def test_malformed_document_and_real_process_timeout() -> None:
    with pytest.raises(ExtractionError, match="^EXTRACTION_PDF_INVALID$"):
        parse(b"%PDF-1.7\ninvalid\n%%EOF")
    source = text_pdf([("Kỹ năng", "Python")])
    with pytest.raises(ExtractionError, match="^EXTRACTION_TIMEOUT$"):
        run_pdf_extraction(
            source,
            content_digest=sha256(source).hexdigest(),
            max_pages=10,
            max_characters=25_000,
            timeout_ms=1,
        )
    assert parse(source).state == "complete"


def test_image_form_and_rotated_page_omissions_are_distinct() -> None:
    visible = b"BT /F1 12 Tf 10 200 Td (Python) Tj ET"
    image = b"q 10 0 0 10 0 0 cm /Im Do Q"
    rotated = b"BT /F1 12 Tf 0 1 -1 0 80 130 Tm (Private rotated text) Tj ET"
    assert parse(synthetic_pdf(image, feature="image")).state == "unreadable"
    text_and_image = parse(synthetic_pdf(visible, image, feature="image"))
    assert [page["reason"] for page in text_and_image.pages] == [None, "NO_TEXT_LAYER"]
    text_and_form = parse(synthetic_pdf(visible, b"/Fm Do", feature="form"))
    assert [page["reason"] for page in text_and_form.pages] == [None, "FORM_LAYOUT_UNSUPPORTED"]
    text_and_rotation = parse(synthetic_pdf(visible, rotated))
    assert [page["reason"] for page in text_and_rotation.pages] == [None, "TEXT_LAYOUT_UNCERTAIN"]


@pytest.mark.parametrize(
    "run",
    [
        b"q BT /F1 12 Tf 3 Tr 25 230 Td (SQL) Tj ET Q",
        b"BT /F1 12 Tf -200 230 Td (SQL) Tj ET",
        b"BT /F1 0 Tf 25 230 Td (SQL) Tj ET",
        b"BT /F1 12 Tf 10 170 Td (Visible) Tj -510 0 Td (SQL) Tj ET",
        # Text origin outside a rectangular clip is painted nowhere.
        b"q 0 0 20 20 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # Nested clips intersect; the second one excludes the text origin.
        b"q 0 0 300 300 re W n q 0 0 300 100 re W* n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q Q",
        # A non-rectangular clip region is not modelled, so text under it is uncertain.
        b"q 0 0 m 300 0 l 150 300 l h W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # PDF syntax allows no `cm`, `q`, `Q` or other operator inside a path object, and
        # renderers differ on whether such a `cm` applies when the path is built or painted.
        # Built under the first CTM the clip is 20 by 300 and text at x = 100 is outside it.
        b"q 0 0 20 300 re 20 0 0 20 0 0 cm W n 0.05 0 0 0.05 0 0 cm "
        b"BT /F1 12 Tf 100 230 Td (SQL) Tj ET Q",
        # Built under the first CTM this clip covers the page; painted under the second it is
        # 150 by 150.
        b"q 0 0 300 300 re 0.5 0 0 0.5 0 0 cm W n 2 0 0 2 0 0 cm "
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 0 0 300 300 re 1 0 0 1 0 0 cm W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 0.01 0 0 0.01 0 0 cm 0 0 3000 3000 re Q W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET",
        b"q 0 0 300 300 re q Q W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 0 0 300 300 re 0 g W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # Text shown while a path or clip is still open, which renderers treat differently.
        b"q 0 0 10 10 re W BT /F1 12 Tf 25 230 Td (SQL) Tj ET n Q",
        b"q BT 0 0 10 10 re W /F1 12 Tf 25 230 Td (SQL) Tj n ET Q",
        b"q 0 0 300 300 re W BT ET n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # A rectangle built under a rotation is not modelled as an axis-aligned region,
        # even when it covers the page and the rotation is undone before the text.
        b"q 0 1 -1 0 300 0 cm 0 0 300 300 re W n 0 -1 1 0 0 300 cm "
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # Glyph advance, TJ adjustments, character spacing and horizontal scale carry
        # later text past a clip smaller than the page although the first origin is inside.
        b"q 0 0 60 300 re W n BT /F1 12 Tf 10 230 Td (AAAAAAAAAA) Tj (SQL) Tj ET Q",
        b"q 0 0 60 300 re W n BT /F1 12 Tf 10 230 Td [(A) -10000 (SQL)] TJ ET Q",
        b"q 0 0 60 300 re W n BT /F1 12 Tf 10 230 Td 100 Tc (A) Tj (SQL) Tj ET Q",
        b"q 0 0 60 300 re W n BT /F1 12 Tf 10 230 Td 1000 Tz (A) Tj (SQL) Tj ET Q",
        # A clip without area paints nothing, even for an origin on its edge.
        b"q 10 10 0 0 re W n BT /F1 12 Tf 10 10 Td (SQL) Tj ET Q",
        b"q 25 0 0 300 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # A clip through the letters, on each side of them.
        b"q 0 0 300 236 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 0 233 300 67 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 27 0 273 300 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 0 0 45 300 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # A clip that hides a glyph narrower than the room left for diacritics.
        b"q 25 0 0.1 300 re W n BT /F1 12 Tf 25 230 Td (i) Tj ET Q",
        # An outer transform moves the text origin off the page.
        b"q 1 0 0 1 400 0 cm BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # A graphics state the page does not define cannot be shown to be neutral.
        b"q /GS1 gs BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"BT /F1 12 Tf 0 Tz 25 230 Td (SQL) Tj ET",
        b"BT /F1 12 Tf 12 TL 25 10 Td T* (SQL) Tj ET",
        # TJ adjustments and text rise move a run off the page inside one text object.
        b"BT /F1 12 Tf 10 170 Td [(Visible) -60000 (SQL)] TJ ET",
        b"BT /F1 12 Tf 10 170 Td [(Visible) 60000 (SQL)] TJ ET",
        b"BT /F1 12 Tf 1000 Ts 25 230 Td (SQL) Tj ET",
        # Leading is graphics state: Q restores the outer value.
        b"100 TL q 0 TL Q BT /F1 12 Tf 25 10 Td T* (SQL) Tj ET",
        # A run whose origin is inside the page but whose glyphs run past its edge, by
        # advance, TJ adjustment, word spacing or font height, is clipped by viewers.
        b"BT /F1 12 Tf 270 230 Td (SQLSQLSQL) Tj ET",
        b"q 0 0 300 300 re W n BT /F1 12 Tf 270 230 Td (SQLSQLSQL) Tj ET Q",
        b"BT /F1 12 Tf 250 230 Td [(SQL) -2000 (X)] TJ ET",
        b"BT /F1 12 Tf 200 230 Td 100 Tw (SQL SQL) Tj ET",
        b"BT /F1 12 Tf 25 295 Td (SQL) Tj ET",
        b"BT /F1 12 Tf 25 2 Td (SQLgy) Tj ET",
        b"BT /F1 12 Tf 25 280 Td 15 Ts (SQL) Tj ET",
        # Opaque paint after text covers it, under a page-sized clip or none: a white
        # rectangle, a closed curve, a wide stroke and an inline image over the letters.
        b"q 0 0 300 300 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET 1 g 20 225 60 20 re f Q",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 1 g 20 225 60 20 re f",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 1 g 20 225 m 80 225 l 80 245 l 20 245 l h f",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 1 G 12 w 20 234 m 80 234 l S",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 1 g 20 225 60 20 re B",
        # Covering only the upper half of the letters is enough to change them.
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 1 g 20 234 60 20 re f",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET q 60 0 0 20 20 225 cm "
        b"BI /W 1 /H 1 /CS /G /BPC 8 ID \xff EI Q",
        # `W` clips only after the painting operator, so a wide stroke of the clip path
        # itself still reaches the letters.
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET q 1 G 60 w 0 255 300 1 re W S Q",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET q 1 G 1 g 60 w 0 255 300 1 re W B Q",
        # A clip path with no segment can clip everything or nothing, depending on the viewer.
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET q W n 1 g 0 0 300 300 re f Q",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET q 0 0 m W n 1 g 0 0 300 300 re f Q",
        # A later text run, here in the background colour, drawn over earlier letters.
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 1 g BT /F1 12 Tf 25 230 Td (SQL) Tj ET",
        b"q 0 0 300 300 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj 1 g 0 0 Td (SQL) Tj ET Q",
        # Glyphs collapsed by a singular transform or too small to read.
        b"q 0 0 300 300 re W n q 0 0 0 1 100 0 cm BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q Q",
        b"BT /F1 12 Tf 1 1 1 1 25 230 Tm (SQL) Tj ET",
        b"BT /F1 0.5 Tf 25 230 Td (SQL) Tj ET",
        b"BT /F1 12 Tf 1 Tz 25 230 Td (SQL) Tj ET",
    ],
)
def test_nonvisible_text_yields_an_explicit_omission(run: bytes) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    source = synthetic_pdf(visible, run + b"\n" + visible)
    extraction = parse(source)
    assert [page["reason"] for page in extraction.pages] == [None, "TEXT_VISIBILITY_UNCERTAIN"]
    assert [item.alias for item in skill_signals(extraction)] == ["python"]


@pytest.mark.parametrize(
    "run",
    [
        # Chromium: page-sized clip, then a flipped and scaled coordinate system.
        b"q 0 0 300 300 re W* n q 1 0 0 -1 0 300 cm BT /F1 12 Tf 1 0 0 -1 25 70 Tm (SQL) Tj ET Q Q",
        # Word: every text run sits inside its own page-sized rectangular clip.
        b"q 0.00001 0 300 300 re W* n BT /F1 12 Tf 1 0 0 1 25 230 Tm [(S) -3 (QL)] TJ ET Q",
        b"q 2 0 0 2 0 0 cm 0 0 150 150 re W n BT /F1 6 Tf 12 115 Td (SQL) Tj ET Q",
        # Chromium's page clip extends a fraction of a point past the page.
        b"q 0 -0.12 300 300.24 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # Chromium clips a page printed with margins to them; the first line of a page starts
        # at the font's ascent there, a little below the room kept for stacked diacritics, and
        # the text starts on the edge of the clip.
        b"q 20 20 260 260 re W* n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 25 20 255 220.5 re W* n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        b"q 25 228 255 52 re W* n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # A clip built under a scale that is undone after `W n` keeps the page-sized region.
        b"q 0.1 0 0 0.1 0 0 cm 0 0 3000 3000 re W n 10 0 0 10 0 0 cm "
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q",
        # Paint that leaves the letter bodies alone: a background before the text, a rule
        # or a stroked underline below the baseline, a bullet beside the line as Chromium
        # draws it, and a rule above the cap height.
        b"1 g 20 225 60 20 re f 0 g BT /F1 12 Tf 25 230 Td (SQL) Tj ET",
        b"q 0 0 300 300 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET 0 g 25 227 60 0.75 re f Q",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 0.5 w 25 228 m 60 228 l S",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 15 232 m 15 236 l 19 236 l 19 232 l h f",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET 0 g 20 239 60 0.5 re f",
        # A clip that keeps later paint away from the letters.
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET q 200 10 20 20 re W n 0 0 300 300 re f Q",
        # Runs that touch or kern into each other on one line, and lines stacked closely.
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET BT /F1 12 Tf 48.5 230 Td (SQL) Tj ET",
        b"BT /F1 12 Tf 25 230 Td (SQL) Tj (SQL) Tj ET",
        b"BT /F1 12 Tf 12 TL 25 230 Td (SQL) Tj T* (SQL) Tj ET",
    ],
)
def test_producer_clips_and_transforms_keep_visible_text(run: bytes) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    extraction = parse(synthetic_pdf(visible, run))
    assert [page["reason"] for page in extraction.pages] == [None, None]
    assert extraction.state == "complete"
    assert "SQL" in extraction.pages[1]["text"]


@pytest.mark.parametrize(
    ("entries", "hidden"),
    [
        ({}, False),
        ({"/ca": FloatObject(1), "/BM": NameObject("/Normal")}, False),
        ({"/CA": FloatObject(0)}, False),
        ({"/SMask": NameObject("/None"), "/TR": NameObject("/Identity")}, False),
        ({"/BM": ArrayObject([NameObject("/Compatible")])}, False),
        ({"/ca": FloatObject(0)}, True),
        ({"/ca": FloatObject(0.5)}, True),
        ({"/ca": NameObject("/Invalid")}, True),
        ({"/SMask": DictionaryObject()}, True),
        ({"/BM": NameObject("/Multiply")}, True),
        ({"/BM": ArrayObject()}, True),
        ({"/TR2": DictionaryObject()}, True),
        ({"/Font": ArrayObject()}, True),
        ({"/op": BooleanObject(False), "/OP": BooleanObject(False)}, False),
        ({"/op": BooleanObject(True)}, True),
        ({"/OP": BooleanObject(True)}, True),
        ({"/op": BooleanObject(False), "/OP": BooleanObject(True)}, True),
        ({"/op": NameObject("/false")}, True),
        # /Default selects the device's own transfer function, which need not be the identity.
        ({"/TR": NameObject("/Default")}, True),
        ({"/TR2": NameObject("/Default")}, True),
        ({"/TR2": NameObject("/Identity")}, False),
        ({"/HT": NameObject("/Default"), "/BG2": NameObject("/Default")}, False),
        ({"/HT": DictionaryObject()}, True),
        ({"/UCR": DictionaryObject()}, True),
    ],
)
def test_graphics_state_that_can_hide_fill_text(entries: dict[str, object], hidden: bool) -> None:
    state = DictionaryObject({NameObject(key): value for key, value in entries.items()})
    assert _hides_text(state) is hidden
    assert _hides_text(NameObject("/NotADictionary")) is True


@pytest.mark.parametrize(
    ("overprint", "reason"), [(False, None), (True, "TEXT_VISIBILITY_UNCERTAIN")]
)
def test_overprint_withholds_text_that_may_leave_the_backdrop_unchanged(
    overprint: bool, reason: str | None
) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    run = b"q /GS1 gs BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q"
    state = DictionaryObject(
        {NameObject("/op"): BooleanObject(overprint), NameObject("/OP"): BooleanObject(overprint)}
    )
    source = with_last_page(
        synthetic_pdf(visible, run), ExtGState=DictionaryObject({NameObject("/GS1"): state})
    )
    assert [page["reason"] for page in parse(source).pages] == [None, reason]


@pytest.mark.parametrize(
    ("operation", "reason"),
    [
        (b"/Sh sh", "TEXT_VISIBILITY_UNCERTAIN"),
        (b"q 200 10 20 20 re W n /Sh sh Q", None),
    ],
)
def test_shading_after_text_is_bounded_by_its_clip(operation: bytes, reason: str | None) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    run = b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET " + operation
    shading = DictionaryObject(
        {
            NameObject("/ShadingType"): NumberObject(2),
            NameObject("/ColorSpace"): NameObject("/DeviceGray"),
            NameObject("/Coords"): ArrayObject([NumberObject(0)] * 4),
        }
    )
    source = with_last_page(
        synthetic_pdf(visible, run), Shading=DictionaryObject({NameObject("/Sh"): shading})
    )
    assert [page["reason"] for page in parse(source).pages] == [None, reason]


@pytest.mark.parametrize(
    ("placement", "reason"),
    [(b"60 0 0 20 20 225", "TEXT_VISIBILITY_UNCERTAIN"), (b"60 0 0 20 20 25", None)],
)
def test_image_painted_after_text_withholds_only_when_it_covers_letters(
    placement: bytes, reason: str | None
) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    run = b"BT /F1 12 Tf 25 230 Td (SQL) Tj ET q " + placement + b" cm /Im Do Q"
    extraction = parse(synthetic_pdf(visible, run, feature="image"))
    assert [page["reason"] for page in extraction.pages] == [None, reason]


@pytest.mark.parametrize(
    ("encoding", "vertical"),
    [
        (NameObject("/Identity-H"), False),
        (NameObject("/WinAnsiEncoding"), False),
        (None, False),
        (NameObject("/Identity-V"), True),
        (NameObject("/UniJIS-UCS2-V"), True),
        (DictionaryObject({NameObject("/WMode"): NumberObject(1)}), True),
        (DictionaryObject({NameObject("/WMode"): NumberObject(0)}), False),
        (DictionaryObject({NameObject("/UseCMap"): NameObject("/Identity-V")}), True),
    ],
)
def test_fonts_that_may_write_vertically_are_not_measured(
    encoding: PdfObject | None, vertical: bool
) -> None:
    font = DictionaryObject({NameObject("/Subtype"): NameObject("/Type0")})
    if encoding is not None:
        font[NameObject("/Encoding")] = encoding
    fonts = DictionaryObject({NameObject("/F1"): font})
    assert _writes_vertically(fonts, NameObject("/F1")) is vertical
    assert _writes_vertically(fonts, NameObject("/Missing")) is True


def _font(subtype: str, **entries: PdfObject) -> DictionaryObject:
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font")})
    font[NameObject("/Subtype")] = NameObject(subtype)
    font.update({NameObject(f"/{key}"): value for key, value in entries.items()})
    return font


_CID_FONT = DictionaryObject(
    {
        NameObject("/Subtype"): NameObject("/CIDFontType2"),
        NameObject("/BaseFont"): NameObject("/Synthetic"),
        NameObject("/CIDSystemInfo"): DictionaryObject(
            {
                NameObject("/Registry"): NameObject("/Adobe"),
                NameObject("/Ordering"): NameObject("/Identity"),
                NameObject("/Supplement"): NumberObject(0),
            }
        ),
    }
)
_TEN_CIDS = b"<0041004200430044004500460047004800490050>"


@pytest.mark.parametrize(
    ("font", "run", "reason"),
    [
        # Without /Widths a simple font advances by its embedded program, which pypdf
        # does not read; only a standard font that is not embedded has known metrics.
        (
            _font("/TrueType", BaseFont=NameObject("/Synthetic")),
            b"BT /F2 12 Tf 25 230 Td (SQL) Tj ET",
            "TEXT_VISIBILITY_UNCERTAIN",
        ),
        (
            _font(
                "/Type1",
                BaseFont=NameObject("/Helvetica"),
                FontDescriptor=DictionaryObject({NameObject("/FontFile2"): NumberObject(0)}),
            ),
            b"BT /F2 12 Tf 25 230 Td (SQL) Tj ET",
            "TEXT_VISIBILITY_UNCERTAIN",
        ),
        # A CID font without /DW advances each code missing from /W by a full em: ten
        # glyphs from x=200 reach x=320 on a 300 pt page, past the edge.
        (
            _font(
                "/Type0",
                BaseFont=NameObject("/Synthetic"),
                Encoding=NameObject("/Identity-H"),
                DescendantFonts=ArrayObject([_CID_FONT]),
            ),
            b"BT /F2 12 Tf 200 230 Td " + _TEN_CIDS + b" Tj ET",
            "TEXT_VISIBILITY_UNCERTAIN",
        ),
        (
            _font(
                "/Type0",
                BaseFont=NameObject("/Synthetic"),
                Encoding=NameObject("/Identity-H"),
                DescendantFonts=ArrayObject(
                    [DictionaryObject({**_CID_FONT, NameObject("/DW"): NumberObject(500)})]
                ),
            ),
            b"BT /F2 12 Tf 200 230 Td " + _TEN_CIDS + b" Tj ET",
            None,
        ),
    ],
)
def test_glyph_advances_follow_the_widths_renderers_use(
    font: DictionaryObject, run: bytes, reason: str | None
) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    source = synthetic_pdf(visible, visible + b"\n" + run)
    writer = PdfWriter(clone_from=PdfReader(BytesIO(source)))
    resources = writer.pages[-1]["/Resources"].get_object()
    assert isinstance(resources, DictionaryObject)
    fonts = resources["/Font"].get_object()
    assert isinstance(fonts, DictionaryObject)
    fonts[NameObject("/F2")] = writer._add_object(font)
    output = BytesIO()
    writer.write(output)
    assert [page["reason"] for page in parse(output.getvalue()).pages] == [None, reason]


@pytest.mark.parametrize(
    ("crop_box", "x", "reason"),
    [
        ((0, 0, 300, 300), 25, None),
        ((0, 0, 600, 600), 25, None),
        # A viewer shows only the crop box inside the media box, so x = 400 is off the page.
        ((0, 0, 600, 600), 400, "TEXT_VISIBILITY_UNCERTAIN"),
        ((0, 0, 100, 300), 150, "TEXT_VISIBILITY_UNCERTAIN"),
    ],
)
def test_text_outside_the_media_box_is_withheld_although_inside_the_crop_box(
    crop_box: tuple[int, int, int, int], x: int, reason: str | None
) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    run = f"BT /F1 12 Tf {x} 230 Td (SQL) Tj ET".encode()
    source = with_last_page(
        synthetic_pdf(visible, run),
        CropBox=ArrayObject([NumberObject(value) for value in crop_box]),
    )
    assert [page["reason"] for page in parse(source).pages] == [None, reason]


@pytest.mark.parametrize(
    ("user_unit", "reason"),
    [
        (NumberObject(1), None),
        (NumberObject(10), None),
        (FloatObject(0.5), None),
        # 12 units of a twentieth of a point: letters 0.6 points high.
        (FloatObject(0.05), "TEXT_VISIBILITY_UNCERTAIN"),
        (NumberObject(0), "TEXT_VISIBILITY_UNCERTAIN"),
        (NumberObject(-1), "TEXT_VISIBILITY_UNCERTAIN"),
        (NameObject("/Ten"), "TEXT_VISIBILITY_UNCERTAIN"),
    ],
)
def test_the_size_of_text_is_measured_in_points_under_user_unit(
    user_unit: PdfObject, reason: str | None
) -> None:
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    run = b"q 0 0 300 300 re W n BT /F1 12 Tf 25 230 Td (SQL) Tj ET Q"
    source = with_last_page(synthetic_pdf(visible, run), UserUnit=user_unit)
    assert [page["reason"] for page in parse(source).pages] == [None, reason]


def test_paint_over_text_is_measured_in_points_under_user_unit() -> None:
    """A page of thousandths: letters of 10 points are a hundredth of a unit high."""
    visible = b"BT /F1 12 Tf 25 200 Td (Python) Tj ET"
    text = b"BT /F1 0.01 Tf 0.1 0.2 Td (SQL) Tj ET"
    small = ArrayObject([FloatObject(value) for value in (0, 0, 0.6, 0.8)])
    for run, reason in (
        (text, None),
        (text + b" 1 g 0.09 0.19 0.1 0.03 re f", "TEXT_VISIBILITY_UNCERTAIN"),
        (b"q 0 0.2 0.6 0 re W n " + text + b" Q", "TEXT_VISIBILITY_UNCERTAIN"),
    ):
        source = with_last_page(
            synthetic_pdf(visible, run), UserUnit=NumberObject(1000), MediaBox=small, CropBox=small
        )
        assert [page["reason"] for page in parse(source).pages] == [None, reason]


PRODUCER_TEXT = {
    "word": (
        "Nguyễn Văn An\n"
        "Email: synthetic@example.invalid\n"
        "Kinh nghiệm làm việc\n"
        "Công ty mẫu, 01/2020 - 12/2023\n"
        "Python, SQL, 3 năm kinh nghiệm\n"
        "Kỹ năng\n"
        "Python, SQL\n"
        "Học vấn\n"
        "Đại học mẫu, 2015 - 2019"
    ),
    "chromium": (
        "Nguyễn Văn An\n"
        "Email: an.nguyen@example.com · Điện thoại: 0900 000 101\n"
        "Kinh nghiệm làm việc\n"
        "Công ty Mẫu (giả định) — Kỹ sư phần mềm, 01/2020 - 12/2023\n"
        "      Phát triển dịch vụ bằng Python và PostgreSQL\n"
        "      3 năm kinh nghiệm với SQL\n"
        "Kỹ năng\n"
        "Python, SQL, Docker, Kubernetes, React, Java\n"
        "Học vấn\n"
        "Đại học Mẫu (giả định), 2015 - 2019"
    ),
}


@pytest.mark.parametrize("producer", sorted(PRODUCER_TEXT))
def test_word_and_chromium_exported_cvs_are_extracted(producer: str) -> None:
    data = (PRODUCER_FIXTURES / f"{producer}-cv.pdf").read_bytes()
    extraction = parse(data)
    assert extraction == parse(data)
    assert extraction.state == "complete"
    assert [(page["state"], page["reason"]) for page in extraction.pages] == [("extracted", None)]
    assert extraction.pages[0]["text"] == PRODUCER_TEXT[producer]
    kinds = {assertion.kind for assertion in extraction.assertions}
    assert {"contact", "work_period", "skill", "education"} <= kinds
    assert {(signal.alias, signal.polarity) for signal in skill_signals(extraction)} >= {
        ("python", "asserted"),
        ("sql", "asserted"),
    }


def test_contextual_polarities_and_personal_fields_with_page_boundary() -> None:
    data = text_pdf(
        [
            (
                "Họ và tên: Mai SQL",
                "Địa",
                "chỉ: 12 đường Python",
                "Kỹ năng",
                "Có Python nhưng chưa từng dùng SQL",
                "Python, còn SQL thì chưa rõ",
                "Không chỉ Python mà còn SQL",
                "Đã dùng Python, nhưng chưa từng dùng Python",
                "Python; Email: sql@example.invalid",
                "Thông tin cá nhân / Personal information",
            ),
            (
                "Người liên hệ dự án CRM",
                "1. Học vấn",
                "Trường tổng hợp 2020 - 2022",
                "Dự án: Triển khai quy trình mẫu",
            ),
        ]
    )
    extraction = parse(data)
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("python", "asserted"),
        ("sql", "asserted"),
        ("python", "asserted"),
        ("python", "negated"),
        ("python", "asserted"),
    ]
    assert any(item.kind == "education" and item.period for item in extraction.assertions)
    assert any(
        item.section == "projects" and item.quote == "Triển khai quy trình mẫu"
        for item in extraction.assertions
    )


def test_dates_cannot_turn_into_phone_or_partial_endpoints() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Kinh nghiệm",
                    "2020-02-28 - 2020-03-01",
                    "2020-02-28-2020-03-01",
                    "03.2021 – 2023",
                    "2020 – 2023.06",
                    "2–3 năm; từ 2 đến 3 năm; 1.000 VND; 999999999999.999999999999 months",
                )
            ]
        )
    )
    assert not any(item.kind == "contact" for item in extraction.assertions)
    assert [item.period.elapsed_days for item in extraction.assertions if item.period] == [
        2,
        2,
        None,
        None,
    ]
    (quantity,) = [item.quantity for item in extraction.assertions if item.quantity]
    assert quantity.months_numerator == "999999999999999999999999"
    assert quantity.months_denominator == "1000000000000"


def test_multiline_private_scope_and_remaining_polarity_and_period_cases() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Kỹ năng",
                    "Không còn dùng SQL",
                    "Không chỉ Python mà còn SQL nhưng chưa từng CAD",
                    "Có Python và chưa rõ SQL",
                    "Địa chỉ:",
                    "Tòa nhà mẫu",
                    "Đường CRM",
                ),
                (),
                (
                    "Người tham chiếu: CRM",
                    "Nơi sinh: SQL",
                    "Pronouns: SEO",
                    "Kỹ năng",
                    "CAD",
                    "Chứng chỉ",
                    "Khóa học 2020-01-01 – 2022-01-01.",
                    "Dự án",
                    "Bài tập 2022-01-01 – 2022-01-02",
                    "Kinh nghiệm",
                    "2020-01-01 – 2022-01-01.",
                ),
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("sql", "negated"),
        ("python", "asserted"),
        ("sql", "asserted"),
        ("computer_aided_design", "negated"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("computer_aided_design", "asserted"),
    ]
    assert [
        (item.kind, item.section, item.period.elapsed_days)
        for item in extraction.assertions
        if item.period
    ] == [
        ("job_text", "certifications", 731),
        ("job_text", "projects", 1),
        ("work_period", "work", 731),
    ]


def test_reference_headings_identity_and_explicit_predicate_boundaries() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Tên: SQL",
                    "Name: Python",
                    "Kỹ năng",
                    "SEO",
                    "Không có Python và có SQL",
                    "No Python and proficient in SQL",
                    "Không có Python, có SQL",
                    "I know SQL and have never used CAD",
                    "References",
                ),
                ("CRM Engineer", "SQL instructor", "Người tham chiếu", "Python Developer"),
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("search_optimization", "asserted"),
        ("python", "negated"),
        ("sql", "asserted"),
        ("python", "negated"),
        ("sql", "asserted"),
        ("python", "negated"),
        ("sql", "asserted"),
        ("sql", "asserted"),
        ("computer_aided_design", "negated"),
    ]
    unheaded = parse(text_pdf([("Trường tổng hợp: 2020-01-01 – 2022-01-01",)]))
    (item,) = unheaded.assertions
    assert item.kind == "job_text" and item.period is not None


def test_delimited_private_fields_parentheticals_and_duration_choices() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Python; Name: SQL",
                    "CAD | Tên: CRM",
                    "Python (chưa từng SQL)",
                    "CAD (no Python)",
                    "Python (Name: SQL)",
                    "Python; References: CRM Engineer",
                    "SQL instructor",
                    "Kinh nghiệm",
                    "2 years or 3 years",
                    "2 năm hoặc 3 năm",
                )
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("python", "asserted"),
        ("computer_aided_design", "asserted"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("computer_aided_design", "asserted"),
        ("python", "negated"),
        ("python", "asserted"),
        ("python", "asserted"),
    ]
    assert not any(item.kind == "quantity" for item in extraction.assertions)


@pytest.mark.parametrize(
    "long_line", ["X" * 2049, "," * 40_000 + "X"], ids=["letters", "punctuation"]
)
def test_long_assertion_line_omission_preserves_page_and_span_mapping(long_line: str) -> None:
    source = text_pdf([("Kỹ năng", long_line, "Kinh nghiệm", "Python")])
    pages = extract_pdf_text(source, max_pages=10, max_text_characters=50_000)
    parsed = parse(source, characters=50_000)
    assert parsed.pages == pages and parsed.state == "partial"
    assert parsed.coverage.omitted_assertion_lines == 1
    (item,) = parsed.assertions
    assert item.locator.start > len(long_line)
    assert parsed.pages[0]["text"][item.locator.start : item.locator.end] == "Python"


def test_governing_parenthetical_polarity_and_alternative_punctuation() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "No (Python or SQL)",
                    "Chưa rõ (CAD, Python)",
                    "Python / Name: SQL",
                    "CAD, Tên: CRM",
                    "Experience",
                    "2 years (or 3 years)",
                    "2 năm, hoặc 3 năm",
                ),
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("python", "negated"),
        ("sql", "negated"),
        ("computer_aided_design", "unknown"),
        ("python", "unknown"),
        ("python", "asserted"),
        ("computer_aided_design", "asserted"),
    ]
    assert any(
        item.quote.startswith("No (") for item in extraction.assertions if item.kind == "skill"
    )
    assert any(
        item.quote.startswith("Chưa rõ (") for item in extraction.assertions if item.kind == "skill"
    )
    assert not any(item.kind == "quantity" for item in extraction.assertions)


def test_unresolved_choices_and_multiline_groups_do_not_become_definite_claims() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Python hoặc SQL",
                    "CAD or Python",
                    "Python (or SQL)",
                    "CAD or another tool",
                    "No (",
                    "Skills: Python",
                    "Python or SQL",
                    ")",
                    "Experience",
                    "2 or (3 years)",
                    "2 hoặc (3 năm)",
                ),
            ]
        )
    )
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("python", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
    ]
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 4
    assert [item.quote for item in extraction.assertions if item.kind == "skill"][-3:] == [
        "Python (or SQL)",
        "Python (or SQL)",
        "CAD or another tool",
    ]
    assert not any(item.kind == "quantity" for item in extraction.assertions)


def test_delimiters_inside_groups_and_wrapped_choices_preserve_context() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "No (Python | SQL)",
                    "Chưa từng (Python; SQL)",
                    "Python (Name: Mai; SQL)",
                    "CAD (Tên: Mai | SQL)",
                    "Python or",
                    "SQL",
                    "CAD",
                    "hoặc SQL",
                    "Experience",
                    "2 years or",
                    "3 years",
                ),
            ]
        )
    )
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("python", "negated"),
        ("sql", "negated"),
        ("python", "negated"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("computer_aided_design", "asserted"),
    ]
    assert [a.quote for a in extraction.assertions if a.kind == "private"] == [
        "Name: Mai; SQL",
        "Tên: Mai | SQL",
    ]
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 6
    assert not any(a.kind == "quantity" for a in extraction.assertions)


def test_page_boundaries_and_nested_contrast_remain_uncertain() -> None:
    extraction = parse(
        text_pdf(
            [
                ("Skills", "Python"),
                (),
                ("or SQL", "Experience", "2 years or"),
                (),
                ("3 years", "Skills", "No (Python, but competent in SQL)"),
                ("Skills", "Python (Name: Mai;", "SQL)", "Python"),
            ]
        )
    )
    signals = [(s.alias, s.polarity, s.locator.page) for s in skill_signals(extraction)]
    assert signals == [("python", "negated", 5), ("sql", "unknown", 5), ("python", "asserted", 6)]
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 6
    assert extraction.coverage.textless_pages == 2
    assert not any(a.kind == "quantity" for a in extraction.assertions)
    assert extraction.pages[0]["text"].endswith("Python")
    assert extraction.pages[2]["text"].endswith("2 years or")
    assert extraction.pages[4]["text"].startswith("3 years")


def test_wrapped_qualifiers_and_nonexact_quantities_keep_source_meaning() -> None:
    extraction = parse(
        text_pdf(
            [
                ("Skills", "Chưa từng sử dụng", "SQL", "Không thành thạo", "Python", "Chưa rõ"),
                (
                    "CAD",
                    "Skills",
                    "Python",
                    "Experience",
                    "under 2 years",
                    "hơn 2 năm",
                    "ít hơn 3 năm",
                    "at least 4 years",
                    "about 5 months",
                    "< 6 months",
                    "7 years+",
                    "2+ years",
                    "4 years minimum",
                    "3 năm trở lên",
                    "at most",
                    "2 months",
                    "1.999 years",
                ),
            ]
        )
    )
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 8
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [("python", "asserted")]
    values = [a.quantity.source_value for a in extraction.assertions if a.quantity is not None]
    assert values == ["1.999"]
    assert "under 2 years" in extraction.pages[1]["text"]


def test_qualified_periods_and_scoped_english_negation() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Haven't used Python",
                    "Haven’t used",
                    "SQL",
                    "CAD",
                    "not confirmed",
                    "Skills",
                    "CRM",
                    "Experience",
                    "At",
                    "least 2 years",
                    "Minimum:",
                    "2 years",
                    "2 năm",
                    "trở lên",
                    "2 years or more",
                    "−2 years",
                    "− 3 years",
                    "2020-02-28 – 2020-03-01 hoặc 2020-02-29 – 2020-03-01",
                    "Around 2020-02-28 to 2020-03-01",
                    "Khoảng 2020-02-28 – 2020-03-01",
                    "2020-02-28 – 2020-03-01",
                ),
            ]
        )
    )
    assert extraction.state == "partial"
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("python", "negated"),
        ("customer_relationship_management", "asserted"),
    ]
    assert not any(a.quantity for a in extraction.assertions)
    (period,) = [a.period for a in extraction.assertions if a.period]
    assert period.elapsed_days == 2
    assert "Khoảng 2020-02-28 – 2020-03-01" in extraction.pages[0]["text"]


def test_wrapped_negative_list_and_spaced_signs_remain_source_text() -> None:
    extraction = parse(
        text_pdf(
            [
                ("Skills", "Chưa từng sử dụng Python,", "SQL,"),
                (),
                (
                    "CAD",
                    "Skills",
                    "Chưa rõ Python,",
                    "SQL",
                    "Skills",
                    "CRM",
                    "Experience",
                    "- 2 years",
                    "− 2 years",
                    "– 2 years",
                    "2 years",
                ),
            ]
        )
    )
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 5
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("customer_relationship_management", "asserted")
    ]
    (quantity,) = [a for a in extraction.assertions if a.quantity]
    assert quantity.quote == "2 years" and quantity.locator.page == 3


def test_joined_qualifiers_and_signs_at_line_and_page_boundaries() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills: Chưa từng sử dụng Python và",
                    "SQL",
                    "Never used Python and",
                ),
                (),
                ("SQL", "Chưa rõ Python"),
                (
                    "và SQL",
                    "và CAD",
                    "và CRM,",
                    "SEO",
                    "Skills",
                    "Python và",
                    "SQL",
                    "Experience",
                    "-",
                    "2 years",
                    "1.999 years",
                ),
            ]
        )
    )
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 11
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("python", "asserted"),
        ("sql", "asserted"),
    ]
    (quantity,) = [a for a in extraction.assertions if a.quantity]
    assert quantity.quote == "1.999 years"


def test_leading_conjunctions_preserve_scope_through_a_textless_page() -> None:
    extraction = parse(
        text_pdf(
            [
                ("Skills", "Never used Python", "and SQL"),
                (),
                ("and CAD", "and CRM", "Skills", "Python", "and SQL", "and CAD"),
            ]
        )
    )
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 4
    assert extraction.coverage.textless_pages == 1
    assert [(s.alias, s.polarity, s.locator.page) for s in skill_signals(extraction)] == [
        ("python", "asserted", 3),
        ("sql", "asserted", 3),
        ("computer_aided_design", "asserted", 3),
    ]


def test_overlength_lines_do_not_terminate_an_explicit_continuation() -> None:
    punctuation = "," * 40_000
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Never used Python and",
                    punctuation,
                    "and SQL",
                    "Skills",
                    "CAD",
                ),
                ("Experience", "2 years or", punctuation, "3 years", "1.999 years"),
            ]
        ),
        characters=100_000,
    )
    assert extraction.state == "partial"
    assert extraction.coverage.omitted_assertion_lines == 6
    assert all(punctuation in page["text"] for page in extraction.pages)
    (skill,) = skill_signals(extraction)
    assert (skill.alias, skill.polarity) == ("computer_aided_design", "asserted")
    (quantity,) = [a for a in extraction.assertions if a.quantity]
    assert quantity.quote == "1.999 years"


def test_sentence_boundaries_scope_independent_claims_and_privacy() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Chưa từng dùng Python. Thành thạo SQL.",
                    "Proficient in Python. No SQL.",
                    "No experience with Python. Proficient in SQL and",
                    "CAD",
                    "Experience",
                    "Under 2 years of reporting. 3 years of Python.",
                    "1.999 years",
                ),
                ("Skills", "Name: Sample" + "," * 40_000, "SQL", "Skills", "CRM"),
            ]
        ),
        characters=50_000,
    )
    assert extraction.state == "partial" and extraction.coverage.omitted_assertion_lines == 1
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("python", "negated"),
        ("sql", "asserted"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "negated"),
        ("sql", "asserted"),
        ("computer_aided_design", "asserted"),
        ("python", "asserted"),
        ("customer_relationship_management", "asserted"),
    ]
    assert [a.quote for a in extraction.assertions if a.quantity] == [
        "3 years of Python.",
        "1.999 years",
    ]
    assert any(a.kind == "private" and a.quote == "SQL" for a in extraction.assertions)


def test_skill_polarity_is_local_to_supported_exclusions_and_status_clauses() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Tôi dùng Python mà không dùng SQL.",
                    "Used Python without relying on SQL.",
                    "Used Python except for SQL.",
                    "Proficient in Python, SQL experience unknown.",
                    "Without experience in Python, SQL, CAD.",
                    "Proficient in Python, including CAD, without SQL.",
                )
            ]
        )
    )
    signals = [(s.alias, s.polarity) for s in skill_signals(extraction)]
    assert signals == [
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("python", "negated"),
        ("sql", "negated"),
        ("computer_aided_design", "negated"),
        ("python", "asserted"),
        ("computer_aided_design", "asserted"),
        ("sql", "negated"),
    ]
    assert extraction.assertions[1].quote == "mà không dùng SQL."
    assert extraction.assertions[7].quote == "SQL experience unknown."


def test_exceptions_under_negation_stay_uncertain() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Never used anything except Python.",
                    "No experience except Python.",
                    "Never used SQL except with Python.",
                    "Chưa từng dùng SQL ngoại trừ khi dùng Python.",
                    "Used Python with no SQL.",
                    "Dùng Python chứ không dùng SQL.",
                    "Used Python and CAD except for SQL.",
                )
            ]
        )
    )
    signals = [(s.alias, s.polarity) for s in skill_signals(extraction)]
    assert signals == [
        ("python", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("computer_aided_design", "asserted"),
        ("sql", "negated"),
    ]
    assert extraction.assertions[0].quote == "Never used anything except Python."
    assert extraction.assertions[7].quote == "with no SQL."


def test_conjunction_uses_same_negation_vocabulary_as_independent_clause() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Used Python and haven't used SQL.",
                    "Used Python and did not use CAD.",
                    "Used Python, I cannot use SQL.",
                    "Used Python and haven't used SQL, CAD.",
                    "Đã dùng Python và chưa từng dùng SQL.",
                    "Python and CAD",
                    "I do not only use Python and SQL.",
                )
            ]
        )
    )
    signals = [(s.alias, s.polarity) for s in skill_signals(extraction)]
    assert signals == [
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("computer_aided_design", "negated"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("computer_aided_design", "negated"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
        ("computer_aided_design", "asserted"),
        ("python", "asserted"),
        ("sql", "asserted"),
    ]
    assert extraction.assertions[1].quote == "haven't used SQL."
    assert extraction.assertions[3].quote == "did not use CAD."


def test_unconfirmed_experience_retains_unknown_polarity() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "I cannot confirm SQL experience.",
                    "I can't confirm Python proficiency.",
                    "I haven't confirmed CAD experience.",
                    "Không thể xác nhận kinh nghiệm SQL.",
                    "Chưa được kiểm chứng kỹ năng CAD.",
                    "Used Python and I cannot confirm SQL experience.",
                    "Not sure about CRM experience.",
                    "I haven't used SQL.",
                    "I cannot use CAD.",
                    "I did not use Python.",
                )
            ]
        )
    )
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("sql", "unknown"),
        ("python", "unknown"),
        ("computer_aided_design", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("customer_relationship_management", "unknown"),
        ("sql", "negated"),
        ("computer_aided_design", "negated"),
        ("python", "negated"),
    ]
    assert extraction.assertions[6].quote == "I cannot confirm SQL experience."


def test_verification_modifiers_cannot_turn_unknown_into_skill_negation() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "I cannot currently confirm Python experience.",
                    "I could not independently verify SQL experience.",
                    "I have not been able to verify CAD experience.",
                    "Used Python and I cannot currently confirm SQL experience.",
                    "I cannot rule out Python.",
                    "I am not entirely sure I have used SQL.",
                    "I have no reliable confirmation of SQL experience.",
                    "I cannot currently use CAD.",
                    "I do not know SQL.",
                )
            ]
        )
    )
    assert [(s.alias, s.polarity) for s in skill_signals(extraction)] == [
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "negated"),
        ("sql", "negated"),
    ]
    assert extraction.assertions[4].quote == "I cannot currently confirm SQL experience."


def test_active_passive_and_missing_evidence_preserve_uncertainty() -> None:
    lines = (
        "SQL experience cannot be independently verified.",
        "Python experience could not be confirmed.",
        "CAD experience was not independently verified.",
        "SQL experience has not been verified.",
        "Python experience could not be verified yet.",
        "I cannot rule Python out.",
        "I could not confidently rule SQL experience out.",
        "I can't rule CAD out.",
        "Không có bằng chứng đã dùng Python.",
        "Chưa có bằng chứng về kinh nghiệm SQL.",
        "Chưa tìm thấy minh chứng đã dùng Python.",
        "I am unable to verify SQL experience.",
        "I have no evidence of CAD experience.",
        "There is insufficient evidence of SQL experience.",
        "I could not independently validate SQL experience.",
        "I found no evidence of Python use.",
        "There isn't sufficient evidence of SQL use.",
        "I have not found any evidence of Python use.",
        "SQL experience has yet to be confirmed.",
        "Không có đủ bằng chứng về CAD.",
        "Chưa đủ bằng chứng xác nhận đã dùng SQL.",
        "Tôi không thể loại trừ khả năng đã dùng Python.",
        "CAD cannot be used.",
        "I am unable to use Python.",
        "I have no CAD experience.",
        "Chưa từng sử dụng SQL.",
        "Independent evidence confirms SQL experience.",
        "Có bằng chứng đã dùng Python.",
    )
    extraction = parse(text_pdf([("Skills", *lines)]))
    expected_signals = [
        ("sql", "unknown"),
        ("python", "unknown"),
        ("computer_aided_design", "unknown"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("sql", "unknown"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("sql", "unknown"),
        ("python", "unknown"),
        ("computer_aided_design", "negated"),
        ("python", "negated"),
        ("computer_aided_design", "negated"),
        ("sql", "negated"),
        ("sql", "asserted"),
        ("python", "asserted"),
    ]
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == expected_signals
    assert tuple(assertion.quote for assertion in extraction.assertions) == lines
    for assertion in extraction.assertions:
        locator = assertion.locator
        assert extraction.pages[0]["text"][locator.start : locator.end] == assertion.quote


def test_joined_evidence_clauses_only_qualify_their_own_skills() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Used Python and SQL experience cannot be verified.",
                    "Used Python and there is no direct evidence of SQL experience.",
                    "Used Python and I am unable to verify SQL experience.",
                    "Đã dùng Python và chưa có bằng chứng đã dùng SQL.",
                    "Đã dùng Python và SQL chưa được xác minh.",
                    "Dùng Python và kinh nghiệm SQL chưa có bằng chứng xác nhận.",
                    "Used Python and there is insufficient evidence of SQL experience.",
                    "Used Python and I am unsure whether SQL was used.",
                    "Used Python and experience with SQL has yet to be confirmed.",
                    "Used Python and SQL cannot be used.",
                    "Used Python and I have no SQL experience.",
                    "Used Python and SQL.",
                )
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        *(("python", "asserted"), ("sql", "unknown")) * 9,
        *(("python", "asserted"), ("sql", "negated")) * 2,
        ("python", "asserted"),
        ("sql", "asserted"),
    ]
    assert [assertion.quote for assertion in extraction.assertions[0:4]] == [
        "Used Python",
        "SQL experience cannot be verified.",
        "Used Python",
        "there is no direct evidence of SQL experience.",
    ]


def test_evidence_status_is_not_skill_absence_or_an_independent_qualification() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Evidence of SQL experience is insufficient.",
                    "Evidence of CAD use is insufficient to verify proficiency.",
                    "The evidence for Python experience is inconclusive.",
                    "There is a lack of evidence of SQL experience.",
                    "Thiếu bằng chứng xác nhận đã dùng SQL.",
                    "Bằng chứng về kinh nghiệm CAD chưa đủ.",
                    "Used Python and SQL usage remains unverified.",
                    "Used Python and SQL experience is still unverified.",
                    "Used Python and it is unclear whether SQL was used.",
                    "Used Python and evidence of SQL use is insufficient.",
                    "Dùng Python và bằng chứng về kinh nghiệm SQL chưa đủ.",
                    "Independent evidence confirms SQL experience.",
                    "Có đủ bằng chứng xác nhận đã dùng Python.",
                    "Python use is not in doubt.",
                    "There is no doubt I never used SQL.",
                    "I have no SQL experience.",
                )
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("python", "unknown"),
        ("sql", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        *(("python", "asserted"), ("sql", "unknown")) * 5,
        ("sql", "asserted"),
        ("python", "asserted"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("sql", "negated"),
    ]
    assert [assertion.quote for assertion in extraction.assertions[6:14]] == [
        "Used Python",
        "SQL usage remains unverified.",
        "Used Python",
        "SQL experience is still unverified.",
        "Used Python",
        "it is unclear whether SQL was used.",
        "Used Python",
        "evidence of SQL use is insufficient.",
    ]


def test_evidence_quality_doubt_and_contrast_keep_local_polarity() -> None:
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Evidence of SQL experience is not sufficient.",
                    "The evidence for Python experience is not conclusive.",
                    "Evidence of CAD use is not adequate to verify proficiency.",
                    "Evidence for SQL use isn't yet strong enough.",
                    "Bằng chứng về kinh nghiệm CAD không đầy đủ.",
                    "Bằng chứng về kinh nghiệm SQL chưa thuyết phục.",
                    "I do not doubt that I used Python.",
                    "I doubt that I used SQL.",
                    "Use of CAD is in doubt.",
                    "I have no doubt about whether SQL was used.",
                    "I have no doubt that I never used CAD.",
                    "Tôi nghi ngờ đã dùng Python.",
                    "Tôi không nghi ngờ việc đã dùng SQL.",
                    "Used Python, while SQL experience is unverified.",
                    "Python was used, yet CAD use is still unverified.",
                    "Used Python while SQL experience is in doubt.",
                    "Đã dùng Python, trong khi SQL chưa được xác minh.",
                    "Evidence confirms that SQL was not used.",
                    "Có đủ bằng chứng xác nhận đã dùng Python.",
                )
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("sql", "unknown"),
        ("python", "unknown"),
        ("computer_aided_design", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("sql", "unknown"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "negated"),
        ("python", "unknown"),
        ("sql", "asserted"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("python", "asserted"),
        ("computer_aided_design", "unknown"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("python", "asserted"),
        ("sql", "unknown"),
        ("sql", "negated"),
        ("python", "asserted"),
    ]
    assert [assertion.quote for assertion in extraction.assertions[13:17]] == [
        "Used Python",
        "SQL experience is unverified.",
        "Python was used",
        "CAD use is still unverified.",
    ]


def test_evidence_evaluation_and_unanswered_certainty_complements() -> None:
    cases = (
        ("I have no doubt whatsoever about whether SQL was used.", "sql", "unknown"),
        ("I have no doubt as to whether SQL was used.", "sql", "unknown"),
        ("I have no doubt whatsoever that SQL was used.", "sql", "asserted"),
        ("I have no doubts that I used Python.", "python", "asserted"),
        ("I do not really doubt that I used CAD.", "computer_aided_design", "asserted"),
        ("I have no doubt that I never used CAD.", "computer_aided_design", "negated"),
        ("Evidence of SQL experience is unreliable.", "sql", "unknown"),
        ("The evidence for Python experience is weak.", "python", "unknown"),
        ("Evidence of CAD use is unconvincing.", "computer_aided_design", "unknown"),
        ("Evidence regarding SQL experience appears patchy.", "sql", "unknown"),
        ("Evidence of Python usage remains credible.", "python", "asserted"),
        ("Reliable evidence confirms Python experience.", "python", "asserted"),
        ("Bằng chứng về kinh nghiệm SQL còn yếu.", "sql", "unknown"),
        ("Bằng chứng về kinh nghiệm SQL mơ hồ.", "sql", "unknown"),
        ("Bằng chứng xác nhận đã dùng Python.", "python", "asserted"),
        ("Chưa từng sử dụng SQL.", "sql", "negated"),
    )
    extraction = parse(text_pdf([("Skills", *(line for line, _, _ in cases))]))
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        (alias, polarity) for _, alias, polarity in cases
    ]
    assert [assertion.quote for assertion in extraction.assertions] == [
        line for line, _, _ in cases
    ]


def test_subject_then_passive_nonuse_keeps_adjacent_affirmation() -> None:
    cases = (
        ("Used Python while SQL was never used.", "Used Python", "SQL was never used."),
        ("Used Python yet SQL was never used.", "Used Python", "SQL was never used."),
        ("Used Python and SQL has never been used.", "Used Python", "SQL has never been used."),
        (
            "Used Python and SQL cannot currently be used.",
            "Used Python",
            "SQL cannot currently be used.",
        ),
        (
            "Dùng Python trong khi SQL chưa từng được sử dụng.",
            "Dùng Python",
            "SQL chưa từng được sử dụng.",
        ),
    )
    extraction = parse(text_pdf([("Skills", *(line for line, _, _ in cases))]))
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        *(("python", "asserted"), ("sql", "negated")),
    ] * len(cases)
    assert [assertion.quote for assertion in extraction.assertions] == [
        clause for _, affirmed, negated in cases for clause in (affirmed, negated)
    ]


def test_finished_evidence_sentence_does_not_withhold_independent_use() -> None:
    extraction = parse(
        text_pdf(
            [
                ("Skills", "Evidence appears weak.", "Used Python while SQL was never used."),
                ("Kỹ năng", "Bằng chứng còn yếu."),
                ("Đã dùng Python.",),
            ]
        )
    )
    assert extraction.state == "complete"
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "asserted"),
    ]
    assert [assertion.locator.page for assertion in extraction.assertions] == [1, 1, 3]
    independent = [
        ("I did not use SQL.", "negated"),
        ("SQL was not used.", "negated"),
        ("I cannot confirm SQL experience.", "unknown"),
        ("SQL experience cannot be independently verified.", "unknown"),
        ("Tôi chưa từng dùng SQL.", "negated"),
        ("Tôi chưa xác minh được kinh nghiệm SQL.", "unknown"),
        ("Proficient in SQL.", "asserted"),
        ("I know SQL.", "asserted"),
        ("I do not know SQL.", "negated"),
        ("I have no SQL experience.", "negated"),
        ("I doubt that I used SQL.", "unknown"),
        ("There is insufficient evidence of SQL use.", "unknown"),
        ("Thành thạo SQL.", "asserted"),
    ]
    for clause, polarity in independent:
        pdf = text_pdf([("Skills", "Evidence appears weak.", clause)])
        parsed = parse(pdf)
        assert parsed.state == "complete"
        assert [(item.alias, item.polarity) for item in skill_signals(parsed)] == [
            ("sql", polarity)
        ]
        assert parsed.assertions[0].quote == clause
    for clause, polarity in (
        ("• Proficient in SQL.", "asserted"),
        ("- I have no SQL experience.", "negated"),
        ("2. There is insufficient evidence of SQL use.", "unknown"),
    ):
        parsed = parse(text_pdf([("Skills", "Evidence appears weak.", clause)]))
        assert parsed.state == "complete"
        assert [(item.alias, item.polarity) for item in skill_signals(parsed)] == [
            ("sql", polarity)
        ]
    for phrase in ("I cannot verify", "No evidence."):
        wrapped = parse(text_pdf([("Skills", phrase, "Python")]))
        assert wrapped.state == "partial"
        assert wrapped.coverage.omitted_assertion_lines == 2
        assert not skill_signals(wrapped)
    wrapped = parse(text_pdf([("Skills", "I cannot verify", "I used Python.")]))
    assert wrapped.coverage.omitted_assertion_lines == 2
    assert not skill_signals(wrapped)
    for bare in ("• SQL", "- Python", "2. SQL"):
        wrapped = parse(text_pdf([("Skills", "Evidence appears weak.", bare)]))
        assert wrapped.coverage.omitted_assertion_lines == 2
        assert not skill_signals(wrapped)
    for clause, polarity in independent:
        joined = parse(text_pdf([("Skills", f"Used Python and {clause}")]))
        assert [(item.alias, item.polarity) for item in skill_signals(joined)] == [
            ("python", "asserted"),
            ("sql", polarity),
        ]


def test_coordinated_predicates_inside_uncertain_propositions_stay_unknown() -> None:
    cases = (
        ("I cannot confirm that I used Python and applied SQL.", "sql"),
        ("There is no evidence that I used Python and applied SQL.", "sql"),
        ("I doubt that I used Python and applied CAD.", "computer_aided_design"),
        ("It is unclear whether I used Python and applied SQL.", "sql"),
        ("I doubt I used Python and applied SQL.", "sql"),
        ("There is no evidence of using Python and applying SQL.", "sql"),
        ("Tôi chưa thể xác nhận rằng tôi đã dùng Python và áp dụng SQL.", "sql"),
        ("I cannot confirm that I used Python and I applied SQL.", "sql"),
        ("I cannot confirm that I used Python, applied SQL.", "sql"),
        ("I cannot confirm that I used Python while I applied SQL.", "sql"),
        ("I doubt Python was used and SQL was applied.", "sql"),
        ("I do not know whether I used Python and applied SQL.", "sql"),
        ("Tôi chưa chắc mình đã dùng Python và đã áp dụng SQL.", "sql"),
    )
    control = (
        "I did not use SQL and I applied Python.",
        "I used Python and applied SQL.",
        "I cannot confirm that I used Python, but I applied SQL.",
    )
    extraction = parse(text_pdf([("Skills", *(line for line, _ in cases), *control)]))
    expected = [item for _, alias in cases for item in (("python", "unknown"), (alias, "unknown"))]
    expected.extend(
        [
            ("sql", "negated"),
            ("python", "asserted"),
            ("python", "asserted"),
            ("sql", "asserted"),
            ("python", "unknown"),
            ("sql", "asserted"),
        ]
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == expected
    assert [assertion.quote for assertion in extraction.assertions[: len(cases) * 2]] == [
        line for line, _ in cases for _ in range(2)
    ]
    serial = "I cannot confirm that I used Python, applied SQL, and used CAD."
    extraction = parse(text_pdf([("Skills", serial)]))
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "unknown"),
    ]
    assert all(assertion.quote == serial for assertion in extraction.assertions)


def test_direct_object_qualification_does_not_cross_independent_subject() -> None:
    cases = (
        ("I cannot verify SQL, and I did not use Python.", "python", "negated"),
        ("I cannot verify SQL and I did not use Python.", "python", "negated"),
        ("I doubt my SQL experience, and I used Python.", "python", "asserted"),
        ("I am unsure about SQL, and I applied CAD.", "computer_aided_design", "asserted"),
        ("I cannot verify SQL and Python was not used.", "python", "negated"),
        ("Tôi chưa xác minh SQL và tôi đã dùng Python.", "python", "asserted"),
        ("I cannot verify SQL and Python.", "python", "unknown"),
    )
    extraction = parse(text_pdf([("Skills", *(line for line, _, _ in cases))]))
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        signal for _, alias, polarity in cases for signal in (("sql", "unknown"), (alias, polarity))
    ]
    assert [assertion.quote for assertion in extraction.assertions[:2]] == [
        "I cannot verify SQL,",
        "I did not use Python.",
    ]


def test_postposed_uncertainty_qualifies_the_complete_proposition() -> None:
    cases = (
        ("Evidence that I used Python and applied SQL is weak.", ("python", "sql")),
        ("Whether I used Python and applied SQL remains unclear.", ("python", "sql")),
        ("Evidence that I used Python is weak.", ("python",)),
        ("Whether I used Python remains unclear.", ("python",)),
        ("Evidence that I used Python and applied SQL is not reliable.", ("python", "sql")),
        ("Bằng chứng rằng tôi dùng Python và áp dụng SQL còn yếu.", ("python", "sql")),
        ("Liệu tôi dùng Python và áp dụng SQL vẫn chưa rõ.", ("python", "sql")),
    )
    extraction = parse(text_pdf([("Skills", *(line for line, _ in cases))]))
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        (alias, "unknown") for _, aliases in cases for alias in aliases
    ]
    assert [assertion.quote for assertion in extraction.assertions] == [
        line for line, aliases in cases for _ in aliases
    ]
    contrasted = parse(
        text_pdf(
            [
                (
                    "Skills",
                    "Evidence that I used Python and applied SQL is weak, but I used CAD.",
                    "Evidence that I used Python and applied SQL is strong.",
                )
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(contrasted)] == [
        ("python", "unknown"),
        ("sql", "unknown"),
        ("computer_aided_design", "asserted"),
        ("python", "asserted"),
        ("sql", "asserted"),
    ]


def test_contrast_inside_uncertain_proposition_does_not_assert_a_skill() -> None:
    embedded = (
        "Evidence that I used Python but applied SQL is weak.",
        "Whether I used Python but applied SQL remains unclear.",
        "I cannot confirm that I used Python but applied SQL.",
        "I doubt that I used Python but applied SQL.",
        "Tôi chưa chắc rằng tôi đã dùng Python nhưng đã áp dụng SQL.",
        "Evidence that I used Python but I applied SQL is weak.",
    )
    controls = (
        "Evidence that I used Python is weak, but I applied SQL.",
        "I cannot confirm that I used Python, but I applied SQL.",
        "I cannot confirm that I used Python; I applied SQL.",
        "I used Python but did not apply SQL.",
        "I cannot verify Python but I applied SQL.",
    )
    extraction = parse(text_pdf([("Skills", *embedded, *controls)]))
    expected = [("python", "unknown"), ("sql", "unknown")] * len(embedded)
    expected.extend(
        [
            ("python", "unknown"),
            ("sql", "asserted"),
            ("python", "unknown"),
            ("sql", "asserted"),
            ("python", "unknown"),
            ("sql", "asserted"),
            ("python", "asserted"),
            ("sql", "negated"),
            ("python", "unknown"),
            ("sql", "asserted"),
        ]
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == expected
    assert [assertion.quote for assertion in extraction.assertions[: len(embedded) * 2]] == [
        line for line in embedded for _ in range(2)
    ]


def test_completed_postposed_assessment_preserves_later_independent_claim() -> None:
    cases = (
        ("Evidence that I used Python but applied SQL is weak", ", but I used CAD.", "asserted"),
        ("Whether I used Python but applied SQL remains unclear", ", but I used CAD.", "asserted"),
        ("Evidence that I used Python but I applied SQL is weak", ", but I used CAD.", "asserted"),
        (
            "Evidence that I used Python but applied SQL is weak",
            ", but I did not use CAD.",
            "negated",
        ),
        ("Evidence that I used Python and applied SQL is weak", ", and I used CAD.", "asserted"),
        (
            "Evidence that I used Python but applied SQL is weak",
            " and I did not use CAD.",
            "negated",
        ),
        ("I cannot confirm that I used Python but applied SQL", ", but I used CAD.", "asserted"),
        (
            "Bằng chứng rằng tôi dùng Python nhưng áp dụng SQL còn yếu",
            ", nhưng tôi dùng CAD.",
            "asserted",
        ),
    )
    extraction = parse(text_pdf([("Skills", *(left + right for left, right, _ in cases))]))
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        item
        for _, _, polarity in cases
        for item in (("python", "unknown"), ("sql", "unknown"), ("computer_aided_design", polarity))
    ]
    for index, (left, _, _) in enumerate(cases):
        assert [
            assertion.quote.rstrip(",")
            for assertion in extraction.assertions[index * 3 : index * 3 + 2]
        ] == [
            left,
            left,
        ]


def test_assessment_degree_and_verification_complements_keep_proposition_scope() -> None:
    unresolved = (
        "Evidence that I used Python and applied SQL is too weak to verify.",
        "Evidence that I used Python and applied SQL"
        " is not reliable enough to confirm either skill.",
        "Evidence that I used Python and applied SQL remains somewhat inconclusive.",
        "Evidence that I used Python and applied SQL does not establish either skill.",
        "Whether I used Python and applied SQL is too uncertain to say.",
        "Whether I used Python and applied SQL cannot be verified.",
        "Bằng chứng rằng tôi dùng Python và áp dụng SQL còn yếu để xác nhận.",
    )
    external = "Evidence that I used Python but applied SQL is very weak"
    supported = (
        "Evidence that I used Python and applied SQL is reliable.",
        "Evidence that I used Python and applied SQL seems very credible.",
    )
    extraction = parse(
        text_pdf([("Skills", *unresolved, external + ", but I used CAD.", *supported)])
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        *(("python", "unknown"), ("sql", "unknown")) * (len(unresolved) + 1),
        ("computer_aided_design", "asserted"),
        *(("python", "asserted"), ("sql", "asserted")) * len(supported),
    ]
    assert [
        assertion.quote for assertion in extraction.assertions[: 2 * (len(unresolved) + 1)]
    ] == [line for line in (*unresolved, external) for _ in range(2)]


def test_assessment_adjuncts_and_successive_assessments_keep_their_own_scope() -> None:
    unresolved = (
        "Whether I used Python and applied SQL cannot be verified independently.",
        "Evidence that I used Python and applied SQL does not establish either skill conclusively.",
        "Whether I used Python and applied SQL remains unclear at this point.",
    )
    successive = (
        "Evidence that I used Python is reliable, but evidence that I applied SQL is weak.",
        "Evidence that I used Python is strong, and evidence that I applied SQL is weak.",
        "Bằng chứng rằng tôi dùng Python rõ ràng, nhưng bằng chứng rằng tôi dùng SQL còn yếu.",
    )
    extraction = parse(text_pdf([("Skills", *unresolved, *successive)]))
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        *(("python", "unknown"), ("sql", "unknown")) * len(unresolved),
        *(("python", "asserted"), ("sql", "unknown")) * len(successive),
    ]
    boundary = 2 * len(unresolved)
    assert [assertion.quote for assertion in extraction.assertions[:boundary]] == [
        line for line in unresolved for _ in range(2)
    ]
    assert [assertion.quote for assertion in extraction.assertions[boundary : boundary + 2]] == [
        "Evidence that I used Python is reliable",
        "evidence that I applied SQL is weak.",
    ]


def test_balanced_neutral_notes_preserve_outer_scope_and_verbatim_quote() -> None:
    unresolved = (
        "Evidence that I used Python (in production) and applied SQL is weak.",
        "Whether I used Python (in production) and applied SQL remains unclear.",
        "I cannot confirm that I used Python (in production) and applied SQL.",
        "Evidence that I used Python (daily) and applied SQL is (currently) weak.",
        "Evidence that I used Python (daily (at work)) and applied SQL is weak.",
    )
    external = "Evidence that I used Python (daily) and applied SQL is weak"
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    *unresolved,
                    external + ", but I used CAD.",
                    "Used Python (in production) and applied SQL.",
                    "I used Python (not SQL) and applied CAD.",
                )
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        *(("python", "unknown"), ("sql", "unknown")) * (len(unresolved) + 1),
        ("computer_aided_design", "asserted"),
        ("python", "asserted"),
        ("sql", "asserted"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("computer_aided_design", "asserted"),
    ]
    assert [
        assertion.quote for assertion in extraction.assertions[: 2 * (len(unresolved) + 1)]
    ] == [line for line in (*unresolved, external) for _ in range(2)]
    for assertion in extraction.assertions:
        locator = assertion.locator
        assert extraction.pages[0]["text"][locator.start : locator.end] == assertion.quote


def test_uncertain_proposition_still_governs_meaningful_parenthetical_claims() -> None:
    unresolved = (
        "Evidence that I used Python (not SQL) and applied CAD is weak.",
        "I cannot confirm that I used Python (not SQL) and applied CAD.",
        "Whether I used Python (not SQL) and applied CAD remains unclear.",
    )
    external = "Evidence that I used Python (not SQL) and applied CAD is weak"
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    *unresolved,
                    external + ", but I used CRM.",
                    "Evidence that I used Python (CRM is unclear) and applied CAD is strong.",
                    "I used Python (not SQL) and applied CAD.",
                )
            ]
        )
    )
    assert [(item.alias, item.polarity) for item in skill_signals(extraction)] == [
        *(("python", "unknown"), ("sql", "unknown"), ("computer_aided_design", "unknown"))
        * (len(unresolved) + 1),
        ("customer_relationship_management", "asserted"),
        ("python", "asserted"),
        ("customer_relationship_management", "unknown"),
        ("computer_aided_design", "asserted"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("computer_aided_design", "asserted"),
    ]
    assert [
        assertion.quote for assertion in extraction.assertions[: 3 * (len(unresolved) + 1)]
    ] == [line for line in (*unresolved, external) for _ in range(3)]
    private = parse(
        text_pdf([("Skills", "Evidence that I used Python (Name: CRM) and applied CAD is weak.")])
    )
    assert all(
        "Name: CRM" not in assertion.quote
        for assertion in private.assertions
        if assertion.kind == "skill"
    )
    assert all(item.alias != "customer_relationship_management" for item in skill_signals(private))


def test_first_parenthesized_skill_and_notes_at_claim_boundaries_keep_provenance() -> None:
    embedded_first = "I cannot confirm that I used (Python) and applied SQL."
    embedded_list = "I cannot confirm that I used (Python and SQL) and applied CAD."
    noted_left = "I cannot confirm that I used Python (part-time)"
    assessed_left = "Evidence that I used Python (daily) and applied SQL is weak (so far)"
    extraction = parse(
        text_pdf(
            [
                (
                    "Skills",
                    embedded_first,
                    embedded_list,
                    noted_left + ", but I used SQL.",
                    assessed_left + ", but I used CAD.",
                    assessed_left + ".",
                    assessed_left + "!",
                    assessed_left + "?",
                )
            ]
        )
    )
    expected = [
        ("python", "unknown", embedded_first),
        ("sql", "unknown", embedded_first),
        ("python", "unknown", embedded_list),
        ("sql", "unknown", embedded_list),
        ("computer_aided_design", "unknown", embedded_list),
        ("python", "unknown", noted_left),
        ("sql", "asserted", "I used SQL."),
        ("python", "unknown", assessed_left),
        ("sql", "unknown", assessed_left),
        ("computer_aided_design", "asserted", "I used CAD."),
        *(
            (alias, "unknown", assessed_left + mark)
            for mark in (".", "!", "?")
            for alias in ("python", "sql")
        ),
    ]
    assert [(item.alias, item.polarity, item.quote) for item in extraction.assertions] == expected
    for item in extraction.assertions:
        span = item.locator
        assert extraction.pages[0]["text"][span.start : span.end] == item.quote
