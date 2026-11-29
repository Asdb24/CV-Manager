"""Bounded offline PDF text-layer extraction. Page text is the offset authority."""

import unicodedata
from dataclasses import dataclass, replace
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
# Word writes its page clip from 0.00000912 and Chromium's extends about 0.12 pt past the page.
# The tolerance is at most one point and at most one user-space unit: a page's /UserUnit
# makes one unit that many points, and producers round coordinates in user-space units.
_CLIP_TOLERANCE_POINTS = 1.0
_PAINT_OPERATORS = frozenset({b"n", b"f", b"F", b"f*", b"S", b"s", b"B", b"B*", b"b", b"b*"})
_PATH_OPERATORS = frozenset({b"m", b"l", b"c", b"v", b"y", b"h"})
# The only operators PDF syntax allows between a path's first operator and its painting.
_PATH_OBJECT_OPERATORS = _PATH_OPERATORS | {b"re", b"W", b"W*"} | _PAINT_OPERATORS
_SHOW_OPERATORS = frozenset({b"Tj", b"TJ", b"'", b'"'})
_NEXT_LINE_SHOW_OPERATORS = frozenset({b"'", b'"'})
# Blend modes that composite opaque text unchanged over the backdrop.
_NEUTRAL_BLEND_MODES = frozenset({"/Normal", "/Compatible"})
_NEUTRAL_TRANSFER = frozenset({"/Identity", "/Default"})
_NO_SOFT_MASK = frozenset({"/None"})
_FILL_RENDERING_MODE = 0.0


class _UncertainVisibility(Exception):
    """The page uses a construct whose effect on text visibility is not modelled."""


@dataclass(frozen=True)
class _GraphicsState:
    ctm: Matrix = _IDENTITY
    clip: Rectangle | None = None
    font_size: float = 1.0
    horizontal_scale: float = 100.0
    leading: float = 0.0
    rise: float = 0.0
    rendering_mode: float = _FILL_RENDERING_MODE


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


def _numbers(operands: list[Any], count: int) -> list[float]:
    if len(operands) != count:
        raise _UncertainVisibility
    try:
        return [float(value) for value in operands]
    except (TypeError, ValueError):
        raise _UncertainVisibility from None


def _matrix(operands: list[Any]) -> Matrix:
    a, b, c, d, e, f = _numbers(operands, 6)
    return (a, b, c, d, e, f)


def _device_rectangle(operands: list[Any], ctm: Matrix) -> Rectangle | None:
    """Place an `re` path in default user space with the CTM current when it is built.

    Path coordinates are fixed at construction. Only an axis-aligned transform
    keeps a rectangle.
    """
    x, y, width, height = _numbers(operands, 4)
    if ctm[1] != 0 or ctm[2] != 0:
        return None
    (x0, y0), (x1, y1) = _point(ctm, x, y), _point(ctm, x + width, y + height)
    return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)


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


