"""Validate the PDF upload format without retaining extracted text."""

from __future__ import annotations

import binascii
import logging
import re
import unicodedata
import zlib
from base64 import a85decode
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from io import BytesIO
from math import isfinite
from typing import IO, Any

from pypdf import Configuration, PdfReader, apply_configuration
from pypdf._cmap import get_encoding
from pypdf._utils import StreamType
from pypdf.errors import (
    DependencyError,
    FileNotDecryptedError,
    LimitReachedError,
    PdfStreamError,
)
from pypdf.filters import FlateDecode, LZWDecode, RunLengthDecode
from pypdf.generic import (
    ArrayObject,
    BooleanObject,
    ByteStringObject,
    ContentStream,
    DecodedStreamObject,
    DictionaryObject,
    EncodedStreamObject,
    FloatObject,
    IndirectObject,
    NameObject,
    NullObject,
    NumberObject,
    PdfObject,
    StreamObject,
    TextStringObject,
    _data_structures,
    read_object,
)

# Parser safety ceilings, independent of the upload, page and text policy.
MAX_PDF_INPUT_BYTES = 32 * 1024 * 1024
_MAX_STREAM_BYTES = 8 * 1024 * 1024
_MAX_DECODED_BYTES = 32 * 1024 * 1024
_MAX_OBJECT_STREAM_BYTES = 1024 * 1024
_MAX_OBJECT_STREAM_TOTAL = 4 * _MAX_OBJECT_STREAM_BYTES
_MAX_OBJECTS = 20_000
_MAX_ANNOTATIONS = 20_000
_MAX_SOURCE_PAGES = 10_000
_MAX_XREF_SECTIONS = 32
_MAX_GRAPH_ITEMS = 200_000
_MAX_CONTENT_BYTES = 8 * 1024 * 1024
_MAX_CONTENT_WORK = 200_000
_MAX_GRAPHICS_DEPTH = 256
_MAX_FORM_DEPTH = 16
_MAX_FORM_CALLS = 512
_MAX_FONTS = 256
_MAX_CMAP_BYTES = 256 * 1024
_INLINE_IMAGE_FILTERS = frozenset({"/DCTDecode", "/DCT"})
_MAX_INLINE_MARKERS = 256 * 1024
_MAX_IMAGE_PIXELS = 32_000_000
_MAX_PAGE_POINTS = 14_400.0
# The windows a string is read in, tried in turn; one that does not fit the last is refused.
_STRING_WINDOWS = (256, 16 * 1024, 1024 * 1024)
_MAX_A85_BYTES = _MAX_STREAM_BYTES // 4
_EXTERNAL_STREAM_KEYS = ("/F", "/FFilter", "/FDecodeParms", "/Ref", "/OPI")

_CONFIGURATION = Configuration(
    maximum_declared_stream_length=_MAX_STREAM_BYTES,
    array_based_stream_maximum_output_length=_MAX_STREAM_BYTES,
    array_maximum_element_count=20_000,
    dictionary_maximum_element_count=4096,
    jbig2_maximum_output_length=_MAX_STREAM_BYTES,
    lzw_maximum_output_length=_MAX_STREAM_BYTES,
    run_length_maximum_output_length=_MAX_STREAM_BYTES,
    zlib_maximum_output_length=_MAX_STREAM_BYTES,
    zlib_maximum_recovery_input_length=1,
    brotli_maximum_output_length=_MAX_STREAM_BYTES,
    flate_maximum_columns=32_768,
    flate_maximum_row_length=256 * 1024,
    image_maximum_buffer_size=_MAX_STREAM_BYTES,
    stream_filters_maximum_length=4,
    stream_decoding_work_maximum_length=2 * _MAX_STREAM_BYTES,
    stream_parsing_work_maximum_count=100_000,
    page_tree_maximum_entries=_MAX_OBJECTS,
    page_tree_maximum_depth=32,
    page_tree_maximum_page_entries=_MAX_GRAPH_ITEMS,
    jbig2dec_binary=None,
    disable_legacy_handling=True,
)

_SPACE = b"\x00\t\n\f\r "
_LARGE_OCTAL = re.compile(rb"(?<!\\)(?:\\\\)*\\[4-7][0-7]{2}")
_DELIMITER = rb"(?=[\x00\t\n\f\r ()<>\[\]{}/%]|$)"
_HEADER = re.compile(rb"%PDF-([0-9]\.[0-9])(?:\r\n|\r|\n)")
_FOOTER = re.compile(rb"(?:^|[\r\n])startxref[ \t]*[\r\n]+([0-9]{1,10})[ \t]*[\r\n]+%%EOF$")
_OBJECT_HEADER = re.compile(
    rb"([0-9]{1,10})[\x00\t\n\f\r ]+([0-9]{1,5})[\x00\t\n\f\r ]+obj" + _DELIMITER
)
_XREF = re.compile(rb"xref" + _DELIMITER)
_END_OBJECT = re.compile(rb"endobj" + _DELIMITER)
_STARTXREF = re.compile(rb"startxref" + _DELIMITER)
_ACTIVE_KEYS = frozenset(
    {
        "/OpenAction",
        "/AA",
        "/JavaScript",
        "/JS",
        "/EmbeddedFiles",
        "/EF",
        "/AF",
        "/AcroForm",
        "/XFA",
        "/RichMediaContent",
        "/RichMediaSettings",
        "/Collection",
    }
)
_ACTIVE_NAMES = frozenset(
    {
        "/Action",
        "/JavaScript",
        "/Launch",
        "/SubmitForm",
        "/ImportData",
        "/GoTo",
        "/GoToR",
        "/GoToE",
        "/GoToDp",
        "/GoTo3DView",
        "/Named",
        "/URI",
        "/Thread",
        "/Hide",
        "/ResetForm",
        "/SetOCGState",
        "/Trans",
        "/Rendition",
        "/Movie",
        "/Sound",
        "/RichMedia",
        "/RichMediaExecute",
        "/Screen",
        "/FileAttachment",
        "/EmbeddedFile",
        "/Filespec",
        "/3D",
    }
)
_IMAGE_FILTERS = frozenset({"/DCTDecode", "/JPXDecode", "/CCITTFaxDecode"})
_PATH_OPERANDS = {b"m": 2, b"l": 2, b"c": 6, b"v": 4, b"y": 4, b"h": 0, b"re": 4}
MAX_LINK_CHARACTERS = 2048
LINK_SCHEMES = frozenset({"http", "https", "mailto", "tel"})
_URI_ACTION_KEYS = frozenset({"/Type", "/S", "/URI", "/IsMap"})
_GOTO_ACTION_KEYS = frozenset({"/Type", "/S", "/D"})
_GOTO_FIT_TYPES = frozenset(
    {"/XYZ", "/Fit", "/FitH", "/FitV", "/FitR", "/FitB", "/FitBH", "/FitBV"}
)
_OUTLINE_TYPES = frozenset({"/Outline", "/Outlines"})
_HIDDEN_ANNOTATION_FLAGS = 2 | 32
_ACTIVE_NAME_KEYS = ("/Type", "/Subtype", "/S")
_ACTION_CONTAINERS = frozenset({"/Page", "/Pages", "/Annot"})
# A web address typed without its scheme, such as example.com:8080/x.
_BARE_ADDRESS = re.compile(r"[^\s:/?#.]+(?:\.[^\s:/?#.]+)+(?::[0-9]{1,5})?(?:[/?#]|\Z)")

_DURING_VALIDATION: ContextVar[list[str] | None] = ContextVar(
    "pdf_validation_diagnostics", default=None
)


