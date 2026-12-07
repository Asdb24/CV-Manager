"""Blind scoring: the application's current CV as the AI reads it, derived on read.

It reads the same source as the integrity signals and the timeline (`cv.integrity_source_v1`),
under the same authority and consent rules, and redacts it with the code that builds the AI
proposal's input (ai_assessments.redacted_pages, then citations.as_ai1_reads). Nothing is
stored or cached.
"""

from __future__ import annotations

from uuid import UUID

from cv_foundation.blind_contracts import BlindPage, BlindPagesReport
from cv_worker.local_ai.citations import REDACTED, as_ai1_reads

from cv_api.ai_assessments import redacted_pages
from cv_api.integrity import IntegritySignals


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
                        for number, text in enumerate(as_ai1_reads(redacted[2]), start=1)
                    ],
                )
        return result
