"""Bounded offline PDF text-layer extraction. Page text is the offset authority."""

import unicodedata
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, replace
from math import floor, isfinite, sqrt
from typing import Any, Literal

from cv_api.pdf_validation import (
    _CONFIGURATION,
    _DURING_VALIDATION,
    PdfValidationError,
    _inspect_objects,
    _page_count,
    _resolve,
    _TextProbe,
    strict_pdf_reader,
)
from pypdf import PageObject, apply_configuration
from pypdf._codecs.core_font_metrics import CORE_FONT_METRICS
from pypdf._text_extraction._layout_mode._fixed_width_page import (
    recurse_to_target_op,
    set_font_operation,
)
from pypdf._text_extraction._layout_mode._text_state_manager import TextStateManager
from pypdf.errors import LimitReachedError
from pypdf.generic import (
    ArrayObject,
    BooleanObject,
    ContentStream,
    DictionaryObject,
    NameObject,
    NullObject,
)
from pypdf.generic._font import Font
from typing_extensions import TypedDict

MAX_SOURCE_PAGES = 10_000


class Page(TypedDict):
    page: int
    state: Literal["extracted", "textless", "omitted"]
    text: str
    reason: str | None


def _canonical_text(value: str) -> str:
    value = unicodedata.normalize("NFC", value.replace("\r\n", "\n").replace("\r", "\n"))
    return "\n".join(
        line.rstrip()
        for line in "".join(
            " " if char == "\t" else char
            for char in value
            if char in "\t\n" or unicodedata.category(char) not in {"Cc", "Cs"}
        ).split("\n")
    ).strip("\n")


Matrix = tuple[float, float, float, float, float, float]
Rectangle = tuple[float, float, float, float]

_IDENTITY: Matrix = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
# An empty clip region; used when the clip shape is not modelled.
_UNMODELLED_CLIP: Rectangle = (0.0, 0.0, -1.0, -1.0)
_UNIT_SQUARE = ((0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0))
# Word writes its page clip from 0.00000912 and Chromium's extends about 0.12 pt past the page.
# The tolerance is at most one point and at most one user-space unit: a page's /UserUnit
# makes one unit that many points, and producers round coordinates in user-space units.
_CLIP_TOLERANCE_POINTS = 1.0
# Vertical extents of a glyph in em, measured from the baseline after text rise. Visibility
# needs the whole ink extent inside the page and clip: from below descenders to above the
# diacritics stacked on Vietnamese capitals. Concealment needs paint over the letter bodies
# between the baseline and cap height: underlines lie below that band and table rules and
# borders above or beside it, and paint that leaves it untouched leaves the letters readable.
_INK_BAND = (-0.25, 1.0)
_BODY_BAND = (0.0, 0.7)
# Overlap with a letter body smaller than this, in default user-space units, comes from
# rounding of a shared edge and cannot conceal a glyph.
_COVER_EPSILON = 0.01
# A glyph whose em square is narrower than this in any direction, in default user-space
# units, cannot be read: a singular or near-singular transform collapses it to a line.
_MIN_EM_POINTS = 1.0
# A later text run conceals earlier text, for instance drawn in the background colour over
# it, when it covers more than this share of an em of an earlier letter body both across and
# along the line. Kerning and rounding between adjacent runs overlap far less.
_TEXT_COVER_EM = 0.25
# Grid cell, in default user-space units, for finding the text shown near a painted area.
_BODY_CELL = 36.0
# Comparisons of painted areas with earlier text; a page needing more is withheld.
_MAX_COVER_CHECKS = 1_000_000
_FILL_OPERATORS = frozenset({b"f", b"F", b"f*", b"B", b"B*", b"b", b"b*"})
_STROKE_OPERATORS = frozenset({b"S", b"s", b"B", b"B*", b"b", b"b*"})
_CLOSING_PAINT_OPERATORS = frozenset({b"s", b"b", b"b*"})
_PAINT_OPERATORS = _FILL_OPERATORS | _STROKE_OPERATORS | {b"n"}
_PATH_OPERATORS = frozenset({b"m", b"l", b"c", b"v", b"y", b"h"})
_PATH_OPERAND_COUNTS = {b"m": 2, b"l": 2, b"c": 6, b"v": 4, b"y": 4}
# The only operators PDF syntax allows between a path's first operator and its painting.
_PATH_OBJECT_OPERATORS = _PATH_OPERATORS | {b"re", b"W", b"W*"} | _PAINT_OPERATORS
_SHOW_OPERATORS = frozenset({b"Tj", b"TJ", b"'", b'"'})
_NEXT_LINE_SHOW_OPERATORS = frozenset({b"'", b'"'})
_STATE_FIELDS = {
    b"Tc": "character_spacing",
    b"Tw": "word_spacing",
    b"Tz": "horizontal_scale",
    b"TL": "leading",
    b"Ts": "rise",
    b"Tr": "rendering_mode",
    b"w": "line_width",
    b"j": "line_join",
    b"M": "miter_limit",
}
_EXTGSTATE_LINE_FIELDS = {"/LW": "line_width", "/LJ": "line_join", "/ML": "miter_limit"}
# Blend modes that composite opaque text unchanged over the backdrop.
_NEUTRAL_BLEND_MODES = frozenset({"/Normal", "/Compatible"})
# /Default selects the output device's own transfer function, which need not be the identity.
_NEUTRAL_TRANSFER = frozenset({"/Identity"})
# Halftones and colour conversion have no identity value; /Default keeps the device's own.
_DEVICE_DEFAULT_KEYS = ("/HT", "/BG", "/BG2", "/UCR", "/UCR2")
_DEVICE_DEFAULT = frozenset({"/Default"})
_NO_SOFT_MASK = frozenset({"/None"})
_LINK = frozenset({"/Link"})
_FILL_RENDERING_MODE = 0.0
_MITER_JOIN = 0.0
# Along an axis, a square cap, a round or bevel join reaches at most this many half line
# widths from the path; a miter join reaches at most the miter limit.
_CAP_REACH = 2**0.5
_SIMPLE_FONTS = frozenset({"/Type1", "/MMType1", "/TrueType"})
_TYPE0 = frozenset({"/Type0"})
_FONT_FILES = ("/FontFile", "/FontFile2", "/FontFile3")
# A CID font without /DW advances codes missing from /W by this many glyph-space units.
_CID_DEFAULT_WIDTH = 1000.0


