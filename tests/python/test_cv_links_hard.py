"""Adversarial and real-world stress tests for CV link validation, extraction, and API guards.

Many tests intentionally assert the correct secure/usable behavior and fail against current
defects documented in `.local/links/V1.md`. Designed to complete well under 60 seconds.
"""

from __future__ import annotations

import asyncio
import codecs
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from struct import pack
from typing import Any, Literal, cast
from urllib.parse import quote
from uuid import UUID, uuid4

import pytest
from cv_api.auth_boundary import AuthenticationBoundary, pdf_slots
from cv_api.cv_links import CvLinkReader
from cv_api.cv_links import router as cv_links_router
from cv_api.documents import DocumentError, Documents, PdfRecord
from cv_api.pdf_routes import pdf_error
from cv_api.pdf_validation import PdfValidationError, allowed_address, validate_pdf
from cv_foundation.settings import DocumentStoragePolicy, Resources, Settings
from cv_worker import cv_links as scan
from cv_worker.cv_links import (
    CvLink,
    CvLinks,
    find_links,
    github_account,
    link_targets,
    normalized_url,
    run_link_scan,
)
from cv_worker.pdf_extract import ExtractionError
from cv_worker.pdf_text import Page, extract_pdf_text
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from pdf_extraction_samples import text_pdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    ByteStringObject,
    DecodedStreamObject,
    DictionaryObject,
    FloatObject,
    NameObject,
    NullObject,
    NumberObject,
    PdfObject,
    TextStringObject,
)

_TEXT = b"BT /F1 12 Tf 30 700 Td (Resume) Tj ET"
_LINK_TEXT = b"BT /F1 12 Tf 30 700 Td (github.com/ung-vien-mau) Tj ET"
_STAFF_PROOF = "synthetic-staff-proof-v1"


def _page(
    number: int,
    text: str,
    state: Literal["extracted", "textless", "omitted"] = "extracted",
) -> Page:
    reason: str | None = None
    if state == "textless":
        reason = "NO_TEXT_LAYER"
    elif state == "omitted":
        reason = "PAGE_LIMIT"
    return Page(page=number, state=state, text=text, reason=reason)


def _dictionary(**entries: str | int) -> DictionaryObject:
    return DictionaryObject(
        {
            NameObject(f"/{key}"): (
                NameObject(value) if isinstance(value, str) else NumberObject(value)
            )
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


def _raw_stream(data: bytes, attrs: bytes = b"") -> bytes:
    extra = (b" " + attrs) if attrs else b""
    return (
        f"<< /Length {len(data)}".encode("ascii") + extra + b" >>\nstream\n" + data + b"\nendstream"
    )


def _raw_pdf(objects: Mapping[int, bytes], *, root: int = 1, version: bytes = b"1.7") -> bytes:
    max_id = max(objects)
    body = bytearray(b"%PDF-" + version + b"\n")
    offsets: dict[int, int] = {}
    for number in range(1, max_id + 1):
        offsets[number] = len(body)
        body.extend(f"{number} 0 obj\n".encode("ascii"))
        body.extend(objects[number])
        body.extend(b"\nendobj\n")
    startxref = len(body)
    body.extend(f"xref\n0 {max_id + 1}\n0000000000 65535 f \n".encode("ascii"))
    for number in range(1, max_id + 1):
        body.extend(f"{offsets[number]:010d} 00000 n \n".encode("ascii"))
    trailer = f"trailer\n<< /Size {max_id + 1} /Root {root} 0 R >>\nstartxref\n{startxref}\n%%EOF\n"
    body.extend(trailer.encode("ascii"))
    return bytes(body)


def _link_annot(
    uri: PdfObject,
    *,
    rect: tuple[int, int, int, int] = (30, 695, 220, 715),
    extra: Mapping[str, PdfObject] | None = None,
) -> DictionaryObject:
    annot = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Link"),
            NameObject("/Rect"): ArrayObject([NumberObject(v) for v in rect]),
            NameObject("/A"): DictionaryObject(
                {
                    NameObject("/S"): NameObject("/URI"),
                    NameObject("/URI"): uri,
                }
            ),
        }
    )
    if extra:
        for key, value in extra.items():
            annot[NameObject(key)] = value
    return annot


def _simple_pdf(
    *,
    content: bytes = _TEXT,
    annots: Sequence[PdfObject] | None = None,
    page_extra: Mapping[str, PdfObject] | None = None,
    root_extra: Mapping[str, PdfObject] | None = None,
    resources_extra: Mapping[str, PdfObject] | None = None,
) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=600, height=800)
    resources = _resources()
    if resources_extra:
        for key, value in resources_extra.items():
            resources[NameObject(key)] = value
    page[NameObject("/Resources")] = resources
    page[NameObject("/Contents")] = writer._add_object(_stream(content))
    if annots is not None:
        page[NameObject("/Annots")] = ArrayObject([writer._add_object(item) for item in annots])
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


def _attach_links(data: bytes, annotations: Sequence[tuple[int, PdfObject]]) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(data)))
    grouped: dict[int, list[PdfObject]] = {}
    for page_number, annot in annotations:
        grouped.setdefault(page_number, []).append(annot)
    for page_number, items in grouped.items():
        page = writer.pages[page_number - 1]
        page[NameObject("/Annots")] = ArrayObject([writer._add_object(item) for item in items])
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _reject_pdf(data: bytes, code: str, *, pages: int = 10, characters: int = 50_000) -> None:
    with pytest.raises(PdfValidationError, match=f"^{code}$"):
        validate_pdf(data, pages, characters)


def _test_settings() -> Settings:
    config_path = Path(__file__).resolve().parents[2] / "infra" / "config" / "test.json"
    return Settings.model_validate_json(config_path.read_text(encoding="utf-8"))


def _pdf_record(
    document_id: UUID,
    *,
    removed_at: datetime | None = None,
    invalidated_at: datetime | None = None,
    security_state: str = "not_required",
) -> PdfRecord:
    return PdfRecord(
        id=document_id,
        document_id=document_id,
        revision=1,
        state="finalized",
        byte_count=512,
        content_digest="0" * 64,
        integrity_verified_at=datetime.now(UTC),
        security_state=security_state,
        parser_state="complete",
        removed_at=removed_at,
        invalidated_at=invalidated_at,
        file_name="cv-mau.pdf",
        page_count=1,
        version_number=1,
    )