class PdfValidationError(RuntimeError):
    """A validation failure whose message is a stable public code."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class _PrivateDiagnostics(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        diagnostics = _DURING_VALIDATION.get()
        if diagnostics is None:
            return True
        # Never format the record: pypdf arguments can contain private PDF objects.
        if record.msg == "Xref table not zero-indexed. ID numbers for objects will be corrected.":
            # An incremental table may legitimately start above object zero.
            return False
        if (
            record.name == "pypdf._cmap"
            and record.levelno == logging.WARNING
            and isinstance(record.msg, str)
            and record.msg.startswith(
                "fontTools is required to fully parse the encoding of a CFF Type1 font"
            )
        ):
            # Optional fontTools is absent; pypdf still decodes the font's /Encoding.
            return False
        if not diagnostics:
            code = "PDF_CORRUPT"
            if record.name == "pypdf._cmap" and record.levelno == logging.ERROR:
                code = "PDF_UNSUPPORTED"
            diagnostics.append(code)
        return False


# pypdf 7.0.1 logs on its individual module loggers. Ancestor logger filters
# are not applied to propagated records. The filter passes unrelated calls through.
_PRIVATE_DIAGNOSTICS = _PrivateDiagnostics()
for _module in (
    "_cmap",
    "_codecs._codecs",
    "_doc_common",
    "_encryption",
    "_page",
    "_reader",
    "_text_extraction._layout_mode._fixed_width_page",
    "_utils",
    "filters",
    "generic._base",
    "generic._data_structures",
    "generic._font",
    "generic._image_inline",
    "generic._utils",
):
    logging.getLogger(f"pypdf.{_module}").addFilter(_PRIVATE_DIAGNOSTICS)


def _checked_string(read: Callable[..., PdfObject]) -> Callable[..., PdfObject]:
    """`read`, one of pypdf's string readers, which during validation refuses a string that is
    too long, and one with an octal escape over \\377: each viewer shows that differently."""

    def checked(stream: StreamType, *encoding: Any) -> PdfObject:
        if _DURING_VALIDATION.get() is None:
            return read(stream, *encoding)
        start = stream.tell()
        for size in _STRING_WINDOWS:
            stream.seek(start)
            raw = stream.read(size)
            window = BytesIO(raw)
            try:
                value = read(window, *encoding)
            except PdfStreamError:
                if window.tell() < size:
                    raise
                continue
            if _LARGE_OCTAL.search(raw, 0, window.tell()):
                raise PdfValidationError("PDF_CORRUPT")
            stream.seek(start + window.tell())
            return value
        raise LimitReachedError()

    return checked


# `read_object` finds both readers in its own module.
for _name in ("read_string_from_stream", "read_hex_string_from_stream"):
    setattr(_data_structures, _name, _checked_string(getattr(_data_structures, _name)))


def _resolve(value: PdfObject | None) -> PdfObject | None:
    if isinstance(value, IndirectObject):
        value = value.get_object()
        if isinstance(value, IndirectObject) or value is None:
            raise PdfValidationError("PDF_CORRUPT")
    return value


def _clean_allowed_address(address: str) -> str | None:
    """The address without invisible format characters, or `None` when opening it is unsafe.

    Only what a viewer would do with the address counts here: a mistyped web address must not
    refuse a whole CV, and `cv_worker.cv_links` decides which addresses staff may open.
    """
    text = "".join(char for char in address if unicodedata.category(char) != "Cf").strip()
    if any(unicodedata.category(char) in ("Cc", "Cs") for char in text):
        return None
    if not 1 <= len(text) <= MAX_LINK_CHARACTERS:
        return None
    scheme, separator, rest = text.partition(":")
    if separator and rest and scheme.lower() in LINK_SCHEMES:
        return text
    # Some viewers resolve an address without a scheme as a path beside the file.
    if "\\" in text or "/.." in text or _BARE_ADDRESS.match(text) is None:
        return None
    return text


def allowed_address(address: str) -> bool:
    """Return whether a PDF URI action target is a safe web, mailto, tel or domain address."""
    return _clean_allowed_address(address) is not None


def link_target(action: PdfObject | None) -> str | None:
    """Return the target string of a plain `/URI` action dictionary, or `None`."""
    resolved = _resolve(action)
    if not isinstance(resolved, DictionaryObject) or isinstance(resolved, StreamObject):
        return None
    if not set(resolved).issubset(_URI_ACTION_KEYS):
        return None
    subtype = _resolve(resolved.get("/S"))
    if not isinstance(subtype, NameObject) or subtype != "/URI":
        return None
    kind = _resolve(resolved.get("/Type"))
    if kind is not None and (not isinstance(kind, NameObject) or kind != "/Action"):
        return None
    is_map = _resolve(resolved.get("/IsMap"))
    if is_map is not None and not isinstance(is_map, BooleanObject | NullObject):
        return None
    uri = _resolve(resolved.get("/URI"))
    if isinstance(uri, ByteStringObject):
        raw: bytes | None = bytes(uri)
    elif isinstance(uri, TextStringObject):
        raw = uri._original_bytes
    else:
        return None
    if raw is not None:
        try:
            address = raw.decode("utf-8")
        except UnicodeDecodeError:
            return None
    else:
        address = str(uri)
    return _clean_allowed_address(address)


def _is_link_annotation(value: DictionaryObject) -> bool:
    if isinstance(value, StreamObject):
        return False
    kind = _resolve(value.get("/Type"))
    return (
        (kind is None or (isinstance(kind, NameObject) and kind == "/Annot"))
        and isinstance(subtype := _resolve(value.get("/Subtype")), NameObject)
        and subtype == "/Link"
    )


def _is_valid_destination(dest: PdfObject | None, page_ids: set[int]) -> bool:
    if isinstance(dest, NameObject):
        return len(dest) > 1
    if isinstance(dest, (TextStringObject, ByteStringObject)):
        return len(dest) > 0
    if not isinstance(dest, ArrayObject) or not 2 <= len(dest) <= 6:
        return False
    page = _resolve(dest[0])
    fit = _resolve(dest[1])
    valid_page = isinstance(page, NullObject) or (
        isinstance(page, DictionaryObject)
        and not isinstance(page, StreamObject)
        and id(page) in page_ids
    )
    if not valid_page or not isinstance(fit, NameObject) or fit not in _GOTO_FIT_TYPES:
        return False
    for item in dest[2:]:
        coord = _resolve(item)
        if isinstance(coord, NullObject):
            continue
        if not isinstance(coord, (NumberObject, FloatObject)) or not isfinite(float(coord)):
            return False
    return True


def _is_goto_action(action: PdfObject | None, page_ids: set[int]) -> bool:
    resolved = _resolve(action)
    if not isinstance(resolved, DictionaryObject) or isinstance(resolved, StreamObject):
        return False
    if not set(resolved).issubset(_GOTO_ACTION_KEYS):
        return False
    subtype = _resolve(resolved.get("/S"))
    if not isinstance(subtype, NameObject) or subtype != "/GoTo":
        return False
    kind = _resolve(resolved.get("/Type"))
    if kind is not None and (not isinstance(kind, NameObject) or kind != "/Action"):
        return False
    return _is_valid_destination(_resolve(resolved.get("/D")), page_ids)


def _is_visible_link(annotation: DictionaryObject) -> bool:
    flags = _resolve(annotation.get("/F"))
    if flags is not None and not isinstance(flags, NullObject):
        if not isinstance(flags, NumberObject) or (int(flags) & _HIDDEN_ANNOTATION_FLAGS):
            return False
    rect = _resolve(annotation.get("/Rect"))
    if not isinstance(rect, ArrayObject) or len(rect) != 4:
        return False
    coordinates: list[float] = []
    for edge in rect:
        value = _resolve(edge)
        if not isinstance(value, (NumberObject, FloatObject)) or not isfinite(float(value)):
            return False
        coordinates.append(float(value))
    x1, y1, x2, y2 = coordinates
    return x1 != x2 and y1 != y2


def _is_xref_at(data: bytes, offset: int, *, stream_only: bool = False) -> bool:
    return _OBJECT_HEADER.match(data, offset) is not None or (
        not stream_only and _XREF.match(data, offset) is not None
    )


class _StrictReader(PdfReader):
    """Close recovery gaps in the pinned reader's lazy object handling."""

    def __init__(self, stream: BytesIO, data: bytes, startxref: int, footer: int) -> None:
        self._data = data
        self._footer = footer
        self._expected_startxref = startxref
        self._section_count = 0
        self._table_entries = 0
        self._decoded_bytes = 0
        self._object_stream_bytes = 0
        self._object_stream_indexes: dict[int, tuple[int, tuple[int, ...], tuple[int, ...]]] = {}
        self._object_stream_resolution_stack = []
        self._visited_xref_offsets: set[int] = set()
        self._xref_sections: list[tuple[int, int]] = []
        self._claimed_objects: set[int] = set()
        self._hybrid_classic: dict[int, tuple[int, int]] | None = None
        self._last_stream_objects: set[int] = set()
        self._reading_xref = False
        self._xref_error: BaseException | None = None
        super().__init__(stream, strict=True, xref_stream_maximum_entries=_MAX_OBJECTS)

    def _handle_encryption(self, password: str | bytes | None) -> None:
        # PdfReader normally tries an empty password during construction.
        raise PdfValidationError("PDF_ENCRYPTED")

    def _count_section(self) -> None:
        self._section_count += 1
        if self._section_count > _MAX_XREF_SECTIONS:
            raise LimitReachedError()

    @staticmethod
    def _skip_space_and_comments(stream: IO[bytes]) -> None:
        while True:
            first = stream.read(1)
            if first == b"%":
                # Comments end at either PDF line terminator.
                while first and first not in (b"\r", b"\n"):
                    first = stream.read(1)
            elif not first or first not in _SPACE:
                break
        stream.seek(-len(first), 1)

    @staticmethod
    def _has_trailing_tokens(data: bytes, start: int, end: int) -> bool:
        pos = start
        while pos < end:
            byte = data[pos : pos + 1]
            if byte == b"%":
                while pos < end and data[pos : pos + 1] not in (b"\r", b"\n"):
                    pos += 1
            elif byte in _SPACE:
                pos += 1
            else:
                return True
        return False

    def _check_end(self, stream: IO[bytes], marker: re.Pattern[bytes]) -> None:
        self._skip_space_and_comments(stream)
        match = marker.match(self._data, stream.tell())
        if match is None:
            raise PdfValidationError("PDF_CORRUPT")
        stream.seek(match.end())

    def _read_xref_tables_and_trailers(
        self, stream: IO[bytes], startxref: int | None, xref_issue_nr: int
    ) -> None:
        if startxref != self._expected_startxref:
            raise PdfValidationError("PDF_CORRUPT")
        self._visited_xref_offsets.clear()
        self._xref_sections.clear()
        self._claimed_objects.clear()
        self._hybrid_classic = None
        self._last_stream_objects = set()
        self._xref_error = None
        self._reading_xref = True
        try:
            super()._read_xref_tables_and_trailers(stream, startxref, xref_issue_nr)
        finally:
            self._reading_xref = False
        if self._xref_error is not None:
            raise self._xref_error
        if not self._xref_sections:
            raise PdfValidationError("PDF_CORRUPT")
        _, end = max(self._xref_sections)
        if end > self._footer or self._has_trailing_tokens(self._data, end, self._footer):
            raise PdfValidationError("PDF_CORRUPT")

    def _record_xref_offset(self, offset: int) -> None:
        if offset in self._visited_xref_offsets:
            raise PdfValidationError("PDF_CORRUPT")
        self._visited_xref_offsets.add(offset)

    def _xref_offset(self, value: PdfObject, *, stream_only: bool = False) -> int:
        if not isinstance(value, NumberObject) or not 0 < value < self._footer:
            raise PdfValidationError("PDF_CORRUPT")
        offset = int(value)
        if offset in self._visited_xref_offsets or not _is_xref_at(
            self._data, offset, stream_only=stream_only
        ):
            raise PdfValidationError("PDF_CORRUPT")
        return offset

    def _read_xref(self, stream: IO[bytes]) -> int | None:
        self._count_section()
        offset = stream.tell() - 1
        self._record_xref_offset(offset)
        entries_before = self._table_entries
        saved_xref, saved_free = self.xref, self.xref_free_entry
        self.xref, self.xref_free_entry = {}, {}
        try:
            self._read_standard_xref_table(stream)
            table_xref, table_free = self.xref, self.xref_free_entry
        finally:
            self.xref, self.xref_free_entry = saved_xref, saved_free
        declared = self._table_entries - entries_before
        in_use: dict[int, tuple[int, int]] = {
            number: (generation, entry_offset)
            for generation, entries in table_xref.items()
            for number, entry_offset in entries.items()
        }
        freed = {
            number
            for entries in table_free.values()
            for number, is_free in entries.items()
            if is_free
        }
        if in_use.keys() & freed or len(in_use) + len(freed) != declared:
            raise PdfValidationError("PDF_CORRUPT")
        for number, (generation, entry_offset) in in_use.items():
            if number not in self._claimed_objects:
                self.xref.setdefault(generation, {})[number] = entry_offset
        self._skip_space_and_comments(stream)
        trailer = read_object(stream, self)
        if not isinstance(trailer, DictionaryObject) or isinstance(trailer, StreamObject):
            raise PdfValidationError("PDF_CORRUPT")
        for key, value in trailer.items():
            if key not in self.trailer:
                self.trailer[key] = value
        self._xref_sections.append((offset, stream.tell()))
        self._check_end(stream, _STARTXREF)
        revision_objects = set(in_use) | freed
        if "/XRefStm" in trailer:
            hybrid = self._xref_offset(trailer.raw_get("/XRefStm"), stream_only=True)
            stream.seek(hybrid + 1)
            self._hybrid_classic = in_use
            try:
                self._read_pdf15_xref_stream(stream, hybrid=True)
            finally:
                self._hybrid_classic = None
            revision_objects |= self._last_stream_objects
        self._claimed_objects.update(revision_objects)
        return self._xref_offset(trailer.raw_get("/Prev")) if "/Prev" in trailer else None

    def _read_standard_xref_table__handle_size(self, stream: IO[bytes]) -> int | None:
        size = super()._read_standard_xref_table__handle_size(stream)
        if size is None or size < 0:
            raise PdfValidationError("PDF_CORRUPT")
        self._table_entries += size
        if self._table_entries > _MAX_OBJECTS:
            raise LimitReachedError()
        return size

    def _read_pdf15_xref_stream(self, stream: IO[bytes], *, hybrid: bool = False) -> StreamObject:
        try:
            self._count_section()
            offset = stream.tell() - 1
            self._record_xref_offset(offset)
            obj = super()._read_pdf15_xref_stream(stream)
            if "/Prev" in obj:
                if hybrid:
                    raise PdfValidationError("PDF_CORRUPT")
                self._xref_offset(obj.raw_get("/Prev"))
            if "/XRefStm" in obj:
                raise PdfValidationError("PDF_UNSUPPORTED")
            self._check_end(stream, _END_OBJECT)
            if not hybrid:
                self._xref_sections.append((offset, stream.tell()))
                self._check_end(stream, _STARTXREF)
                self._claimed_objects.update(self._last_stream_objects)
            return obj
        except BaseException as error:
            if self._xref_error is None:
                self._xref_error = error
            raise

    def _read_xref_subsections(
        self,
        idx_pairs: list[int],
        get_entry: Callable[[int], int | tuple[int, ...]],
        used_before: Callable[[int, int | tuple[int, ...]], bool],
    ) -> None:
        saved_xref, saved_objstm = self.xref, self.xref_objStm
        self.xref, self.xref_objStm = {}, {}
        try:
            super()._read_xref_subsections(idx_pairs, get_entry, lambda _n, _g: False)
            stm_xref, stm_objstm = self.xref, self.xref_objStm
        finally:
            self.xref, self.xref_objStm = saved_xref, saved_objstm

        stm_in_use: dict[int, tuple[int, int]] = {
            number: (generation, entry_offset)
            for generation, entries in stm_xref.items()
            for number, entry_offset in entries.items()
        }
        stream_objects = {
            number
            for start, count in zip(idx_pairs[::2], idx_pairs[1::2], strict=True)
            for number in range(start, start + count)
        }
        if self._hybrid_classic is not None:
            for number in stream_objects & self._hybrid_classic.keys():
                if number in stm_objstm or stm_in_use.get(number) != self._hybrid_classic[number]:
                    raise PdfValidationError("PDF_CORRUPT")
        for number, (generation, entry_offset) in stm_in_use.items():
            if number not in self._claimed_objects:
                self.xref.setdefault(generation, {})[number] = entry_offset
        for number, location in stm_objstm.items():
            if number not in self._claimed_objects:
                self.xref_objStm[number] = location
        self._last_stream_objects = stream_objects

    def cache_indirect_object(
        self, generation: int, idnum: int, obj: PdfObject | None
    ) -> PdfObject | None:
        # Validate cross-reference streams during xref loading without storing them in
        # `resolved_objects`, so an xref object header can never shadow a body object.
        if self._reading_xref:
            if not isinstance(obj, StreamObject) or obj.get("/Type") != "/XRef":
                raise PdfValidationError("PDF_CORRUPT")
            widths = obj.get("/W")
            if (
                not isinstance(widths, ArrayObject)
                or len(widths) != 3
                or not all(isinstance(width, NumberObject) and 0 <= width <= 8 for width in widths)
                or any(
                    isinstance(obj.get(key), IndirectObject)
                    for key in (
                        "/Length",
                        "/Size",
                        "/Index",
                        "/Prev",
                        "/XRefStm",
                        "/Filter",
                        "/DecodeParms",
                    )
                )
            ):
                raise PdfValidationError("PDF_CORRUPT")
        if isinstance(obj, StreamObject):
            stream = getattr(self, "stream", None)
            position = stream.tell() if stream is not None else 0
            try:
                length = _inspect_stream(obj)
                self._decoded_bytes += length
                if self._decoded_bytes > _MAX_DECODED_BYTES:
                    raise LimitReachedError()
                if not self._reading_xref and obj.get("/Type") == "/ObjStm":
                    self._object_stream_bytes += length
                    if (
                        length > _MAX_OBJECT_STREAM_BYTES
                        or self._object_stream_bytes > _MAX_OBJECT_STREAM_TOTAL
                    ):
                        raise LimitReachedError()
                    self._object_stream_indexes[idnum] = _object_stream_index(obj)
            finally:
                if stream is not None:
                    stream.seek(position)
            if self._reading_xref:
                return obj
        return super().cache_indirect_object(generation, idnum, obj)

    def _sanitize_pdf15_xref_stream_index_pairs(
        self, index_pairs: list[int], entry_sizes: list[int], xref_stream: StreamObject
    ) -> list[int]:
        size = xref_stream.get("/Size")
        if not isinstance(size, NumberObject) or size <= 0:
            raise PdfValidationError("PDF_CORRUPT")
        if not index_pairs or len(index_pairs) % 2:
            raise PdfValidationError("PDF_CORRUPT")
        previous_end = 0
        total = 0
        for start, count in zip(index_pairs[::2], index_pairs[1::2], strict=True):
            if (
                not isinstance(start, int)
                or not isinstance(count, NumberObject)
                or not previous_end <= start < start + count <= size
            ):
                raise PdfValidationError("PDF_CORRUPT")
            previous_end = start + count
            total += count
        if total > _MAX_OBJECTS:
            raise LimitReachedError()
        width = sum(entry_sizes)
        if width == 0 or total * width != len(xref_stream.get_data()):
            raise PdfValidationError("PDF_CORRUPT")
        return index_pairs

    def _read_xref_other_error(self, stream: IO[bytes], startxref: int) -> int | None:
        raise PdfValidationError("PDF_CORRUPT")

    def _rebuild_xref_table(self, stream: IO[bytes]) -> None:
        raise PdfValidationError("PDF_CORRUPT")

    def _get_object_from_stream(self, indirect_reference: IndirectObject) -> PdfObject:
        obj_id = indirect_reference.idnum
        if obj_id in self._object_stream_resolution_stack:
            raise PdfValidationError("PDF_CORRUPT")
        self._object_stream_resolution_stack.append(obj_id)
        try:
            stream_id, _ = self.xref_objStm[obj_id]
            obj_stm = self.get_object(stream_id)
            stream_index = self._object_stream_indexes.get(stream_id)
            if not isinstance(obj_stm, StreamObject) or stream_index is None:
                raise PdfValidationError("PDF_CORRUPT")
            first, numbers, offsets = stream_index
            data = obj_stm.get_data()
            if offsets and self._has_trailing_tokens(data, first, first + offsets[0]):
                raise PdfValidationError("PDF_CORRUPT")
            stream_data = BytesIO(data)
            target_obj: PdfObject | None = None
            for index, (obj_num, obj_offset) in enumerate(zip(numbers, offsets, strict=True)):
                if (0, obj_num) in self.resolved_objects:
                    if obj_num == obj_id:
                        target_obj = self.cache_get_indirect_object(0, obj_num)
                    continue
                start = first + obj_offset
                end = first + offsets[index + 1] if index + 1 < len(offsets) else len(data)
                stream_data.seek(start)
                self._skip_space_and_comments(stream_data)
                if stream_data.tell() >= end:
                    raise PdfValidationError("PDF_CORRUPT")
                obj = read_object(stream_data, self)
                if isinstance(obj, StreamObject):
                    raise PdfValidationError("PDF_CORRUPT")
                after = stream_data.tell()
                if after > end or self._has_trailing_tokens(data, after, end):
                    raise PdfValidationError("PDF_CORRUPT")
                if self.xref_objStm.get(obj_num) == (stream_id, index):
                    self.cache_indirect_object(0, obj_num, obj)
                if obj_num == obj_id:
                    target_obj = obj
            if target_obj is None:
                raise PdfValidationError("PDF_CORRUPT")
            return target_obj
        finally:
            self._object_stream_resolution_stack.pop()

    def get_object(self, indirect_reference: int | IndirectObject) -> PdfObject | None:
        if isinstance(indirect_reference, int):
            indirect_reference = IndirectObject(indirect_reference, 0, self)
        generation, number = indirect_reference.generation, indirect_reference.idnum
        if (generation, number) in self.resolved_objects:
            return super().get_object(indirect_reference)
        if generation == 0 and number in self.xref_objStm:
            stream_id, index = self.xref_objStm[number]
            if stream_id in self.xref_objStm:
                raise PdfValidationError("PDF_CORRUPT")
            self.get_object(stream_id)
            stream_index = self._object_stream_indexes.get(stream_id)
            if (
                stream_index is None
                or not isinstance(index, int)
                or not 0 <= index < len(stream_index[1])
                or stream_index[1][index] != number
            ):
                raise PdfValidationError("PDF_CORRUPT")
            return super().get_object(indirect_reference)
        offset = self.xref.get(generation, {}).get(number)
        if offset is None:
            return NullObject()
        if not 0 < offset < self._footer:
            raise PdfValidationError("PDF_CORRUPT")
        header = _OBJECT_HEADER.match(self._data, offset)
        if header is None or (int(header[1]), int(header[2])) != (number, generation):
            raise PdfValidationError("PDF_CORRUPT")
        obj = super().get_object(indirect_reference)
        self._check_end(self.stream, _END_OBJECT)
        return obj


