"""CV integrity signals (ig-v1): neutral review hints derived on read from a stored extraction.

A signal asks staff to look at the CV again. It never scores, blocks or reorders anything, is
never stored, never reaches the AI, a report or the CSV, and carries no judgement of the
candidate. The board only shows how many signals the current CV has and of which kinds; the
excerpts (with email and phone numbers hidden) are only in the review screen's detail read.

These mirror `cv_worker.integrity` (foundation never imports the worker); a contract test keeps
the codes and fields equal.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StrictInt, StrictStr

from cv_foundation.settings import ClosedModel

IntegrityVersion = Literal["ig-v1"]
IntegrityCode = Literal["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE", "KEYWORD_STUFFING"]
EXCERPT_MAX_CHARACTERS = 160


def _sorted_codes(value: list[IntegrityCode]) -> list[IntegrityCode]:
    if value != sorted(set(value)):
        raise ValueError("INTEGRITY_CODES_NOT_SORTED")
    return value


class IntegritySignal(ClosedModel):
    code: IntegrityCode
    page: Annotated[StrictInt, Field(ge=1)] | None
    # Null for a hidden-text page and for a line touching contact, private or unchecked text.
    excerpt: Annotated[StrictStr, Field(max_length=EXCERPT_MAX_CHARACTERS)] | None
    detail: StrictStr


class IntegritySummary(ClosedModel):
    """What the board shows for one application's current CV: a count and the kinds."""

    version: IntegrityVersion
    document_id: UUID
    count: StrictInt = Field(ge=1)
    codes: Annotated[list[IntegrityCode], AfterValidator(_sorted_codes)] = Field(min_length=1)


class IntegrityReport(ClosedModel):
    """The signals of an application's current CV. `unavailable` while the CV has no stored
    extraction under the current parser: then `document_id` is null and there are no items."""

    application_id: UUID
    state: Literal["ready", "unavailable"]
    document_id: UUID | None
    version_number: StrictInt | None
    version: IntegrityVersion
    items: list[IntegritySignal]