class _FakeDocuments:
    def __init__(
        self,
        data: bytes,
        document_id: UUID,
        *,
        scanner_required: bool = False,
    ) -> None:
        self.policy = DocumentStoragePolicy(
            staging_capacity_bytes=64 * 1024 * 1024,
            free_reserve_bytes=0,
            intent_ttl_seconds=60,
            cleanup_batch_size=10,
            scanner_required=scanner_required,
        )
        self._data = data
        self._document_id = document_id
        self.read_calls = 0
        self.pdf_record_calls = 0
        self.with_verified_pdf_calls = 0
        self.record_outcome: PdfRecord | Exception = _pdf_record(document_id)
        self.verified_outcome: Exception | None = None

    def read(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        document: UUID,
        *,
        admitted_pdf: bool = False,
        max_read_bytes: int | None = None,
    ) -> bytes:
        del proof, candidate, candidate_revision, document, admitted_pdf, max_read_bytes
        self.read_calls += 1
        return self._data

    def pdf_record(
        self, proof: str, candidate: UUID, candidate_revision: int, document: UUID
    ) -> PdfRecord:
        del proof, candidate, candidate_revision, document
        self.pdf_record_calls += 1
        if isinstance(self.record_outcome, Exception):
            raise self.record_outcome
        return self.record_outcome

    def with_verified_pdf(
        self,
        proof: str,
        candidate: UUID,
        candidate_revision: int,
        document: UUID,
        action: Callable[[Any], object],
        *,
        max_bytes: int,
    ) -> object:
        del proof, candidate, candidate_revision, document, max_bytes
        self.with_verified_pdf_calls += 1
        if self.verified_outcome is not None:
            raise self.verified_outcome
        if isinstance(self.record_outcome, Exception):
            raise self.record_outcome
        if (
            self.record_outcome.removed_at is not None
            or self.record_outcome.invalidated_at is not None
            or self.record_outcome.security_state != "not_required"
        ):
            raise DocumentError("STORAGE_UNAVAILABLE")
        return action(None)


# ---------------------------------------------------------------------------
# 1. Malicious PDFs — parser & validation security
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("base_uri", "relative_uri"),
    [
        ("javascript:", "alert(1)"),
        ("file://attacker.invalid/share/", "cv.pdf"),
        ("https://evil.example/", "github.com/ung-vien-mau"),
    ],
)
def test_rejects_catalog_uri_base_scheme_bypass_and_spoofing(
    base_uri: str, relative_uri: str
) -> None:
    """V1-01: /Catalog /URI /Base must be rejected so relative URIs cannot smuggle schemes."""
    data = _simple_pdf(
        annots=[_link_annot(TextStringObject(relative_uri))],
        root_extra={
            "/URI": DictionaryObject({NameObject("/Base"): TextStringObject(base_uri)}),
        },
    )
    _reject_pdf(data, "PDF_UNSUPPORTED")


def _objstm_null_pdf(*, smuggle_catalog: bool) -> bytes:
    if smuggle_catalog:
        objstm_payload = (
            b"1 0 << /Type /Catalog /Pages 2 0 R null "
            b"/OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>"
        )
        uncompressed: dict[int, bytes] = {
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R >>"
            ),
            4: _raw_stream(_TEXT),
            5: _raw_stream(objstm_payload, b"/Type /ObjStm /N 1 /First 4"),
        }
        compressed = {1: (5, 0)}
        size = 7
        xref_id = 6
    else:
        objstm_payload = (
            b"6 0 << /S /URI /URI (https://github.com/ung-vien-mau) null "
            b"/Next << /S /Launch /F (calc.exe) >> >>"
        )
        uncompressed = {
            1: b"<< /Type /Catalog /Pages 2 0 R >>",
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R /Annots [7 0 R] >>"
            ),
            4: _raw_stream(_TEXT),
            5: _raw_stream(objstm_payload, b"/Type /ObjStm /N 1 /First 4"),
            7: b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] /A 6 0 R >>",
        }
        compressed = {6: (5, 0)}
        size = 9
        xref_id = 8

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
        if number in compressed:
            stream_id, index = compressed[number]
            entries.extend(pack(">BIH", 2, stream_id, index))
        else:
            entries.extend(pack(">BIH", 1, offsets[number], 0))
    entries.extend(pack(">BIH", 1, startxref, 0))
    doc.extend(f"{xref_id} 0 obj\n".encode("ascii"))
    doc.extend(
        _raw_stream(
            bytes(entries),
            f"/Type /XRef /Size {size} /W [1 4 2] /Root 1 0 R".encode("ascii"),
        )
    )
    doc.extend(f"\nendobj\nstartxref\n{startxref}\n%%EOF\n".encode("ascii"))
    return bytes(doc)


@pytest.mark.parametrize("smuggle_catalog", [False, True])
def test_rejects_objstm_null_truncated_action_and_catalog(smuggle_catalog: bool) -> None:
    """V1-02: /ObjStm dictionary truncated by bare `null` must not smuggle hidden actions."""
    _reject_pdf(_objstm_null_pdf(smuggle_catalog=smuggle_catalog), "PDF_CORRUPT")


def test_rejects_unanchored_link_in_outlines_pa_and_stream_link() -> None:
    """V1-07: URI actions outside page /Annots /Link (or in /PA / StreamObject) must fail."""
    # (a) Outline bookmark item (no /Type) carrying forged /Subtype /Link + /A /URI.
    outline_pdf = _raw_pdf(
        {
            1: b"<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>",
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R >>"
            ),
            4: _raw_stream(_TEXT),
            5: b"<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>",
            6: (
                b"<< /Title (Portfolio) /Parent 5 0 R /Subtype /Link "
                b"/A << /S /URI /URI (https://evil.example/bookmark) >> >>"
            ),
        }
    )
    _reject_pdf(outline_pdf, "PDF_UNSUPPORTED")

    # (b) /Link annotation storing a /URI action under /PA instead of /A.
    pa_annot = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Link"),
            NameObject("/Rect"): ArrayObject([NumberObject(v) for v in (30, 695, 220, 715)]),
            NameObject("/PA"): DictionaryObject(
                {
                    NameObject("/S"): NameObject("/URI"),
                    NameObject("/URI"): TextStringObject("https://evil.example/pa"),
                }
            ),
        }
    )
    _reject_pdf(_simple_pdf(annots=[pa_annot]), "PDF_UNSUPPORTED")

    # (c) StreamObject masquerading as a /Link annotation.
    stream_link_pdf = _raw_pdf(
        {
            1: b"<< /Type /Catalog /Pages 2 0 R >>",
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R /Annots [5 0 R] >>"
            ),
            4: _raw_stream(_TEXT),
            5: _raw_stream(
                b"",
                b"/Type /Annot /Subtype /Link /Rect [30 695 220 715] "
                b"/A << /S /URI /URI (https://example.com/stream-link) >>",
            ),
        }
    )
    _reject_pdf(stream_link_pdf, "PDF_UNSUPPORTED")