def _object_stream_index(stream: StreamObject) -> tuple[int, tuple[int, ...], tuple[int, ...]]:
    count, first = stream.get("/N"), stream.get("/First")
    data = stream.get_data()
    if not isinstance(count, NumberObject) or not isinstance(first, NumberObject):
        raise PdfValidationError("PDF_CORRUPT")
    if count > _MAX_OBJECTS:
        raise LimitReachedError()
    if count < 0 or not 0 <= first <= len(data):
        raise PdfValidationError("PDF_CORRUPT")
    tokens = data[:first].replace(b"\x00", b" ").split()
    if len(tokens) != 2 * count or any(not token.isdigit() or len(token) > 10 for token in tokens):
        raise PdfValidationError("PDF_CORRUPT")
    numbers = tuple(map(int, tokens[::2]))
    offsets = tuple(map(int, tokens[1::2]))
    if (
        len(set(numbers)) != count
        or 0 in numbers
        or any(
            not previous < current < len(data) - first
            for previous, current in zip([-1, *offsets], offsets, strict=False)
        )
    ):
        raise PdfValidationError("PDF_CORRUPT")
    return int(first), numbers, offsets


def _stream_filters(stream: StreamObject) -> list[tuple[NameObject, DictionaryObject]]:
    value = _resolve(stream.get("/Filter"))
    filters = value if isinstance(value, ArrayObject) else ([] if value is None else [value])
    if len(filters) > _CONFIGURATION.stream_filters_maximum_length:
        raise LimitReachedError()
    names = [item for item in filters if isinstance(item, NameObject)]
    if len(names) != len(filters):
        raise PdfValidationError("PDF_CORRUPT")

    params = _resolve(stream.get("/DecodeParms"))
    if isinstance(params, ArrayObject):
        if len(params) != len(names):
            raise PdfValidationError("PDF_CORRUPT")
        parameters = [_resolve(item) for item in params]
    elif params is None or isinstance(params, NullObject):
        parameters = [None] * len(names)
    elif isinstance(params, DictionaryObject) and len(names) == 1:
        parameters = [params]
    else:
        raise PdfValidationError("PDF_CORRUPT")

    result: list[tuple[NameObject, DictionaryObject]] = []
    for name, parameter in zip(names, parameters, strict=True):
        if parameter is None or isinstance(parameter, NullObject):
            parameter = DictionaryObject()
        if not isinstance(parameter, DictionaryObject):
            raise PdfValidationError("PDF_CORRUPT")
        result.append((name, parameter))
    return result