class _UncertainVisibility(Exception):
    """The page uses a construct whose effect on text visibility is not modelled."""


@dataclass(frozen=True)
class _GraphicsState:
    ctm: Matrix = _IDENTITY
    # The clip region for text: exact for one axis-aligned rectangle, else empty.
    clip: Rectangle | None = None
    # A rectangle containing the clip region, which bounds what later paint can reach.
    paint_bound: Rectangle | None = None
    font: Font | None = None
    # The width renderers give codes that the font's widths leave out, when pypdf's differs.
    missing_width: float | None = None
    font_size: float = 1.0
    character_spacing: float = 0.0
    word_spacing: float = 0.0
    horizontal_scale: float = 100.0
    leading: float = 0.0
    rise: float = 0.0
    rendering_mode: float = _FILL_RENDERING_MODE
    line_width: float = 1.0
    line_join: float = _MITER_JOIN
    miter_limit: float = 10.0


def _multiply(first: Matrix, second: Matrix) -> Matrix:
    a, b, c, d, e, f = first
    g, h, i, j, k, m = second
    return (
        a * g + b * i,
        a * h + b * j,
        c * g + d * i,
        c * h + d * j,
        e * g + f * i + k,
        e * h + f * j + m,
    )


def _translate(x: float, y: float) -> Matrix:
    return (1.0, 0.0, 0.0, 1.0, x, y)


def _point(matrix: Matrix, x: float, y: float) -> tuple[float, float]:
    a, b, c, d, e, f = matrix
    return x * a + y * c + e, x * b + y * d + f


def _bounds(matrix: Matrix, points: Iterable[tuple[float, float]]) -> Rectangle:
    """The axis-aligned box around points placed by `matrix`."""
    placed = [_point(matrix, x, y) for x, y in points]
    xs, ys = [x for x, _ in placed], [y for _, y in placed]
    return min(xs), min(ys), max(xs), max(ys)


def _corners(left: float, bottom: float, right: float, top: float) -> list[tuple[float, float]]:
    return [(left, bottom), (right, bottom), (left, top), (right, top)]


def _union(first: Rectangle | None, second: Rectangle) -> Rectangle:
    if first is None:
        return second
    return (
        min(first[0], second[0]),
        min(first[1], second[1]),
        max(first[2], second[2]),
        max(first[3], second[3]),
    )


def _numbers(operands: list[Any], count: int) -> list[float]:
    if len(operands) != count or any(
        isinstance(value, bool) or not isinstance(value, int | float) for value in operands
    ):
        raise _UncertainVisibility
    values = [float(value) for value in operands]
    if not all(isfinite(value) for value in values):
        raise _UncertainVisibility
    return values


def _matrix(operands: list[Any]) -> Matrix:
    a, b, c, d, e, f = _numbers(operands, 6)
    return (a, b, c, d, e, f)


