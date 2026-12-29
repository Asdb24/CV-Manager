"""Private parser process protocol. Only complete verified input crosses stdin."""

import json
import os
import subprocess
import sys
import unicodedata
from collections.abc import Sequence
from hashlib import sha256
from importlib.metadata import version
from pathlib import Path

from cv_api import pdf_validation
from pydantic import ValidationError

from cv_worker import contact_values, pdf_normalization, pdf_ontology, pdf_text, person_names
from cv_worker.pdf_normalization import Extraction, text_digest

PARSER_VERSION = "pypdf-7.0.1"
LAYOUT_VERSION = "pypdf-layout-nfc-v1"
MAX_RESULT_BYTES = 64 * 1024 * 1024


class ExtractionError(RuntimeError):
    """A process or parser failure with a safe external code."""


def _canonical(value: object) -> bytes:
    return json.dumps(
        value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")


def parser_definition(max_pages: int, max_characters: int) -> dict[str, object]:
    installed = version("pypdf")
    if PARSER_VERSION != f"pypdf-{installed}":
        raise ExtractionError("EXTRACTION_WORKER_FAILURE")
    modules = (
        pdf_validation,
        pdf_text,
        pdf_normalization,
        pdf_ontology,
        contact_values,
        person_names,
    )
    return {
        "parser": PARSER_VERSION,
        "layout": LAYOUT_VERSION,
        "normalization": pdf_normalization.NORMALIZATION_VERSION,
        "ontology": pdf_ontology.ONTOLOGY_VERSION,
        "unicode": unicodedata.unidata_version,
        "python": list(sys.version_info[:3]),
        "reference_date": None,
        "max_pages": max_pages,
        "max_text_characters": max_characters,
        "source": {
            "cv_worker.pdf_extract": sha256(Path(__file__).read_bytes()).hexdigest(),
            **{
                module.__name__: sha256(Path(module.__file__ or "").read_bytes()).hexdigest()
                for module in modules
            },
        },
    }


def definition_digest(definition: dict[str, object]) -> str:
    return sha256(_canonical(definition)).hexdigest()


def canonical_result(extraction: Extraction) -> bytes:
    return _canonical(extraction.model_dump(mode="json"))


def _run_child() -> int:
    pages, characters = (int(value) for value in sys.argv[1:3])
    if not 1 <= pages <= pdf_text.MAX_SOURCE_PAGES or not 1 <= characters <= 10_000_000:
        return 3
    if definition_digest(parser_definition(pages, characters)) != sys.argv[3]:
        return 3
    data = sys.stdin.buffer.read(pdf_validation.MAX_PDF_INPUT_BYTES + 1)
    if len(data) > pdf_validation.MAX_PDF_INPUT_BYTES:
        return 3
    try:
        extracted = pdf_text.extract_pdf_text(data, max_pages=pages, max_text_characters=characters)
        result = pdf_normalization.normalize_pdf_pages(
            extracted,
            content_digest=sha256(data).hexdigest(),
        )
        output = canonical_result(result)
        if len(output) > MAX_RESULT_BYTES:
            return 3
        sys.stdout.buffer.write(output)
    except pdf_validation.PdfValidationError:
        return 2
    return 0


def run_child(
    module: str,
    arguments: Sequence[str],
    data: bytes,
    *,
    timeout_ms: int,
) -> bytes:
    """Run a bounded worker module over stdin/stdout with a minimal environment."""
    # The worker needs no API credentials, proxy variables, user profile or model paths.
    environment = (
        {key: os.environ[key] for key in ("SystemRoot", "WINDIR") if key in os.environ}
        if sys.platform == "win32"
        else {}
    )
    try:
        completed = subprocess.run(  # noqa: S603 - fixed module and numeric limits, no shell
            [sys.executable, "-I", "-B", "-m", module, *arguments],
            input=data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout_ms / 1000,
            check=False,
            env=environment,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        )
    except subprocess.TimeoutExpired:
        raise ExtractionError("EXTRACTION_TIMEOUT") from None
    except OSError:
        raise ExtractionError("EXTRACTION_WORKER_FAILURE") from None
    if completed.returncode == 2:
        raise ExtractionError("EXTRACTION_PDF_INVALID")
    if completed.returncode != 0 or len(completed.stdout) > MAX_RESULT_BYTES:
        raise ExtractionError("EXTRACTION_WORKER_FAILURE")
    return completed.stdout


def run_pdf_extraction(
    data: bytes,
    *,
    content_digest: str,
    max_pages: int,
    max_characters: int,
    timeout_ms: int,
    expected_definition: str | None = None,
) -> Extraction:
    if sha256(data).hexdigest() != content_digest:
        raise ExtractionError("EXTRACTION_SOURCE_UNAVAILABLE")
    definition = expected_definition or definition_digest(
        parser_definition(max_pages, max_characters)
    )
    stdout = run_child(
        "cv_worker.pdf_extract",
        (str(max_pages), str(max_characters), definition),
        data,
        timeout_ms=timeout_ms,
    )
    try:
        extraction = Extraction.model_validate_json(stdout)
    except ValidationError:
        raise ExtractionError("EXTRACTION_WORKER_FAILURE") from None
    pages = extraction.pages
    if any(page["page"] != index for index, page in enumerate(pages, 1)):
        raise ExtractionError("EXTRACTION_WORKER_FAILURE")
    for assertion in extraction.assertions:
        span = assertion.locator
        if span.content_digest != content_digest or not 1 <= span.page <= len(pages):
            raise ExtractionError("EXTRACTION_WORKER_FAILURE")
        source = pages[span.page - 1]["text"]
        if (
            not 0 <= span.start < span.end <= len(source)
            or source[span.start : span.end] != assertion.quote
            or text_digest(assertion.quote) != span.quote_digest
        ):
            raise ExtractionError("EXTRACTION_WORKER_FAILURE")
    return extraction


if __name__ == "__main__":
    sys.exit(_run_child())
