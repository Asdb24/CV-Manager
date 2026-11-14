"""Exercise the upload validator with real synthetic PDF bytes."""

from __future__ import annotations

import re
import zlib
from io import BytesIO
from struct import pack

import pytest
from cv_api.pdf_validation import PdfValidationError, validate_pdf
from pypdf import PdfWriter, apply_configuration, get_configuration
from pypdf.actions import JavaScript
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    EncodedStreamObject,
    NameObject,
    NumberObject,
)

_TEXT = b"BT /F1 12 Tf 10 200 Td (Resume) Tj ET"


def _dictionary(**entries: str | int) -> DictionaryObject:
    return DictionaryObject(
        {
            NameObject(f"/{key}"): NameObject(value)
            if isinstance(value, str)
            else NumberObject(value)
            for key, value in entries.items()
        }
    )


def _stream(data: bytes, **entries: str | int) -> DecodedStreamObject:
    stream = DecodedStreamObject()
    stream.update(_dictionary(**entries))
    stream.set_data(data)
    return stream


def _resources() -> DictionaryObject:
    return DictionaryObject(
        {
            NameObject("/Font"): DictionaryObject(
                {
                    NameObject("/F1"): _dictionary(
                        Type="/Font", Subtype="/Type1", BaseFont="/Helvetica"
                    ),
                }
            ),
        }
    )


def synthetic_pdf(
    *contents: bytes | DecodedStreamObject | EncodedStreamObject | None,
    password: str | None = None,
    feature: str | None = None,
) -> bytes:
    writer = PdfWriter()
    for content in contents:
        page = writer.add_blank_page(300, 300)
        resources = _resources()
        page[NameObject("/Resources")] = resources
        if isinstance(content, bytes):
            content = _stream(content)
        if content is not None:
            page[NameObject("/Contents")] = writer._add_object(content)
        if feature == "image":
            image = _stream(
                b"\x00",
                Type="/XObject",
                Subtype="/Image",
                Width=1,
                Height=1,
                ColorSpace="/DeviceGray",
                BitsPerComponent=8,
            )
            resources[NameObject("/XObject")] = DictionaryObject(
                {
                    NameObject("/Im"): writer._add_object(image),
                }
            )
        if feature == "form":
            form = _stream(_TEXT, Type="/XObject", Subtype="/Form")
            form[NameObject("/BBox")] = ArrayObject([NumberObject(x) for x in (0, 0, 300, 300)])
            form[NameObject("/Resources")] = _resources()
            resources[NameObject("/XObject")] = DictionaryObject(
                {
                    NameObject("/Fm"): writer._add_object(form),
                }
            )
        if feature == "page-action":
            page[NameObject("/AA")] = DictionaryObject(
                {
                    NameObject("/O"): _dictionary(S="/Launch"),
                }
            )
        if feature == "zero-width":
            page[NameObject("/MediaBox")] = ArrayObject(
                [NumberObject(value) for value in (0, 0, 0, 300)]
            )
        if feature == "annotation-action":
            annotation = _dictionary(Type="/Annot", Subtype="/Link")
            annotation[NameObject("/A")] = _dictionary(S="/URI")
            page[NameObject("/Annots")] = ArrayObject([writer._add_object(annotation)])
        if feature == "private-diagnostic":
            fonts = resources["/Font"]
            assert isinstance(fonts, DictionaryObject)
            font = fonts["/F1"]
            assert isinstance(font, DictionaryObject)
            font[NameObject("/Encoding")] = NameObject("/PRIVATE_SYNTHETIC_SENTINEL")
    if feature == "javascript":
        writer.add_open_action(JavaScript("app.alert('synthetic')"))
    if feature == "attachment":
        writer.add_attachment("synthetic.txt", b"synthetic attachment")
    if password is not None:
        writer.encrypt(password)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _reject(data: bytes, code: str, *, pages: int = 10, characters: int = 1000) -> None:
    with pytest.raises(PdfValidationError, match=f"^{code}$") as error:
        validate_pdf(data, pages, characters)
    assert error.value.code == code
    assert error.value.__context__ is None


@pytest.mark.parametrize(
    "suffix",
    [b"\nm", b"\n1 /bad l", b"\n/MissingShading sh"],
)
def test_malformed_graphics_cannot_be_accepted_for_preview(suffix: bytes) -> None:
    _reject(synthetic_pdf(_TEXT + suffix), "PDF_CORRUPT")