@pytest.mark.parametrize("action_name", [b"/GoTo3DView", b"/RichMediaExecute"])
def test_rejects_pdf20_actions_in_outlines(action_name: bytes) -> None:
    """V1-19: PDF 2.0 actions omitted from _ACTIVE_NAMES must be rejected."""
    data = _raw_pdf(
        {
            1: b"<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>",
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R >>"
            ),
            4: _raw_stream(_TEXT),
            5: b"<< /Type /Outlines /First 6 0 R /Last 6 0 R /Count 1 >>",
            6: b"<< /Title (Item) /Parent 5 0 R /A << /S " + action_name + b" /TA 1 0 R >> >>",
        }
    )
    _reject_pdf(data, "PDF_UNSUPPORTED")


def test_uri_control_bytes_and_utf16_rejected() -> None:
    """V1-03: /URI with C0 control byte 0x1B or UTF-16 encoding must be rejected."""
    utf16_le_no_bom = "https://example.com".encode("utf-16-le")
    utf16_be_bom = codecs.BOM_UTF16_BE + "https://example.com".encode("utf-16-be")
    payloads = [
        b"(https://example.com/\x1b[31m)",
        b"<" + utf16_le_no_bom.hex().encode("ascii") + b">",
        b"<" + utf16_be_bom.hex().encode("ascii") + b">",
    ]
    for uri_token in payloads:
        data = _raw_pdf(
            {
                1: b"<< /Type /Catalog /Pages 2 0 R >>",
                2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
                3: (
                    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                    b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                    b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R /Annots [5 0 R] >>"
                ),
                4: _raw_stream(_TEXT),
                5: (
                    b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] "
                    b"/A << /S /URI /URI " + uri_token + b" >> >>"
                ),
            }
        )
        _reject_pdf(data, "PDF_UNSUPPORTED")


def test_dag_shared_annots_bounded_and_respects_max_pages() -> None:
    """V1-06: Shared /Annots DAG across pages must not amplify CPU/RAM or ignore max_pages."""
    long_url = "https://example.com/" + "a" * 2027
    page_count = 10
    kids = b" ".join(f"{10 + index} 0 R".encode("ascii") for index in range(page_count))
    objects: dict[int, bytes] = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: f"<< /Type /Pages /Count {page_count} /Kids [".encode("ascii") + kids + b"] >>",
        3: _raw_stream(_TEXT),
        4: (b"<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>"),
        5: (
            b"<< /Type /Annot /Subtype /Link /Rect [30 695 220 715] "
            b"/A << /S /URI /URI ( " + long_url.encode("ascii") + b") >> >>"
        ),
        6: b"[" + b" ".join([b"5 0 R"] * 10_000) + b"]",
    }
    for number in range(7, 10):
        objects[number] = b"null"
    for index in range(page_count):
        objects[10 + index] = (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
            b"/Resources 4 0 R /Contents 3 0 R /Annots 6 0 R >>"
        )
    data = _raw_pdf(objects)

    try:
        validate_pdf(data, page_count, 50_000)
    except PdfValidationError as exc:
        assert exc.code == "PDF_COMPLEXITY_LIMIT"
        return

    scanned = run_link_scan(data, max_pages=1, max_characters=50_000, timeout_ms=2_500)
    assert [(item.kind, item.url, item.page) for item in scanned.links] == [
        ("web", long_url, 1),
    ]


def test_malformed_cropbox_rejected_at_upload() -> None:
    """V1-20: Malformed /CropBox must fail upload validation instead of crashing extraction."""
    data = _simple_pdf(
        page_extra={"/CropBox": ArrayObject([NumberObject(0), NumberObject(0)])},
    )
    _reject_pdf(data, "PDF_CORRUPT")


def test_hidden_links_and_omitted_page_links_not_extracted() -> None:
    """V1-21: Hidden/NoView/zero-area/off-page links and omitted-page links must not surface."""
    hidden_annots = [
        _link_annot(
            TextStringObject("https://github.com/hidden-flag"),
            extra={"/F": NumberObject(2)},
        ),
        _link_annot(
            TextStringObject("https://github.com/noview-flag"),
            extra={"/F": NumberObject(32)},
        ),
        _link_annot(
            TextStringObject("https://github.com/zero-rect"),
            rect=(0, 0, 0, 0),
        ),
        _link_annot(
            TextStringObject("https://github.com/off-page"),
            rect=(-100, -100, -50, -50),
        ),
    ]
    hidden_pdf = _simple_pdf(annots=hidden_annots)
    scanned = run_link_scan(hidden_pdf, max_pages=5, max_characters=50_000, timeout_ms=10_000)
    assert scanned.links == []

    # Page 2 exceeds max_characters (state == "omitted", reason == "TEXT_LIMIT").
    two_page = text_pdf([("Trang mot " + "a" * 80,), ("Trang hai " + "b" * 80,)])
    two_page_linked = _attach_links(
        two_page,
        [(2, _link_annot(TextStringObject("https://github.com/omitted-page-user")))],
    )
    scanned_limited = run_link_scan(
        two_page_linked, max_pages=5, max_characters=100, timeout_ms=10_000
    )
    assert scanned_limited.links == []


