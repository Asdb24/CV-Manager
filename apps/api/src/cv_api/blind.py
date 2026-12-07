"""Blind scoring: the application's current CV as the AI reads it, derived on read.

It reads the same source as the integrity signals and the timeline (`cv.integrity_source_v1`),
under the same authority and consent rules, and redacts it with the code that builds the AI
proposal's input (ai_assessments.redacted_pages, then citations.as_ai1_reads). On top of
that, the candidate's name as staff know it is hidden wherever it appears: the AI input hides
only a name the CV opens with in a form it recognizes, and staff scoring blind must not see
the name at all. Nothing is stored or cached.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from uuid import UUID

from cv_foundation.blind_contracts import BlindPage, BlindPagesReport
from cv_worker.local_ai.citations import REDACTED, as_ai1_reads

from cv_api.ai_assessments import redacted_pages
from cv_api.integrity import IntegritySignals


def without_known_name(pages: Sequence[str], name: str | None) -> list[str]:
    """The pages with every occurrence of the candidate's name (any case, any spacing between
    its words) replaced by the marker: the name as recorded and, if it ends with a note in
    brackets ("(giả định)"), without it, since a CV names the person without the note."""
    full = " ".join((name or "").split())
    bare = re.sub(r"\s*\([^()]*\)$", "", full).strip()
    out = list(pages)
    for form in dict.fromkeys(form for form in (full, bare) if form):
        pattern = re.compile(
            r"(?<!\w)" + r"\s+".join(re.escape(word) for word in form.split()) + r"(?!\w)",
            re.IGNORECASE,
        )
        out = [pattern.sub(REDACTED, page) for page in out]
    return out


class BlindPages:
    def __init__(self, signals: IntegritySignals) -> None:
        self.signals = signals

    def report(self, proof: str, application: UUID) -> BlindPagesReport:
        with self.signals.transaction(proof) as tx:
            source = self.signals.value(
                tx,
                "SELECT cv.integrity_source_v1(%s,%s::cv.digest)",
                (application, self.signals.definition),
            )
            redacted = None if source.get("result_digest") is None else redacted_pages(source)
            name: str | None = None
            if redacted is not None and not isinstance(redacted, str):
                application_row = self.signals.value(
                    tx, "SELECT cv.application_get_v1(%s)", (application,)
                )
                candidate = self.signals.value(
                    tx, "SELECT cv.candidate_get_v2(%s)", (application_row["candidate_id"],)
                )
                name = candidate.get("display_name")
            # Built inside the transaction, returned only after the final authority check.
            if redacted is None or isinstance(redacted, str):
                result = BlindPagesReport(
                    application_id=application,
                    state="unavailable",
                    document_id=None,
                    version_number=None,
                    marker=REDACTED,
                    pages=[],
                )
            else:
                result = BlindPagesReport(
                    application_id=application,
                    state="ready",
                    document_id=UUID(str(source["document_id"])),
                    version_number=source["version_number"],
                    marker=REDACTED,
                    pages=[
                        BlindPage(page=number, text=text)
                        for number, text in enumerate(
                            without_known_name(as_ai1_reads(redacted[2]), name), start=1
                        )
                    ],
                )
        return result
