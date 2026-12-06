"""CV timeline (tl-v1), derived on read from the stored extraction of the current CV.

It reads the same source as the integrity signals (`cv.integrity_source_v1`): the application's
current CV with a ready extraction under this API's parser, under the same authority and
consent rules. Nothing is stored or cached, and the quotes leave only with the response.

An open end ("– nay") runs to the current month in Vietnam time (UTC+7, no daylight saving),
so a current job keeps growing without any write.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from datetime import UTC, datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from cv_foundation.timeline_contracts import (
    TimelineMonth,
    TimelineNote,
    TimelineReport,
    TimelineSpan,
)
from cv_worker import timeline
from cv_worker.pdf_normalization import Extraction
from pydantic import ValidationError

from cv_api.integrity import IntegritySignals

VIETNAM = timezone(timedelta(hours=7))


def current_month(now: Callable[[], datetime] = lambda: datetime.now(UTC)) -> timeline.Month:
    local = now().astimezone(VIETNAM)
    return timeline.Month(year=local.year, month=local.month)


def month(value: timeline.Month) -> TimelineMonth:
    return TimelineMonth(year=value.year, month=value.month)


def build(source: Mapping[str, Any], today: timeline.Month) -> timeline.Timeline | None:
    """The timeline of a source row, or None when it has no usable extraction."""
    if source.get("extraction") is None or source.get("result_digest") is None:
        return None
    try:
        extraction = Extraction.model_validate(source["extraction"])
    except ValidationError:
        return None
    return timeline.build(extraction.assertions, today=today)


class CvTimeline:
    def __init__(
        self,
        signals: IntegritySignals,
        *,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.signals = signals
        self.now = now

    def report(self, proof: str, application: UUID) -> TimelineReport:
        """The timeline of the application's current CV, with the CV's own lines."""
        today = current_month(self.now)
        with self.signals.transaction(proof) as tx:
            source = self.signals.value(
                tx,
                "SELECT cv.integrity_source_v1(%s,%s::cv.digest)",
                (application, self.signals.definition),
            )
            found = build(source, today)
            # Built inside the transaction, returned only after the final authority check.
            if found is None:
                result = TimelineReport(
                    application_id=application,
                    state="unavailable",
                    document_id=None,
                    version_number=None,
                    version=timeline.VERSION,
                    as_of=month(today),
                    spans=[],
                    work_months=0,
                    notes=[],
                    omitted=0,
                    notes_omitted=0,
                )
            else:
                result = TimelineReport(
                    application_id=application,
                    state="ready",
                    document_id=UUID(str(source["document_id"])),
                    version_number=source["version_number"],
                    version=found.version,
                    as_of=month(today),
                    spans=[
                        TimelineSpan(
                            kind=span.kind,
                            start=month(span.start),
                            end=month(span.end),
                            open_ended=span.open_ended,
                            approximate=span.approximate,
                            quote=span.quote,
                            page=span.page,
                        )
                        for span in found.spans
                    ],
                    work_months=found.work_months,
                    notes=[
                        TimelineNote(
                            code=note.code,
                            start=None if note.start is None else month(note.start),
                            end=None if note.end is None else month(note.end),
                            months=note.months,
                            text=note.text,
                        )
                        for note in found.notes
                    ],
                    omitted=found.omitted,
                    notes_omitted=found.notes_omitted,
                )
        return result