def _decode_filter(data: bytes, name: NameObject, params: DictionaryObject) -> bytes:
    if name == "/FlateDecode":
        # pypdf accepts incomplete zlib streams. Check the checksum and final
        # marker before applying any PDF predictor.
        decompressor = zlib.decompressobj()
        output = decompressor.decompress(data, _MAX_STREAM_BYTES + 1)
        if len(output) > _MAX_STREAM_BYTES or decompressor.unconsumed_tail:
            raise LimitReachedError()
        if not decompressor.eof or decompressor.unused_data:
            raise PdfValidationError("PDF_CORRUPT")
        if params.get("/Predictor", 1) == 1:
            return output
        del output
        return FlateDecode.decode(data, params)
    if name == "/ASCII85Decode":
        # CPython's decoder allocates a list of chunks and can expand one
        # shorthand byte into four output bytes.
        if len(data) > _MAX_A85_BYTES:
            raise LimitReachedError()
        return a85decode(data.rstrip(_SPACE), adobe=True, ignorechars=_SPACE)
    if name == "/ASCIIHexDecode":
        marker = data.find(b">")
        if marker < 0 or data[marker + 1 :].strip(_SPACE):
            raise PdfValidationError("PDF_CORRUPT")
        # Decode linearly so whitespace-heavy hex streams avoid split() allocations.
        hex_data = data[:marker].translate(None, _SPACE)
        if len(hex_data) % 2:
            hex_data += b"0"
        try:
            return binascii.unhexlify(hex_data)
        except binascii.Error:
            raise PdfValidationError("PDF_CORRUPT") from None
    if name == "/LZWDecode":
        if params.get("/EarlyChange", 1) != 1 or params.get("/Predictor", 1) != 1:
            raise PdfValidationError("PDF_UNSUPPORTED")
        return LZWDecode.decode(data, params)
    if name == "/RunLengthDecode":
        if not data.endswith(b"\x80"):
            raise PdfValidationError("PDF_CORRUPT")
        return RunLengthDecode.decode(data)
    raise PdfValidationError("PDF_UNSUPPORTED")