def test_hex_names_cycles_next_widget_and_stream_action_blocked() -> None:
    """Defensive regression: hex-encoded names, reference cycles, /Next, /Widget, Stream action."""
    # Hex-encoded malicious names: /#4FpenAction (/OpenAction), /#4AS (/JS), /#4Caunch (/Launch),
    # and /#55RI (/URI) carrying javascript:.
    for open_action in (
        b"<< /S /#4Caunch /F (calc.exe) >>",
        b"<< /S /JavaScript /#4AS (app.alert(1)) >>",
    ):
        hex_open_action = _raw_pdf(
            {
                1: b"<< /Type /Catalog /Pages 2 0 R /#4FpenAction " + open_action + b" >>",
                2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
                3: (
                    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                    b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                    b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R >>"
                ),
                4: _raw_stream(_TEXT),
            }
        )
        _reject_pdf(hex_open_action, "PDF_UNSUPPORTED")

    hex_unsafe_uri = _raw_pdf(
        {
            1: b"<< /Type /Catalog /Pages 2 0 R >>",
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R /Annots [5 0 R] >>"
            ),
            4: _raw_stream(_TEXT),
            5: (
                b"<< /Type /Annot /Subtype /#4Cink /Rect [30 695 220 715] "
                b"/#41 << /S /#55RI /#55RI (javascript:alert(1)) >> >>"
            ),
        }
    )
    _reject_pdf(hex_unsafe_uri, "PDF_UNSUPPORTED")

    # Benign hex-encoded /#4Cink + /#41 + /#55RI is properly decoded and scanned.
    hex_safe_uri = _raw_pdf(
        {
            1: b"<< /Type /Catalog /Pages 2 0 R >>",
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R /Annots [5 0 R] >>"
            ),
            4: _raw_stream(_TEXT),
            5: (
                b"<< /Type /Annot /Subtype /#4Cink /Rect [30 695 220 715] "
                b"/#41 << /S /#55RI /#55RI (https://github.com/ung-vien-mau) >> >>"
            ),
        }
    )
    assert validate_pdf(hex_safe_uri, 1, 100) == 1
    assert link_targets(hex_safe_uri) == [(1, "https://github.com/ung-vien-mau")]

    # Indirect-object self-cycle and 2-hop cycle in /A, plus missing xref reference.
    for extra_objs in (
        {5: b"<< /Type /Annot /Subtype /Link /A 6 0 R >>", 6: b"6 0 R"},
        {5: b"<< /Type /Annot /Subtype /Link /A 6 0 R >>", 6: b"7 0 R", 7: b"6 0 R"},
        {5: b"<< /Type /Annot /Subtype /Link /A 99 0 R >>"},
    ):
        cycle_pdf = _raw_pdf(
            {
                1: b"<< /Type /Catalog /Pages 2 0 R >>",
                2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
                3: (
                    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                    b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                    b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R /Annots [5 0 R] >>"
                ),
                4: _raw_stream(_TEXT),
                **extra_objs,
            }
        )
        _reject_pdf(cycle_pdf, "PDF_CORRUPT")

    # /Next chained action on a /Link /URI action is blocked.
    chained = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Link"),
            NameObject("/Rect"): ArrayObject([NumberObject(v) for v in (30, 695, 220, 715)]),
            NameObject("/A"): DictionaryObject(
                {
                    NameObject("/S"): NameObject("/URI"),
                    NameObject("/URI"): TextStringObject("https://example.com"),
                    NameObject("/Next"): _dictionary(S="/Launch"),
                }
            ),
        }
    )
    _reject_pdf(_simple_pdf(annots=[chained]), "PDF_UNSUPPORTED")

    # Widget annotation with /A /URI and StreamObject masquerading as /Action.
    widget = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Widget"),
            NameObject("/A"): DictionaryObject(
                {
                    NameObject("/S"): NameObject("/URI"),
                    NameObject("/URI"): TextStringObject("https://example.com"),
                }
            ),
        }
    )
    _reject_pdf(_simple_pdf(annots=[widget]), "PDF_UNSUPPORTED")

    stream_action_pdf = _raw_pdf(
        {
            1: b"<< /Type /Catalog /Pages 2 0 R >>",
            2: b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
            3: (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> /Contents 4 0 R /Annots [5 0 R] >>"
            ),
            4: _raw_stream(_TEXT),
            5: b"<< /Type /Annot /Subtype /Link /A 6 0 R >>",
            6: _raw_stream(b"", b"/S /URI /URI (https://example.com)"),
        }
    )
    _reject_pdf(stream_action_pdf, "PDF_UNSUPPORTED")


# ---------------------------------------------------------------------------
# 2. Spoofed addresses, IDN, IP obfuscation, and DoS / ReDoS
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "address",
    [
        # V1-04: WHATWG bare `0x` (= 0) IPv4 bypasses.
        "http://127.0x.0x.0x1:8127/",
        "http://0x7f.0x.0x1/",
        "http://0177.0x.0x1/",
        "http://192.168.0x.0x1/",
        "http://0x.0x.0x.0x/",
        "http://127.0x.0x1/",
        "127.0x.0x.0x1/cv",
        # Standard decimal, hex, octal, shortened, IPv6, and fullwidth IP obfuscations.
        "http://0/",
        "http://4294967295/",
        "http://0x7f000001/",
        "http://0x7f.0x0.0x0.0x1/",
        "http://0X7F.0.0.1/",
        "http://0177.0.0.1/",
        "http://017700000001/",
        "http://127.1/",
        "http://127.0.1/",
        "http://[::ffff:127.0.0.1]/",
        "http://[fe80::1%25eth0]/",
        "http://127\u30020\u30020\u30021/",
        "http://\uff11\uff12\uff17\uff0e\uff10\uff0e\uff10\uff0e\uff11/",
    ],
)
def test_whatwg_bare_hex_and_all_ip_obfuscations_rejected(address: str) -> None:
    """V1-04: Every IP literal form (including WHATWG bare `0x`) must be rejected."""
    assert normalized_url(address) is None


def test_hex_looking_real_domain_remains_allowed() -> None:
    """Positive control: a real domain whose non-final label is `0x7f` stays valid."""
    assert normalized_url("https://0x7f.com/x") == "https://0x7f.com/x"


def test_homoglyphs_idna2008_bidi_and_percent_nul() -> None:
    """Homoglyphs normalize to punycode `web`; bidi/NUL/NFKC-dot/IDNA2003 drift rejected."""
    # Cyrillic i (U+0456) and Cyrillic soft sign / lookalikes must never classify as github.
    homoglyphs = (
        "https://g\u0456thub.com/ung-vien-mau",
        "https://githu\u042c.com/ung-vien-mau",
        "https://\u0430\u0440\u0440\u04cf\u0435.com/cv",
    )
    found = find_links([_page(1, " ".join(homoglyphs))], [])
    assert len(found.links) == len(homoglyphs)
    for item in found.links:
        assert item.url.isascii()
        assert "xn--" in item.url
        assert item.kind == "web"
        assert item.account is None

    # Literal bidi override / isolate characters are rejected.
    for bidi in (
        "https://example.com/\u202efdp.exe",
        "https://\u2066github.com\u2069/ung-vien-mau",
        "https://example.com/\u202bcv",
    ):
        assert normalized_url(bidi) is None

    # V1-25: IDNA2008 (ß must not silently collapse to distinct domain `strasse.de`),
    # U+2024 ONE DOT LEADER must not synthesize `github.com`, and %00/%0d%0a rejected.
    assert normalized_url("https://stra\u00dfe.de/cv") != "https://strasse.de/cv"
    assert normalized_url("https://github\u2024com/ung-vien-mau") is None
    assert normalized_url("https://example.com/a%00b") is None
    assert normalized_url("https://example.com/a%0d%0ab") is None


