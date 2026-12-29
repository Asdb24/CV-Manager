"""Validate the PDF upload format without retaining extracted text."""

from __future__ import annotations

import logging
import re
import unicodedata
import zlib
from base64 import a85decode
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from io import BytesIO
from math import isfinite
from typing import IO, Any

from pypdf import Configuration, PdfReader, apply_configuration
from pypdf._cmap import get_encoding
from pypdf.errors import DependencyError, FileNotDecryptedError, LimitReachedError
from pypdf.filters import ASCIIHexDecode, FlateDecode, LZWDecode, RunLengthDecode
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
    read_object,
)

# Parser safety ceilings, independent of the upload, page and text policy.
MAX_PDF_INPUT_BYTES = 32 * 1024 * 1024
_MAX_STREAM_BYTES = 8 * 1024 * 1024
_MAX_DECODED_BYTES = 32 * 1024 * 1024
_MAX_OBJECT_STREAM_BYTES = 1024 * 1024
_MAX_OBJECT_STREAM_TOTAL = 4 * _MAX_OBJECT_STREAM_BYTES
_MAX_OBJECTS = 20_000
_MAX_XREF_SECTIONS = 32
_MAX_GRAPH_ITEMS = 200_000
_MAX_CONTENT_BYTES = 8 * 1024 * 1024
_MAX_CONTENT_WORK = 200_000
_MAX_FORM_DEPTH = 16
_MAX_FORM_CALLS = 512
_MAX_FONTS = 256
_MAX_CMAP_BYTES = 256 * 1024
_INLINE_IMAGE_FILTERS = frozenset({"/DCTDecode", "/DCT"})
_MAX_IMAGE_PIXELS = 32_000_000
_MAX_A85_BYTES = _MAX_STREAM_BYTES // 4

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
_DELIMITER = rb"(?=[\x00\t\n\f\r ()<>\[\]{}/%]|$)"
_HEADER = re.compile(rb"%PDF-([0-9]\.[0-9])(?:\r\n|\r|\n)")
_FOOTER = re.compile(rb"(?:^|[\r\n])startxref[ \t]*[\r\n]+([0-9]{1,10})[ \t]*[\r\n]+%%EOF$")
_OBJECT_HEADER = re.compile(
    rb"([0-9]{1,10})[\x00\t\n\f\r ]+([0-9]{1,5})[\x00\t\n\f\r ]+obj" + _DELIMITER
)
_XREF = re.compile(rb"xref" + _DELIMITER)
_END_OBJECT = re.compile(rb"endobj" + _DELIMITER)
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
_ACTIVE_NAME_KEYS = ("/Type", "/Subtype", "/S")
_ACTION_CONTAINERS = frozenset({"/Page", "/Pages", "/Annot"})
_RFC3986_SCHEME = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*\Z")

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


def _resolve(value: PdfObject | None) -> PdfObject | None:
    if isinstance(value, IndirectObject):
        value = value.get_object()
        if isinstance(value, IndirectObject) or value is None:
            raise PdfValidationError("PDF_CORRUPT")
    return value


def allowed_address(address: str) -> bool:
    """Return whether a PDF URI action target is a safe web, mailto, tel or domain address."""
    if any(unicodedata.category(char).startswith("C") for char in address):
        return False
    text = address.strip()
    if not 1 <= len(text) <= MAX_LINK_CHARACTERS:
        return False
    if text.startswith(("\\", "//")):
        return False
    head = re.split(r"[/?#]", text, maxsplit=1)[0]
    if ":" not in head:
        return True
    prefix, rest = head.split(":", 1)
    if "." in prefix:
        # A dot before ':' marks a bare host with a port (example.com:8080/x), not a scheme.
        return (
            bool(rest)
            and rest.isascii()
            and rest.isdigit()
            and not prefix.startswith(".")
            and not prefix.endswith(".")
            and ".." not in prefix
            and not any(char.isspace() for char in prefix)
        )
    return _RFC3986_SCHEME.fullmatch(prefix) is not None and prefix.lower() in LINK_SCHEMES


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
    if isinstance(uri, TextStringObject):
        address = str(uri)
    elif isinstance(uri, ByteStringObject):
        try:
            address = uri.decode("utf-8")
        except UnicodeDecodeError:
            return None
    else:
        return None
    return address.strip() if allowed_address(address) else None


def _is_link_annotation(value: DictionaryObject) -> bool:
    kind = _resolve(value.get("/Type"))
    return (
        (kind is None or (isinstance(kind, NameObject) and kind == "/Annot"))
        and isinstance(subtype := _resolve(value.get("/Subtype")), NameObject)
        and subtype == "/Link"
    )


