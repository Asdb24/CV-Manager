"""Blind scoring: the CV as the AI reads it, for staff who score without the candidate's name.

The pages are the stored extraction of one of the application's CVs (the newest staff can open
unless another upload is requested) with every contact and private span, the headline name and
the values of labelled personal lines (age, gender, photo...) replaced by `marker`. That is
the text the AI proposal reads, built by the same code. It is derived on read and never stored.
Anything without a label (a school, a town, a club) stays, so the view hides who the candidate
is only as far as the parser can tell.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictInt, StrictStr

from cv_foundation.settings import ClosedModel


class BlindPage(ClosedModel):
    page: Annotated[StrictInt, Field(ge=1)]
    text: StrictStr


class BlindPagesReport(ClosedModel):
    """`unavailable` while the requested CV (or the current one when none is named) has no
    readable extraction under the current parser: then `document_id` is null and `pages` is
    empty."""

    application_id: UUID
    state: Literal["ready", "unavailable"]
    document_id: UUID | None
    version_number: StrictInt | None
    marker: StrictStr
    pages: list[BlindPage]