def _device_rectangle(corners: list[tuple[float, float]], ctm: Matrix) -> Rectangle | None:
    """Place an `re` path in default user space with the CTM current when it is built.

    Path coordinates are fixed at construction. Only an axis-aligned transform
    keeps a rectangle.
    """
    if ctm[1] != 0 or ctm[2] != 0:
        return None
    return _bounds(ctm, corners)


def _visible_area(page: PageObject) -> Rectangle:
    """The crop box clipped to the media box, which is all a viewer shows of the page."""
    crop, media = page.cropbox, page.mediabox
    return (
        max(float(crop.left), float(media.left)),
        max(float(crop.bottom), float(media.bottom)),
        min(float(crop.right), float(media.right)),
        min(float(crop.top), float(media.top)),
    )


def _user_unit(page: PageObject) -> float:
    value = _resolve(page.get("/UserUnit", 1))
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise _UncertainVisibility
    unit = float(value)
    if not 0 < unit < float("inf"):
        raise _UncertainVisibility
    return unit


def _intersect(current: Rectangle | None, new: Rectangle) -> Rectangle:
    if current is None:
        return new
    return (
        max(current[0], new[0]),
        max(current[1], new[1]),
        min(current[2], new[2]),
        min(current[3], new[3]),
    )


def _inside(inner: Rectangle, outer: Rectangle) -> bool:
    return (
        outer[0] <= inner[0]
        and outer[1] <= inner[1]
        and inner[2] <= outer[2]
        and inner[3] <= outer[3]
    )


def _overlaps(first: Rectangle, second: Rectangle) -> bool:
    return (
        min(first[2], second[2]) - max(first[0], second[0]) > _COVER_EPSILON
        and min(first[3], second[3]) - max(first[1], second[1]) > _COVER_EPSILON
    )


def _em_size(placement: Matrix, size: float, scale: float) -> float:
    """The smallest extent, in default user space, of a glyph's em square placed by
    `placement` at font size `size` and horizontal scale `scale`: the smaller singular
    value of that linear map."""
    a, b, c, d, _, _ = placement
    rows = (size * scale * a, size * scale * b, size * c, size * d)
    if not all(isfinite(value) for value in rows):
        raise _UncertainVisibility
    first, second, third, fourth = rows
    squares = first * first + second * second + third * third + fourth * fourth
    determinant = abs(first * fourth - second * third)
    spread = sqrt(max(0.0, squares * squares - 4 * determinant * determinant))
    largest = sqrt((squares + spread) / 2)
    return determinant / largest if largest > 0 else 0.0


class _ShownText:
    """Letter bodies of the text shown so far, each with its em size, kept on a grid so
    later paint and text are compared only with the text near them."""

    def __init__(self) -> None:
        self.extent: Rectangle | None = None
        self._checks = 0
        self._cells: dict[tuple[int, int], list[tuple[Rectangle, float]]] = {}

    @staticmethod
    def _span(area: Rectangle) -> tuple[range, range]:
        left, bottom, right, top = (floor(value / _BODY_CELL) for value in area)
        return range(left, right + 1), range(bottom, top + 1)

    def _near(self, area: Rectangle) -> Iterator[tuple[Rectangle, float]]:
        if self.extent is None:
            return
        area = _intersect(self.extent, area)
        if area[0] > area[2] or area[1] > area[3]:
            return
        columns, rows = self._span(area)
        for column in columns:
            for row in rows:
                self._checks += 1
                if self._checks > _MAX_COVER_CHECKS:
                    raise _UncertainVisibility
                for item in self._cells.get((column, row), ()):
                    self._checks += 1
                    yield item

    def covered(self, area: Rectangle) -> bool:
        """Whether paint over `area` can reach a letter body shown before it."""
        return any(_overlaps(area, body) for body, _ in self._near(area))

    def concealed(self, body: Rectangle, em: float) -> bool:
        """Whether a text run's letter bodies cover enough of earlier text to hide it."""
        for earlier, earlier_em in self._near(body):
            margin = max(_COVER_EPSILON, _TEXT_COVER_EM * min(em, earlier_em))
            if (
                min(body[2], earlier[2]) - max(body[0], earlier[0]) > margin
                and min(body[3], earlier[3]) - max(body[1], earlier[1]) > margin
            ):
                return True
        return False

    def add(self, body: Rectangle, em: float) -> None:
        columns, rows = self._span(body)
        for column in columns:
            for row in rows:
                self._cells.setdefault((column, row), []).append((body, em))
        self.extent = _union(self.extent, body)