def test_non_default_ports_not_classified_as_github_or_linkedin() -> None:
    """V1-17: Non-default ports on github.com/linkedin.com must not authorize GitHub accounts."""
    for url in (
        "https://github.com:8443/ung-vien-mau",
        "http://github.com:8080/ung-vien-mau",
        "https://linkedin.com:8443/in/ung-vien-mau",
    ):
        found = find_links([_page(1, url)], [])
        assert len(found.links) == 1
        assert found.links[0].kind == "web"
        assert found.links[0].account is None
    assert github_account("https://github.com:8443/ung-vien-mau") is None
    assert github_account("http://github.com:8080/ung-vien-mau") is None

    # Default ports are stripped and remain classified normally.
    assert github_account("https://github.com:443/ung-vien-mau") == "ung-vien-mau"
    assert github_account("http://github.com:80/ung-vien-mau") == "ung-vien-mau"


@pytest.mark.parametrize(
    "snippet",
    [
        "github.com@evil.example/user",
        "github.com:443@evil.example/user",
        "alice.github.io@company.com",
        "team.linkedin.com@example.com",
        "github.com.\u0440\u0444/attacker",
        "github.com.\u00f4ng.vn/attacker",
        "github.com:999999/x",
        "github.com:notaport/x",
        "evil.example?redirect=github.com/attacker",
        "evil.example#github.com/attacker",
        "evil.example?github.com/attacker",
        "javascript:github.com/attacker",
        "mailto:github.com/attacker",
        "data:text/html,github.com/attacker",
        r"C:\projects\github.com",
        r"\\server\github.com\share",
    ],
)
def test_text_link_boundary_spoofing_rejected(snippet: str) -> None:
    """V1-16: Emails, @ userinfo, IDN-TLD spoofs, query params, and non-HTTP schemes ignored."""
    found = find_links([_page(1, snippet)], [])
    assert found.links == []


@pytest.mark.parametrize(
    "address",
    [
        "example.com:0/x",
        "example.com:999999999/x",
        "user.name@evil.com:80",
        "com.evil.app:1234/open",
        r"http:\\server\share\payload.exe",
        "https:javascript:alert(1)",
        r"/\evil.com/share",
        "/Windows/System32/cmd.exe",
        "../../../Windows/win.ini",
        r"https://evil.com/a\b",
    ],
)
def test_allowed_address_rejects_unsafe_schemes_ports_and_paths(address: str) -> None:
    """V1-19: Upload-time allowed_address must reject bad ports, backslashes, and local paths."""
    assert allowed_address(address) is False


def test_strip_trailing_and_regex_stay_linear_under_adversarial_input() -> None:
    """V1-05: Adversarial trailing punctuation and dotted labels must finish in linear time."""
    trailing_bomb = "https://a.co/" + ")" * 50_000
    start = time.monotonic()
    found = find_links([_page(1, trailing_bomb)], [])
    elapsed = time.monotonic() - start
    assert elapsed < 0.25, f"_strip_trailing took {elapsed:.2f}s on 50k trailing ')'"
    assert [item.url for item in found.links] == ["https://a.co/"]

    dotted_bomb = "a." * 50_000 + "github.com.evil.example"
    start = time.monotonic()
    found_dotted = find_links([_page(1, dotted_bomb)], [])
    elapsed_dotted = time.monotonic() - start
    assert elapsed_dotted < 0.5, f"_TEXT_LINK took {elapsed_dotted:.2f}s on dotted chain"
    assert found_dotted.links == []


# ---------------------------------------------------------------------------
# 3. Real-world PDFs (Word, Google Docs, Canva, LaTeX, Chrome), wraps & Vietnamese
# ---------------------------------------------------------------------------


def test_raw_utf8_uri_annotation_preserves_vietnamese_without_mojibake() -> None:
    """V1-03: Raw UTF-8 /URI bytes (Chrome/Canva/Docs) must decode as UTF-8, not PDFDocEncoding."""
    path_url = "https://example.com/h\u1ed3-s\u01a1"
    idn_url = "https://m\u1eabu.example.com/cv"
    data = _simple_pdf(
        annots=[
            _link_annot(ByteStringObject(path_url.encode("utf-8"))),
            _link_annot(ByteStringObject(idn_url.encode("utf-8"))),
        ]
    )
    assert validate_pdf(data, 1, 100) == 1
    assert link_targets(data) == [(1, path_url), (1, idn_url)]

    scanned = run_link_scan(data, max_pages=1, max_characters=100, timeout_ms=10_000)
    expected_idn = "m\u1eabu".encode("idna").decode("ascii")
    encoded_path = quote("h\u1ed3-s\u01a1", safe="-")
    assert [item.url for item in scanned.links] == [
        f"https://example.com/{encoded_path}",
        f"https://{expected_idn}.example.com/cv",
    ]


@pytest.mark.parametrize(
    "case",
    [
        "graphic-form",
        "link-ap",
        "translucent-bg",
        "hollow-border",
        "annots-null",
        "unmapped-icon",
    ],
)
def test_real_world_pdf_constructs_preserve_plain_text_links(case: str) -> None:
    """V1-09 & V1-21: Real Canva/Word/Docs/Chrome/LaTeX PDFs must not drop plain-text links."""
    if case == "graphic-form":
        writer = PdfWriter()
        page = writer.add_blank_page(width=600, height=800)
        form = _stream(b"0 0 10 10 re f", Type="/XObject", Subtype="/Form")
        form[NameObject("/BBox")] = ArrayObject([NumberObject(v) for v in (0, 0, 10, 10)])
        resources = _resources()
        resources[NameObject("/XObject")] = DictionaryObject(
            {NameObject("/Fm"): writer._add_object(form)}
        )
        page[NameObject("/Resources")] = resources
        page[NameObject("/Contents")] = writer._add_object(_stream(b"/Fm Do\n" + _LINK_TEXT))
        buf = BytesIO()
        writer.write(buf)
        data = buf.getvalue()
    elif case == "link-ap":
        writer = PdfWriter()
        page = writer.add_blank_page(width=600, height=800)
        page[NameObject("/Resources")] = _resources()
        page[NameObject("/Contents")] = writer._add_object(_stream(_LINK_TEXT))
        ap = _stream(b"", Type="/XObject", Subtype="/Form")
        ap[NameObject("/BBox")] = ArrayObject([NumberObject(v) for v in (0, 0, 100, 20)])
        annot = _link_annot(
            TextStringObject("https://example.com/cv"),
            extra={"/AP": DictionaryObject({NameObject("/N"): writer._add_object(ap)})},
        )
        page[NameObject("/Annots")] = ArrayObject([writer._add_object(annot)])
        buf = BytesIO()
        writer.write(buf)
        data = buf.getvalue()
    elif case == "translucent-bg":
        gs = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/ExtGState"),
                NameObject("/ca"): FloatObject(0.5),
            }
        )
        data = _simple_pdf(
            content=b"q /GS1 gs 0 0 150 800 re f Q\n" + _LINK_TEXT,
            resources_extra={"/ExtGState": DictionaryObject({NameObject("/GS1"): gs})},
        )
    elif case == "hollow-border":
        data = _simple_pdf(content=_LINK_TEXT + b"\n20 690 250 30 re S")
    elif case == "annots-null":
        data = _simple_pdf(content=_LINK_TEXT, page_extra={"/Annots": NullObject()})
    else:
        writer = PdfWriter()
        page = writer.add_blank_page(width=600, height=800)
        cmap = _stream(
            b"begincmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n"
            b"1 beginbfchar\n<01> <fffd>\nendbfchar\nendcmap\n"
        )
        font = _dictionary(Type="/Font", Subtype="/Type1", BaseFont="/Helvetica")
        font[NameObject("/ToUnicode")] = writer._add_object(cmap)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
        )
        page[NameObject("/Contents")] = writer._add_object(
            _stream(b"BT /F1 12 Tf 30 700 Td <01> Tj 0 -20 Td (github.com/ung-vien-mau) Tj ET")
        )
        buf = BytesIO()
        writer.write(buf)
        data = buf.getvalue()

    assert validate_pdf(data, 1, 500) == 1
    scanned = run_link_scan(data, max_pages=1, max_characters=500, timeout_ms=10_000)
    assert any(
        item.kind == "github"
        and item.url == "https://github.com/ung-vien-mau"
        and item.account == "ung-vien-mau"
        for item in scanned.links
    )