def _inspect_stream(stream: StreamObject) -> int:
    # External stream data, Reference XObjects and OPI entries can redirect
    # external viewers to outside files.
    if any(key in stream for key in _EXTERNAL_STREAM_KEYS):
        raise PdfValidationError("PDF_UNSUPPORTED")
    filters = _stream_filters(stream)
    subtype = _resolve(stream.get("/Subtype"))
    is_image = isinstance(subtype, NameObject) and subtype == "/Image"
    if is_image:
        width = _resolve(stream.get("/Width"))
        height = _resolve(stream.get("/Height"))
        if not isinstance(width, NumberObject) or not isinstance(height, NumberObject):
            raise PdfValidationError("PDF_CORRUPT")
        _check_image_dimensions(width, height)

    if not isinstance(stream, EncodedStreamObject):
        length = len(stream.get_data())
        if length > _MAX_STREAM_BYTES:
            raise LimitReachedError()
        return length

    data = stream._data
    work = len(data)
    decoded_work = 0
    for index, (name, params) in enumerate(filters):
        # The preview renderer owns raster decoding. Only an image may
        # end with an opaque image codec, after any checked byte filters.
        if is_image and index == len(filters) - 1 and name in _IMAGE_FILTERS:
            return max(decoded_work, len(data))
        data = _decode_filter(data, name, params)
        work += len(data)
        decoded_work += len(data)
        if len(data) > _MAX_STREAM_BYTES or work > 2 * _MAX_STREAM_BYTES:
            raise LimitReachedError()

    decoded = DecodedStreamObject()
    decoded.set_data(data)
    stream.decoded_self = decoded
    return max(decoded_work, len(data))


def _check_image_dimensions(width: int, height: int) -> None:
    if width <= 0 or height <= 0:
        raise PdfValidationError("PDF_CORRUPT")
    if width * height > _MAX_IMAGE_PIXELS:
        raise LimitReachedError()


def _iter_page_links(reader: _StrictReader) -> Iterator[tuple[int, DictionaryObject]]:
    """Yield `(page_number, link_annotation)` across all pages with a global annotation cap."""
    total_annotations = 0
    for page_number, page in enumerate(reader.pages, 1):
        annotations = _resolve(page.get("/Annots"))
        if not isinstance(annotations, ArrayObject):
            continue
        total_annotations += len(annotations)
        if total_annotations > _MAX_ANNOTATIONS:
            raise LimitReachedError()
        seen_on_page: set[int] = set()
        for entry in annotations:
            annotation = _resolve(entry)
            if not isinstance(annotation, DictionaryObject) or id(annotation) in seen_on_page:
                continue
            seen_on_page.add(id(annotation))
            if _is_link_annotation(annotation):
                yield page_number, annotation
                continue
            action = _resolve(annotation.get("/A"))
            if action is not None and not isinstance(action, NullObject):
                raise PdfValidationError("PDF_UNSUPPORTED")