def _covers(clip: Rectangle, crop: Rectangle, tolerance: float) -> bool:
    """Whether a clip leaves the whole crop box paintable, up to rounding by producers.

    Glyph extents are estimated from font widths, which need not bound a glyph's
    outline, so text is accepted only under a clip as large as the page.
    `tolerance` is in user-space units.
    """
    left, bottom, right, top = clip
    return (
        left < right
        and bottom < top
        and left <= crop[0] + tolerance
        and bottom <= crop[1] + tolerance
        and right >= crop[2] - tolerance
        and top >= crop[3] - tolerance
    )


def _named(value: Any, names: frozenset[str]) -> bool:
    value = _resolve(value)
    return isinstance(value, NameObject) and value in names


def _hides_text(value: Any) -> bool:
    """Whether an ExtGState can make opaque fill text invisible or altered."""
    state = _resolve(value)
    # A /Font entry sets a font size that the text state below does not see.
    if not isinstance(state, DictionaryObject) or "/Font" in state:
        return True
    alpha = _resolve(state.get("/ca"))
    if alpha is not None and (not isinstance(alpha, int | float) or float(alpha) < 1):
        return True
    soft_mask = _resolve(state.get("/SMask"))
    if soft_mask is not None and not _named(soft_mask, _NO_SOFT_MASK):
        return True
    blend = _resolve(state.get("/BM"))
    if blend is not None:
        modes = list(blend) if isinstance(blend, ArrayObject) else [blend]
        if not modes or not all(_named(mode, _NEUTRAL_BLEND_MODES) for mode in modes):
            return True
    for key in ("/TR", "/TR2"):
        transfer = _resolve(state.get(key))
        if transfer is not None and not _named(transfer, _NEUTRAL_TRANSFER):
            return True
    for key in _DEVICE_DEFAULT_KEYS:
        function = _resolve(state.get(key))
        if function is not None and not _named(function, _DEVICE_DEFAULT):
            return True
    # Under overprint, text in colorants it does not paint leaves the backdrop unchanged.
    for key in ("/op", "/OP"):
        overprint = _resolve(state.get(key))
        if overprint is not None and not (
            isinstance(overprint, BooleanObject) and overprint.value is False
        ):
            return True
    return False


def _with_line_state(state: _GraphicsState, value: Any) -> _GraphicsState:
    """Apply the line width, join and miter limit that an ExtGState sets for strokes."""
    entries = _resolve(value)
    if not isinstance(entries, DictionaryObject):
        raise _UncertainVisibility
    for key, field in _EXTGSTATE_LINE_FIELDS.items():
        if key in entries:
            state = _with_number(state, field, [_resolve(entries[key])])
    return state


def _with_number(state: _GraphicsState, field: str, operands: list[Any]) -> _GraphicsState:
    """Set one numeric graphics or text state field from a single operand."""
    (number,) = _numbers(operands, 1)
    changes: dict[str, Any] = {field: number}
    return replace(state, **changes)


def _glyphs(font: Font, part: bytes, missing: float | None) -> Iterator[tuple[float, bool, bool]]:
    """Each glyph's width in glyph space, whether word spacing applies to it and whether
    it shows a non-blank character, following the pinned layout engine's decoding.
    `missing` replaces pypdf's estimate for codes without a width entry."""
    codes: list[tuple[str, str, bool]]
    if isinstance(font.encoding, str):
        try:
            raw = part.decode(font.encoding, "surrogatepass")
        except UnicodeDecodeError:
            raw = part.decode(font.encoding, "replace")
        # Word spacing applies to the single-byte code 32, which composite fonts lack.
        codes = [(char, char, False) for char in raw]
    else:
        codes = [(chr(byte), font.encoding.get(byte, chr(byte)), byte == 32) for byte in part]
    for raw_char, decoded, spaced in codes:
        if missing is not None and raw_char not in font.character_widths:
            width = missing
        elif raw_char == font.space_char:
            width = font.space_width
        else:
            width = font.get_text_width(raw_char)
        text = font.character_map.get(decoded, decoded)
        yield float(width), spaced, bool(str(text).strip())


def _writes_vertically(fonts: Any, name: Any) -> bool:
    """Whether a font resource may advance glyphs down the page, which `_show` does not follow.

    A composite font writes vertically under a `-V` CMap or an embedded CMap with
    a nonzero /WMode; a CMap that uses another CMap is not followed.
    """
    font = _resolve(fonts.get(name)) if isinstance(fonts, DictionaryObject) else None
    if not isinstance(font, DictionaryObject):
        return True
    encoding = _resolve(font.get("/Encoding"))
    if isinstance(encoding, NameObject):
        return encoding.endswith("-V")
    if isinstance(encoding, DictionaryObject):
        mode = _resolve(encoding.get("/WMode", 0))
        return "/UseCMap" in encoding or not (isinstance(mode, int) and mode == 0)
    return False