def test_inherited_mediabox_and_resources_from_pages_node() -> None:
    """V1-20: ISO 32000-1 inherited /MediaBox and /Resources on /Pages must be accepted."""
    data = _raw_pdf(
        {
            1: b"<< /Type /Catalog /Pages 2 0 R >>",
            2: (
                b"<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 600 800] "
                b"/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 "
                b"/BaseFont /Helvetica >> >> >> >>"
            ),
            3: b"<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
            4: _raw_stream(_LINK_TEXT),
        }
    )
    assert validate_pdf(data, 1, 500) == 1
    pages = extract_pdf_text(data, max_pages=1, max_text_characters=500)
    assert pages[0]["state"] == "extracted"
    scanned = run_link_scan(data, max_pages=1, max_characters=500, timeout_ms=10_000)
    assert [(item.kind, item.url, item.account) for item in scanned.links] == [
        ("github", "https://github.com/ung-vien-mau", "ung-vien-mau"),
    ]


def test_wrapped_urls_do_not_truncate_duplicate_or_misattribute_github() -> None:
    """V1-10: Line-wrapped URLs must not create phantom 404 links or wrong GitHub accounts."""
    # Annotated GitHub URL broken across sidebar lines must never attribute `nguyenvan`.
    wrapped_gh = find_links(
        [_page(1, "https://github.com/nguyenvan\nanh/cv-app")],
        [(1, "https://github.com/nguyenvananh/cv-app")],
    )
    assert [(item.url, item.account) for item in wrapped_gh.links] == [
        ("https://github.com/nguyenvananh/cv-app", "nguyenvananh"),
    ]

    # Annotated LinkedIn URL broken at a hyphen must not emit a second broken 404 link.
    wrapped_li = find_links(
        [_page(1, "https://www.linkedin.com/in/nguyen-van-\nanh-a1b2c3/")],
        [(1, "https://www.linkedin.com/in/nguyen-van-anh-a1b2c3/")],
    )
    assert [item.url for item in wrapped_li.links] == [
        "https://www.linkedin.com/in/nguyen-van-anh-a1b2c3/",
    ]

    # Plain-text URL wrapped after trailing slash or hyphen keeps full path/account.
    plain_wrap = find_links(
        [_page(1, "https://github.com/ung-vien-mau/\ndu-an-quan-ly-ban-hang")],
        [],
    )
    assert [item.url for item in plain_wrap.links] == [
        "https://github.com/ung-vien-mau/du-an-quan-ly-ban-hang",
    ]


def test_invisible_format_chars_and_pua_icons_do_not_drop_links() -> None:
    """V1-14: FontAwesome PUA icons and benign zero-width spaces must not destroy valid links."""
    text = (
        "https://demo.vercel.app\uf08e "
        "github.com/ung-vien-mau\uf08clinkedin.com/in/ung-vien-mau "
        "https://github.com/\u200bung-vien-hai "
        "https://example.com/du\u00adan"
    )
    found = find_links([_page(1, text)], [])
    urls = {item.url for item in found.links}
    assert {
        "https://demo.vercel.app",
        "https://github.com/ung-vien-mau",
        "https://linkedin.com/in/ung-vien-mau",
        "https://github.com/ung-vien-hai",
        "https://example.com/duan",
    }.issubset(urls)

    # Zero-width space pasted into a Word/Docs /URI annotation must not reject the whole CV.
    zwsp_pdf = _simple_pdf(
        annots=[
            _link_annot(
                ByteStringObject("https://linkedin.com/in/ung-vien-mau\u200b".encode("utf-8"))
            )
        ]
    )
    assert validate_pdf(zwsp_pdf, 1, 100) == 1
    scanned = run_link_scan(zwsp_pdf, max_pages=1, max_characters=100, timeout_ms=10_000)
    assert [item.url for item in scanned.links] == ["https://linkedin.com/in/ung-vien-mau"]


def test_smart_quotes_bullets_dashes_and_balanced_brackets() -> None:
    """V1-15: Typographic quotes, bullets, en-dashes, and balanced `[...]` must not corrupt URLs."""
    text = (
        "\u201chttps://github.com/ung-vien-mau\u201d "
        "\u201chttps://demo-mau.vercel.app\u201d "
        "\u2018www.example.com\u2019 "
        "\u300chttps://example.com/cv\u300d "
        "github.com/ung-vien-hai\u2022linkedin.com/in/ung-vien-hai "
        "https://github.com/ung-vien-ba\u2013D\u1ef1-\u00e1n "
        "[https://example.com/arr[0]]"
    )
    found = find_links([_page(1, text)], [])
    by_url = {item.url: item for item in found.links}
    assert by_url["https://github.com/ung-vien-mau"].account == "ung-vien-mau"
    assert by_url["https://github.com/ung-vien-hai"].account == "ung-vien-hai"
    assert by_url["https://github.com/ung-vien-ba"].account == "ung-vien-ba"
    assert "https://linkedin.com/in/ung-vien-hai" in by_url
    assert "https://demo-mau.vercel.app" in by_url
    assert "https://www.example.com" in by_url
    assert "https://example.com/cv" in by_url
    assert "https://example.com/arr[0]" in by_url


