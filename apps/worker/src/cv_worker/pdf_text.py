"""Bounded offline PDF text-layer extraction. Page text is the offset authority."""

import unicodedata
from typing import Literal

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
from pypdf import apply_configuration
from pypdf._page import PageObject
from pypdf._text_extraction._layout_mode._fixed_width_page import (
    recurse_to_target_op,
    set_font_operation,
)
from pypdf._text_extraction._layout_mode._text_state_manager import TextStateManager
from pypdf.errors import LimitReachedError
from pypdf.generic import ContentStream, DictionaryObject, NullObject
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


def _unsupported_visibility(page: PageObject) -> bool:
    content = page.get_contents()
    if content is None:
        return False
    bounds = page.cropbox
    operations = ContentStream(content, page.pdf, "bytes").operations
    if any(
        operator in {b"W", b"W*", b"gs"}
        or (operator == b"Tr" and operands != [0])
        or (operator == b"BDC" and operands and operands[0] == "/OC")
        for operands, operator in operations
    ):
        return True

    # Use the pinned layout engine's per-show transforms. Plain extraction
    # combines multiple text operations before calling its visitor.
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
                    or not (
                        bounds.left <= run.tx < bounds.right
                        and bounds.bottom <= run.ty < bounds.top
                    )
                )
                for run in runs
            ):
                return True
        elif operator == b"Tf":
            set_font_operation(state, fonts, operands)
        else:
            state.set_state_param(operator, operands)
    return False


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