def _inspect_outlines(
    reader: _StrictReader,
    page_ids: set[int],
    page_link_ids: set[int],
    allowed_goto_actions: set[int],
    allowed_action_holders: set[int],
) -> None:
    """Validate `/Outlines` items and register pure `/GoTo` actions without recursion."""
    root = _resolve(reader.trailer.get("/Root"))
    if not isinstance(root, DictionaryObject):
        return
    outlines = _resolve(root.get("/Outlines"))
    if outlines is None or isinstance(outlines, NullObject):
        return
    if isinstance(outlines, StreamObject) or id(outlines) in page_link_ids:
        raise PdfValidationError("PDF_UNSUPPORTED")
    if not isinstance(outlines, DictionaryObject):
        return
    outlines_type = _resolve(outlines.get("/Type"))
    valid_root = (
        outlines_type is None
        or isinstance(outlines_type, NullObject)
        or (isinstance(outlines_type, NameObject) and outlines_type == "/Outlines")
    )
    seen: set[int] = {id(outlines)}
    pending: list[PdfObject | None] = [outlines.get("/First"), outlines.get("/Last")]
    while pending:
        item = _resolve(pending.pop())
        if item is None or isinstance(item, NullObject):
            continue
        if isinstance(item, StreamObject):
            raise PdfValidationError("PDF_UNSUPPORTED")
        if not isinstance(item, DictionaryObject):
            continue
        item_id = id(item)
        if item_id in seen:
            continue
        if len(seen) >= _MAX_OBJECTS:
            raise LimitReachedError()
        seen.add(item_id)
        if item_id in page_link_ids:
            raise PdfValidationError("PDF_UNSUPPORTED")
        pending.extend(
            (item.get("/First"), item.get("/Last"), item.get("/Next"), item.get("/Prev"))
        )
        action = _resolve(item.get("/A"))
        if action is None or isinstance(action, NullObject):
            continue
        item_type = _resolve(item.get("/Type"))
        item_subtype = _resolve(item.get("/Subtype"))
        valid_type = (
            item_type is None
            or isinstance(item_type, NullObject)
            or (isinstance(item_type, NameObject) and item_type in _OUTLINE_TYPES)
        )
        valid_subtype = item_subtype is None or isinstance(item_subtype, NullObject)
        if (
            not valid_root
            or not valid_type
            or not valid_subtype
            or not isinstance(action, DictionaryObject)
            or isinstance(action, StreamObject)
            or not _is_goto_action(action, page_ids)
        ):
            raise PdfValidationError("PDF_UNSUPPORTED")
        allowed_goto_actions.add(id(action))
        allowed_action_holders.add(item_id)


def _inspect_open_action(
    reader: _StrictReader,
    page_ids: set[int],
    allowed_goto_actions: set[int],
) -> tuple[int | None, int | None]:
    """Validate `/Catalog /OpenAction` when present; return `(root_id, action_id)`."""
    root = _resolve(reader.trailer.get("/Root"))
    if (
        not isinstance(root, DictionaryObject)
        or isinstance(root, StreamObject)
        or "/OpenAction" not in root
    ):
        return None, None
    open_action = _resolve(root.get("/OpenAction"))
    if isinstance(open_action, NullObject):
        return id(root), None
    if isinstance(open_action, ArrayObject) and _is_valid_destination(open_action, page_ids):
        return id(root), None
    if _is_goto_action(open_action, page_ids):
        allowed_goto_actions.add(id(open_action))
        return id(root), id(open_action)
    raise PdfValidationError("PDF_UNSUPPORTED")


def _check_object_graph(
    reader: _StrictReader,
    allowed_uri_actions: set[int],
    allowed_actions: set[int],
    allowed_action_holders: set[int],
    allowed_open_action_root: int | None = None,
    allowed_open_action_id: int | None = None,
) -> None:
    # Resolve the current indexed objects as well as the trailer. pypdf otherwise
    # skips objects unrelated to text, including annotations and embedded files.
    pending: list[PdfObject] = [reader.trailer]
    pending.extend(
        IndirectObject(number, generation, reader)
        for generation, offsets in reader.xref.items()
        for number in offsets
    )
    pending.extend(IndirectObject(number, 0, reader) for number in reader.xref_objStm)
    if len(pending) > _MAX_OBJECTS:
        raise LimitReachedError()
    seen: set[int] = set()
    visited = 0
    while pending:
        visited += 1
        if visited + len(pending) > _MAX_GRAPH_ITEMS:
            raise LimitReachedError()
        value = _resolve(pending.pop())
        if not isinstance(value, (DictionaryObject, ArrayObject)) or id(value) in seen:
            continue
        seen.add(id(value))
        if isinstance(value, ArrayObject):
            if allowed_actions:
                for item in value:
                    resolved_item = _resolve(item)
                    if resolved_item is not None and id(resolved_item) in allowed_actions:
                        raise PdfValidationError("PDF_UNSUPPORTED")
            pending.extend(value)
            continue
        # ISO 32000-1 forbids direct streams; pypdf parses them inline without
        # passing through cache_indirect_object or _inspect_stream.
        if isinstance(value, StreamObject) and getattr(value, "indirect_reference", None) is None:
            raise PdfValidationError("PDF_CORRUPT")
        active_keys = _ACTIVE_KEYS.intersection(value)
        if id(value) == allowed_open_action_root:
            active_keys -= {"/OpenAction"}
        if active_keys:
            raise PdfValidationError("PDF_UNSUPPORTED")
        if "/URI" in value and id(value) not in allowed_uri_actions:
            raise PdfValidationError("PDF_UNSUPPORTED")
        if id(value) not in allowed_actions and any(
            isinstance(name := _resolve(value.get(key)), NameObject) and name in _ACTIVE_NAMES
            for key in _ACTIVE_NAME_KEYS
        ):
            raise PdfValidationError("PDF_UNSUPPORTED")
        if (
            "/A" in value
            and id(value) not in allowed_action_holders
            and isinstance(kind := _resolve(value.get("/Type")), NameObject)
            and kind in _ACTION_CONTAINERS
        ):
            raw_action = _resolve(value.get("/A"))
            if raw_action is not None and not isinstance(raw_action, NullObject):
                raise PdfValidationError("PDF_UNSUPPORTED")
        if allowed_actions:
            for key, child in value.items():
                resolved_child = _resolve(child)
                if resolved_child is None or id(resolved_child) not in allowed_actions:
                    continue
                is_allowed_link = key == "/A" and id(value) in allowed_action_holders
                is_allowed_open = (
                    key == "/OpenAction"
                    and id(value) == allowed_open_action_root
                    and id(resolved_child) == allowed_open_action_id
                )
                if not (is_allowed_link or is_allowed_open):
                    raise PdfValidationError("PDF_UNSUPPORTED")
        pending.extend(value.values())


def _inspect_objects(reader: _StrictReader) -> list[tuple[int, DictionaryObject, str]]:
    """Validate every object in `reader` and return validated page URI links."""
    page_ids: set[int] = set()
    for page in reader.pages:
        page_ids.add(id(page))
        if page.indirect_reference is not None:
            page_ids.add(id(_resolve(page.indirect_reference)))

    allowed_uri_actions: set[int] = set()
    allowed_goto_actions: set[int] = set()
    allowed_action_holders: set[int] = set()
    page_link_ids: set[int] = set()
    target_cache: dict[int, str | None] = {}
    uri_links: list[tuple[int, DictionaryObject, str]] = []

    for page_number, annotation in _iter_page_links(reader):
        page_link_ids.add(id(annotation))
        action = _resolve(annotation.get("/A"))
        if action is None or isinstance(action, NullObject):
            continue
        if not isinstance(action, DictionaryObject) or isinstance(action, StreamObject):
            raise PdfValidationError("PDF_UNSUPPORTED")
        action_id = id(action)
        if action_id in target_cache:
            target = target_cache[action_id]
        else:
            target = link_target(action)
            target_cache[action_id] = target
        if target is not None:
            allowed_uri_actions.add(action_id)
            allowed_action_holders.add(id(annotation))
            uri_links.append((page_number, annotation, target))
        elif _is_goto_action(action, page_ids):
            allowed_goto_actions.add(action_id)
            allowed_action_holders.add(id(annotation))
        else:
            raise PdfValidationError("PDF_UNSUPPORTED")

    _inspect_outlines(
        reader,
        page_ids,
        page_link_ids,
        allowed_goto_actions,
        allowed_action_holders,
    )
    allowed_open_action_root, allowed_open_action_id = _inspect_open_action(
        reader,
        page_ids,
        allowed_goto_actions,
    )

    allowed_actions = allowed_uri_actions | allowed_goto_actions
    _check_object_graph(
        reader,
        allowed_uri_actions,
        allowed_actions,
        allowed_action_holders,
        allowed_open_action_root,
        allowed_open_action_id,
    )
    return uri_links