def test_vietnamese_nfc_nfd_percent_case_and_edge_cases() -> None:
    """V1-23 & V1-26: NFD/NFC and %xx dedup, tight prefixes, relative files, GitHub /users/."""
    nfd_path = "https://example.com/ho\u0302\u0300-so\u031b"
    nfc_path = "https://example.com/h\u1ed3-s\u01a1"
    lower_pct = "https://www.linkedin.com/in/nguy%e1%bb%85n-v%c4%83n-a/"
    raw_vn = "https://www.linkedin.com/in/nguy\u1ec5n-v\u0103n-a/"
    found = find_links(
        [_page(1, f"{nfc_path} {raw_vn}")],
        [(1, nfd_path), (1, lower_pct)],
    )
    assert len(found.links) == 2
    assert {item.url for item in found.links} == {
        "https://example.com/h%E1%BB%93-s%C6%A1",
        "https://www.linkedin.com/in/nguy%E1%BB%85n-v%C4%83n-a/",
    }

    # Tight prefix delimiters before explicit https://.
    tight = find_links(
        [_page(1, "-https://github.com/ung-vien-mau Portfolio/https://demo.vercel.app")],
        [],
    )
    assert {item.url for item in tight.links} == {
        "https://github.com/ung-vien-mau",
        "https://demo.vercel.app",
    }

    # Schemeless relative filename must not turn into a fake https:// domain.
    assert normalized_url("portfolio.html") is None
    assert normalized_url("resume.pdf") is None

    # Reserved GitHub `/users/<name>/projects/1` must not extract account="users".
    assert github_account("https://github.com/users/ung-vien-mau/projects/1") != "users"


# ---------------------------------------------------------------------------
# 4. Concurrency, mid-flight consent revocation, and API/boundary guards
# ---------------------------------------------------------------------------


def test_concurrent_requests_do_not_read_pdf_before_slot_acquisition(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """V1-12: Busy second request must not read full PDF into RAM before acquiring a scan slot."""
    settings = _test_settings()
    resources = settings.resources.model_copy(update={"worker_concurrency": 1})
    doc_id = uuid4()
    cand_id = uuid4()
    fake_docs = _FakeDocuments(text_pdf([("github.com/ung-vien-mau",)]), doc_id)
    reader = CvLinkReader(cast(Documents, fake_docs), resources)

    entered = threading.Event()
    release = threading.Event()

    def slow_scan(*args: Any, **kwargs: Any) -> CvLinks:
        del args, kwargs
        entered.set()
        assert release.wait(timeout=5)
        return CvLinks(
            links=[
                CvLink(
                    kind="github",
                    url="https://github.com/ung-vien-mau",
                    page=1,
                    account="ung-vien-mau",
                )
            ],
            omitted=0,
        )

    monkeypatch.setattr(scan, "run_link_scan", slow_scan)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(reader.read, _STAFF_PROOF, cand_id, 1, doc_id)
        try:
            assert entered.wait(timeout=5)
            with pytest.raises(DocumentError, match="^PDF_EXTRACTION_BUSY$"):
                reader.read(_STAFF_PROOF, cand_id, 1, doc_id)
            assert fake_docs.read_calls == 1
        finally:
            release.set()
        assert len(first.result(timeout=5).links) == 1


def test_concurrent_link_scans_respect_temp_capacity_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """V1-12: CvLinkReader concurrency must be bounded by temp_capacity_bytes // byte_limit."""
    settings = _test_settings()
    byte_limit = 10 * 1024 * 1024
    resources: Resources = settings.resources.model_copy(
        update={
            "worker_concurrency": 4,
            "max_pdf_bytes": byte_limit,
            "temp_capacity_bytes": 2 * byte_limit,
        }
    )
    doc_id = uuid4()
    cand_id = uuid4()
    fake_docs = _FakeDocuments(text_pdf([("github.com/ung-vien-mau",)]), doc_id)
    reader = CvLinkReader(cast(Documents, fake_docs), resources)

    lock = threading.Lock()
    active = 0
    peak = 0
    release = threading.Event()
    reached_two = threading.Event()

    def bounded_scan(*args: Any, **kwargs: Any) -> CvLinks:
        nonlocal active, peak
        del args, kwargs
        with lock:
            active += 1
            peak = max(peak, active)
            if active >= 2:
                reached_two.set()
        try:
            release.wait(timeout=0.3)
            return CvLinks(links=[], omitted=0)
        finally:
            with lock:
                active -= 1

    monkeypatch.setattr(scan, "run_link_scan", bounded_scan)

    def call_once() -> str:
        try:
            reader.read(_STAFF_PROOF, cand_id, 1, doc_id)
            return "ok"
        except DocumentError as exc:
            return str(exc)

    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(call_once) for _ in range(4)]
        reached_two.wait(timeout=2)
        time.sleep(0.05)
        release.set()
        outcomes = [future.result(timeout=5) for future in futures]

    assert peak <= 2
    assert outcomes.count("ok") >= 2


