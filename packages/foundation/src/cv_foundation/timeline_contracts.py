"""CV timeline (tl-v1): the dated lines of a CV laid out in time, derived on read.

The timeline is built from the stored extraction of the application's current CV: its work
periods, schooling and other dated lines (a project, a career break). Notes point at what may
be worth asking in an interview (a gap, two jobs at once, several short jobs in a row, a date
that could not be read). They never score, block or reorder anything, are never stored and
never reach the AI, a report or the CSV. The lines are the CV's own words; staff fact reviews
do not change them.

These mirror `cv_worker.timeline` (foundation never imports the worker); a contract test keeps
the codes and fields equal.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictBool, StrictInt, StrictStr

from cv_foundation.settings import ClosedModel

TimelineVersion = Literal["tl-v1"]
TimelineSpanKind = Literal["work", "education", "other"]
TimelineNoteCode = Literal["GAP", "OVERLAP", "SHORT_SPELLS", "UNORDERED", "UNDATED"]
# The parser keeps no assertion line longer than this (pdf_normalization.MAX_ASSERTION_LINE).
QUOTE_MAX_CHARACTERS = 2048


class TimelineMonth(ClosedModel):
    year: StrictInt
    month: Annotated[StrictInt, Field(ge=1, le=12)]


class TimelineSpan(ClosedModel):
    kind: TimelineSpanKind
    start: TimelineMonth
    # For an open end ("– nay") the month the timeline was read.
    end: TimelineMonth
    open_ended: StrictBool
    # A bound gave only the year.
    approximate: StrictBool
    quote: Annotated[StrictStr, Field(max_length=QUOTE_MAX_CHARACTERS)]
    page: Annotated[StrictInt, Field(ge=1)]


class TimelineNote(ClosedModel):
    code: TimelineNoteCode
    start: TimelineMonth | None
    end: TimelineMonth | None
    months: Annotated[StrictInt, Field(ge=1)] | None
    text: StrictStr


class TimelineReport(ClosedModel):
    """The timeline of an application's current CV. `unavailable` while the CV has no stored
    extraction under the current parser: then `document_id` is null and the lists are empty."""

    application_id: UUID
    state: Literal["ready", "unavailable"]
    document_id: UUID | None
    version_number: StrictInt | None
    version: TimelineVersion
    # The month an open end runs to (the server's calendar month, Vietnam time).
    as_of: TimelineMonth
    spans: list[TimelineSpan]
    # Months up to `as_of` covered by at least one work period, never counted twice.
    work_months: Annotated[StrictInt, Field(ge=0)]
    notes: list[TimelineNote]
    # Dated lines left out because the CV has more than the timeline lays out (the oldest).
    omitted: Annotated[StrictInt, Field(ge=0)]
    # Notes left out past the number a timeline shows (a CV stuffed with dates).
    notes_omitted: Annotated[StrictInt, Field(ge=0)]
