"""The page texts of a stored extraction, and which of their lines nobody may be shown. The AI
input, the blind view, the integrity signals and the fairness check all read a CV through this."""

from __future__ import annotations

from collections.abc import Sequence

from cv_worker.local_ai.citations import Span, unclassified_lines
from cv_worker.pdf_normalization import Extraction


def page_texts(extraction: Extraction) -> list[str]:
    """Page texts by page number (index i holds page i + 1); a page without text is empty."""
    count = max((page["page"] for page in extraction.pages), default=0)
    texts = [""] * count
    for page in extraction.pages:
        if page["page"] >= 1 and page["state"] == "extracted":
            texts[page["page"] - 1] = page["text"]
    return texts


def withheld_spans(extraction: Extraction, texts: Sequence[str]) -> list[Span]:
    """The lines of `texts` (page_texts) to hide because the parser never checked them.

    Lines the parser withheld were never checked for contact or private text and hold no
    assertion. With any withheld, every line without an assertion is hidden, headings too, and
    so is the line the assertion limit cut, whose later assertions were dropped."""
    coverage = extraction.coverage
    if not (coverage.omitted_assertion_lines or coverage.assertion_limit_reached):
        return []
    return unclassified_lines(
        texts, extraction.assertions, limit_reached=coverage.assertion_limit_reached
    )