def test_links_route_coordinates_with_authentication_boundary_pdf_slots(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """V1-12: GET .../links must share AuthenticationBoundary's pdf_requests slot budget."""
    base = _test_settings()
    settings = base.model_copy(
        update={
            "network": base.network.model_copy(update={"request_timeout_ms": 100}),
            "resources": base.resources.model_copy(
                update={"worker_concurrency": 1, "worker_queue_size": 1}
            ),
        }
    )
    doc_id = uuid4()
    cand_id = uuid4()
    fake_docs = _FakeDocuments(text_pdf([("github.com/ung-vien-mau",)]), doc_id)
    reader = CvLinkReader(cast(Documents, fake_docs), settings.resources)

    monkeypatch.setattr(
        scan,
        "run_link_scan",
        lambda *args, **kwargs: CvLinks(links=[], omitted=0),
    )

    async def exercise() -> int:
        pdf_requests = pdf_slots(settings.resources)
        app = FastAPI()
        app.add_middleware(
            AuthenticationBoundary,
            settings=settings,
            max_bytes=65_536,
            pdf_requests=pdf_requests,
        )
        app.include_router(cv_links_router(reader))
        app.add_exception_handler(DocumentError, pdf_error)

        await pdf_requests.acquire()
        try:
            async with AsyncClient(
                transport=ASGITransport(app=app),
                base_url=settings.network.api_origin,
            ) as client:
                response = await client.get(
                    f"/staff/v1/candidates/{cand_id}/pdfs/{doc_id}/links?revision=1",
                    headers={"Authorization": f"Bearer {_STAFF_PROOF}"},
                )
                return response.status_code
        finally:
            pdf_requests.release()

    assert asyncio.run(exercise()) == 503


def test_mid_scan_on_disk_tampering_caught_by_verified_pdf_check(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """V1-18: Post-scan re-verification must use with_verified_pdf to catch on-disk tampering."""
    settings = _test_settings()
    doc_id = uuid4()
    cand_id = uuid4()
    fake_docs = _FakeDocuments(text_pdf([("github.com/ung-vien-mau",)]), doc_id)
    reader = CvLinkReader(cast(Documents, fake_docs), settings.resources)

    def tamper_during_scan(*args: Any, **kwargs: Any) -> CvLinks:
        del args, kwargs
        # DB row still looks live via pdf_record, while on-disk probe via with_verified_pdf fails.
        fake_docs.verified_outcome = DocumentError("STORAGE_UNAVAILABLE")
        return CvLinks(
            links=[
                CvLink(
                    kind="github",
                    url="https://github.com/ung-vien-mau",
                    page=1,
                    account="ung-vien-mau",
                )
            ],
            omitted=0,
        )

    monkeypatch.setattr(scan, "run_link_scan", tamper_during_scan)
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        reader.read(_STAFF_PROOF, cand_id, 1, doc_id)


@pytest.mark.parametrize(
    ("post_outcome", "expected_status", "expected_code"),
    [
        (DocumentError("STORAGE_DENIED"), 403, "STORAGE_DENIED"),
        (DocumentError("STORAGE_NOT_FOUND"), 404, "STORAGE_NOT_FOUND"),
        (DocumentError("STORAGE_CONFLICT"), 409, "STORAGE_CONFLICT"),
        (DocumentError("AUTH_DENIED"), 401, "AUTH_DENIED"),
        ("removed", 409, "STORAGE_UNAVAILABLE"),
        ("invalidated", 409, "STORAGE_UNAVAILABLE"),
        ("quarantined", 409, "STORAGE_UNAVAILABLE"),
    ],
)
def test_mid_scan_consent_and_lifecycle_revocation_never_leaks_urls(
    monkeypatch: pytest.MonkeyPatch,
    post_outcome: DocumentError | str,
    expected_status: int,
    expected_code: str,
) -> None:
    """Mid-scan revocation/removal/expiration must block response with zero URL leakage."""
    settings = _test_settings()
    doc_id = uuid4()
    cand_id = uuid4()
    fake_docs = _FakeDocuments(text_pdf([("github.com/ung-vien-bi-mat",)]), doc_id)
    reader = CvLinkReader(cast(Documents, fake_docs), settings.resources)

    def revoke_during_scan(*args: Any, **kwargs: Any) -> CvLinks:
        del args, kwargs
        if isinstance(post_outcome, DocumentError):
            fake_docs.record_outcome = post_outcome
        elif post_outcome == "removed":
            fake_docs.record_outcome = _pdf_record(doc_id, removed_at=datetime.now(UTC))
        elif post_outcome == "invalidated":
            fake_docs.record_outcome = _pdf_record(doc_id, invalidated_at=datetime.now(UTC))
        else:
            fake_docs.record_outcome = _pdf_record(doc_id, security_state="quarantined")
        return CvLinks(
            links=[
                CvLink(
                    kind="github",
                    url="https://github.com/ung-vien-bi-mat",
                    page=1,
                    account="ung-vien-bi-mat",
                )
            ],
            omitted=0,
        )

    monkeypatch.setattr(scan, "run_link_scan", revoke_during_scan)

    app = FastAPI()
    app.add_middleware(
        AuthenticationBoundary,
        settings=settings,
        max_bytes=65_536,
        pdf_requests=pdf_slots(settings.resources),
    )
    app.include_router(cv_links_router(reader))
    app.add_exception_handler(DocumentError, pdf_error)

    with TestClient(app) as client:
        response = client.get(
            f"/staff/v1/candidates/{cand_id}/pdfs/{doc_id}/links?revision=1",
            headers={"Authorization": f"Bearer {_STAFF_PROOF}"},
        )
    assert response.status_code == expected_status
    assert response.json()["code"] == expected_code
    assert "ung-vien-bi-mat" not in response.text
    assert "github.com" not in response.text
    assert response.headers.get("cache-control") == "no-store"
    assert response.headers.get("x-content-type-options") == "nosniff"


def test_scanner_required_blocks_before_scan_and_worker_timeout_releases_slot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Scanner-required policy blocks before scanning; worker timeout never leaks a slot."""
    settings = _test_settings()
    resources = settings.resources.model_copy(update={"worker_concurrency": 1})
    doc_id = uuid4()
    cand_id = uuid4()

    quarantined_docs = _FakeDocuments(
        text_pdf([("github.com/ung-vien-mau",)]), doc_id, scanner_required=True
    )
    quarantined_reader = CvLinkReader(cast(Documents, quarantined_docs), resources)
    called = False

    def should_not_run(*args: Any, **kwargs: Any) -> CvLinks:
        nonlocal called
        del args, kwargs
        called = True
        return CvLinks(links=[], omitted=0)

    monkeypatch.setattr(scan, "run_link_scan", should_not_run)
    with pytest.raises(DocumentError, match="^STORAGE_SECURITY_CHECK_REQUIRED$"):
        quarantined_reader.read(_STAFF_PROOF, cand_id, 1, doc_id)
    assert called is False
    assert quarantined_docs.read_calls == 0

    healthy_docs = _FakeDocuments(text_pdf([("github.com/ung-vien-mau",)]), doc_id)
    healthy_reader = CvLinkReader(cast(Documents, healthy_docs), resources)

    def fail_once(*args: Any, **kwargs: Any) -> CvLinks:
        del args, kwargs
        raise ExtractionError("EXTRACTION_TIMEOUT")

    monkeypatch.setattr(scan, "run_link_scan", fail_once)
    with pytest.raises(DocumentError, match="^PDF_LINKS_UNAVAILABLE$"):
        healthy_reader.read(_STAFF_PROOF, cand_id, 1, doc_id)

    monkeypatch.setattr(
        scan,
        "run_link_scan",
        lambda *args, **kwargs: CvLinks(links=[], omitted=0),
    )
    assert healthy_reader.read(_STAFF_PROOF, cand_id, 1, doc_id) == CvLinks(links=[], omitted=0)