def _missing_width(fonts: Any, name: Any) -> float | None:
    """The width a renderer gives codes that the font's width entries leave out, when
    pypdf estimates another; raise when widths come from a font program pypdf does not read.

    Without /Widths a simple font takes its advances from its embedded program or, for
    a standard font that is not embedded, from the standard metrics pypdf also uses.
    A CID font without /DW advances missing codes by 1000 units, where pypdf averages.
    """
    font = _resolve(fonts.get(name)) if isinstance(fonts, DictionaryObject) else None
    if not isinstance(font, DictionaryObject):
        raise _UncertainVisibility
    subtype = _resolve(font.get("/Subtype"))
    if _named(subtype, _SIMPLE_FONTS):
        if isinstance(_resolve(font.get("/Widths")), ArrayObject):
            return None
        descriptor = _resolve(font.get("/FontDescriptor"))
        base = _resolve(font.get("/BaseFont"))
        if (
            isinstance(descriptor, DictionaryObject)
            and any(key in descriptor for key in _FONT_FILES)
        ) or not (isinstance(base, NameObject) and base[1:] in CORE_FONT_METRICS):
            raise _UncertainVisibility
        return None
    descendants = _resolve(font.get("/DescendantFonts"))
    if (
        not _named(subtype, _TYPE0)
        or not isinstance(descendants, ArrayObject)
        or len(descendants) != 1
    ):
        raise _UncertainVisibility
    descendant = _resolve(descendants[0])
    if not isinstance(descendant, DictionaryObject):
        raise _UncertainVisibility
    return None if "/DW" in descendant else _CID_DEFAULT_WIDTH


def _show(
    state: _GraphicsState, text_matrix: Matrix, parts: list[Any]
) -> tuple[Matrix, Rectangle | None, Rectangle | None, float]:
    """Place one show operation's glyphs in default user space.

    Returns the text matrix after the glyph displacements, a box around the ink
    of its non-blank glyphs, a box around their letter bodies and the smallest
    extent of their em square. Horizontally a glyph spans its advance width.
    Glyphs too thin to read, as under a singular transform, are uncertain.
    """
    font = state.font
    if font is None or font.sub_type == "Type3":
        # A Type 3 glyph is a content stream that can paint anything anywhere.
        raise _UncertainVisibility
    size, scale = state.font_size, state.horizontal_scale / 100
    x = 0.0
    left: float | None = None
    right: float | None = None
    for part in parts:
        if not isinstance(part, bytes):
            (adjustment,) = _numbers([part], 1)
            x -= adjustment / 1000 * size * scale
            continue
        for width, spaced, visible in _glyphs(font, part, state.missing_width):
            end = x + width / 1000 * size * scale
            if not isfinite(end):
                raise _UncertainVisibility
            if visible:
                left = min(x, end) if left is None else min(left, x, end)
                right = max(x, end) if right is None else max(right, x, end)
            spacing = state.character_spacing + (state.word_spacing if spaced else 0.0)
            x = end + spacing * scale
    advanced = _multiply(_translate(x, 0), text_matrix)
    if left is None or right is None:
        return advanced, None, None, 0.0
    placement = _multiply(text_matrix, state.ctm)
    em = _em_size(placement, size, scale)
    if em < _MIN_EM_POINTS:
        raise _UncertainVisibility
    ink, body = (
        _bounds(
            placement,
            _corners(left, state.rise + low * size, right, state.rise + high * size),
        )
        for low, high in (_INK_BAND, _BODY_BAND)
    )
    return advanced, ink, body, em


def _path_area(
    operator: bytes, points: list[tuple[float, float]], joined: bool, state: _GraphicsState
) -> Rectangle | None:
    """A box in default user space around the marks of a path painting operator.

    A filled path lies inside its control points. A stroke reaches beyond them by
    half the line width times the cap or join reach.
    """
    if operator == b"n" or not points:
        return None
    left, bottom, right, top = _bounds(_IDENTITY, points)
    if operator in _STROKE_OPERATORS:
        reach = _CAP_REACH
        if joined and state.line_join == _MITER_JOIN:
            reach = max(reach, state.miter_limit)
        margin = abs(state.line_width) / 2 * reach
        left, bottom, right, top = left - margin, bottom - margin, right + margin, top + margin
    return _bounds(state.ctm, _corners(left, bottom, right, top))