def _page_count(reader: _StrictReader, max_pages: int) -> int:
    root = _resolve(reader.trailer.get("/Root"))
    if not isinstance(root, DictionaryObject) or root.get("/Type") != "/Catalog":
        raise PdfValidationError("PDF_CORRUPT")
    pages = _resolve(root.get("/Pages"))
    if not isinstance(pages, DictionaryObject) or pages.get("/Type") != "/Pages":
        raise PdfValidationError("PDF_CORRUPT")

    seen: set[int] = set()
    count = 0

    def visit(ref: PdfObject, parent: DictionaryObject | None, depth: int) -> int:
        nonlocal count
        node = _resolve(ref)
        if not isinstance(node, DictionaryObject) or id(node) in seen:
            raise PdfValidationError("PDF_CORRUPT")
        seen.add(id(node))
        if depth > _CONFIGURATION.page_tree_maximum_depth or len(seen) > _MAX_OBJECTS:
            raise LimitReachedError()
        if _resolve(node.get("/Parent")) is not parent:
            raise PdfValidationError("PDF_CORRUPT")
        if node.get("/Type") == "/Page":
            count += 1
            if count > max_pages:
                raise PdfValidationError("PDF_PAGE_LIMIT")
            return 1
        kids = _resolve(node.get("/Kids"))
        declared = _resolve(node.get("/Count"))
        if (
            node.get("/Type") != "/Pages"
            or not isinstance(kids, ArrayObject)
            or not isinstance(declared, NumberObject)
        ):
            raise PdfValidationError("PDF_CORRUPT")
        subtotal = sum(visit(kid, node, depth + 1) for kid in kids)
        if subtotal != declared:
            raise PdfValidationError("PDF_CORRUPT")
        return subtotal

    return visit(pages, None, 0)


class _TextProbe:
    def __init__(self, max_characters: int) -> None:
        self.remaining_characters = max_characters
        self.remaining_content = _MAX_CONTENT_BYTES
        self.remaining_work = _MAX_CONTENT_WORK
        self.remaining_forms = _MAX_FORM_CALLS
        self.remaining_inline_markers = _MAX_INLINE_MARKERS
        self.has_text = False
        self.fonts: dict[int, tuple[str | dict[int, str], dict[Any, Any]]] = {}
        self.mapping_entries = 0

    def _check_text(self, text: bytes, font: DictionaryObject) -> None:
        key = id(font)
        if key not in self.fonts:
            if len(self.fonts) >= _MAX_FONTS:
                raise LimitReachedError()
            cmap = _resolve(font.get("/ToUnicode"))
            if isinstance(cmap, StreamObject) and len(cmap.get_data()) > _MAX_CMAP_BYTES:
                raise LimitReachedError()
            if cmap is not None and not isinstance(cmap, (StreamObject, NameObject)):
                raise PdfValidationError("PDF_CORRUPT")
            self.fonts[key] = get_encoding(font)
            self.mapping_entries += len(self.fonts[key][1])
            if self.mapping_entries > _MAX_CONTENT_WORK:
                raise LimitReachedError()
        encoding, mapping = self.fonts[key]
        chars = (
            iter(text.decode(encoding, errors="replace"))
            if isinstance(encoding, str)
            else (encoding.get(byte, chr(byte)) for byte in text)
        )
        for char in chars:
            mapped = mapping.get(char, char)
            self.remaining_characters -= len(mapped)
            if self.remaining_characters < 0:
                raise LimitReachedError()
            if not self.has_text:
                self.has_text = any(
                    c != "\ufffd" and unicodedata.category(c)[0] in "LMNPS" for c in mapped
                )

    def visit(
        self,
        content: PdfObject,
        resources: DictionaryObject,
        reader: PdfReader,
        forms: tuple[int, ...] = (),
    ) -> None:
        streams = content if isinstance(content, ArrayObject) else [content]
        parts: list[bytes] = []
        for value in streams:
            stream = _resolve(value)
            if not isinstance(stream, StreamObject):
                raise PdfValidationError("PDF_CORRUPT")
            parts.append(stream.get_data())
            self.remaining_content -= len(parts[-1])
            if self.remaining_content < 0:
                raise LimitReachedError()
        # Looking for the end of an inline image, pypdf reads 8 KiB again at every "E".
        if any(b"BI" in part for part in parts):
            self.remaining_inline_markers -= sum(part.count(b"E") for part in parts)
            if self.remaining_inline_markers < 0:
                raise LimitReachedError()

        operations = ContentStream(content, reader, "bytes").operations
        self.remaining_work -= len(operations)
        if self.remaining_work < 0:
            raise LimitReachedError()
        in_text = False
        # What pypdf's layout reader waits for: it calls itself for a `q`, and for a `BT` in one.
        awaited: list[bytes] = []
        font: DictionaryObject | None = None
        saved_fonts: list[DictionaryObject | None] = []
        for operands, operator in operations:
            if awaited and operator == awaited[-1]:
                awaited.pop()
            elif operator == b"q" or (operator == b"BT" and awaited[-1:] == [b"Q"]):
                awaited.append(b"Q" if operator == b"q" else b"ET")
                if len(awaited) > _MAX_GRAPHICS_DEPTH:
                    raise LimitReachedError()
            if operator in _PATH_OPERANDS and (
                len(operands) != _PATH_OPERANDS[operator]
                or any(
                    not isinstance(value, (int, float)) or not isfinite(value) for value in operands
                )
            ):
                raise PdfValidationError("PDF_CORRUPT")
            if operator == b"BT":
                if in_text:
                    raise PdfValidationError("PDF_CORRUPT")
                in_text = True
            elif operator == b"ET":
                if not in_text:
                    raise PdfValidationError("PDF_CORRUPT")
                in_text = False
            elif operator == b"q":
                saved_fonts.append(font)
            elif operator == b"Q":
                if not saved_fonts:
                    raise PdfValidationError("PDF_CORRUPT")
                font = saved_fonts.pop()
            elif operator == b"Tf":
                if (
                    len(operands) != 2
                    or not isinstance(operands[0], NameObject)
                    or not isinstance(operands[1], (int, float))
                    or not isfinite(operands[1])
                ):
                    raise PdfValidationError("PDF_CORRUPT")
                font = self._resource(resources, "/Font", operands[0])
            elif operator in (b"Tj", b"TJ", b"'", b'"'):
                if not in_text or font is None:
                    raise PdfValidationError("PDF_CORRUPT")
                self._show_text(operator, operands, font)
            elif operator == b"Do":
                if len(operands) != 1 or not isinstance(operands[0], NameObject):
                    raise PdfValidationError("PDF_CORRUPT")
                self._visit_xobject(resources, operands[0], reader, forms)
            elif operator == b"sh":
                if len(operands) != 1 or not isinstance(operands[0], NameObject):
                    raise PdfValidationError("PDF_CORRUPT")
                self._resource(resources, "/Shading", operands[0])
            elif operator == b"INLINE IMAGE":
                self._check_inline_image(operands["settings"])
        if in_text or saved_fonts:
            raise PdfValidationError("PDF_CORRUPT")

    @staticmethod
    def _check_inline_image(settings: DictionaryObject) -> None:
        width = settings.get("/W", settings.get("/Width"))
        height = settings.get("/H", settings.get("/Height"))
        if not isinstance(width, NumberObject) or not isinstance(height, NumberObject):
            raise PdfValidationError("PDF_CORRUPT")
        _check_image_dimensions(width, height)
        if "/F" in settings and "/Filter" in settings:
            raise PdfValidationError("PDF_CORRUPT")
        value = settings.get("/F", settings.get("/Filter"))
        if value is None:
            return
        filters = value if isinstance(value, ArrayObject) else [value]
        if len(filters) > _CONFIGURATION.stream_filters_maximum_length:
            raise LimitReachedError()
        # Inline image payloads bypass the document stream decoder. Accept raw
        # data and opaque JPEG, which require no separate PDF filter expansion.
        if len(filters) != 1 or filters[0] not in _INLINE_IMAGE_FILTERS:
            raise PdfValidationError("PDF_UNSUPPORTED")

    @staticmethod
    def _resource(resources: DictionaryObject, kind: str, name: NameObject) -> DictionaryObject:
        table = _resolve(resources.get(kind))
        value = _resolve(table.get(name)) if isinstance(table, DictionaryObject) else None
        if not isinstance(value, DictionaryObject):
            raise PdfValidationError("PDF_CORRUPT")
        return value

    def _show_text(self, operator: bytes, operands: list[Any], font: DictionaryObject) -> None:
        expected = 3 if operator == b'"' else 1
        if len(operands) != expected:
            raise PdfValidationError("PDF_CORRUPT")
        argument = operands[-1]
        parts: list[Any]
        if operator == b"TJ":
            if not isinstance(argument, ArrayObject):
                raise PdfValidationError("PDF_CORRUPT")
            parts = argument
        else:
            if not isinstance(argument, bytes):
                raise PdfValidationError("PDF_CORRUPT")
            parts = [argument]
        self.remaining_work -= len(parts)
        if self.remaining_work < 0:
            raise LimitReachedError()
        for part in parts:
            if isinstance(part, bytes):
                self._check_text(part, font)
            elif not isinstance(part, (int, float)) or not isfinite(part):
                raise PdfValidationError("PDF_CORRUPT")

    def _visit_xobject(
        self,
        resources: DictionaryObject,
        name: NameObject,
        reader: PdfReader,
        forms: tuple[int, ...],
    ) -> None:
        obj = self._resource(resources, "/XObject", name)
        if not isinstance(obj, StreamObject):
            raise PdfValidationError("PDF_CORRUPT")
        if obj.get("/Subtype") == "/Image":
            return
        if obj.get("/Subtype") != "/Form":
            raise PdfValidationError("PDF_UNSUPPORTED")
        self.remaining_forms -= 1
        if self.remaining_forms < 0 or len(forms) >= _MAX_FORM_DEPTH or id(obj) in forms:
            raise LimitReachedError()
        form_resources = _resolve(obj.get("/Resources"))
        if form_resources is None:
            form_resources = resources
        if not isinstance(form_resources, DictionaryObject):
            raise PdfValidationError("PDF_CORRUPT")
        self.visit(obj, form_resources, reader, (*forms, id(obj)))