def test_zero_width_page_box_is_rejected() -> None:
    _reject(synthetic_pdf(_TEXT, feature="zero-width"), "PDF_CORRUPT")


def test_valid_text_counts_all_pages_and_does_not_count_image_data() -> None:
    document = synthetic_pdf(_TEXT, b"q 10 0 0 10 0 0 cm /Im Do Q", feature="image")
    assert validate_pdf(document, 2, 6) == 2


def test_flate_form_and_text_array() -> None:
    compressed = _stream(b"BT /F1 12 Tf [(Re) -20 (sume)] TJ ET").flate_encode()
    assert validate_pdf(synthetic_pdf(compressed), 1, 6) == 1
    assert validate_pdf(synthetic_pdf(b"/Fm Do", feature="form"), 1, 6) == 1


@pytest.mark.parametrize("password", ["synthetic", ""])
def test_encrypted_pdf(password: str) -> None:
    _reject(synthetic_pdf(_TEXT, password=password), "PDF_ENCRYPTED")


@pytest.mark.parametrize("content", [None, b"BT /F1 12 Tf (   ) Tj ET", b"% (fake) Tj\n0 0 m"])
def test_blank_and_whitespace_only_pdf(content: bytes | None) -> None:
    _reject(synthetic_pdf(content), "PDF_NO_TEXT")


def test_scanned_only_pdf_contains_a_real_image() -> None:
    document = synthetic_pdf(b"q 300 0 0 300 0 0 cm /Im Do Q", feature="image")
    _reject(document, "PDF_NO_TEXT")


@pytest.mark.parametrize("data", [b"", b"GIF89a", b"\xef\xbb\xbf%PDF-1.7\n", b"%PDF-garbage\n"])
def test_signature_mismatch(data: bytes) -> None:
    _reject(data, "PDF_SIGNATURE_INVALID")


def test_unsupported_pdf_version() -> None:
    document = re.sub(rb"^%PDF-\d\.\d", b"%PDF-9.9", synthetic_pdf(_TEXT))
    _reject(document, "PDF_UNSUPPORTED")


def test_corrupt_and_incomplete_structures() -> None:
    data = synthetic_pdf(_TEXT)
    broken_header = data.replace(b"4 0 obj", b"4 0 xyz", 1)
    broken_end_object = data.replace(b"endobj", b"endbad", 1)
    broken_startxref = re.sub(rb"startxref\n\d+\n", b"startxref\n0\n", data)
    bogus_trailer = data.replace(b"startxref", b"junk\nstartxref")
    wrong_count = data.replace(b"/Count 1", b"/Count 9")
    for invalid in (
        b"%PDF-1.7\n",
        data[:-3],
        data + b"ZIP",
        broken_header,
        broken_end_object,
        broken_startxref,
        bogus_trailer,
        wrong_count,
    ):
        _reject(invalid, "PDF_CORRUPT")


def test_page_limit_uses_actual_count_and_text_limit_is_document_wide() -> None:
    document = synthetic_pdf(_TEXT, _TEXT)
    _reject(document, "PDF_PAGE_LIMIT", pages=1)
    _reject(document.replace(b"/Count 2", b"/Count 1"), "PDF_PAGE_LIMIT", pages=1)
    _reject(document, "PDF_COMPLEXITY_LIMIT", characters=11)
    assert validate_pdf(document, 2, 12) == 2


def test_flate_output_budget_is_independent_of_text_budget() -> None:
    expanded = b" " * (8 * 1024 * 1024 + 1)
    stream = EncodedStreamObject()
    stream[NameObject("/Filter")] = NameObject("/FlateDecode")
    stream._data = zlib.compress(expanded)
    _reject(synthetic_pdf(stream), "PDF_COMPLEXITY_LIMIT", characters=10_000_000)


def test_content_operation_budget() -> None:
    _reject(synthetic_pdf(b"q Q\n" * 50_001 + _TEXT), "PDF_COMPLEXITY_LIMIT")


@pytest.mark.parametrize(
    "feature",
    ["javascript", "page-action", "annotation-action", "attachment"],
)
def test_blocks_actions_and_embedded_files(feature: str) -> None:
    _reject(synthetic_pdf(_TEXT, feature=feature), "PDF_UNSUPPORTED")