def _xobject_area(operands: list[Any], state: _GraphicsState, xobjects: Any) -> Rectangle | None:
    """An image paints the unit square. A form, which is withheld separately, is not bounded."""
    if len(operands) != 1 or not isinstance(xobjects, DictionaryObject):
        raise _UncertainVisibility
    xobject = _resolve(xobjects.get(operands[0]))
    if isinstance(xobject, DictionaryObject) and xobject.get("/Subtype") == "/Image":
        return _bounds(state.ctm, _UNIT_SQUARE)
    return None


def _hidden_text(operations: list[tuple[list[Any], bytes]], page: PageObject) -> bool:
    """Interpret the graphics and text state that decides where text is painted.

    Word and Chromium wrap content in page-sized rectangular clips, flip or
    scale the coordinate system and reference neutral ExtGState resources, so
    those constructs are modelled instead of rejected. A page is uncertain when
    the ink extent of a show operation's glyphs leaves the crop box or the clip,
    when text is painted under a clip that is not one axis-aligned rectangle
    covering the crop box, with a zero or negative font size or horizontal
    scale, a non-fill rendering mode, a Type 3 font, a font that may write
    vertically or one whose widths only its font program gives, after an ExtGState that
    changes fill opacity, masking, blending, transfer, halftone or colour
    conversion or that enables overprint, when any other operator runs while a
    path is open, or when a later fill, stroke, shading or XObject can paint
    over the letter bodies of text shown before it, when a later show operation
    covers an earlier one's letter bodies, or when glyphs are placed less than
    one point across in some direction.
    """
    crop = _visible_area(page)
    resources = _resolve(page.get("/Resources"))
    states = xobjects = font_resources = None
    if isinstance(resources, DictionaryObject):
        states = _resolve(resources.get("/ExtGState"))
        xobjects = _resolve(resources.get("/XObject"))
        font_resources = _resolve(resources.get("/Font"))
    fonts = page._layout_mode_fonts()
    state = _GraphicsState()
    stack: list[_GraphicsState] = []
    # The current path in user space: no `cm` can change the CTM before it is painted.
    points: list[tuple[float, float]] = []
    # Exact rectangles of the current path in default user space.
    rectangles: list[Rectangle] = []
    # `outlined`: the current path has a segment or rectangle, not only starting points.
    in_path = complex_path = pending_clip = joined = outlined = False
    segments = 0
    text_matrix = line_matrix = _IDENTITY
    shown = _ShownText()
    try:
        # Below one point per unit, a point would span much of a small page.
        tolerance = _CLIP_TOLERANCE_POINTS / max(1.0, _user_unit(page))
        for operands, operator in operations:
            # Renderers differ on operators inside a path object, which PDF syntax does not
            # allow: a `cm` can apply when the path is built or when it is painted, and text
            # can be shown before or after the pending clip.
            if in_path and operator not in _PATH_OBJECT_OPERATORS:
                return True
            paints = False
            # What the operation can paint; None for the whole clip region.
            painted: Rectangle | None = None
            # A clip set by `W` applies after the painting operator that ends its path, so
            # a stroke reaching past that path is bounded only by the clip before it.
            paint_bound = state.paint_bound
            if operator == b"q":
                stack.append(state)
            elif operator == b"Q":
                if not stack:
                    return True
                state = stack.pop()
            elif operator == b"cm":
                state = replace(state, ctm=_multiply(_matrix(operands), state.ctm))
            elif operator == b"gs":
                if (
                    len(operands) != 1
                    or not isinstance(states, DictionaryObject)
                    or operands[0] not in states
                    or _hides_text(states[operands[0]])
                ):
                    return True
                state = _with_line_state(state, states[operands[0]])
            elif operator in _STATE_FIELDS:
                state = _with_number(state, _STATE_FIELDS[operator], operands)
            elif operator == b"re":
                x, y, width, height = _numbers(operands, 4)
                corners = _corners(x, y, x + width, y + height)
                points.extend(corners)
                in_path = joined = outlined = True
                rectangle = _device_rectangle(corners, state.ctm)
                if rectangle is None:
                    complex_path = True
                else:
                    rectangles.append(rectangle)
            elif operator == b"h":
                in_path = complex_path = joined = True
            elif operator in _PATH_OPERATORS:
                values = _numbers(operands, _PATH_OPERAND_COUNTS[operator])
                points.extend(zip(values[::2], values[1::2], strict=True))
                in_path = complex_path = True
                outlined = outlined or operator != b"m"
                segments = 0 if operator == b"m" else segments + 1
                joined = joined or segments > 1
            elif operator in {b"W", b"W*"}:
                in_path = pending_clip = True
            elif operator in _PAINT_OPERATORS:
                joined = joined or operator in _CLOSING_PAINT_OPERATORS
                paints = operator != b"n"
                painted = _path_area(operator, points, joined, state)
                if paints and painted is None:
                    paints = False
                if pending_clip:
                    # Only a path of exactly one rectangle has an exact region here.
                    exact = len(rectangles) == 1 and not complex_path
                    region = rectangles[0] if exact else _UNMODELLED_CLIP
                    # Renderers differ on a clip path with only `m` or none: it can clip
                    # everything away or nothing, so it does not bound later paint.
                    state = replace(
                        state,
                        clip=_intersect(state.clip, region if outlined else _UNMODELLED_CLIP),
                        paint_bound=(
                            _intersect(state.paint_bound, _bounds(state.ctm, points))
                            if outlined
                            else state.paint_bound
                        ),
                    )
                points, rectangles = [], []
                in_path = complex_path = pending_clip = joined = outlined = False
                segments = 0
            elif operator == b"sh":
                paints = True
            elif operator == b"Do":
                paints, painted = True, _xobject_area(operands, state, xobjects)
            elif operator == b"INLINE IMAGE":
                paints, painted = True, _bounds(state.ctm, _UNIT_SQUARE)
            elif operator == b"Tf":
                if len(operands) != 2 or _writes_vertically(font_resources, operands[0]):
                    return True
                (size,) = _numbers(operands[1:], 1)
                state = replace(
                    state,
                    font=fonts.get(operands[0]),
                    missing_width=_missing_width(font_resources, operands[0]),
                    font_size=size,
                )
            elif operator == b"BT":
                text_matrix = line_matrix = _IDENTITY
            elif operator == b"Tm":
                text_matrix = line_matrix = _matrix(operands)
            elif operator in {b"Td", b"TD"}:
                x, y = _numbers(operands, 2)
                if operator == b"TD":
                    state = replace(state, leading=-y)
                text_matrix = line_matrix = _multiply(_translate(x, y), line_matrix)
            elif operator == b"T*":
                text_matrix = line_matrix = _multiply(_translate(0, -state.leading), line_matrix)
            if paints and shown.covered(_intersect(_intersect(paint_bound, crop), painted or crop)):
                return True
            if operator not in _SHOW_OPERATORS:
                continue
            if operator == b'"':
                if len(operands) != 3:
                    return True
                word, character = _numbers(operands[:2], 2)
                state = replace(state, word_spacing=word, character_spacing=character)
            if operator in _NEXT_LINE_SHOW_OPERATORS:
                text_matrix = line_matrix = _multiply(_translate(0, -state.leading), line_matrix)
            if (
                not operands
                or not (crop[0] < crop[2] and crop[1] < crop[3])
                or state.font_size <= 0
                or state.horizontal_scale <= 0
                or state.rendering_mode != _FILL_RENDERING_MODE
            ):
                return True
            if state.clip is not None and not _covers(state.clip, crop, tolerance):
                return True
            argument = operands[-1]
            if operator == b"TJ" and not isinstance(argument, ArrayObject):
                return True
            parts = list(argument) if operator == b"TJ" else [argument]
            if operator != b"TJ" and not isinstance(argument, bytes):
                return True
            text_matrix, ink, body, em = _show(state, text_matrix, parts)
            if ink is None or body is None:
                continue
            if not _inside(ink, _intersect(state.clip, crop)) or shown.concealed(body, em):
                return True
            shown.add(body, em)
    except _UncertainVisibility:
        return True
    return False