@contextmanager
def strict_pdf_reader(data: bytes) -> Iterator[_StrictReader]:
    """Open the bounded reader used by staff upload and extraction."""
    header = _HEADER.match(data)
    if header is None:
        raise PdfValidationError("PDF_SIGNATURE_INVALID")
    if header[1] not in (b"1.0", b"1.1", b"1.2", b"1.3", b"1.4", b"1.5", b"1.6", b"1.7", b"2.0"):
        raise PdfValidationError("PDF_UNSUPPORTED")
    if len(data) > MAX_PDF_INPUT_BYTES:
        raise LimitReachedError()
    end = len(data.rstrip(_SPACE))
    footer_start = max(0, end - 256)
    footer = _FOOTER.search(data, footer_start, end)
    if footer is None:
        raise PdfValidationError("PDF_CORRUPT")
    startxref = int(footer[1])
    if not header.end() <= startxref < footer.start() or not _is_xref_at(data, startxref):
        raise PdfValidationError("PDF_CORRUPT")

    with BytesIO(data) as stream, _StrictReader(stream, data, startxref, footer.start()) as reader:
        yield reader


def _page_box(page: DictionaryObject, key: str) -> tuple[float, float, float, float] | None:
    bounds = _resolve(page.get(key))
    if bounds is None or isinstance(bounds, NullObject):
        return None
    if not isinstance(bounds, ArrayObject) or len(bounds) != 4:
        raise PdfValidationError("PDF_CORRUPT")
    coordinates: list[float] = []
    for edge in bounds:
        value = _resolve(edge)
        if not isinstance(value, (NumberObject, FloatObject)) or not isfinite(value):
            raise PdfValidationError("PDF_CORRUPT")
        coordinates.append(float(value))
    return coordinates[0], coordinates[1], coordinates[2], coordinates[3]


def _check_page_dimensions(page: DictionaryObject) -> None:
    # Match pdf_text._user_unit and enforce the 200-inch PDF ceiling so
    # downstream visibility grids cannot blow up on huge scaled pages.
    raw_unit = _resolve(page.get("/UserUnit"))
    if raw_unit is None:
        unit = 1.0
    elif not isinstance(raw_unit, (NumberObject, FloatObject)):
        raise PdfValidationError("PDF_CORRUPT")
    else:
        unit = float(raw_unit)
        if not 0 < unit < float("inf"):
            raise PdfValidationError("PDF_CORRUPT")

    media = _page_box(page, "/MediaBox")
    if media is None:
        raise PdfValidationError("PDF_CORRUPT")
    left, bottom, right, top = media
    if left >= right or bottom >= top:
        raise PdfValidationError("PDF_CORRUPT")
    for box in (media, _page_box(page, "/CropBox")):
        if box is None:
            continue
        width = abs(box[2] - box[0]) * unit
        height = abs(box[3] - box[1]) * unit
        if (
            not isfinite(width)
            or not isfinite(height)
            or width > _MAX_PAGE_POINTS
            or height > _MAX_PAGE_POINTS
        ):
            raise LimitReachedError()


def _validate(data: bytes, max_pages: int, max_text_characters: int) -> int:
    with strict_pdf_reader(data) as reader:
        count = _page_count(reader, max_pages)
        _inspect_objects(reader)
        probe = _TextProbe(max_text_characters)
        for page in reader.pages:
            _check_page_dimensions(page)
            content = _resolve(page.get("/Contents"))
            if content is None or isinstance(content, NullObject):
                continue
            resources = _resolve(page.get("/Resources", DictionaryObject()))
            if not isinstance(resources, DictionaryObject):
                raise PdfValidationError("PDF_CORRUPT")
            probe.visit(content, resources, reader)
        if not probe.has_text:
            raise PdfValidationError("PDF_NO_TEXT")
        return count


def _run_bounded[T](operation: Callable[[], T]) -> T:
    diagnostics: list[str] = []
    token = _DURING_VALIDATION.set(diagnostics)
    try:
        with apply_configuration(_CONFIGURATION):
            result = operation()
    except PdfValidationError as error:
        code = error.code
    except (LimitReachedError, MemoryError, RecursionError):
        code = "PDF_COMPLEXITY_LIMIT"
    except FileNotDecryptedError:
        code = "PDF_ENCRYPTED"
    except (DependencyError, NotImplementedError):
        code = "PDF_UNSUPPORTED"
    except Exception as error:
        # The xref reader can wrap its own decoder errors in a PdfReadError.
        cause = error.__cause__
        if isinstance(cause, PdfValidationError):
            code = cause.code
        elif isinstance(cause, (LimitReachedError, MemoryError, RecursionError)):
            code = "PDF_COMPLEXITY_LIMIT"
        elif isinstance(cause, (DependencyError, NotImplementedError)):
            code = "PDF_UNSUPPORTED"
        else:
            code = "PDF_CORRUPT"
    else:
        if not diagnostics:
            return result
        code = diagnostics[0]
    finally:
        _DURING_VALIDATION.reset(token)
    # Raise outside the parser's exception context so diagnostics cannot leak.
    if code == "PDF_NO_TEXT" and diagnostics:
        code = diagnostics[0]
    raise PdfValidationError(code)


def _extract_link_targets(data: bytes, max_pages: int) -> list[tuple[int, str]]:
    with strict_pdf_reader(data) as reader:
        count = _page_count(reader, _MAX_SOURCE_PAGES)
        if count == 0:
            raise PdfValidationError("PDF_CORRUPT")
        uri_links = _inspect_objects(reader)
        return [
            (page_number, target)
            for page_number, annotation, target in uri_links
            if page_number <= max_pages and _is_visible_link(annotation)
        ]


def validate_pdf(data: bytes, max_pages: int, max_text_characters: int) -> int:
    """Return the actual page count of an accepted text PDF."""
    return _run_bounded(lambda: _validate(data, max_pages, max_text_characters))


def link_targets(data: bytes, max_pages: int) -> list[tuple[int, str]]:
    """Return visible `(page, address)` pairs from `/Link` annotations in the first `max_pages`."""
    return _run_bounded(lambda: _extract_link_targets(data, max_pages))