class _StrictReader(PdfReader):
    """Close recovery gaps in the pinned reader's lazy object handling."""

    def __init__(self, stream: BytesIO, data: bytes, startxref: int, footer: int) -> None:
        self._data = data
        self._footer = footer
        self._final_xref = startxref
        self._section_count = 0
        self._table_entries = 0
        self._decoded_bytes = 0
        self._object_stream_bytes = 0
        self._object_stream_indexes: dict[int, tuple[int, ...]] = {}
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

    def _check_end(self, stream: IO[bytes], marker: re.Pattern[bytes]) -> None:
        self._skip_space_and_comments(stream)
        match = marker.match(self._data, stream.tell())
        if match is None:
            raise PdfValidationError("PDF_CORRUPT")
        stream.seek(match.end())

    def _check_final_xref_end(self, stream: IO[bytes], offset: int) -> None:
        if offset == self._final_xref:
            end = stream.tell()
            if end > self._footer or self._data[end : self._footer].strip(_SPACE):
                raise PdfValidationError("PDF_CORRUPT")

    def _read_xref(self, stream: IO[bytes]) -> int | None:
        self._count_section()
        offset = stream.tell() - 1
        self._read_standard_xref_table(stream)
        self._skip_space_and_comments(stream)
        trailer = read_object(stream, self)
        if not isinstance(trailer, DictionaryObject) or isinstance(trailer, StreamObject):
            raise PdfValidationError("PDF_CORRUPT")
        for key, value in trailer.items():
            if key not in self.trailer:
                self.trailer[key] = value
        self._check_final_xref_end(stream, offset)
        if "/XRefStm" in trailer:
            hybrid = self._xref_offset(trailer.raw_get("/XRefStm"), offset)
            stream.seek(hybrid + 1)
            self._read_pdf15_xref_stream(stream)
        previous = trailer.get("/Prev")
        return self._xref_offset(previous, offset) if previous is not None else None

    @staticmethod
    def _xref_offset(value: PdfObject, upper: int) -> int:
        if not isinstance(value, NumberObject) or not 0 < value < upper:
            raise PdfValidationError("PDF_CORRUPT")
        return value

    def _read_standard_xref_table__handle_size(self, stream: IO[bytes]) -> int | None:
        size = super()._read_standard_xref_table__handle_size(stream)
        if size is None or size < 0:
            raise PdfValidationError("PDF_CORRUPT")
        self._table_entries += size
        if self._table_entries > _MAX_OBJECTS:
            raise LimitReachedError()
        return size

    def _read_pdf15_xref_stream(self, stream: IO[bytes]) -> StreamObject:
        self._count_section()
        offset = stream.tell() - 1
        if _OBJECT_HEADER.match(self._data, offset) is None:
            raise PdfValidationError("PDF_CORRUPT")
        obj = super()._read_pdf15_xref_stream(stream)
        if "/Prev" in obj:
            self._xref_offset(obj.raw_get("/Prev"), offset)
        if "/XRefStm" in obj:
            raise PdfValidationError("PDF_UNSUPPORTED")
        self._check_end(stream, _END_OBJECT)
        self._check_final_xref_end(stream, offset)
        return obj

    def cache_indirect_object(
        self, generation: int, idnum: int, obj: PdfObject | None
    ) -> PdfObject | None:
        # The reader caches cross-reference streams before decoding them.
        if isinstance(obj, StreamObject):
            if obj.get("/Type") == "/XRef":
                widths = obj.get("/W")
                if (
                    not isinstance(widths, ArrayObject)
                    or len(widths) != 3
                    or not all(
                        isinstance(width, NumberObject) and 0 <= width <= 8 for width in widths
                    )
                    or any(
                        isinstance(obj.get(key), IndirectObject)
                        for key in (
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
            stream = getattr(self, "stream", None)
            position = stream.tell() if stream is not None else 0
            try:
                length = _inspect_stream(obj)
                self._decoded_bytes += length
                if self._decoded_bytes > _MAX_DECODED_BYTES:
                    raise LimitReachedError()
                if obj.get("/Type") == "/ObjStm":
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

    def get_object(self, indirect_reference: int | IndirectObject) -> PdfObject | None:
        if isinstance(indirect_reference, int):
            indirect_reference = IndirectObject(indirect_reference, 0, self)
        generation, number = indirect_reference.generation, indirect_reference.idnum
        if generation == 0 and number in self.xref_objStm:
            stream_id, index = self.xref_objStm[number]
            if stream_id in self.xref_objStm:
                raise PdfValidationError("PDF_CORRUPT")
            self.get_object(stream_id)
            indexes = self._object_stream_indexes.get(stream_id, ())
            if (
                not isinstance(index, int)
                or not 0 <= index < len(indexes)
                or indexes[index] != number
            ):
                raise PdfValidationError("PDF_CORRUPT")
            return super().get_object(indirect_reference)
        if (generation, number) in self.resolved_objects:
            return super().get_object(indirect_reference)
        offset = self.xref.get(generation, {}).get(number)
        if offset is None or not 0 < offset < self._footer:
            raise PdfValidationError("PDF_CORRUPT")
        header = _OBJECT_HEADER.match(self._data, offset)
        if header is None or (int(header[1]), int(header[2])) != (number, generation):
            raise PdfValidationError("PDF_CORRUPT")
        obj = super().get_object(indirect_reference)
        self._check_end(self.stream, _END_OBJECT)
        return obj


def _object_stream_index(stream: StreamObject) -> tuple[int, ...]:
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
    offsets = list(map(int, tokens[1::2]))
    if (
        len(set(numbers)) != count
        or 0 in numbers
        or any(
            not previous < current < len(data) - first
            for previous, current in zip([-1, *offsets], offsets, strict=False)
        )
    ):
        raise PdfValidationError("PDF_CORRUPT")
    return numbers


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
        return ASCIIHexDecode.decode(data)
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
    # An /F in a stream dictionary can redirect a viewer to external file data.
    if "/F" in stream or "/FFilter" in stream or "/FDecodeParms" in stream:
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
    for index, (name, params) in enumerate(filters):
        # The preview renderer owns raster decoding. Only an image may
        # end with an opaque image codec, after any checked byte filters.
        if is_image and index == len(filters) - 1 and name in _IMAGE_FILTERS:
            return len(data)
        data = _decode_filter(data, name, params)
        work += len(data)
        if len(data) > _MAX_STREAM_BYTES or work > 2 * _MAX_STREAM_BYTES:
            raise LimitReachedError()

    decoded = DecodedStreamObject()
    decoded.set_data(data)
    stream.decoded_self = decoded
    return len(data)


def _check_image_dimensions(width: int, height: int) -> None:
    if width <= 0 or height <= 0:
        raise PdfValidationError("PDF_CORRUPT")
    if width * height > _MAX_IMAGE_PIXELS:
        raise LimitReachedError()


def _inspect_objects(reader: _StrictReader) -> None:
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
            pending.extend(value)
            continue
        if _ACTIVE_KEYS.intersection(value):
            raise PdfValidationError("PDF_UNSUPPORTED")
        if link_target(value) is None and any(
            isinstance(name := _resolve(value.get(key)), NameObject) and name in _ACTIVE_NAMES
            for key in _ACTIVE_NAME_KEYS
        ):
            raise PdfValidationError("PDF_UNSUPPORTED")
        if "/A" in value:
            target = link_target(value["/A"])
            if _is_link_annotation(value):
                if target is None:
                    raise PdfValidationError("PDF_UNSUPPORTED")
            elif (
                isinstance(kind := _resolve(value.get("/Type")), NameObject)
                and kind in _ACTION_CONTAINERS
            ) or target is not None:
                raise PdfValidationError("PDF_UNSUPPORTED")
        pending.extend(value.values())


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
        for value in streams:
            stream = _resolve(value)
            if not isinstance(stream, StreamObject):
                raise PdfValidationError("PDF_CORRUPT")
            self.remaining_content -= len(stream.get_data())
            if self.remaining_content < 0:
                raise LimitReachedError()

        operations = ContentStream(content, reader, "bytes").operations
        self.remaining_work -= len(operations)
        if self.remaining_work < 0:
            raise LimitReachedError()
        in_text = False
        font: DictionaryObject | None = None
        saved_fonts: list[DictionaryObject | None] = []
        for operands, operator in operations:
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
                    not in_text
                    or len(operands) != 2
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
    if not header.end() <= startxref < footer.start() or (
        _XREF.match(data, startxref) is None and _OBJECT_HEADER.match(data, startxref) is None
    ):
        raise PdfValidationError("PDF_CORRUPT")

    with BytesIO(data) as stream, _StrictReader(stream, data, startxref, footer.start()) as reader:
        yield reader


def _validate(data: bytes, max_pages: int, max_text_characters: int) -> int:
    with strict_pdf_reader(data) as reader:
        count = _page_count(reader, max_pages)
        _inspect_objects(reader)
        probe = _TextProbe(max_text_characters)
        for page in reader.pages:
            bounds = _resolve(page.get("/MediaBox"))
            if not isinstance(bounds, ArrayObject) or len(bounds) != 4:
                raise PdfValidationError("PDF_CORRUPT")
            coordinates: list[float] = []
            for edge in bounds:
                value = _resolve(edge)
                if not isinstance(value, (NumberObject, FloatObject)) or not isfinite(value):
                    raise PdfValidationError("PDF_CORRUPT")
                coordinates.append(float(value))
            left, bottom, right, top = coordinates
            if left >= right or bottom >= top:
                raise PdfValidationError("PDF_CORRUPT")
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


def validate_pdf(data: bytes, max_pages: int, max_text_characters: int) -> int:
    """Return the actual page count of an accepted text PDF."""
    diagnostics: list[str] = []
    token = _DURING_VALIDATION.set(diagnostics)
    try:
        with apply_configuration(_CONFIGURATION):
            count = _validate(data, max_pages, max_text_characters)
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
            return count
        code = diagnostics[0]
    finally:
        _DURING_VALIDATION.reset(token)
    # Raise outside the parser's exception context so diagnostics cannot leak.
    if code == "PDF_NO_TEXT" and diagnostics:
        code = diagnostics[0]
    raise PdfValidationError(code)