def _runs_outside_crop(operations: list[tuple[list[Any], bytes]], page: PageObject) -> bool:
    """Use the pinned layout engine's per-show transforms, which include glyph
    advance, TJ adjustments, character and word spacing and text rise, so text
    pushed off the page inside one text object is not extracted as visible.
    Each run spans its origin, its displaced end and the ink band of its font
    height, and that extent must lie inside the crop box.
    Plain extraction combines multiple text operations before calling its visitor.
    """
    left, bottom, right, top = _visible_area(page)
    fonts = page._layout_mode_fonts()
    state = TextStateManager()
    remaining = iter(operations)
    for operands, operator in remaining:
        if operator in (b"BT", b"q"):
            _, runs = recurse_to_target_op(
                remaining,
                state,
                b"ET" if operator == b"BT" else b"Q",
                fonts,
            )
            for run in runs:
                if not run.text.strip() or run.rotated:
                    continue
                if run.font_height <= 0 or run.Tz <= 0:
                    return True
                # Glyphs extend down the page when the text space is flipped.
                direction = -1.0 if run.flip_vertical else 1.0
                ys = [run.ty + direction * band * run.font_height for band in _INK_BAND]
                xs = [run.tx, run.displaced_tx]
                if not (
                    left <= min(xs)
                    and run.tx < right
                    and max(xs) <= right
                    and bottom <= min(ys)
                    and max(ys) <= top
                ):
                    return True
        elif operator == b"cm":
            # Chromium sets its page transform outside any q/Q pair.
            state.add_cm(*operands)
        elif operator == b"Tf":
            set_font_operation(state, fonts, operands)
        else:
            state.set_state_param(operator, operands)
    return False


