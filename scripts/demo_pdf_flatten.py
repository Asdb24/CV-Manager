"""Flatten Chromium's page.pdf() output so the CV parser reads it, then check the text.

    uv run python -m scripts.demo_pdf_flatten .local/demo/pdfs

`scripts/demo_pdfs.mjs` calls this after rendering. Chromium wraps every page in a scaled
coordinate system, a full-page clip (`re W* n`), an opaque graphics state (`gs` with
ca=1) and a white background rectangle. The parser treats a clip or a `gs` as text that
may be hidden and marks the page TEXT_VISIBILITY_UNCERTAIN, and pypdf's layout engine
places the scaled runs outside the page. This rewrite folds the transform into each text
matrix and drops those no-op operators; the glyphs, fonts and positions on paper stay
the same. Anything it does not recognize stops it, rather than guessing.

Afterwards every PDF must pass the upload validator and the extractor must read each
page with the same non-empty lines as the fixture page. Synthetic data only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import unicodedata
from io import BytesIO
from pathlib import Path

from cv_api.pdf_validation import validate_pdf
from cv_worker.pdf_text import extract_pdf_text
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ContentStream,
    DictionaryObject,
    FloatObject,
    NameObject,
    NumberObject,
)

from scripts.demo_paths import guard, repository_root

Matrix = tuple[float, float, float, float, float, float]
IDENTITY: Matrix = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
# Operators kept as they are inside BT..ET or outside it.
TEXT = {b"Tf", b"Tj", b"TJ", b"Td", b"TD", b"Tc", b"Tw", b"TL", b"Ts", b"Tz", b"T*", b"'", b'"'}
COLOUR = {b"rg", b"RG", b"g", b"G", b"k", b"K", b"cs", b"CS", b"sc", b"SC", b"scn", b"SCN"}
MAX_PAGES = 100
MAX_TEXT = 500_000


class FlattenError(ValueError):
    pass


def multiply(first: Matrix, second: Matrix) -> Matrix:
    """first x second, in PDF row-vector order."""
    a, b, c, d, e, f = first
    a2, b2, c2, d2, e2, f2 = second
    return (
        a * a2 + b * c2,
        a * b2 + b * d2,
        c * a2 + d * c2,
        c * b2 + d * d2,
        e * a2 + f * c2 + e2,
        e * b2 + f * d2 + f2,
    )


def _matrix(operands: list[object]) -> Matrix:
    if len(operands) != 6:
        raise FlattenError("DEMO_PDF_MATRIX_INVALID")
    values = tuple(float(value) for value in operands)  # type: ignore[arg-type]
    return (values[0], values[1], values[2], values[3], values[4], values[5])


def _opaque(state: object) -> bool:
    """An ExtGState that only says 'opaque, normal blending' changes nothing."""
    if not isinstance(state, dict):
        return False
    allowed = {"/Type", "/ca", "/CA", "/BM"}
    return (
        set(state) <= allowed
        and float(state.get("/ca", 1)) == 1
        and float(state.get("/CA", 1)) == 1
        and state.get("/BM", "/Normal") in ("/Normal", "/Compatible")
    )


def flatten_operations(
    operations: list[tuple[list[object], bytes]], states: dict[str, object]
) -> list[tuple[list[object], bytes]]:
    output: list[tuple[list[object], bytes]] = []
    stack: list[Matrix] = []
    ctm = IDENTITY
    in_text = False
    index = 0
    while index < len(operations):
        operands, operator = operations[index]
        index += 1
        if operator == b"q":
            stack.append(ctm)
        elif operator == b"Q":
            if not stack:
                raise FlattenError("DEMO_PDF_STACK_INVALID")
            ctm = stack.pop()
        elif operator == b"cm":
            ctm = multiply(_matrix(operands), ctm)
        elif operator == b"re":
            following = [op for _, op in operations[index : index + 2]]
            if following[:2] in ([b"W", b"n"], [b"W*", b"n"]):
                index += 2  # the page clip
            elif following[:1] == [b"f"]:
                index += 1  # the white page background
            else:
                raise FlattenError("DEMO_PDF_PATH_UNSUPPORTED")
        elif operator == b"gs":
            if not operands or not _opaque(states.get(str(operands[0]))):
                raise FlattenError("DEMO_PDF_STATE_UNSUPPORTED")
        elif operator == b"BT":
            in_text = True
            output.append((operands, operator))
        elif operator == b"ET":
            in_text = False
            output.append((operands, operator))
        elif operator == b"Tm":
            if not in_text:
                raise FlattenError("DEMO_PDF_TEXT_INVALID")
            folded = multiply(_matrix(operands), ctm)
            if folded[1] != 0 or folded[2] != 0 or folded[0] <= 0 or folded[3] <= 0:
                raise FlattenError("DEMO_PDF_TEXT_ROTATED")
            output.append(([FloatObject(round(value, 4)) for value in folded], b"Tm"))
        elif operator in TEXT:
            if not in_text:
                raise FlattenError("DEMO_PDF_TEXT_INVALID")
            output.append((operands, operator))
        elif operator in COLOUR:
            output.append((operands, operator))
        else:
            raise FlattenError("DEMO_PDF_OPERATOR_UNSUPPORTED: " + operator.decode("latin1"))
    return output


def flatten(data: bytes) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(data)))
    for page in writer.pages:
        resources = page["/Resources"].get_object()
        if not isinstance(resources, DictionaryObject):
            raise FlattenError("DEMO_PDF_RESOURCES_INVALID")
        raw_states = resources.get("/ExtGState")
        states: dict[str, object] = {}
        if raw_states is not None:
            for name, value in raw_states.get_object().items():
                resolved = value.get_object()
                states[str(name)] = {str(k): v for k, v in resolved.items()}
        content = ContentStream(page.get_contents(), writer, "bytes")
        content.operations = flatten_operations(content.operations, states)
        page.replace_contents(content)
        if "/ExtGState" in resources:
            del resources[NameObject("/ExtGState")]
        page[NameObject("/Rotate")] = NumberObject(0)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _lines(text: str) -> list[str]:
    return [unicodedata.normalize("NFC", line.strip()) for line in text.split("\n") if line.strip()]


def check(data: bytes, expected_pages: list[list[str]]) -> int:
    """Raise unless the upload validator admits the PDF and the extractor reads the
    fixture lines back, page for page. Returns the page count."""
    count: int = validate_pdf(data, MAX_PAGES, MAX_TEXT)
    pages = extract_pdf_text(data, max_pages=MAX_PAGES, max_text_characters=MAX_TEXT)
    if count != len(expected_pages) or len(pages) != count:
        raise FlattenError("DEMO_PDF_PAGE_COUNT")
    for page, expected in zip(pages, expected_pages, strict=True):
        if page["state"] != "extracted":
            raise FlattenError(f"DEMO_PDF_NOT_READABLE: page {page['page']} {page['reason']}")
        if _lines(page["text"]) != _lines("\n".join(expected)):
            raise FlattenError(f"DEMO_PDF_TEXT_MISMATCH: page {page['page']}")
    return count


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="the folder with manifest.json")
    arguments = parser.parse_args()
    folder = guard(repository_root() / arguments.folder)
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for item in manifest["items"]:
        path = guard(folder / item["file"])
        data = flatten(path.read_bytes())
        check(data, item["expected_pages"])
        path.write_bytes(data)
        item.pop("expected_pages")
        item["sha256"] = hashlib.sha256(data).hexdigest()
        item["checked"] = "validator+extractor"
        print(f"DEMO_PDF_CHECKED {item['file']}", flush=True)
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