def _covers(clip: Rectangle, crop: Rectangle, tolerance: float) -> bool:
    """Whether a clip leaves the whole crop box paintable, up to rounding by producers.

    Text after a show operation's origin is followed only against the crop box,
    so a clip smaller than the page could hide advanced or adjusted glyphs.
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
    # Under overprint, text in colorants it does not paint leaves the backdrop unchanged.
    for key in ("/op", "/OP"):
        overprint = _resolve(state.get(key))
        if overprint is not None and not (
            isinstance(overprint, BooleanObject) and overprint.value is False
        ):
            return True
    return False


def _hidden_text(operations: list[tuple[list[Any], bytes]], page: PageObject) -> bool:
    """Interpret the graphics and text state that decides where text is painted.

    Word and Chromium wrap content in page-sized rectangular clips, flip or
    scale the coordinate system and reference neutral ExtGState resources, so
    those constructs are modelled instead of rejected. A page is uncertain when
    a text origin lies outside the crop box, when text is painted under a clip
    that is not one axis-aligned rectangle covering the crop box, with a zero or
    negative font size or horizontal scale, with a non-fill rendering mode, after
    an ExtGState that changes fill opacity, masking, blending or transfer or that
    enables overprint, or when any other operator runs while a path is open.
    Only show-operation origins are checked here; `_runs_outside_crop` follows
    glyph advance, TJ adjustments and spacing against the crop box.
    """
    crop = _visible_area(page)
    resources = _resolve(page.get("/Resources"))
    states = (
        _resolve(resources.get("/ExtGState")) if isinstance(resources, DictionaryObject) else None
    )
    state = _GraphicsState()
    stack: list[_GraphicsState] = []
    # Rectangles of the current path in default user space, fixed when built.
    path: list[Rectangle] = []
    complex_path = pending_clip = False
    text_matrix = line_matrix = _IDENTITY
    try:
        # Below one point per unit, a point would span much of a small page.
        tolerance = _CLIP_TOLERANCE_POINTS / max(1.0, _user_unit(page))
        for operands, operator in operations:
            # Renderers differ on operators inside a path object, which PDF syntax does not
            # allow: a `cm` can apply when the path is built or when it is painted, and text
            # can be shown before or after the pending clip.
            if (path or complex_path or pending_clip) and operator not in _PATH_OBJECT_OPERATORS:
                return True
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
            elif operator == b"re":
                rectangle = _device_rectangle(operands, state.ctm)
                if rectangle is None:
                    complex_path = True
                else:
                    path.append(rectangle)
            elif operator in _PATH_OPERATORS:
                complex_path = True
            elif operator in {b"W", b"W*"}:
                pending_clip = True
            elif operator in _PAINT_OPERATORS:
                if pending_clip:
                    # Only a path of exactly one rectangle has an exact region here.
                    region = path[0] if len(path) == 1 and not complex_path else _UNMODELLED_CLIP
                    state = replace(state, clip=_intersect(state.clip, region))
                path, complex_path, pending_clip = [], False, False
            elif operator == b"Tf":
                if len(operands) != 2:
                    return True
                (size,) = _numbers(operands[1:], 1)
                state = replace(state, font_size=size)
            elif operator == b"Tz":
                (scale,) = _numbers(operands, 1)
                state = replace(state, horizontal_scale=scale)
            elif operator == b"Tr":
                (mode,) = _numbers(operands, 1)
                state = replace(state, rendering_mode=mode)
            elif operator == b"BT":
                text_matrix = line_matrix = _IDENTITY
            elif operator == b"Tm":
                text_matrix = line_matrix = _matrix(operands)
            elif operator in {b"Td", b"TD"}:
                x, y = _numbers(operands, 2)
                if operator == b"TD":
                    state = replace(state, leading=-y)
                text_matrix = line_matrix = _multiply(_translate(x, y), line_matrix)
            elif operator == b"TL":
                (leading,) = _numbers(operands, 1)
                state = replace(state, leading=leading)
            elif operator == b"Ts":
                (rise,) = _numbers(operands, 1)
                state = replace(state, rise=rise)
            elif operator == b"T*":
                text_matrix = line_matrix = _multiply(_translate(0, -state.leading), line_matrix)
            if operator not in _SHOW_OPERATORS:
                continue
            if operator in _NEXT_LINE_SHOW_OPERATORS:
                text_matrix = line_matrix = _multiply(_translate(0, -state.leading), line_matrix)
            if (
                not (crop[0] < crop[2] and crop[1] < crop[3])
                or state.font_size <= 0
                or state.horizontal_scale <= 0
                or state.rendering_mode != _FILL_RENDERING_MODE
            ):
                return True
            if state.clip is not None and not _covers(state.clip, crop, tolerance):
                return True
            x, y = _point(_multiply(text_matrix, state.ctm), 0, state.rise)
            if not (crop[0] <= x <= crop[2] and crop[1] <= y <= crop[3]):
                return True
    except _UncertainVisibility:
        return True
    return False


def _runs_outside_crop(operations: list[tuple[list[Any], bytes]], page: PageObject) -> bool:
    """Use the pinned layout engine's per-show transforms, which include glyph
    advance, TJ adjustments, character and word spacing and text rise, so text
    pushed off the page inside one text object is not extracted as visible.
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
            if any(
                run.text.strip()
                and not run.rotated
                and (
                    run.font_height <= 0
                    or run.Tz <= 0
                    or not (left <= run.tx < right and bottom <= run.ty < top)
                )
                for run in runs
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


def _unsupported_visibility(page: PageObject) -> bool:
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
