"""CV timeline (tl-v1) read: the service, its contract and what it never touches."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast, get_args
from uuid import uuid4

import pytest
from cv_api.app import create_app
from cv_api.integrity import ERRORS, IntegritySignals
from cv_api.timeline import CvTimeline, current_month
from cv_foundation.settings import Component, Profile, Resources, load_settings
from cv_foundation.timeline_contracts import (
    QUOTE_MAX_CHARACTERS,
    TimelineNote,
    TimelineNoteCode,
    TimelineReport,
    TimelineSpan,
    TimelineSpanKind,
)
from cv_worker import timeline
from cv_worker.pdf_normalization import MAX_ASSERTION_LINE, Extraction, normalize_pdf_pages
from cv_worker.pdf_text import Page

ROOT = Path(__file__).resolve().parents[2]
PATH = "/staff/v1/applications/{application_id}/timeline"
RESOURCES = cast(Resources, SimpleNamespace(max_pdf_pages=100, max_text_characters=500000))

CV = (
    "Kinh nghiệm\n"
    "03/2018 – 10/2022: Nhân viên kho, Công ty A\n"
    "06/2023 – nay: Trưởng ca kho lạnh, Công ty B\n"
    "Học vấn\n"
    "2014 – 2018: Cao đẳng Giao thông Vận tải\n"
)


def extracted(*texts: str) -> Extraction:
    pages = [
        Page(page=n, state="extracted", text=text, reason=None)
        for n, text in enumerate(texts, start=1)
    ]
    return normalize_pdf_pages(pages, content_digest="0" * 64)


class FakeTx:
    def __init__(self, source: dict[str, Any]) -> None:
        self.source = source
        self.statements: list[str] = []

    def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
        self.statements.append(statement)
        assert "integrity_source_v1" in statement, statement
        return SimpleNamespace(fetchone=lambda: (self.source,))


class FakeSignals(IntegritySignals):
    def __init__(self, tx: FakeTx) -> None:
        super().__init__(cast(Any, None), RESOURCES)
        self.tx = tx

    @contextmanager
    def transaction(
        self, proof: str, errors: Mapping[str, tuple[int, str]] = ERRORS
    ) -> Iterator[Any]:
        assert proof == "proof"
        yield self.tx


def source(extraction: Extraction | None) -> dict[str, Any]:
    application = str(uuid4())
    if extraction is None:
        return {
            "application_id": application,
            "document_id": None,
            "version_number": None,
            "result_digest": None,
            "extraction": None,
        }
    return {
        "application_id": application,
        "document_id": str(uuid4()),
        "version_number": 2,
        "result_digest": "a" * 64,
        "extraction": extraction.model_dump(mode="json"),
    }


def at(year: int, month: int, day: int, hour: int) -> datetime:
    return datetime(year, month, day, hour, tzinfo=UTC)


def read(extraction: Extraction | None, now: datetime) -> tuple[TimelineReport, FakeTx]:
    tx = FakeTx(source(extraction))
    service = CvTimeline(FakeSignals(tx), now=lambda: now)
    return service.report("proof", uuid4()), tx


def test_a_ready_cv_lays_out_its_dated_lines() -> None:
    report, tx = read(extracted(CV), at(2026, 12, 6, 3))
    assert report.state == "ready"
    assert report.version == "tl-v1"
    assert report.version_number == 2
    assert report.document_id is not None
    assert [(s.kind, s.start.year, s.open_ended) for s in report.spans] == [
        ("education", 2014, False),
        ("work", 2018, False),
        ("work", 2023, True),
    ]
    current = report.spans[-1]
    assert (current.end.year, current.end.month) == (2026, 12)
    assert current.quote.startswith("06/2023 – nay")
    assert current.page == 1
    # 03/2018–10/2022 is 56 months, 06/2023–12/2026 is 43.
    assert report.work_months == 56 + 43
    assert [note.code for note in report.notes] == ["GAP"]
    assert len(tx.statements) == 1


def test_an_open_end_runs_to_the_month_in_vietnam() -> None:
    # 17:30 UTC on 31 December is already January in Vietnam.
    report, _ = read(extracted(CV), at(2026, 12, 31, 17))
    assert (report.as_of.year, report.as_of.month) == (2027, 1)
    assert (report.spans[-1].end.year, report.spans[-1].end.month) == (2027, 1)
    assert current_month(lambda: at(2026, 12, 31, 16)) == timeline.Month(year=2026, month=12)


def test_without_an_extraction_the_timeline_is_unavailable() -> None:
    report, _ = read(None, at(2026, 12, 6, 3))
    assert report.state == "unavailable"
    assert report.document_id is None
    assert report.version_number is None
    assert report.spans == []
    assert report.notes == []
    assert report.work_months == 0
    assert report.omitted == 0


def test_an_unreadable_stored_result_is_unavailable_not_an_error() -> None:
    tx = FakeTx({**source(extracted(CV)), "extraction": {"not": "an extraction"}})
    report = CvTimeline(FakeSignals(tx), now=lambda: at(2026, 12, 6, 3)).report("proof", uuid4())
    assert report.state == "unavailable"


def test_the_longest_assertion_line_fits_the_contract() -> None:
    assert QUOTE_MAX_CHARACTERS == MAX_ASSERTION_LINE


def test_foundation_and_worker_agree() -> None:
    assert get_args(TimelineSpanKind) == get_args(timeline.Span.model_fields["kind"].annotation)
    assert get_args(TimelineNoteCode) == get_args(timeline.Note.model_fields["code"].annotation)
    assert set(TimelineSpan.model_fields) == set(timeline.Span.model_fields)
    assert set(TimelineNote.model_fields) == set(timeline.Note.model_fields)
    assert get_args(TimelineReport.model_fields["version"].annotation) == (timeline.VERSION,)
    assert set(timeline.Timeline.model_fields) <= set(TimelineReport.model_fields)


def test_the_api_serves_one_read_of_an_applications_timeline() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    paths = create_app(settings).openapi()["paths"]
    assert set(paths[PATH]) == {"get"}
    operation = paths[PATH]["get"]
    assert operation["operationId"] == "getCvTimeline"
    assert operation["tags"] == ["staff"]
    assert {"401", "403", "404", "503"} <= set(operation["responses"])


def test_the_generated_staff_contract_carries_the_timeline() -> None:
    schema = json.loads((ROOT / "contracts/generated/staff.openapi.json").read_bytes())
    assert schema["paths"][PATH]["get"]["operationId"] == "getCvTimeline"
    for name in ("TimelineReport", "TimelineSpan", "TimelineNote", "TimelineMonth"):
        assert name in schema["components"]["schemas"]


@pytest.mark.parametrize(
    "path",
    [
        "apps/api/src/cv_api/ai_assessments.py",
        "apps/api/src/cv_api/assessments.py",
        "apps/api/src/cv_api/reports.py",
        "apps/api/src/cv_api/screening.py",
        "packages/foundation/src/cv_foundation/scoring.py",
        "packages/foundation/src/cv_foundation/report_contracts.py",
    ],
)
def test_no_score_ai_or_report_module_reads_the_timeline(path: str) -> None:
    text = (ROOT / path).read_text(encoding="utf-8")
    assert "timeline" not in text.lower()


def test_note_texts_stay_neutral() -> None:
    banned = ("nhảy việc", "gian lận", "điểm đỏ", "cảnh báo", "đáng ngờ", "bất thường")
    text = (ROOT / "apps/worker/src/cv_worker/timeline.py").read_text(encoding="utf-8").lower()
    assert not [word for word in banned if word in text]
