"""Report contracts and the CSV format, without a database."""

from __future__ import annotations

import csv
import io
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from cv_foundation.report_contracts import (
    CSV_COLUMNS,
    ReportRow,
    ReportRowsQuery,
    ReportSummary,
    csv_cell,
    render_csv,
)
from pydantic import ValidationError

AS_OF = datetime(2026, 12, 1, 9, 30, tzinfo=UTC)


def summary(**changes: Any) -> dict[str, Any]:
    value: dict[str, Any] = {
        "as_of": AS_OF.isoformat(),
        "filter": {
            "company_id": str(uuid4()),
            "company_name": "Công ty Mẫu An Bình (hư cấu)",
            "position_id": None,
            "position_title": None,
        },
        "applications": 3,
        "locked_by_consent": 0,
        "stages": {
            "received": 2,
            "evaluating": 1,
            "interview": 0,
            "hired": 0,
            "not_continuing": 0,
        },
        "assessments": {"scored": 1, "total_unknown": 1, "not_assessed": 1, "ai_assisted": 1},
        "recommendations": {"tot": 1, "xem_xet": 0, "loai": 0, "pending": 1},
        "mandatory": {"passed": 1, "failed": 0, "unknown": 1, "not_required": 0},
        "ai_jobs": {"none": 2, "queued": 0, "running": 0, "completed": 1, "failed": 0},
        "rubric_versions": [1, 2],
    }
    value.update(changes)
    return value


def row(name: str, total: str | None, *, assessed: bool = True) -> dict[str, Any]:
    return {
        "application_id": str(uuid4()),
        "application_revision": 1,
        "candidate_id": str(uuid4()),
        "candidate_name": name,
        "company_id": str(uuid4()),
        "company_name": "Công ty Mẫu An Bình (hư cấu)",
        "position_id": str(uuid4()),
        "position_title": "Kế toán tổng hợp",
        "stage": "received",
        "stage_label": "Đã nhận",
        "rubric_version": 2,
        "score_group": "scored" if total is not None else "insufficient",
        "assessment": {
            "revision": 1,
            "total": total,
            "exact_total": None if total is None else total.rstrip("0").rstrip("."),
            "recommendation": "tot" if total is not None else "pending",
            "mandatory": "pass" if total is not None else "unknown",
            "rubric_version": 2,
            "assessed_at": AS_OF.isoformat(),
            "ai_assisted": total is not None,
        }
        if assessed
        else None,
        "ai_job_state": "completed" if assessed else None,
    }


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("=1+1", "'=1+1"),
        ("+84 900 000 001", "'+84 900 000 001"),
        ("-2", "'-2"),
        ("@SUM(A1)", "'@SUM(A1)"),
        ("\tTab", "'\tTab"),
        ("\rCR", "'\rCR"),
        ("Nguyễn Văn An", "Nguyễn Văn An"),
        ("a=b", "a=b"),
        (None, ""),
        (4, "4"),
    ],
)
def test_csv_cell_neutralises_formula_prefixes(value: object, expected: str) -> None:
    assert csv_cell(value) == expected


def test_summary_denominators_must_add_up() -> None:
    parsed = ReportSummary.model_validate(summary(locked_by_consent=4))
    assert parsed.applications == 3 and parsed.locked_by_consent == 4
    broken_stages = summary(
        stages={"received": 1, "evaluating": 1, "interview": 0, "hired": 0, "not_continuing": 0}
    )
    with pytest.raises(ValidationError, match="REPORT_COUNTS_INCONSISTENT"):
        ReportSummary.model_validate(broken_stages)
    broken_recommendations = summary(
        recommendations={"tot": 2, "xem_xet": 0, "loai": 0, "pending": 1}
    )
    with pytest.raises(ValidationError, match="REPORT_COUNTS_INCONSISTENT"):
        ReportSummary.model_validate(broken_recommendations)
    with pytest.raises(ValidationError):
        ReportSummary.model_validate(summary(applications=-1))
    with pytest.raises(ValidationError):
        ReportSummary.model_validate(summary(locked_by_consent=-1))
    missing_locked = {k: v for k, v in summary().items() if k != "locked_by_consent"}
    with pytest.raises(ValidationError):
        ReportSummary.model_validate(missing_locked)


def test_a_missing_total_is_never_a_score() -> None:
    unknown = ReportRow.model_validate(row("Lê Thị Chưa Rõ (hư cấu)", None))
    assert unknown.score_group == "insufficient" and unknown.assessment is not None
    assert unknown.assessment.total is None
    # A row without a total cannot claim the scored group.
    with pytest.raises(ValidationError, match="REPORT_GROUP_INCONSISTENT"):
        ReportRow.model_validate({**row("X", None), "score_group": "scored"})
    with pytest.raises(ValidationError, match="REPORT_TOTAL_INCONSISTENT"):
        value = row("X", "4.00")
        value["assessment"]["exact_total"] = None
        ReportRow.model_validate(value)


def test_rows_query_needs_a_complete_cursor() -> None:
    with pytest.raises(ValidationError, match="REPORT_CURSOR_INCOMPLETE"):
        ReportRowsQuery.model_validate({"after_total": "4"})
    with pytest.raises(ValidationError):
        ReportRowsQuery.model_validate({"after_total": "=4", "after_id": str(uuid4())})
    with pytest.raises(ValidationError):
        ReportRowsQuery.model_validate({"tenant_id": str(uuid4())})
    query = ReportRowsQuery.model_validate({"after_id": str(uuid4()), "limit": "20"})
    assert query.sort == "total_desc" and query.limit == 20


def test_csv_has_bom_provenance_and_vietnamese_round_trip() -> None:
    rows = [
        ReportRow.model_validate(row("=HYPERLINK(1) Trần Thị Mẫu (hư cấu)", "4.00")),
        ReportRow.model_validate(row("Phạm Văn Chưa Chấm (hư cấu)", None, assessed=False)),
    ]
    content = render_csv(ReportSummary.model_validate(summary()), "total_desc", rows)
    assert content.startswith(b"\xef\xbb\xbf")
    text = content.decode("utf-8-sig")
    assert "\r\n" in text
    lines = list(csv.reader(io.StringIO(text, newline="")))
    blank = lines.index([])
    provenance = {line[0]: line[1] for line in lines[:blank]}
    assert provenance["Bộ lọc"] == "Công ty: Công ty Mẫu An Bình (hư cấu); Vị trí: Tất cả vị trí"
    assert provenance["Thời điểm số liệu"] == "2026-12-01T09:30:00+00:00"
    assert provenance["Phiên bản bộ tiêu chí"] == "1, 2"
    assert provenance["Thứ tự"].startswith("Sắp xếp theo tổng điểm đã chấm")
    assert provenance["Số hồ sơ"] == "2"
    assert tuple(lines[blank + 1]) == CSV_COLUMNS
    scored, fresh = lines[blank + 2 :]
    assert scored[0] == "'=HYPERLINK(1) Trần Thị Mẫu (hư cấu)"
    assert scored[5] == "4.00" and scored[7] == "Tuyển" and scored[12] == "Có"
    assert fresh[4] == "Chưa đủ dữ liệu" and fresh[5] == "Chưa xác định"
    assert fresh[7] == "Chưa đánh giá" and fresh[13] == "Chưa chạy"
