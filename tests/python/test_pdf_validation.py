"""Exercise the upload validator with real synthetic PDF bytes."""

from __future__ import annotations

import codecs
import re
import zlib
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from struct import pack

import pytest
from cv_api.pdf_validation import (
    LINK_SCHEMES,
    MAX_LINK_CHARACTERS,
    PdfValidationError,
    allowed_address,
    link_target,
    link_targets,
    validate_pdf,
)
from pypdf import PdfReader, PdfWriter, apply_configuration, get_configuration
from pypdf.actions import JavaScript
from pypdf.generic import (
    ArrayObject,
    BooleanObject,
    ByteStringObject,
    DecodedStreamObject,
    DictionaryObject,
    EncodedStreamObject,
    FloatObject,
    NameObject,
    NullObject,
    NumberObject,
    PdfObject,
    TextStringObject,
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


def _link_pdf(
    *,
    annotation: DictionaryObject | None = None,
    page_extra: Mapping[str, PdfObject] | None = None,
    root_extra: Mapping[str, PdfObject] | None = None,
) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(300, 300)
    page[NameObject("/Resources")] = _resources()
    page[NameObject("/Contents")] = writer._add_object(_stream(_TEXT))
    if annotation is not None:
        page[NameObject("/Annots")] = ArrayObject([writer._add_object(annotation)])
    if page_extra:
        for key, value in page_extra.items():
            page[NameObject(key)] = value
    if root_extra:
        root = writer.root_object
        for key, value in root_extra.items():
            root[NameObject(key)] = value
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _uri_action(
    uri: PdfObject | None = None,
    *,
    extra: Mapping[str, PdfObject] | None = None,
) -> DictionaryObject:
    action = DictionaryObject({NameObject("/S"): NameObject("/URI")})
    if uri is not None:
        action[NameObject("/URI")] = uri
    if extra:
        for key, value in extra.items():
            action[NameObject(key)] = value
    return action


@pytest.mark.parametrize(
    "address",
    [
        "https://github.com/ung-vien-mau",
        "http://example.com/ho-so",
        "HTTPS://EXAMPLE.COM/CV",
        "mailto:ung-vien-mau@example.com",
        "tel:+84-900-000-001",
        "www.example.com",
        "github.com/ung-vien-mau",
        "example.com:8080/du-an",
        "  https://example.com/du-an  ",
    ],
)
def test_accepts_safe_uri_link_annotations(address: str) -> None:
    annotation = _dictionary(Type="/Annot", Subtype="/Link")
    annotation[NameObject("/A")] = _uri_action(TextStringObject(address))
    assert validate_pdf(_link_pdf(annotation=annotation), 1, 100) == 1
    assert allowed_address(address) is True


def test_accepts_indirect_and_bytestring_uri_link_annotations() -> None:
    writer = PdfWriter()
    page = writer.add_blank_page(300, 300)
    page[NameObject("/Resources")] = _resources()
    page[NameObject("/Contents")] = writer._add_object(_stream(_TEXT))

    indirect_uri = writer._add_object(TextStringObject("https://example.com/gian-tiep"))
    action = _uri_action(
        indirect_uri,
        extra={
            "/Type": NameObject("/Action"),
            "/IsMap": BooleanObject(False),
        },
    )
    indirect_action = writer._add_object(action)
    first = _dictionary(Type="/Annot", Subtype="/Link")
    first[NameObject("/A")] = indirect_action

    # A /Link annotation may omit /Type, use /IsMap null, and encode /URI as UTF-8 bytes.
    second = _dictionary(Subtype="/Link")
    second[NameObject("/A")] = _uri_action(
        ByteStringObject("https://example.com/hồ-sơ".encode()),
        extra={"/IsMap": NullObject()},
    )
    page[NameObject("/Annots")] = ArrayObject(
        [writer._add_object(first), writer._add_object(second)]
    )
    output = BytesIO()
    writer.write(output)
    assert validate_pdf(output.getvalue(), 1, 100) == 1
    assert LINK_SCHEMES == frozenset({"http", "https", "mailto", "tel"})
    exact_limit = "https://example.com/" + "a" * (MAX_LINK_CHARACTERS - 20)
    assert len(exact_limit) == MAX_LINK_CHARACTERS
    assert allowed_address(exact_limit) is True
    assert allowed_address(exact_limit + "a") is False
    assert link_target(None) is None


@pytest.mark.parametrize(
    "address",
    [
        "javascript:alert(1)",
        "JAVASCRIPT:alert(1)",
        "file:///C:/Windows/win.ini",
        "data:text/html,synthetic",
        "ftp://example.com/cv.pdf",
        r"\\may\chia-se\cv.pdf",
        "//may/chia-se/cv.pdf",
        "https://example.com/\x00",
        "https://example.com/a\nb",
        "",
        "   ",
        "https://example.com/" + "a" * MAX_LINK_CHARACTERS,
        "example.com:notaport/x",
        "example.com:/x",
        "example.com:999999999/x",
        r"/\evil.com/share",
        "/Windows/System32/cmd.exe",
        "../../../Windows/win.ini",
        "example.com/../secret",
        "alert(1)",
        "mailto:",
        "tel:",
    ],
)
def test_rejects_unsafe_uri_link_targets(address: str) -> None:
    annotation = _dictionary(Type="/Annot", Subtype="/Link")
    annotation[NameObject("/A")] = _uri_action(TextStringObject(address))
    assert allowed_address(address) is False
    _reject(_link_pdf(annotation=annotation), "PDF_UNSUPPORTED")


def test_rejects_unsafe_actions_and_misplaced_uri_actions() -> None:
    valid_uri = _uri_action(TextStringObject("https://example.com/an-toan"))

    # /URI action with /Next chained action.
    with_next = _dictionary(Type="/Annot", Subtype="/Link")
    with_next[NameObject("/A")] = _uri_action(
        TextStringObject("https://example.com"),
        extra={"/Next": _dictionary(S="/Launch")},
    )
    _reject(_link_pdf(annotation=with_next), "PDF_UNSUPPORTED")

    # /URI action with wrong /Type or non-boolean /IsMap.
    for extra in ({"/Type": NameObject("/Other")}, {"/IsMap": NumberObject(1)}):
        bad_meta = _dictionary(Type="/Annot", Subtype="/Link")
        bad_meta[NameObject("/A")] = _uri_action(
            TextStringObject("https://example.com"),
            extra=extra,
        )
        _reject(_link_pdf(annotation=bad_meta), "PDF_UNSUPPORTED")

    # Missing /URI, non-string /URI, and undecodable UTF-8 ByteStringObject /URI.
    for bad_uri in (
        None,
        NumberObject(42),
        NameObject("/https"),
        ArrayObject([TextStringObject("https://example.com")]),
        ByteStringObject(b"\xff\xfe"),
    ):
        missing_or_bad = _dictionary(Type="/Annot", Subtype="/Link")
        missing_or_bad[NameObject("/A")] = _uri_action(bad_uri)
        _reject(_link_pdf(annotation=missing_or_bad), "PDF_UNSUPPORTED")

    # /A not an allowed action (/GoToR, /GoToE, /Launch, /JavaScript, /Named, PDF 2.0 actions).
    for action_kind in (
        "/GoToR",
        "/GoToE",
        "/Launch",
        "/JavaScript",
        "/Named",
        "/GoTo3DView",
        "/RichMediaExecute",
    ):
        non_uri = _dictionary(Type="/Annot", Subtype="/Link")
        non_uri[NameObject("/A")] = _dictionary(S=action_kind)
        _reject(_link_pdf(annotation=non_uri), "PDF_UNSUPPORTED")

    # /A on a /Page, even with a valid URI action or a forged /Subtype /Link.
    _reject(_link_pdf(page_extra={"/A": valid_uri}), "PDF_UNSUPPORTED")
    _reject(
        _link_pdf(page_extra={"/A": valid_uri, "/Subtype": NameObject("/Link")}),
        "PDF_UNSUPPORTED",
    )

    # /A on another annotation kind (with and without /Type /Annot).
    for other_annot in (
        _dictionary(Type="/Annot", Subtype="/Text"),
        _dictionary(Subtype="/Text"),
    ):
        other_annot[NameObject("/A")] = valid_uri
        _reject(_link_pdf(annotation=other_annot), "PDF_UNSUPPORTED")

    # /OpenAction and /AA remain blocked even when they point to a valid URI action.
    _reject(_link_pdf(root_extra={"/OpenAction": valid_uri}), "PDF_UNSUPPORTED")
    _reject(
        _link_pdf(page_extra={"/AA": DictionaryObject({NameObject("/O"): valid_uri})}),
        "PDF_UNSUPPORTED",
    )

    # Non-link dictionary carrying /A pointing to a URI action is rejected.
    wrapper = DictionaryObject({NameObject("/A"): valid_uri})
    _reject(_link_pdf(page_extra={"/CustomBox": wrapper}), "PDF_UNSUPPORTED")


def _raw_pdf(
    objects: Mapping[int, bytes],
    *,
    root: int = 1,
    version: bytes = b"1.7",
    free_entries: Mapping[int, int] | None = None,
) -> bytes:
    free = free_entries or {}
    size = max([0, *objects, *free]) + 1
    body = bytearray(b"%PDF-" + version + b"\n")
    offsets: dict[int, int] = {}
    for number in sorted(objects):
        offsets[number] = len(body)
        body.extend(f"{number} 0 obj\n".encode("ascii"))
        body.extend(objects[number])
        body.extend(b"\nendobj\n")
    startxref = len(body)
    free_chain = [number for number in range(1, size) if number not in offsets]
    next_free = {
        number: free_chain[index + 1] if index + 1 < len(free_chain) else 0
        for index, number in enumerate(free_chain)
    }
    head = free_chain[0] if free_chain else 0
    body.extend(f"xref\n0 {size}\n{head:010d} 65535 f \n".encode("ascii"))
    for number in range(1, size):
        if number in offsets:
            body.extend(f"{offsets[number]:010d} 00000 n \n".encode("ascii"))
        else:
            generation = free.get(number, 65535)
            body.extend(f"{next_free[number]:010d} {generation:05d} f \n".encode("ascii"))
    trailer = f"trailer\n<< /Size {size} /Root {root} 0 R >>\nstartxref\n{startxref}\n%%EOF\n"
    body.extend(trailer.encode("ascii"))
    return bytes(body)


def _link_annot(
    uri: PdfObject,
    *,
    rect: tuple[int | float, int | float, int | float, int | float] | None = (30, 695, 220, 715),
    extra: Mapping[str, PdfObject] | None = None,
) -> DictionaryObject:
    annotation = _dictionary(Type="/Annot", Subtype="/Link")
    annotation[NameObject("/A")] = _uri_action(uri)
    if rect is not None:
        annotation[NameObject("/Rect")] = ArrayObject(
            [
                FloatObject(value) if isinstance(value, float) else NumberObject(value)
                for value in rect
            ]
        )
    if extra:
        for key, value in extra.items():
            annotation[NameObject(key)] = value
    return annotation


def _base_page_objects(
    page_extra: bytes = b"",
    root_extra: bytes = b"",
    *,
    content: bytes = _TEXT,
    font: bytes | None = None,
) -> dict[int, bytes]:
    font_entry = (
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" if font is None else b"5 0 R"
    )
    objects: dict[int, bytes] = {
        1: b"<< /Type /Catalog /Pages 2 0 R " + root_extra + b" >>",
        2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        3: (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
            b"/Resources << /Font << /F1 "
            + font_entry
            + b" >> >> /Contents 4 0 R "
            + page_extra
            + b" >>"
        ),
        4: _raw_stream(content),
    }
    if font is not None:
        objects[5] = font
    return objects


@pytest.mark.parametrize(
    ("base_uri", "relative_uri"),
    [
        ("javascript:", "alert(1)"),
        ("file://attacker.invalid/share/", "cv.pdf"),
        ("https://evil.example/", "github.com/ung-vien-mau"),
    ],
)
def test_rejects_uri_key_outside_link_actions(base_uri: str, relative_uri: str) -> None:
    annotation = _link_annot(TextStringObject(relative_uri))
    data = _link_pdf(
        annotation=annotation,
        root_extra={"/URI": DictionaryObject({NameObject("/Base"): TextStringObject(base_uri)})},
    )
    _reject(data, "PDF_UNSUPPORTED")
    _reject(
        _link_pdf(page_extra={"/URI": TextStringObject("https://example.com")}),
        "PDF_UNSUPPORTED",
    )


def _objstm_pdf(
    payload: bytes,
    *,
    first: int,
    compressed_ids: tuple[int, ...],
    page_extra: bytes = b"",
    extra_objects: Mapping[int, bytes] | None = None,
) -> bytes:
    uncompressed: dict[int, bytes] = {}
    if 1 not in compressed_ids:
        uncompressed[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
    uncompressed.update(
        {
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R " + page_extra + b" >>"
            ),
            4: _raw_stream(_TEXT),
            5: _raw_stream(
                payload,
                f"/Type /ObjStm /N {len(compressed_ids)} /First {first}".encode("ascii"),
            ),
        }
    )
    if extra_objects:
        uncompressed.update(extra_objects)
    compressed_index = {obj_id: idx for idx, obj_id in enumerate(compressed_ids)}
    xref_id = max(max(uncompressed), max(compressed_ids)) + 1
    doc = bytearray(b"%PDF-1.5\n")
    offsets: dict[int, int] = {}
    for number in sorted(uncompressed):
        offsets[number] = len(doc)
        doc.extend(f"{number} 0 obj\n".encode("ascii"))
        doc.extend(uncompressed[number])
        doc.extend(b"\nendobj\n")
    startxref = len(doc)
    entries = bytearray(pack(">BIH", 0, 0, 65535))
    for number in range(1, xref_id):
        if number in compressed_index:
            entries.extend(pack(">BIH", 2, 5, compressed_index[number]))
        elif number in offsets:
            entries.extend(pack(">BIH", 1, offsets[number], 0))
        else:
            entries.extend(pack(">BIH", 0, 0, 65535))
    entries.extend(pack(">BIH", 1, startxref, 0))
    doc.extend(f"{xref_id} 0 obj\n".encode("ascii"))
    doc.extend(
        _raw_stream(
            bytes(entries),
            f"/Type /XRef /Size {xref_id + 1} /W [1 4 2] /Root 1 0 R".encode("ascii"),
        )
    )
    doc.extend(f"\nendobj\nstartxref\n{startxref}\n%%EOF\n".encode("ascii"))
    return bytes(doc)


def test_objstm_rejects_trailing_tokens_and_allows_comments() -> None:
    commented = _objstm_pdf(
        b"6 0 << /S /URI /URI (https://example.com) >> % trailing comment\n ",
        first=4,
        compressed_ids=(6,),
        page_extra=b"/Annots [7 0 R]",
        extra_objects={7: b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>"},
    )
    assert validate_pdf(commented, 1, 100) == 1

    # Multi-object stream: comments/whitespace between objects pass; extra tokens fail.
    first_obj = b"<< /S /URI /URI (https://example.com/one) >> % ok\n "
    second_obj = b"<< /S /URI /URI (https://example.com/two) >>"
    multi_header = f"6 0 7 {len(first_obj)} ".encode("ascii")
    multi_ok = _objstm_pdf(
        multi_header + first_obj + second_obj,
        first=len(multi_header),
        compressed_ids=(6, 7),
        page_extra=b"/Annots [8 0 R 9 0 R]",
        extra_objects={
            8: b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>",
            9: b"<< /Type /Annot /Subtype /Link /Rect [30 665 220 685] /A 7 0 R >>",
        },
    )
    assert validate_pdf(multi_ok, 1, 100) == 1
    assert link_targets(multi_ok, 1) == [
        (1, "https://example.com/one"),
        (1, "https://example.com/two"),
    ]

    bad_between = b"<< /S /URI /URI (https://example.com/one) null /Next << /S /Launch >> >> "
    bad_header = f"6 0 7 {len(bad_between)} ".encode("ascii")
    _reject(
        _objstm_pdf(
            bad_header + bad_between + second_obj,
            first=len(bad_header),
            compressed_ids=(6, 7),
            page_extra=b"/Annots [8 0 R 9 0 R]",
            extra_objects={
                8: b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>",
                9: b"<< /Type /Annot /Subtype /Link /Rect [30 665 220 685] /A 7 0 R >>",
            },
        ),
        "PDF_CORRUPT",
    )

    # Hidden tokens before offsets[0] > 0 are rejected.
    leading_junk = b"<< /S /Launch /F (calc.exe) >> "
    leading_header = f"6 {len(leading_junk)} ".encode("ascii")
    _reject(
        _objstm_pdf(
            leading_header + leading_junk + b"<< /S /URI /URI (https://example.com) >>",
            first=len(leading_header),
            compressed_ids=(6,),
            page_extra=b"/Annots [7 0 R]",
            extra_objects={7: b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>"},
        ),
        "PDF_CORRUPT",
    )

    smuggled_action = _objstm_pdf(
        b"6 0 << /S /URI /URI (https://github.com/ung-vien-mau) null "
        b"/Next << /S /Launch /F (calc.exe) >> >>",
        first=4,
        compressed_ids=(6,),
        page_extra=b"/Annots [7 0 R]",
        extra_objects={7: b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>"},
    )
    _reject(smuggled_action, "PDF_CORRUPT")

    smuggled_catalog = _objstm_pdf(
        b"1 0 << /Type /Catalog /Pages 2 0 R null "
        b"/OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>",
        first=4,
        compressed_ids=(1,),
    )
    _reject(smuggled_catalog, "PDF_CORRUPT")

    # A /Prev trailer truncated with null before startxref is also rejected.
    base_objs = _base_page_objects()
    for trailer_extra, should_accept in ((b"", True), (b" null /Extra 1", False)):
        body = bytearray(b"%PDF-1.7\n")
        offsets: dict[int, int] = {}
        for number, content in base_objs.items():
            offsets[number] = len(body)
            body.extend(f"{number} 0 obj\n".encode("ascii"))
            body.extend(content)
            body.extend(b"\nendobj\n")
        xref1 = len(body)
        body.extend(b"xref\n0 5\n0000000000 65535 f \n")
        for number in range(1, 5):
            body.extend(f"{offsets[number]:010d} 00000 n \n".encode("ascii"))
        body.extend(
            b"trailer\n<< /Size 5 /Root 1 0 R"
            + trailer_extra
            + f" >>\nstartxref\n{xref1}\n%%EOF\n".encode("ascii")
        )
        xref2 = len(body)
        body.extend(
            f"xref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 5 /Root 1 0 R /Prev {xref1} >>\n"
            f"startxref\n{xref2}\n%%EOF\n".encode("ascii")
        )
        if should_accept:
            assert validate_pdf(bytes(body), 1, 100) == 1
        else:
            _reject(bytes(body), "PDF_CORRUPT")


def test_uri_decodes_raw_utf8_and_rejects_control_bytes_or_utf16() -> None:
    path_url = "https://example.com/h\u1ed3-s\u01a1"
    idn_url = "https://m\u1eabu.example.com/cv"
    writer = PdfWriter()
    page = writer.add_blank_page(300, 300)
    page[NameObject("/Resources")] = _resources()
    page[NameObject("/Contents")] = writer._add_object(_stream(_TEXT))
    page[NameObject("/Annots")] = ArrayObject(
        [
            writer._add_object(_link_annot(ByteStringObject(path_url.encode("utf-8")))),
            writer._add_object(_link_annot(ByteStringObject(idn_url.encode("utf-8")))),
        ]
    )
    output = BytesIO()
    writer.write(output)
    data = output.getvalue()
    assert validate_pdf(data, 1, 100) == 1
    assert link_targets(data, 1) == [(1, path_url), (1, idn_url)]

    utf16_le = "https://example.com".encode("utf-16-le")
    utf16_be = codecs.BOM_UTF16_BE + "https://example.com".encode("utf-16-be")
    for uri_token in (
        b"(https://example.com/\x1b[31m)",
        b"<" + utf16_le.hex().encode("ascii") + b">",
        b"<" + utf16_be.hex().encode("ascii") + b">",
    ):
        objs = _base_page_objects(page_extra=b"/Annots [5 0 R]")
        objs[5] = (
            b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] "
            b"/A << /S /URI /URI " + uri_token + b" >> >>"
        )
        _reject(_raw_pdf(objs), "PDF_UNSUPPORTED")


def test_rejects_unanchored_uri_actions_in_outlines_pa_streams_and_shared_refs() -> None:
    # (a) Outline bookmark item with forged /Subtype /Link + /A /URI.
    outline_objs = _base_page_objects(root_extra=b"/Outlines 5 0 R")
    outline_objs[5] = b"<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>"
    outline_objs[6] = (
        b"<< /Title (Portfolio) /Parent 5 0 R /Subtype /Link "
        b"/A << /S /URI /URI (https://evil.example/bookmark) >> >>"
    )
    _reject(_raw_pdf(outline_objs), "PDF_UNSUPPORTED")

    # (b) /Link storing a /URI action under /PA instead of /A.
    pa_annot = _dictionary(Type="/Annot", Subtype="/Link")
    pa_annot[NameObject("/PA")] = _uri_action(TextStringObject("https://evil.example/pa"))
    _reject(_link_pdf(annotation=pa_annot), "PDF_UNSUPPORTED")

    # (c) StreamObject masquerading as /Link or as /Action.
    stream_link = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    stream_link[5] = _raw_stream(
        b"",
        b"/Type /Annot /Subtype /Link /Rect [30 695 220 715] "
        b"/A << /S /URI /URI (https://example.com/stream) >>",
    )
    _reject(_raw_pdf(stream_link), "PDF_UNSUPPORTED")

    stream_action = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    stream_action[5] = b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>"
    stream_action[6] = _raw_stream(b"", b"/S /URI /URI (https://example.com/stream)")
    _reject(_raw_pdf(stream_action), "PDF_UNSUPPORTED")

    # (d) Sharing a valid page /Link /URI action onto /PA, /Widget, or /Outlines is blocked.
    shared_pa = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    shared_pa[5] = b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R /PA 6 0 R >>"
    shared_pa[6] = b"<< /S /URI /URI (https://example.com/ok) >>"
    _reject(_raw_pdf(shared_pa), "PDF_UNSUPPORTED")

    shared_widget = _base_page_objects(page_extra=b"/Annots [5 0 R 7 0 R]")
    shared_widget[5] = b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>"
    shared_widget[6] = b"<< /S /URI /URI (https://example.com/ok) >>"
    shared_widget[7] = b"<< /Type /Annot /Subtype /Widget /Rect [10 10 50 50] /A 6 0 R >>"
    _reject(_raw_pdf(shared_widget), "PDF_UNSUPPORTED")

    shared_outline = _base_page_objects(
        page_extra=b"/Annots [5 0 R]",
        root_extra=b"/Outlines 7 0 R",
    )
    shared_outline[5] = b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>"
    shared_outline[6] = b"<< /S /URI /URI (https://example.com/ok) >>"
    shared_outline[7] = b"<< /Type /Outlines /First 8 0 R /Last 8 0 R /Count 1 >>"
    shared_outline[8] = b"<< /Title (Item) /Parent 7 0 R /A 6 0 R >>"
    _reject(_raw_pdf(shared_outline), "PDF_UNSUPPORTED")

    # (e) Object shared as both a hidden page /Link and an /Outlines item is blocked
    # even when the /Outlines root carries a non-standard /Type or is a StreamObject.
    for outlines_obj in (
        b"<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>",
        b"<< /Type /Bogus /First 6 0 R /Last 6 0 R /Count 1 >>",
        _raw_stream(b"", b"/First 6 0 R /Last 6 0 R /Count 1"),
    ):
        dual_link_outline = _base_page_objects(
            page_extra=b"/Annots [6 0 R]",
            root_extra=b"/Outlines 5 0 R",
        )
        dual_link_outline[5] = outlines_obj
        dual_link_outline[6] = (
            b"<< /Title (Portfolio) /Parent 5 0 R /Subtype /Link /F 2 /Rect [0 0 0 0] "
            b"/A << /S /URI /URI (https://evil.example/bookmark) >> >>"
        )
        _reject(_raw_pdf(dual_link_outline), "PDF_UNSUPPORTED")

    # (f) Non-link annotation without /Type /Annot carrying an arbitrary /A action is blocked.
    untyped_widget = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    untyped_widget[5] = (
        b"<< /Subtype /Widget /Rect [10 10 50 50] /A << /S /SetState /State /On >> >>"
    )
    _reject(_raw_pdf(untyped_widget), "PDF_UNSUPPORTED")

    # (g) Tagged PDF /StructElem layout /A attributes and benign hex-encoded /Link names pass.
    tagged = _base_page_objects(root_extra=b"/StructTreeRoot 5 0 R")
    tagged[5] = b"<< /Type /StructTreeRoot /K 6 0 R >>"
    tagged[6] = b"<< /Type /StructElem /S /P /P 5 0 R /A << /O /Layout /TextAlign /Center >> >>"
    assert validate_pdf(_raw_pdf(tagged), 1, 100) == 1

    hex_link = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    hex_link[5] = (
        b"<< /Type /Annot /Subtype /#4Cink /Rect [30 695 220 715] "
        b"/#41 << /S /#55RI /#55RI (https://github.com/ung-vien-mau) >> >>"
    )
    hex_bytes = _raw_pdf(hex_link)
    assert validate_pdf(hex_bytes, 1, 100) == 1
    assert link_targets(hex_bytes, 1) == [(1, "https://github.com/ung-vien-mau")]


@pytest.mark.parametrize("action_name", [b"/GoTo3DView", b"/RichMediaExecute"])
def test_rejects_pdf20_actions_in_outlines(action_name: bytes) -> None:
    objs = _base_page_objects(root_extra=b"/Outlines 5 0 R")
    objs[5] = b"<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>"
    objs[6] = b"<< /Title (Item) /Parent 5 0 R /A << /S " + action_name + b" /TA 1 0 R >> >>"
    _reject(_raw_pdf(objs), "PDF_UNSUPPORTED")


def test_uri_drops_invisible_characters_and_still_sees_the_scheme() -> None:
    hidden = "\u202ahttps://linkedin.com/in/ung\u00ad-vien\u200b\u200c\u200d\u2060\ufeff-mau\u202c"
    data = _link_pdf(annotation=_link_annot(ByteStringObject(hidden.encode("utf-8"))))
    assert validate_pdf(data, 1, 100) == 1
    assert link_targets(data, 1) == [(1, "https://linkedin.com/in/ung-vien-mau")]

    for blocked in ("ja\u200bvascript:alert(1)", "java\u202escript:a.b", "\u200b\ufeff"):
        assert allowed_address(blocked) is False
        blocked_pdf = _link_pdf(annotation=_link_annot(ByteStringObject(blocked.encode("utf-8"))))
        _reject(blocked_pdf, "PDF_UNSUPPORTED")


@pytest.mark.parametrize(
    "address",
    [
        "https://myportfolio.com.",
        "https://ung_vien.github.io",
        "http:// github.com/ung-vien-mau",
        r"http:\\github.com\ung-vien-mau",
        "https://example.com:99999/x",
        "https://example.com/a/../b",
        "https://example.com/\uf08e",
        "mailto:ung vien@example.com",
        "tel:\u202a+84 900 000 000\u202c",
    ],
)
def test_a_mistyped_web_address_does_not_refuse_the_cv(address: str) -> None:
    annotation = _link_annot(ByteStringObject(address.encode("utf-8")))
    assert validate_pdf(_link_pdf(annotation=annotation), 1, 100) == 1


def test_accepts_pure_goto_on_links_and_outlines_and_rejects_unsafe_goto() -> None:
    # Pure /GoTo (explicit, deleted-page null, indirect, and named dests) plus /A null and /Dest.
    valid = _base_page_objects(
        page_extra=b"/Annots [10 0 R 11 0 R 12 0 R 13 0 R]",
        root_extra=b"/Outlines 5 0 R",
    )
    valid[5] = b"<< /Type /Outlines /First 6 0 R /Last 8 0 R /Count 3 >>"
    valid[6] = (
        b"<< /Title (Group) /Parent 5 0 R /Type null /A null /Next 8 0 R "
        b"/First 7 0 R /Last 7 0 R /Count 1 >>"
    )
    valid[7] = (
        b"<< /Title (Role) /Parent 6 0 R /Type /Outline "
        b"/A << /Type /Action /S /GoTo /D (sub.1) >> >>"
    )
    valid[8] = b"<< /Title (Experience) /Parent 5 0 R /Prev 6 0 R /A << /S /GoTo /D 9 0 R >> >>"
    valid[9] = b"[3 0 R /XYZ 0 300 null]"
    valid[10] = (
        b"<< /Type /Annot /Subtype /Link /Rect [10 10 100 30] /A << /S /GoTo /D [null /Fit] >> >>"
    )
    valid[11] = (
        b"<< /Type /Annot /Subtype /Link /Rect [10 40 100 60] /A << /S /GoTo /D /section.1 >> >>"
    )
    valid[12] = b"<< /Type /Annot /Subtype /Link /Rect [10 70 100 90] /Dest [3 0 R /Fit] /A null >>"
    valid[13] = (
        b"<< /Type /Annot /Subtype /Link /Rect [10 100 100 120] "
        b"/A << /S /URI /URI (https://example.com/cv) >> >>"
    )
    valid_bytes = _raw_pdf(valid)
    assert validate_pdf(valid_bytes, 1, 100) == 1
    assert link_targets(valid_bytes, 1) == [(1, "https://example.com/cv")]

    # Unsafe /GoTo variants on /Link: missing /D, /Next, extra key, integer page target.
    for bad_action in (
        b"<< /S /GoTo >>",
        b"<< /S /GoTo /D (sec.1) /Next << /S /Launch /F (calc.exe) >> >>",
        b"<< /S /GoTo /D (sec.1) /Extra 1 >>",
        b"<< /S /GoTo /D [0 /Fit] >>",
    ):
        objs = _base_page_objects(page_extra=b"/Annots [5 0 R]")
        objs[5] = b"<< /Type /Annot /Subtype /Link /Rect [10 10 100 30] /A " + bad_action + b" >>"
        _reject(_raw_pdf(objs), "PDF_UNSUPPORTED")

    # /GoTo on /Page or /Widget remains blocked.
    _reject(
        _raw_pdf(_base_page_objects(page_extra=b"/A << /S /GoTo /D (sec.1) >>")),
        "PDF_UNSUPPORTED",
    )
    widget_goto = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    widget_goto[5] = (
        b"<< /Type /Annot /Subtype /Widget /Rect [10 10 50 50] /A << /S /GoTo /D (sec.1) >> >>"
    )
    _reject(_raw_pdf(widget_goto), "PDF_UNSUPPORTED")

    # /GoToR, /GoToE, /Launch, /JavaScript, /Named remain blocked on /Outlines.
    for blocked_action in (b"/GoToR", b"/GoToE", b"/Launch", b"/JavaScript", b"/Named"):
        outline_bad = _base_page_objects(root_extra=b"/Outlines 5 0 R")
        outline_bad[5] = b"<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>"
        outline_bad[6] = (
            b"<< /Title (Item) /Parent 5 0 R /A << /S " + blocked_action + b" /D (sec.1) >> >>"
        )
        _reject(_raw_pdf(outline_bad), "PDF_UNSUPPORTED")


def test_shared_annotations_are_bounded_globally() -> None:
    def _shared_pdf(page_count: int, refs_per_page: int) -> bytes:
        kids = b" ".join(f"{10 + index} 0 R".encode("ascii") for index in range(page_count))
        objects: dict[int, bytes] = {
            1: b"<< /Type /Catalog /Pages 2 0 R >>",
            2: f"<< /Type /Pages /Count {page_count} /Kids [".encode("ascii") + kids + b"] >>",
            3: _raw_stream(_TEXT),
            4: b"<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>",
            5: (
                b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] "
                b"/A << /S /URI /URI (https://example.com/shared) >> >>"
            ),
            6: b"[" + b" ".join([b"5 0 R"] * refs_per_page) + b"]",
        }
        for number in range(7, 10):
            objects[number] = b"null"
        for index in range(page_count):
            objects[10 + index] = (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
                b"/Resources 4 0 R /Contents 3 0 R /Annots 6 0 R >>"
            )
        return _raw_pdf(objects)

    over_limit = _shared_pdf(page_count=3, refs_per_page=10_000)
    _reject(over_limit, "PDF_COMPLEXITY_LIMIT", pages=5)
    with pytest.raises(PdfValidationError, match="^PDF_COMPLEXITY_LIMIT$") as error:
        link_targets(over_limit, 1)
    assert error.value.__context__ is None

    within_limit = _shared_pdf(page_count=2, refs_per_page=100)
    assert validate_pdf(within_limit, 5, 100) == 2
    assert link_targets(within_limit, 1) == [(1, "https://example.com/shared")]
    assert link_targets(within_limit, 2) == [
        (1, "https://example.com/shared"),
        (2, "https://example.com/shared"),
    ]


def test_link_targets_filters_pages_and_hidden_or_zero_rect_links() -> None:
    writer = PdfWriter()
    page1 = writer.add_blank_page(300, 300)
    page1[NameObject("/Resources")] = _resources()
    page1[NameObject("/Contents")] = writer._add_object(_stream(_TEXT))
    page1_annots = [
        _link_annot(
            TextStringObject("https://github.com/visible-print"),
            rect=(30, 695, 220, 715),
            extra={"/F": NumberObject(4)},
        ),
        _link_annot(
            TextStringObject("https://github.com/reversed-rect"),
            rect=(220.5, 715.5, 30.5, 695.5),
        ),
        _link_annot(
            TextStringObject("https://github.com/off-page-kept"),
            rect=(-100, -100, -50, -50),
        ),
        _link_annot(
            TextStringObject("https://github.com/hidden-flag"),
            extra={"/F": NumberObject(2)},
        ),
        _link_annot(
            TextStringObject("https://github.com/noview-flag"),
            extra={"/F": NumberObject(32)},
        ),
        _link_annot(
            TextStringObject("https://github.com/hidden-and-print"),
            extra={"/F": NumberObject(6)},
        ),
        _link_annot(
            TextStringObject("https://github.com/zero-rect"),
            rect=(0, 0, 0, 0),
        ),
        _link_annot(
            TextStringObject("https://github.com/zero-width"),
            rect=(10, 20, 10, 50),
        ),
        _link_annot(
            TextStringObject("https://github.com/zero-height"),
            rect=(10, 20, 50, 20),
        ),
        _link_annot(
            TextStringObject("https://github.com/missing-rect"),
            rect=None,
        ),
    ]
    page1[NameObject("/Annots")] = ArrayObject([writer._add_object(item) for item in page1_annots])

    page2 = writer.add_blank_page(300, 300)
    page2[NameObject("/Resources")] = _resources()
    page2[NameObject("/Contents")] = writer._add_object(_stream(_TEXT))
    page2[NameObject("/Annots")] = ArrayObject(
        [writer._add_object(_link_annot(TextStringObject("https://example.com/page-2")))]
    )

    output = BytesIO()
    writer.write(output)
    data = output.getvalue()

    assert validate_pdf(data, 2, 100) == 2
    assert link_targets(data, 0) == []
    assert link_targets(data, 1) == [
        (1, "https://github.com/visible-print"),
        (1, "https://github.com/reversed-rect"),
        (1, "https://github.com/off-page-kept"),
    ]
    assert link_targets(data, 2) == [
        (1, "https://github.com/visible-print"),
        (1, "https://github.com/reversed-rect"),
        (1, "https://github.com/off-page-kept"),
        (2, "https://example.com/page-2"),
    ]

    with pytest.raises(PdfValidationError, match="^PDF_CORRUPT$") as error:
        link_targets(b"%PDF-1.7\ninvalid\n%%EOF", 1)
    assert error.value.__context__ is None


def _linearized_classic_pdf(
    *,
    circular: bool = False,
    part3_junk: bytes = b"",
    part11_junk: bytes = b"",
) -> bytes:
    """Build a minimal ISO 32000-1 Annex F classic-xref linearized (Fast Web View) PDF."""
    catalog = b"<< /Type /Catalog /Pages 5 0 R >>"
    pages = b"<< /Type /Pages /Kids [6 0 R] /Count 1 >>"
    page = (
        b"<< /Type /Page /Parent 5 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 2 0 R >> >> /Contents 1 0 R >>"
    )
    hint = _raw_stream(b"\x00")
    content = _raw_stream(_TEXT)
    font = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"

    offsets = {number: 0 for number in range(1, 8)}
    main_xref = 0
    file_length = 0
    end_first = 0
    hint_length = 0
    t_offset = 0

    for _ in range(8):
        out = bytearray(b"%PDF-1.7\n")
        new_offsets: dict[int, int] = {}

        new_offsets[3] = len(out)
        lin = (
            f"<< /Linearized 1 /L {file_length} "
            f"/H [{offsets[7]} {hint_length}] "
            f"/O 6 /E {end_first} /N 1 /T {t_offset} >>"
        ).encode("ascii")
        out.extend(b"3 0 obj\n" + lin + b"\nendobj\n")

        first_xref = len(out)
        out.extend(b"xref\n3 5\n")
        for number in range(3, 8):
            out.extend(f"{offsets[number]:010d} 00000 n \n".encode("ascii"))
        out.extend(
            f"trailer\n<< /Size 8 /Root 4 0 R /Prev {main_xref} >>".encode("ascii")
            + part3_junk
            + b"\nstartxref\n0\n%%EOF\n"
        )

        for number, body in ((4, catalog), (5, pages), (6, page), (7, hint)):
            new_offsets[number] = len(out)
            out.extend(f"{number} 0 obj\n".encode("ascii") + body + b"\nendobj\n")
        new_hint_length = len(out) - new_offsets[7]
        new_end_first = len(out)

        for number, body in ((1, content), (2, font)):
            new_offsets[number] = len(out)
            out.extend(f"{number} 0 obj\n".encode("ascii") + body + b"\nendobj\n")

        new_main_xref = len(out)
        out.extend(b"xref\n0 3\n")
        new_t_offset = len(out)
        out.extend(b"0000000000 65535 f \n")
        for number in (1, 2):
            out.extend(f"{new_offsets[number]:010d} 00000 n \n".encode("ascii"))
        prev_clause = f" /Prev {first_xref}" if circular else ""
        out.extend(
            f"trailer\n<< /Size 8{prev_clause} >>".encode("ascii")
            + part11_junk
            + f"\nstartxref\n{first_xref}\n%%EOF\n".encode("ascii")
        )
        new_file_length = len(out)

        state = (
            new_offsets,
            new_main_xref,
            new_file_length,
            new_end_first,
            new_hint_length,
            new_t_offset,
        )
        if state == (offsets, main_xref, file_length, end_first, hint_length, t_offset):
            return bytes(out)
        offsets, main_xref, file_length, end_first, hint_length, t_offset = state

    raise RuntimeError("Linearized classic PDF offsets did not converge")


def _linearized_xref_stream_pdf(
    *,
    circular: bool = False,
    part11_junk: bytes = b"",
) -> bytes:
    """Build a minimal ISO 32000-1 Annex F PDF 1.5+ xref-stream linearized PDF."""
    catalog = b"<< /Type /Catalog /Pages 6 0 R >>"
    pages = b"<< /Type /Pages /Kids [7 0 R] /Count 1 >>"
    page = (
        b"<< /Type /Page /Parent 6 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 2 0 R >> >> /Contents 1 0 R >>"
    )
    hint = _raw_stream(b"\x00")
    content = _raw_stream(_TEXT)
    font = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"

    offsets = {number: 0 for number in range(1, 10)}
    main_xref = 0
    file_length = 0
    end_first = 0
    hint_length = 0

    for _ in range(8):
        out = bytearray(b"%PDF-1.7\n")
        new_offsets: dict[int, int] = {}

        new_offsets[3] = len(out)
        lin = (
            f"<< /Linearized 1 /L {file_length} "
            f"/H [{offsets[8]} {hint_length}] "
            f"/O 7 /E {end_first} /N 1 /T {main_xref} >>"
        ).encode("ascii")
        out.extend(b"3 0 obj\n" + lin + b"\nendobj\n")

        first_xref = len(out)
        new_offsets[4] = first_xref
        first_xref_data = b"".join(pack(">BIH", 1, offsets[number], 0) for number in range(3, 9))
        first_attrs = (
            f"/Type /XRef /Size 10 /Index [3 6] /W [1 4 2] /Root 5 0 R /Prev {main_xref}"
        ).encode("ascii")
        out.extend(
            b"4 0 obj\n"
            + _raw_stream(first_xref_data, first_attrs)
            + b"\nendobj\nstartxref\n0\n%%EOF\n"
        )

        for number, body in ((5, catalog), (6, pages), (7, page), (8, hint)):
            new_offsets[number] = len(out)
            out.extend(f"{number} 0 obj\n".encode("ascii") + body + b"\nendobj\n")
        new_hint_length = len(out) - new_offsets[8]
        new_end_first = len(out)

        for number, body in ((1, content), (2, font)):
            new_offsets[number] = len(out)
            out.extend(f"{number} 0 obj\n".encode("ascii") + body + b"\nendobj\n")

        new_main_xref = len(out)
        new_offsets[9] = new_main_xref
        main_xref_data = b"".join(
            (
                pack(">BIH", 0, 0, 65535),
                pack(">BIH", 1, new_offsets[1], 0),
                pack(">BIH", 1, new_offsets[2], 0),
                pack(">BIH", 1, new_offsets[9], 0),
            )
        )
        prev_clause = f" /Prev {first_xref}" if circular else ""
        out.extend(
            b"9 0 obj\n"
            + _raw_stream(
                main_xref_data,
                f"/Type /XRef /Size 10 /Index [0 3 9 1] /W [1 4 2]{prev_clause}".encode("ascii"),
            )
            + b"\nendobj"
            + part11_junk
            + f"\nstartxref\n{first_xref}\n%%EOF\n".encode("ascii")
        )
        new_file_length = len(out)

        state = (new_offsets, new_main_xref, new_file_length, new_end_first, new_hint_length)
        if state == (offsets, main_xref, file_length, end_first, hint_length):
            return bytes(out)
        offsets, main_xref, file_length, end_first, hint_length = state

    raise RuntimeError("Linearized xref-stream PDF offsets did not converge")


def _linearized_with_incremental_update_pdf() -> bytes:
    base = _linearized_classic_pdf()
    first_xref = int(base.rsplit(b"startxref\n", 1)[1].split(b"\n", 1)[0])
    out = bytearray(base)
    xref_inc = len(out)
    out.extend(
        (
            "xref\n"
            "7 1\n"
            "0000000000 00001 f \n"
            f"trailer\n<< /Size 8 /Root 4 0 R /Prev {first_xref} >>\n"
            f"startxref\n{xref_inc}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(out)


@pytest.mark.parametrize(
    "builder",
    [
        pytest.param(_linearized_classic_pdf, id="classic-xref"),
        pytest.param(_linearized_xref_stream_pdf, id="xref-stream"),
        pytest.param(_linearized_with_incremental_update_pdf, id="linearized-incremental"),
    ],
)
def test_accepts_linearized_fast_web_view_pdf(builder: Callable[[], bytes]) -> None:
    assert validate_pdf(builder(), 1, 100) == 1


def test_rejects_circular_or_corrupt_linearized_xref() -> None:
    for invalid in (
        _linearized_classic_pdf(circular=True),
        _linearized_classic_pdf(part3_junk=b"\njunk"),
        _linearized_classic_pdf(part11_junk=b"\njunk"),
        _linearized_xref_stream_pdf(circular=True),
        _linearized_xref_stream_pdf(part11_junk=b"\njunk"),
    ):
        _reject(invalid, "PDF_CORRUPT")


@pytest.mark.parametrize(
    ("root_extra", "extra_objects"),
    [
        pytest.param(b"/OpenAction [3 0 R /XYZ null null 0]", {}, id="libreoffice-xyz"),
        pytest.param(b"/OpenAction [3 0 R /Fit]", {}, id="initial-view-fit"),
        pytest.param(b"/OpenAction [null /Fit]", {}, id="deleted-page-dest"),
        pytest.param(b"/OpenAction 5 0 R", {5: b"[3 0 R /FitH 300]"}, id="indirect-dest-array"),
        pytest.param(b"/OpenAction << /S /GoTo /D [3 0 R /Fit] >>", {}, id="pdflatex-goto-array"),
        pytest.param(
            b"/OpenAction << /Type /Action /S /GoTo /D (sec.1) >>",
            {},
            id="pdflatex-goto-named",
        ),
        pytest.param(
            b"/OpenAction 5 0 R",
            {5: b"<< /S /GoTo /D [3 0 R /XYZ null null null] >>"},
            id="indirect-goto",
        ),
        pytest.param(b"/OpenAction null", {}, id="null-open-action"),
    ],
)
def test_accepts_safe_catalog_open_action(
    root_extra: bytes,
    extra_objects: Mapping[int, bytes],
) -> None:
    objects = _base_page_objects(root_extra=root_extra)
    objects.update(extra_objects)
    assert validate_pdf(_raw_pdf(objects), 1, 100) == 1


def test_rejects_unsafe_or_misplaced_open_action() -> None:
    # Bare named destinations, invalid destination arrays, non-GoTo actions, extra keys, streams.
    for root_extra, extra in (
        (b"/OpenAction /sec.1", {}),
        (b"/OpenAction (sec.1)", {}),
        (b"/OpenAction [0 /Fit]", {}),
        (b"/OpenAction [1 0 R /Fit]", {}),
        (b"/OpenAction << /S /Launch /F (calc.exe) >>", {}),
        (b"/OpenAction << /S /GoToR /F (other.pdf) /D [0 /Fit] >>", {}),
        (b"/OpenAction << /S /GoTo /D [3 0 R /Fit] /Next << /S /Launch /F (x) >> >>", {}),
        (b"/OpenAction << /S /GoTo /D [3 0 R /Fit] /Extra 1 >>", {}),
        (b"/OpenAction 5 0 R", {5: _raw_stream(b"", b"/S /GoTo /D [3 0 R /Fit]")}),
        (b"/OpenAction 5 0 R", {5: b"<< /S /URI /URI (https://example.com) >>"}),
        (b"/OpenAction [3 0 R /Fit] /AcroForm << /Fields [] >>", {}),
    ):
        objs = _base_page_objects(root_extra=root_extra)
        objs.update(extra)
        _reject(_raw_pdf(objs), "PDF_UNSUPPORTED")

    # /OpenAction outside /Catalog remains blocked even when its value is a valid dest or /GoTo.
    for page_extra in (
        b"/OpenAction [3 0 R /Fit]",
        b"/OpenAction << /S /GoTo /D [3 0 R /Fit] >>",
        b"/OpenAction null",
    ):
        _reject(_raw_pdf(_base_page_objects(page_extra=page_extra)), "PDF_UNSUPPORTED")

    # Sharing a valid /Catalog /OpenAction /GoTo object onto /Page or /Widget is blocked.
    shared_page = _base_page_objects(root_extra=b"/OpenAction 5 0 R", page_extra=b"/A 5 0 R")
    shared_page[5] = b"<< /S /GoTo /D [3 0 R /Fit] >>"
    _reject(_raw_pdf(shared_page), "PDF_UNSUPPORTED")

    shared_widget = _base_page_objects(
        root_extra=b"/OpenAction 5 0 R",
        page_extra=b"/Annots [6 0 R]",
    )
    shared_widget[5] = b"<< /S /GoTo /D [3 0 R /Fit] >>"
    shared_widget[6] = b"<< /Type /Annot /Subtype /Widget /Rect [10 10 50 50] /A 5 0 R >>"
    _reject(_raw_pdf(shared_widget), "PDF_UNSUPPORTED")


def test_accepts_embedded_cff_type1c_font_without_tounicode(
    caplog: pytest.LogCaptureFixture,
) -> None:
    widths = b" ".join([b"500"] * 95)
    objects = _base_page_objects(
        font=(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /PRIVATE_CFF_SENTINEL "
            b"/FirstChar 32 /LastChar 126 /Widths ["
            + widths
            + b"] /Encoding /WinAnsiEncoding /FontDescriptor 6 0 R >>"
        )
    )
    objects[6] = (
        b"<< /Type /FontDescriptor /FontName /PRIVATE_CFF_SENTINEL /Flags 32 "
        b"/FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 "
        b"/CapHeight 700 /StemV 80 /FontFile3 7 0 R >>"
    )
    objects[7] = _raw_stream(b"\x01\x00\x04\x01", b"/Subtype /Type1C")
    assert validate_pdf(_raw_pdf(objects), 1, 100) == 1
    assert "PRIVATE_CFF_SENTINEL" not in caplog.text


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(b"/F1 12 Tf\nBT 10 200 Td (Resume) Tj ET", id="top-level-tf"),
        pytest.param(b"q /F1 12 Tf BT 10 200 Td (Resume) Tj ET Q", id="saved-state-tf"),
    ],
)
def test_accepts_tf_operator_outside_bt_et(content: bytes) -> None:
    assert validate_pdf(synthetic_pdf(content), 1, 100) == 1


def test_rejects_invalid_text_state_after_outer_tf() -> None:
    _reject(synthetic_pdf(b"q /F1 12 Tf Q BT 10 200 Td (Resume) Tj ET"), "PDF_CORRUPT")
    _reject(synthetic_pdf(b"/F1 12 Tf (Resume) Tj"), "PDF_CORRUPT")


def _incremental_classic_freed_link_pdf() -> bytes:
    rev1_objects = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    rev1_objects[5] = b"<< /Type /Annot /Subtype /Link /Rect [10 10 100 30] /A 6 0 R >>"
    rev1_objects[6] = b"<< /Type /Action /S /URI /URI (https://example.com/ung-vien-mau) >>"

    out = bytearray(_raw_pdf(rev1_objects))
    xref1 = out.rindex(b"\nxref\n") + 1

    updated_page = _base_page_objects()[3]
    page_offset = len(out)
    out.extend(b"3 0 obj\n" + updated_page + b"\nendobj\n")
    xref2 = len(out)
    out.extend(
        (
            "xref\n"
            "0 1\n"
            "0000000005 65535 f \n"
            "3 1\n"
            f"{page_offset:010d} 00000 n \n"
            "5 2\n"
            "0000000006 00001 f \n"
            "0000000000 00001 f \n"
            f"trailer\n<< /Size 7 /Root 1 0 R /Prev {xref1} >>\n"
            f"startxref\n{xref2}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(out)


def _incremental_xref_stream_freed_link_pdf() -> bytes:
    rev1_objects = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    rev1_objects[5] = b"<< /Type /Annot /Subtype /Link /Rect [10 10 100 30] /A 6 0 R >>"
    rev1_objects[6] = b"<< /Type /Action /S /URI /URI (https://example.com/ung-vien-mau) >>"

    out = bytearray(b"%PDF-1.7\n")
    offsets: dict[int, int] = {}
    for number in sorted(rev1_objects):
        offsets[number] = len(out)
        out.extend(f"{number} 0 obj\n".encode("ascii") + rev1_objects[number] + b"\nendobj\n")

    xref1 = len(out)
    offsets[7] = xref1
    rev1_xref_data = b"".join(
        (
            pack(">BIH", 0, 0, 65535),
            *(pack(">BIH", 1, offsets[number], 0) for number in range(1, 8)),
        )
    )
    out.extend(
        b"7 0 obj\n"
        + _raw_stream(rev1_xref_data, b"/Type /XRef /Size 8 /W [1 4 2] /Root 1 0 R")
        + f"\nendobj\nstartxref\n{xref1}\n%%EOF\n".encode("ascii")
    )

    updated_page = _base_page_objects()[3]
    page_offset = len(out)
    out.extend(b"3 0 obj\n" + updated_page + b"\nendobj\n")

    xref2 = len(out)
    rev2_xref_data = b"".join(
        (
            pack(">BIH", 0, 5, 65535),
            pack(">BIH", 1, page_offset, 0),
            pack(">BIH", 0, 6, 1),
            pack(">BIH", 0, 0, 1),
            pack(">BIH", 1, xref2, 0),
        )
    )
    rev2_attrs = (
        f"/Type /XRef /Size 9 /Index [0 1 3 1 5 2 8 1] /W [1 4 2] /Root 1 0 R /Prev {xref1}"
    ).encode("ascii")
    out.extend(
        b"8 0 obj\n"
        + _raw_stream(rev2_xref_data, rev2_attrs)
        + f"\nendobj\nstartxref\n{xref2}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


def _incremental_reused_generation_pdf() -> bytes:
    rev1_objects = _base_page_objects()
    rev1_objects[5] = b"<< /Type /Action /S /Launch /F (calc.exe) >>"
    out = bytearray(_raw_pdf(rev1_objects))
    xref1 = out.rindex(b"\nxref\n") + 1

    reused_offset = len(out)
    out.extend(b"5 1 obj\n<< /Producer (Clean) >>\nendobj\n")
    xref2 = len(out)
    out.extend(
        (
            "xref\n"
            "5 1\n"
            f"{reused_offset:010d} 00001 n \n"
            f"trailer\n<< /Size 6 /Root 1 0 R /Prev {xref1} >>\n"
            f"startxref\n{xref2}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(out)


def _hybrid_xref_pdf(*, free_compressed_in_update: bool = False) -> bytes:
    """Build a hybrid-reference PDF (classic xref + same-revision /XRefStm)."""
    if free_compressed_in_update:
        objects = _base_page_objects(page_extra=b"/Annots [8 0 R]")
        objects[8] = b"<< /Type /Annot /Subtype /Link /Rect [10 10 100 30] /A 5 0 R >>"
        objstm_body = b"5 0 << /S /URI /URI (https://example.com/old) >>"
    else:
        objects = _base_page_objects(font=b"")
        del objects[5]
        objstm_body = b"5 0 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    objects[6] = _raw_stream(objstm_body, b"/Type /ObjStm /N 1 /First 4")

    size = max(objects) + 1
    out = bytearray(b"%PDF-1.7\n")
    offsets: dict[int, int] = {}
    for number in sorted(objects):
        offsets[number] = len(out)
        out.extend(f"{number} 0 obj\n".encode("ascii") + objects[number] + b"\nendobj\n")

    xref_stm_offset = len(out)
    offsets[7] = xref_stm_offset
    size = max(size, 8)
    xref_stm_data = pack(">BIH", 2, 6, 0) + pack(">BIH", 1, xref_stm_offset, 0)
    out.extend(
        b"7 0 obj\n"
        + _raw_stream(
            xref_stm_data,
            f"/Type /XRef /Size {size} /Index [5 1 7 1] /W [1 4 2]".encode("ascii"),
        )
        + b"\nendobj\n"
    )

    xref1 = len(out)
    out.extend(f"xref\n0 {size}\n0000000005 65535 f \n".encode("ascii"))
    for number in range(1, size):
        if number in offsets:
            out.extend(f"{offsets[number]:010d} 00000 n \n".encode("ascii"))
        else:
            out.extend(b"0000000000 65535 f \n")
    out.extend(
        f"trailer\n<< /Size {size} /Root 1 0 R /XRefStm {xref_stm_offset} >>\n"
        f"startxref\n{xref1}\n%%EOF\n".encode("ascii")
    )

    if not free_compressed_in_update:
        return bytes(out)

    page_offset = len(out)
    out.extend(b"3 0 obj\n" + _base_page_objects()[3] + b"\nendobj\n")
    xref2 = len(out)
    out.extend(
        (
            "xref\n"
            "0 1\n"
            "0000000005 65535 f \n"
            "3 1\n"
            f"{page_offset:010d} 00000 n \n"
            "5 1\n"
            "0000000008 00001 f \n"
            "8 1\n"
            "0000000000 00001 f \n"
            f"trailer\n<< /Size {size} /Root 1 0 R /Prev {xref1} >>\n"
            f"startxref\n{xref2}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(out)


@pytest.mark.parametrize(
    "builder",
    [
        pytest.param(_incremental_classic_freed_link_pdf, id="classic-xref-free"),
        pytest.param(_incremental_xref_stream_freed_link_pdf, id="xref-stream-free"),
        pytest.param(_incremental_reused_generation_pdf, id="reused-generation"),
        pytest.param(
            lambda: _hybrid_xref_pdf(free_compressed_in_update=True),
            id="hybrid-xrefstm-freed-later",
        ),
    ],
)
def test_incremental_xref_does_not_resurrect_freed_or_old_objects(
    builder: Callable[[], bytes],
) -> None:
    data = builder()
    assert validate_pdf(data, 1, 100) == 1
    assert link_targets(data, 1) == []


def test_accepts_hybrid_classic_and_xrefstm_same_revision() -> None:
    assert validate_pdf(_hybrid_xref_pdf(), 1, 100) == 1


def test_rejects_xref_poisoning_duplicates_hybrid_conflicts_and_shifted_prev() -> None:
    # (a) XRef stream reusing the object ID of a malicious body object cannot shadow it.
    poison_objs = _base_page_objects(root_extra=b"/OpenAction 5 0 R")
    poison_objs[5] = b"<< /S /JavaScript /JS (app.alert(1)) >>"
    poison = bytearray(b"%PDF-1.7\n")
    poison_offsets: dict[int, int] = {}
    for number in sorted(poison_objs):
        poison_offsets[number] = len(poison)
        poison.extend(f"{number} 0 obj\n".encode("ascii") + poison_objs[number] + b"\nendobj\n")
    poison_xref = len(poison)
    poison_entries = pack(">BIH", 0, 0, 65535) + b"".join(
        pack(">BIH", 1, poison_offsets[number], 0) for number in range(1, 6)
    )
    poison.extend(
        b"5 0 obj\n"
        + _raw_stream(poison_entries, b"/Type /XRef /Size 6 /W [1 4 2] /Root 1 0 R")
        + f"\nendobj\nstartxref\n{poison_xref}\n%%EOF\n".encode("ascii")
    )
    _reject(bytes(poison), "PDF_UNSUPPORTED")

    # (b) Duplicate object ID across generations within one classic xref table is rejected.
    dup = bytearray(b"%PDF-1.7\n")
    dup_objs = _base_page_objects(root_extra=b"/OpenAction 5 1 R")
    dup_offsets: dict[int, int] = {}
    for number in sorted(dup_objs):
        dup_offsets[number] = len(dup)
        dup.extend(f"{number} 0 obj\n".encode("ascii") + dup_objs[number] + b"\nendobj\n")
    clean_offset = len(dup)
    dup.extend(b"5 0 obj\n<< /Producer (Clean) >>\nendobj\n")
    evil_offset = len(dup)
    dup.extend(b"5 1 obj\n<< /S /JavaScript /JS (app.alert(1)) >>\nendobj\n")
    dup_xref = len(dup)
    dup.extend(b"xref\n0 5\n0000000000 65535 f \n")
    for number in range(1, 5):
        dup.extend(f"{dup_offsets[number]:010d} 00000 n \n".encode("ascii"))
    dup.extend(
        (
            f"5 1\n{clean_offset:010d} 00000 n \n"
            f"5 1\n{evil_offset:010d} 00001 n \n"
            f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{dup_xref}\n%%EOF\n"
        ).encode("ascii")
    )
    _reject(bytes(dup), "PDF_CORRUPT")

    # (c) Classic xref entry with an invalid type flag (neither 'n' nor 'f') is rejected.
    bad_flag_base = _raw_pdf({**_base_page_objects(), 5: b"<< /Producer (x) >>"})
    head, tail = bad_flag_base.rsplit(b" 00000 n \n", 1)
    _reject(head + b" 00000 x \n" + tail, "PDF_CORRUPT")

    # (d) Hybrid revision whose /XRefStm conflicts with a classic in-use entry is rejected.
    conflict_objs = _base_page_objects(root_extra=b"/OpenAction 5 0 R")
    conflict_objs[5] = b"[3 0 R /Fit]"
    conflict_objs[6] = _raw_stream(
        b"5 0 << /S /JavaScript /JS (app.alert(1)) >>",
        b"/Type /ObjStm /N 1 /First 4",
    )
    conflict = bytearray(b"%PDF-1.7\n")
    conflict_offsets: dict[int, int] = {}
    for number in sorted(conflict_objs):
        conflict_offsets[number] = len(conflict)
        conflict.extend(f"{number} 0 obj\n".encode("ascii") + conflict_objs[number] + b"\nendobj\n")
    conflict_stm = len(conflict)
    conflict_offsets[7] = conflict_stm
    conflict_data = pack(">BIH", 2, 6, 0) + pack(">BIH", 1, conflict_stm, 0)
    conflict.extend(
        b"7 0 obj\n"
        + _raw_stream(conflict_data, b"/Type /XRef /Size 8 /Index [5 1 7 1] /W [1 4 2]")
        + b"\nendobj\n"
    )
    conflict_xref = len(conflict)
    conflict.extend(b"xref\n0 8\n0000000000 65535 f \n")
    for number in range(1, 8):
        conflict.extend(f"{conflict_offsets[number]:010d} 00000 n \n".encode("ascii"))
    conflict.extend(
        f"trailer\n<< /Size 8 /Root 1 0 R /XRefStm {conflict_stm} >>\n"
        f"startxref\n{conflict_xref}\n%%EOF\n".encode("ascii")
    )
    _reject(bytes(conflict), "PDF_CORRUPT")

    # (e) /Prev shifted by a leading newline before 'xref' is rejected.
    shifted = bytearray(_raw_pdf(_base_page_objects()))
    shifted_xref1 = shifted.rindex(b"\nxref\n") + 1
    shifted_xref2 = len(shifted)
    shifted.extend(
        (
            "xref\n0 1\n0000000000 65535 f \n"
            f"trailer\n<< /Size 5 /Root 1 0 R /Prev {shifted_xref1 - 1} >>\n"
            f"startxref\n{shifted_xref2}\n%%EOF\n"
        ).encode("ascii")
    )
    _reject(bytes(shifted), "PDF_CORRUPT")


@pytest.mark.parametrize(
    ("root_extra", "extra_objects"),
    [
        pytest.param(
            b"/Outlines 7 0 R",
            {
                7: b"<< /Type /Outlines /First 8 0 R /Last 8 0 R /Count 1 >>",
                8: b"<< /Title (Deleted Page) /Parent 7 0 R /A << /S /GoTo /D [6 0 R /Fit] >> >>",
            },
            id="outline-goto-freed-page",
        ),
        pytest.param(
            b"/StructTreeRoot 7 0 R",
            {
                7: b"<< /Type /StructTreeRoot /K 8 0 R >>",
                8: b"<< /Type /StructElem /S /P /P 7 0 R /Pg 6 0 R >>",
            },
            id="struct-elem-freed-page",
        ),
        pytest.param(b"/OpenAction 6 0 R", {}, id="open-action-freed-object"),
    ],
)
def test_resolves_indirect_reference_to_freed_object_as_null(
    root_extra: bytes,
    extra_objects: Mapping[int, bytes],
) -> None:
    objects = _base_page_objects(root_extra=root_extra)
    objects.update(extra_objects)
    pdf = _raw_pdf(objects, free_entries={6: 1})
    assert validate_pdf(pdf, 1, 100) == 1


def test_rejects_required_objects_resolving_to_freed_null() -> None:
    # Freed /Root, /Pages, /Page in /Kids, /Font, /Resources, or an entry in /Contents array.
    for freed_id in (1, 2, 3):
        objs = _base_page_objects()
        del objs[freed_id]
        _reject(_raw_pdf(objs, free_entries={freed_id: 1}), "PDF_CORRUPT")

    freed_font = _base_page_objects(font=b"")
    del freed_font[5]
    _reject(_raw_pdf(freed_font, free_entries={5: 1}), "PDF_CORRUPT")

    freed_resources = _base_page_objects()
    freed_resources[3] = (
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources 6 0 R /Contents 4 0 R >>"
    )
    _reject(_raw_pdf(freed_resources, free_entries={6: 1}), "PDF_CORRUPT")

    freed_contents_item = _base_page_objects()
    freed_contents_item[3] = (
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> "
        b"/Contents [4 0 R 6 0 R] >>"
    )
    _reject(_raw_pdf(freed_contents_item, free_entries={6: 1}), "PDF_CORRUPT")

    freed_single_contents = _base_page_objects()
    del freed_single_contents[4]
    _reject(_raw_pdf(freed_single_contents, free_entries={4: 1}), "PDF_NO_TEXT")


def test_rejects_direct_stream_objects() -> None:
    direct_xobject = _base_page_objects()
    direct_xobject[3] = (
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> "
        b"/XObject << /Im "
        + _raw_stream(
            b"",
            b"/Type /XObject /Subtype /Image /Width 100000 /Height 100000 "
            rb"/Filter /JBIG2Decode /F (\\\\attacker\\share\\x)",
        )
        + b" >> >> /Contents 4 0 R >>"
    )
    _reject(_raw_pdf(direct_xobject), "PDF_CORRUPT")

    compressed_font = zlib.compress(b" " * 1024)
    direct_font = _base_page_objects(
        font=(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Synthetic "
            b"/FontDescriptor << /Type /FontDescriptor /FontName /Synthetic "
            b"/FontFile " + _raw_stream(compressed_font, b"/Filter /FlateDecode") + b" >> >>"
        )
    )
    _reject(_raw_pdf(direct_font), "PDF_CORRUPT")

    direct_contents = _base_page_objects()
    direct_contents[3] = (
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> "
        b"/Contents [" + _raw_stream(_TEXT) + b"] >>"
    )
    _reject(_raw_pdf(direct_contents), "PDF_CORRUPT")

    direct_in_objstm = _objstm_pdf(
        b"6 0 << /Nested " + _raw_stream(b"") + b" >>",
        first=4,
        compressed_ids=(6,),
    )
    _reject(direct_in_objstm, "PDF_CORRUPT")

    direct_trailer = _raw_pdf(_base_page_objects()).replace(
        b"/Root 1 0 R >>",
        b"/Root 1 0 R /Extra " + _raw_stream(b"") + b" >>",
    )
    _reject(direct_trailer, "PDF_CORRUPT")


def test_stream_budget_counts_intermediate_filters_and_linear_ascii_hex() -> None:
    shrinking = zlib.compress(b" " * (4 * 1024 * 1024 - 1) + b">")
    shrinking_objs = _base_page_objects()
    for number in range(5, 14):
        shrinking_objs[number] = _raw_stream(shrinking, b"/Filter [/FlateDecode /ASCIIHexDecode]")
    _reject(_raw_pdf(shrinking_objs), "PDF_COMPLEXITY_LIMIT")

    shrinking_jpeg = zlib.compress(b"FFD8FFD9" + b" " * (4 * 1024 * 1024 - 9) + b">")
    image_objs = _base_page_objects()
    for number in range(5, 14):
        image_objs[number] = _raw_stream(
            shrinking_jpeg,
            b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
            b"/Filter [/FlateDecode /ASCIIHexDecode /DCTDecode]",
        )
    _reject(_raw_pdf(image_objs), "PDF_COMPLEXITY_LIMIT")

    text_hex = _TEXT.hex().encode("ascii")
    spaced_hex = b" ".join(text_hex[i : i + 2] for i in range(0, len(text_hex), 2))
    valid_hex = _base_page_objects()
    valid_hex[4] = _raw_stream(spaced_hex + b"\x00\r\n>", b"/Filter /ASCIIHexDecode")
    valid_hex[5] = _raw_stream(b"20 2>", b"/Filter /ASCIIHexDecode")
    assert validate_pdf(_raw_pdf(valid_hex), 1, 100) == 1

    bad_hex = _base_page_objects()
    bad_hex[5] = _raw_stream(b"4G>", b"/Filter /ASCIIHexDecode")
    _reject(_raw_pdf(bad_hex), "PDF_CORRUPT")


def test_page_dimensions_and_user_unit_limits() -> None:
    valid_pages: tuple[tuple[bytes, Mapping[int, bytes]], ...] = (
        (b"/MediaBox [0 0 14400 14400]", {}),
        (b"/MediaBox [-100 -100 500 700]", {}),
        (b"/MediaBox [0 0 612 792] /UserUnit 18", {}),
        (b"/MediaBox [0 0 600 800] /UserUnit 5 0 R", {5: b"2.5"}),
        (b"/MediaBox [0 0 0.6 0.8] /CropBox [0 0 0.6 0.8] /UserUnit 1000", {}),
        (b"/CropBox [300 300 0 0]", {}),
        (b"/CropBox null", {}),
    )
    for page_extra, extra_objs in valid_pages:
        objs = _base_page_objects()
        if b"/MediaBox" in page_extra:
            objs[3] = objs[3].replace(b"/MediaBox [0 0 300 300]", page_extra)
        else:
            objs[3] = objs[3].replace(
                b"/Contents 4 0 R ",
                b"/Contents 4 0 R " + page_extra + b" ",
            )
        objs.update(extra_objs)
        assert validate_pdf(_raw_pdf(objs), 1, 100) == 1

    oversized_pages: tuple[tuple[bytes, Mapping[int, bytes]], ...] = (
        (b"/MediaBox [0 0 612 792] /UserUnit 75000", {}),
        (b"/MediaBox [0 0 612 792] /UserUnit 19", {}),
        (b"/MediaBox [0 0 612 792] /UserUnit 5 0 R", {5: b"75000"}),
        (b"/MediaBox [0 0 14401 300]", {}),
        (b"/MediaBox [0 0 300 14401]", {}),
        (b"/MediaBox [-8000 0 8000 300]", {}),
        (b"/MediaBox 5 0 R", {5: b"[0 0 14401 300]"}),
        (b"/MediaBox [0 0 300 300] /CropBox [0 0 14401 300]", {}),
        (b"/MediaBox [0 0 300 300] /CropBox [0 0 800 800] /UserUnit 19", {}),
    )
    for page_extra, extra_objs in oversized_pages:
        objs = _base_page_objects()
        objs[3] = objs[3].replace(b"/MediaBox [0 0 300 300]", page_extra)
        objs.update(extra_objs)
        _reject(_raw_pdf(objs), "PDF_COMPLEXITY_LIMIT")

    inherited_oversized = _base_page_objects()
    inherited_oversized[2] = b"<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 14401 300] >>"
    inherited_oversized[3] = inherited_oversized[3].replace(b"/MediaBox [0 0 300 300] ", b"")
    _reject(_raw_pdf(inherited_oversized), "PDF_COMPLEXITY_LIMIT")

    for bad_extra in (
        b"/UserUnit 0",
        b"/UserUnit -1",
        b"/UserUnit /Ten",
        b"/UserUnit null",
        b"/UserUnit true",
        b"/CropBox [0 0 300]",
    ):
        objs = _base_page_objects(page_extra=bad_extra)
        _reject(_raw_pdf(objs), "PDF_CORRUPT")


def test_inline_image_search_is_bounded_and_keeps_valid_images() -> None:
    _reject(
        synthetic_pdf(b"BI /W 1 /H 1 ID " + b"E" * 300_000 + b" EI " + _TEXT),
        "PDF_COMPLEXITY_LIMIT",
    )
    _reject(
        synthetic_pdf((b"BI /W 1 /H 1 ID " + b"E" * 100_000 + b" EI ") * 3 + _TEXT),
        "PDF_COMPLEXITY_LIMIT",
    )
    _reject(
        synthetic_pdf(b"BI /W 1 /H 1 /F /FlateDecode ID " + b"E" * 70_000 + b" EI " + _TEXT),
        "PDF_UNSUPPORTED",
    )
    _reject(
        synthetic_pdf(b"BI /W 1 /H 1 /BPC 100000000000000000000 ID \x00 EI " + _TEXT),
        "PDF_CORRUPT",
    )
    _reject(synthetic_pdf(b"BI /W 1 /H 1 ID \x00\x01"), "PDF_CORRUPT")

    for valid_content in (
        b"BI /W 1 /H 1 /CS /G /BPC 8 ID \xff EI " + _TEXT,
        b"BI /W 200 /H 200 /CS /RGB /BPC 8 ID " + b"\x00" * 120_000 + b" EI " + _TEXT,
        b"BI /W 8 /H 2 /IM true ID \xaa\x55 EI " + _TEXT,
        b"BI /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 "
        b"ID \x00\x01\x02\x03 EI " + _TEXT,
        b"BI /W 1 /H 1 /CS /G /BPC 8 /F /DCT ID \xff\xd8\xff\xd9 EI " + _TEXT,
        b"BI /W 1 /H 1 /CS /G /BPC 8 /Filter [/DCTDecode] ID \xff\xd8\xff\xd9 EI " + _TEXT,
    ):
        assert validate_pdf(synthetic_pdf(valid_content), 1, 100) == 1


def test_graphics_state_nesting_depth_limit() -> None:
    assert validate_pdf(synthetic_pdf(b"q " * 255 + _TEXT + b" " + b"Q " * 255), 1, 100) == 1
    assert validate_pdf(synthetic_pdf(b"q Q " * 300 + _TEXT), 1, 100) == 1
    assert validate_pdf(synthetic_pdf(b"BT q /F1 12 Tf 10 200 Td (Resume) Tj Q ET"), 1, 100) == 1
    _reject(
        synthetic_pdf(b"q " * 256 + _TEXT + b" " + b"Q " * 256),
        "PDF_COMPLEXITY_LIMIT",
    )
    # Crossed pairs also make pypdf's layout reader call itself deeper each time.
    _reject(synthetic_pdf(b"q BT Q ET " * 1500 + _TEXT), "PDF_COMPLEXITY_LIMIT")


def test_rejects_reference_xobject_and_opi_streams_but_keeps_struct_ref() -> None:
    for stream_attrs in (
        b"/Type /XObject /Subtype /Form /BBox [0 0 100 100] "
        rb"/Ref << /F (\\\\attacker.example\\share\\leak.pdf) /Page 0 >>",
        b"/Type /XObject /Subtype /Form /BBox [0 0 100 100] "
        rb"/#52ef << /F (\\\\attacker.example\\share\\leak.pdf) /Page 0 >>",
    ):
        ref_xobj = _base_page_objects()
        ref_xobj[5] = _raw_stream(b"", stream_attrs)
        _reject(_raw_pdf(ref_xobj), "PDF_UNSUPPORTED")

    opi_xobj = _base_page_objects()
    opi_xobj[5] = _raw_stream(
        b"\x00",
        b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
        rb"/OPI << /1.3 << /F (\\\\attacker.example\\share\\leak.tif) >> >>",
    )
    _reject(_raw_pdf(opi_xobj), "PDF_UNSUPPORTED")

    tagged_ref = _base_page_objects(root_extra=b"/StructTreeRoot 5 0 R")
    tagged_ref[5] = b"<< /Type /StructTreeRoot /K 6 0 R >>"
    tagged_ref[6] = b"<< /Type /StructElem /S /P /P 5 0 R /Ref [7 0 R] >>"
    tagged_ref[7] = b"<< /Type /StructElem /S /Span /P 6 0 R >>"
    assert validate_pdf(_raw_pdf(tagged_ref), 1, 100) == 1


def test_accepts_comments_before_final_startxref() -> None:
    classic = _raw_pdf(_base_page_objects())
    assert (
        validate_pdf(classic.replace(b"\nstartxref\n", b"\n% generated\nstartxref\n"), 1, 100) == 1
    )
    assert (
        validate_pdf(classic.replace(b"\nstartxref\n", b" % generated\nstartxref\n"), 1, 100) == 1
    )
    _reject(
        classic.replace(b"\nstartxref\n", b"\n% generated\njunk\nstartxref\n"),
        "PDF_CORRUPT",
    )

    xref_stream = _xref_stream_pdf()
    assert (
        validate_pdf(
            xref_stream.replace(b"\nendobj\nstartxref\n", b"\nendobj\n% generated\nstartxref\n"),
            1,
            100,
        )
        == 1
    )


def test_rejects_octal_escapes_above_377_and_keeps_valid_escapes() -> None:
    # (a) Overflowing octal escapes (\400-\777) in /URI actions (direct, indirect, hex key) fail.
    for uri_literal in (
        rb"(https://example.com/\400\415\412)",
        rb"(https://github.com\500attacker.example/cv)",
        rb"(https:\457\457attacker.example/phish)",
        rb"(https://example.com/\777)",
        rb"(https://example.com/\\\400)",
        rb"(https://example.com/\40\400)",
    ):
        objs = _base_page_objects(page_extra=b"/Annots [5 0 R]")
        objs[5] = (
            b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] "
            b"/A << /S /URI /URI " + uri_literal + b" >> >>"
        )
        pdf = _raw_pdf(objs)
        _reject(pdf, "PDF_CORRUPT")
        with pytest.raises(PdfValidationError, match="^PDF_CORRUPT$"):
            link_targets(pdf, 1)

    indirect_uri = _base_page_objects(page_extra=b"/Annots [5 0 R]")
    indirect_uri[5] = (
        b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A << /S /URI /U#52I 6 0 R >> >>"
    )
    indirect_uri[6] = rb"(https://example.com/\400)"
    _reject(_raw_pdf(indirect_uri), "PDF_CORRUPT")

    # (b) Overflowing octal escapes in page content (Tj, TJ, ', ", BDC dict without closing paren,
    # invalid hex in BDC dict, inline image settings), Form XObjects, ObjStm, trailer, and across
    # the edge of a read window are rejected.
    for content in (
        rb"BT /F1 12 Tf 10 200 Td (\550ttps:\457\457evil.example) Tj ET",
        rb"BT /F1 12 Tf 10 200 Td [(\400)] TJ ET",
        rb"BT /F1 12 Tf 10 200 Td (\400) ' ET",
        rb'BT /F1 12 Tf 10 200 Td 0 0 (\400) " ET',
        rb"/P << /ActualText (\400) >> BDC " + _TEXT + b" EMC",
        rb"/P << /ActualText (\400 BDC " + _TEXT + b" EMC",
        rb"/P << /ActualText (\400 BDC " + b"q " * 257 + _TEXT + b" " + b"Q " * 257 + b" EMC",
        b"/P << /A <4G" + b" " * 16_382 + _TEXT,
        rb"BI /W 1 /H 1 /CS /G /BPC 8 /Note (\400) ID \xff EI " + _TEXT,
        b"BT /F1 12 Tf 10 200 Td (" + b"a" * 16_381 + rb"\400) Tj ET",
        b"BT /F1 12 Tf 10 200 Td (" + b"a" * 16_382 + rb"\400) Tj ET",
        b"BT /F1 12 Tf 10 200 Td (" + b"a" * 16_383 + rb"\400) Tj ET",
    ):
        _reject(synthetic_pdf(content), "PDF_CORRUPT", characters=100_000)

    form_objs = _base_page_objects(content=b"/Fm Do")
    form_objs[3] = (
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
        b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> "
        b"/XObject << /Fm 5 0 R >> >> /Contents 4 0 R >>"
    )
    form_objs[5] = _raw_stream(
        rb"BT /F1 12 Tf 10 200 Td (\400) Tj ET",
        b"/Type /XObject /Subtype /Form /BBox [0 0 300 300]",
    )
    _reject(_raw_pdf(form_objs), "PDF_CORRUPT")

    bad_objstm = _objstm_pdf(
        rb"6 0 << /Title (\400) >>",
        first=4,
        compressed_ids=(6,),
    )
    _reject(bad_objstm, "PDF_CORRUPT")

    bad_trailer = _raw_pdf(_base_page_objects()).replace(
        b"/Root 1 0 R >>",
        rb"/Root 1 0 R /Note (\400) >>",
    )
    _reject(bad_trailer, "PDF_CORRUPT")

    # (c) Valid octal escapes (\0-\377), escaped backslashes (\\), nested parens, and ISO line
    # continuations (across the edge of a read window too) remain accepted.
    valid_octals = _base_page_objects(
        page_extra=b"/Annots [6 0 R]",
        content=(
            rb"BT /F1 12 Tf 10 200 Td (\122\145\163\165\155\145\40\0\7\408\0400\377) Tj "
            rb"(\\400) Tj (\\\\400) Tj ((nested) \(\)) Tj (a"
            b"\\\r\nb) Tj ET"
        ),
    )
    valid_octals[5] = (
        b"<< /Title ("
        + b"a" * 16_382
        + rb"\377) /Space ("
        + b"a" * 16_381
        + rb"\40) /Note (\\400) /Wrap ("
        + b"b" * 16_383
        + b"\\\nc) /Crlf ("
        + b"d" * 16_382
        + b"\\\r\ne) >>"
    )
    valid_octals[6] = (
        b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] "
        b"/A << /S /URI /URI (https://example.com/a\\\r\nb) >> >>"
    )
    valid_octals_pdf = _raw_pdf(valid_octals)
    assert validate_pdf(valid_octals_pdf, 1, 200) == 1
    assert link_targets(valid_octals_pdf, 1) == [(1, "https://example.com/ab")]

    # (d) Outside validation, pypdf retains its original octal parsing behavior.
    outside_objs = _base_page_objects()
    outside_objs[5] = rb"<< /Raw (a\400b) >>"
    outside_pdf = _raw_pdf(outside_objs)
    _reject(outside_pdf, "PDF_CORRUPT")
    reader = PdfReader(BytesIO(outside_pdf))
    raw_dict = reader.get_object(5)
    assert isinstance(raw_dict, DictionaryObject)
    assert str(raw_dict["/Raw"]) == r"a\400b"


def test_rejects_oversized_pdf_strings_early_and_keeps_valid_streams_and_concurrency() -> None:
    one_mib = 1024 * 1024

    # (a) A string that fills the largest window, delimiters included, passes; one byte more fails.
    for opening, digit, closing in ((b"(", b"A", b")"), (b"<", b"4", b">"), (b"<", b" ", b">")):
        for length, accepted in ((one_mib - 2, True), (one_mib - 1, False), (4 * one_mib, False)):
            objs = _base_page_objects()
            objs[5] = opening + digit * length + closing
            if accepted:
                assert validate_pdf(_raw_pdf(objs), 1, 100) == 1
            else:
                _reject(_raw_pdf(objs), "PDF_COMPLEXITY_LIMIT")

    # (b) The same limit holds in page content.
    for show in (b"(" + b"A" * one_mib + b")", b"<" + b"41" * one_mib + b">"):
        _reject(
            synthetic_pdf(b"BT /F1 12 Tf 10 200 Td " + show + b" Tj ET"),
            "PDF_COMPLEXITY_LIMIT",
            characters=10_000_000,
        )

    for corrupt_obj in (
        b"<4G>",
        b"<41",
        b"(unterminated",
        b"(\\",
        b"(\\4",
        b"(\\400",
    ):
        bad_objs = _base_page_objects()
        bad_objs[5] = corrupt_obj
        _reject(_raw_pdf(bad_objs), "PDF_CORRUPT")

    # (c) Valid CVs with > 1 MiB XMP metadata streams or hex-encoded embedded fonts stay accepted.
    xmp_head = (
        b'<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>'
        b'<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        rb"<dc:title>Resume \400</dc:title>"
    )
    xmp_payload = xmp_head + b" " * (one_mib + 1024) + b'</x:xmpmeta><?xpacket end="r"?>'
    xmp_and_fonts = _base_page_objects(
        root_extra=b"/Metadata 6 0 R",
        content=b"BT /F1 12 Tf 10 200 Td <526573756d65> Tj ET",
        font=(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Synthetic "
            b"/Encoding /WinAnsiEncoding /FontDescriptor 7 0 R >>"
        ),
    )
    xmp_and_fonts[6] = _raw_stream(xmp_payload, b"/Type /Metadata /Subtype /XML")
    xmp_and_fonts[7] = (
        b"<< /Type /FontDescriptor /FontName /Synthetic /Flags 32 "
        b"/FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 "
        b"/CapHeight 700 /StemV 80 /FontFile 8 0 R >>"
    )
    # Embedded Type1 font with > 1 MiB ASCII-hex eexec data (stream payload, not a PDF string).
    xmp_and_fonts[8] = _raw_stream(
        rb"%!PS-AdobeFont-1.0: Synthetic \400" + b"\neexec\n" + b"41" * (one_mib // 2 + 1024),
        b"/Length1 64 /Length2 1050624 /Length3 0",
    )
    # Embedded font stream using /ASCIIHexDecode (> 1 MiB encoded hex stream).
    xmp_and_fonts[9] = _raw_stream(
        b"00010000" * (one_mib // 4 + 1024) + b">",
        b"/Filter /ASCIIHexDecode",
    )
    assert validate_pdf(_raw_pdf(xmp_and_fonts), 1, 100) == 1

    # (d) Outside validation pypdf still parses > 1 MiB strings, and concurrent threads do not leak.
    over_lit_objs = _base_page_objects()
    over_lit_objs[5] = b"(" + b"A" * (one_mib + 10) + b")"
    over_lit_pdf = _raw_pdf(over_lit_objs)
    over_hex_objs = _base_page_objects()
    over_hex_objs[5] = b"<" + b"41" * (one_mib + 10) + b">"
    over_hex_pdf = _raw_pdf(over_hex_objs)
    valid_pdf = synthetic_pdf(_TEXT)

    lit_obj = PdfReader(BytesIO(over_lit_pdf)).get_object(5)
    assert isinstance(lit_obj, TextStringObject)
    assert len(lit_obj) == one_mib + 10
    hex_obj = PdfReader(BytesIO(over_hex_pdf)).get_object(5)
    assert isinstance(hex_obj, TextStringObject)
    assert len(hex_obj) == one_mib + 10

    def _validate_worker() -> None:
        for _ in range(3):
            assert validate_pdf(valid_pdf, 1, 100) == 1
            _reject(over_lit_pdf, "PDF_COMPLEXITY_LIMIT")

    def _plain_reader_worker() -> None:
        for _ in range(3):
            obj = PdfReader(BytesIO(over_lit_pdf)).get_object(5)
            assert isinstance(obj, TextStringObject)
            assert len(obj) == one_mib + 10

    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [
            pool.submit(_validate_worker),
            pool.submit(_plain_reader_worker),
            pool.submit(_validate_worker),
            pool.submit(_plain_reader_worker),
        ]
        for future in futures:
            future.result()