def test_parser_diagnostics_are_private_and_configuration_is_scoped(
    caplog: pytest.LogCaptureFixture,
) -> None:
    document = synthetic_pdf(_TEXT, feature="private-diagnostic")
    with apply_configuration(zlib_maximum_output_length=17):
        _reject(document, "PDF_UNSUPPORTED")
        assert get_configuration().zlib_maximum_output_length == 17
    assert "PRIVATE_SYNTHETIC_SENTINEL" not in caplog.text


def _xref_stream_pdf(*, short_xref: bool = False, font_index: int = 0) -> bytes:
    """Write a PDF 1.5 file with a font stored in a compressed object stream."""
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>",
        _raw_stream(_TEXT),
        _raw_stream(
            b"6 0 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"/Type /ObjStm /N 1 /First 4",
        ),
    ]
    document = b"%PDF-1.5\n"
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(document))
        document += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    startxref = len(document)
    entries = pack(">BIH", 0, 0, 65535)
    entries += b"".join(pack(">BIH", 1, offset, 0) for offset in offsets)
    entries += pack(">BIH", 2, 5, font_index) + pack(">BIH", 1, startxref, 0)
    if short_xref:
        entries = entries[:-1]
    document += b"7 0 obj\n" + _raw_stream(
        entries,
        b"/Type /XRef /Size 8 /W [1 4 2] /Root 1 0 R",
    )
    return document + f"\nendobj\nstartxref\n{startxref}\n%%EOF\n".encode()


def _raw_stream(data: bytes, attributes: bytes = b"") -> bytes:
    return (
        b"<< /Length "
        + str(len(data)).encode()
        + b" "
        + attributes
        + b" >>\nstream\n"
        + data
        + b"\nendstream"
    )


def test_xref_stream_and_compressed_object() -> None:
    assert validate_pdf(_xref_stream_pdf(), 1, 6) == 1
    _reject(_xref_stream_pdf(short_xref=True), "PDF_CORRUPT")
    _reject(_xref_stream_pdf(font_index=1), "PDF_CORRUPT")


def test_incremental_revision() -> None:
    original = synthetic_pdf(_TEXT)
    with BytesIO(original) as source, BytesIO() as output:
        writer = PdfWriter(source, incremental=True)
        writer.add_metadata({"/Subject": "Synthetic second revision"})
        writer.write(output)
        updated = output.getvalue()
    assert updated.startswith(original)
    assert validate_pdf(updated, 1, 6) == 1


def test_truncated_flate_stream_has_no_recovery() -> None:
    stream = EncodedStreamObject()
    stream[NameObject("/Filter")] = NameObject("/FlateDecode")
    stream._data = zlib.compress(_TEXT)[:-2]
    _reject(synthetic_pdf(stream), "PDF_CORRUPT")


def test_unsupported_external_decoder() -> None:
    stream = EncodedStreamObject()
    stream[NameObject("/Filter")] = NameObject("/JBIG2Decode")
    stream._data = b"synthetic unsupported stream"
    _reject(synthetic_pdf(stream), "PDF_UNSUPPORTED")


def test_font_mapping_is_used_without_returning_text() -> None:
    writer = PdfWriter()
    page = writer.add_blank_page(300, 300)
    page[NameObject("/Contents")] = writer._add_object(
        _stream(b"BT /F1 12 Tf <01> Tj ET"),
    )
    resources = _resources()
    fonts = resources["/Font"]
    assert isinstance(fonts, DictionaryObject)
    font = fonts["/F1"]
    assert isinstance(font, DictionaryObject)
    font[NameObject("/ToUnicode")] = writer._add_object(
        _stream(b"1 beginbfchar\n<01> <1EBF>\nendbfchar"),
    )
    page[NameObject("/Resources")] = resources
    output = BytesIO()
    writer.write(output)
    assert validate_pdf(output.getvalue(), 1, 1) == 1


def test_resolves_an_indirect_filter_without_losing_object_position() -> None:
    writer = PdfWriter()
    page = writer.add_blank_page(300, 300)
    page[NameObject("/Resources")] = _resources()
    stream = _stream(_TEXT).flate_encode()
    stream[NameObject("/Filter")] = writer._add_object(NameObject("/FlateDecode"))
    page[NameObject("/Contents")] = writer._add_object(stream)
    output = BytesIO()
    writer.write(output)
    assert validate_pdf(output.getvalue(), 1, 6) == 1