def _annotations_paint(page: PageObject) -> bool:
    """Annotations are drawn over the page content. A link without an appearance
    stream paints nothing; viewers draw an appearance for other kinds."""
    annotations = _resolve(page.get("/Annots"))
    if annotations is None:
        return False
    if not isinstance(annotations, ArrayObject):
        return True
    for value in annotations:
        annotation = _resolve(value)
        if (
            not isinstance(annotation, DictionaryObject)
            or "/AP" in annotation
            or not _named(annotation.get("/Subtype"), _LINK)
        ):
            return True
    return False


def _unsupported_visibility(page: PageObject) -> bool:
    if _annotations_paint(page):
        return True
    content = page.get_contents()
    if content is None:
        return False
    operations = ContentStream(content, page.pdf, "bytes").operations
    if any(
        operator == b"BDC" and operands and operands[0] == "/OC"
        for operands, operator in operations
    ):
        return True
    return _hidden_text(operations, page) or _runs_outside_crop(operations, page)


def extract_pdf_text(data: bytes, *, max_pages: int, max_text_characters: int) -> list[Page]:
    diagnostics: list[str] = []
    token = _DURING_VALIDATION.set(diagnostics)
    output: list[Page] = []
    try:
        with apply_configuration(_CONFIGURATION), strict_pdf_reader(data) as reader:
            count = _page_count(reader, MAX_SOURCE_PAGES)
            _inspect_objects(reader)
            if diagnostics or count == 0:
                raise PdfValidationError("PDF_CORRUPT")
            remaining = max_text_characters
            probe = _TextProbe(10_000_000)
            for number, page in enumerate(reader.pages, 1):
                if number > max_pages or remaining == 0:
                    reason = "PAGE_LIMIT" if number > max_pages else "TEXT_LIMIT"
                    output.append(Page(page=number, state="omitted", text="", reason=reason))
                    continue
                diagnostics.clear()
                content = _resolve(page.get("/Contents"))
                resources = _resolve(page.get("/Resources", DictionaryObject()))
                if not isinstance(resources, DictionaryObject):
                    raise PdfValidationError("PDF_CORRUPT")
                forms_before = probe.remaining_forms
                if content is not None and not isinstance(content, NullObject):
                    probe.visit(content, resources, reader)
                # pypdf layout does not visit form XObjects. Do not silently
                # omit their text while marking a page complete.
                if probe.remaining_forms != forms_before:
                    output.append(
                        Page(
                            page=number, state="omitted", text="", reason="FORM_LAYOUT_UNSUPPORTED"
                        )
                    )
                    continue
                if _unsupported_visibility(page):
                    output.append(
                        Page(
                            page=number,
                            state="omitted",
                            text="",
                            reason="TEXT_VISIBILITY_UNCERTAIN",
                        )
                    )
                    continue
                value = page.extract_text(
                    extraction_mode="layout",
                    layout_mode_space_vertically=False,
                    layout_mode_strip_rotated=True,
                )
                text = _canonical_text(value)
                if diagnostics or "\ufffd" in text:
                    output.append(
                        Page(page=number, state="omitted", text="", reason="TEXT_LAYOUT_UNCERTAIN")
                    )
                elif len(text) > remaining:
                    remaining = 0
                    output.append(Page(page=number, state="omitted", text="", reason="TEXT_LIMIT"))
                elif not any(unicodedata.category(char)[0] in "LMNPS" for char in text):
                    output.append(
                        Page(page=number, state="textless", text="", reason="NO_TEXT_LAYER")
                    )
                else:
                    remaining -= len(text)
                    output.append(Page(page=number, state="extracted", text=text, reason=None))
    except PdfValidationError:
        raise
    except (LimitReachedError, MemoryError, RecursionError):
        raise PdfValidationError("PDF_COMPLEXITY_LIMIT") from None
    except Exception:
        raise PdfValidationError("PDF_CORRUPT") from None
    finally:
        _DURING_VALIDATION.reset(token)
    return output
