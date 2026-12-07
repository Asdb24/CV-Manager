"""Batch screening contracts: AI estimates stay apart from staff scores (phase 3)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from cv_api.screening import guess_display_name, preview_contacts
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.screening_contracts import (
    AiEstimate,
    NewerRubric,
    ScreeningBoardSource,
    ScreeningProposalSource,
    ScreeningRunCreate,
    ai_estimate,
    board,
)
from cv_foundation.settings import ScreeningSettings
from cv_worker.pdf_normalization import Assertion
from pydantic import ValidationError

AT = datetime(2026, 12, 4, 8, 0, tzinfo=UTC)


def criterion(key: str, weight: str) -> dict[str, Any]:
    return {
        "key": key,
        "title": key,
        "description": key,
        "feature_kind": "job_requirement",
        "weight": weight,
        "levels": [{"level": n, "description": f"mức {n}", "duration": None} for n in range(1, 6)],
        "evidence_requirement": "trích dẫn CV",
        "source_ids": [],
        "mandatory": None,
    }


def rubric(*criteria: dict[str, Any]) -> RubricDefinition:
    return RubricDefinition.model_validate(
        {
            "title": "Bộ tiêu chí tổng hợp",
            "jd_id": str(uuid4()),
            "calculation": "ordinal-1-5-unknown-v1",
            "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
            "rounding": "half_up_once_two_decimal_places",
            "criteria": list(criteria),
            "policy": None,
            "declared_engine": None,
        }
    )


HALVES = rubric(criterion("a", "50"), criterion("b", "50"))


def proposal(levels: dict[str, int | None]) -> ScreeningProposalSource:
    return ScreeningProposalSource(
        id=uuid4(), job_id=uuid4(), created_at=AT, source_state="current", levels=levels
    )


def test_estimate_is_the_exact_weighted_total() -> None:
    estimate = ai_estimate(HALVES, proposal({"a": 4, "b": 3}))
    assert estimate is not None
    assert estimate.kind == "ai_estimate"
    assert (estimate.total, estimate.exact_total) == ("3.50", "3.5")
    # An estimate never carries a recommendation.
    assert set(AiEstimate.model_fields) == {"kind", "proposal_id", "total", "exact_total"}


@pytest.mark.parametrize(
    "levels",
    [
        {"a": 4, "b": None},  # Unknown on a weighted criterion is never 0
        {"a": 4},  # a criterion the proposal did not rate
    ],
)
def test_weighted_unknown_or_missing_gives_no_estimate(levels: dict[str, int | None]) -> None:
    assert ai_estimate(HALVES, proposal(levels)) is None


def test_zero_weight_unknown_still_estimates() -> None:
    definition = rubric(criterion("a", "100"), criterion("b", "0"))
    estimate = ai_estimate(definition, proposal({"a": 2, "b": None}))
    assert estimate is not None and estimate.total == "2.00"


def test_no_proposal_no_estimate() -> None:
    assert ai_estimate(HALVES, None) is None


def source(items: list[dict[str, Any]], rubric_id: Any) -> ScreeningBoardSource:
    run = {
        "id": str(uuid4()),
        "position_id": str(uuid4()),
        "position_title": "Kế toán",
        "company_id": str(uuid4()),
        "rubric_definition_id": str(rubric_id),
        "rubric_version": 2,
        "title": "Lô thử",
        "created_by": str(uuid4()),
        "created_at": AT.isoformat(),
    }
    return ScreeningBoardSource.model_validate(
        {
            "run": run,
            "rubric": {"id": str(rubric_id), "version": 2, "definition": HALVES.model_dump()},
            "items": items,
            "ai_median_ms": 150000,
            "as_of": AT.isoformat(),
            "newer_rubric": None,
        }
    )


def item(
    rubric_id: Any,
    *,
    levels: dict[str, int | None] | None,
    total: str | None = None,
    source_state: str = "current",
    newer_job: str | None = None,
) -> dict[str, Any]:
    job_id = str(uuid4())
    return {
        "application_id": str(uuid4()),
        "application_revision": 1,
        "candidate_id": str(uuid4()),
        "candidate_name": "Nguyễn Văn Mẫu (hư cấu)",
        "stage": "received",
        "added_at": AT.isoformat(),
        "rubric_definition_id": str(rubric_id),
        "rubric_version": 2,
        "document": {
            "upload": "ready",
            "document_id": str(uuid4()),
            "version_number": 1,
            "extraction": "complete",
            "extraction_error": None,
        },
        "pinned_job": None,
        "ai_job": None
        if levels is None and newer_job is None
        else {
            "id": str(uuid4()) if newer_job else job_id,
            "state": newer_job or "completed",
            "error_code": "AI_INTERRUPTED" if newer_job == "failed" else None,
            "created_at": AT.isoformat(),
            "source_document_id": None,
            "started_at": None,
            "finished_at": None,
        },
        "ai_proposal": None
        if levels is None
        else {
            "id": str(uuid4()),
            "job_id": job_id,
            "created_at": AT.isoformat(),
            "source_state": source_state,
            "levels": levels,
        },
        "assessment": None
        if total is None
        else {
            "revision": 1,
            "total": total,
            "exact_total": total,
            "recommendation": "xem_xet",
            "rubric_version": 2,
            "assessed_at": AT.isoformat(),
            "ai_assisted": True,
        },
    }


def test_board_never_puts_an_estimate_on_a_confirmed_row() -> None:
    rubric_id = uuid4()
    result = board(
        source(
            [
                item(rubric_id, levels={"a": 5, "b": 5}, total="3.00"),
                item(rubric_id, levels={"a": 5, "b": 4}),
                item(uuid4(), levels=None),
            ],
            rubric_id,
        )
    )
    confirmed, pending, other = result.items
    assert confirmed.confirmed is not None and confirmed.confirmed.kind == "staff_confirmed"
    assert confirmed.confirmed.total == "3.00"
    assert confirmed.ai_estimate is None
    assert pending.confirmed is None
    assert pending.ai_estimate is not None and pending.ai_estimate.total == "4.50"
    assert pending.rubric_matches_run
    assert not other.rubric_matches_run and other.ai_estimate is None
    dumped = result.model_dump(mode="json")
    assert "recommendation" not in dumped["items"][1]["ai_estimate"]


def test_a_score_on_another_rubric_is_a_note_and_the_estimate_ranks_the_row() -> None:
    """A rescore run: the application is pinned to the older rubric staff scored it on."""
    rubric_id = uuid4()
    older = item(uuid4(), levels={"a": 5, "b": 4}, total="2.00")
    older["assessment"]["rubric_version"] = 1
    result = board(source([older], rubric_id))
    [row] = result.items
    assert not row.rubric_matches_run and row.confirmed is None
    assert row.confirmed_elsewhere is not None
    assert (row.confirmed_elsewhere.total, row.confirmed_elsewhere.rubric_version) == ("2.00", 1)
    assert row.ai_estimate is not None and row.ai_estimate.total == "4.50"
    # Its job on its own rubric is told apart from the run's job, and only for such a row.
    older["pinned_job"] = {**older["ai_job"], "id": str(uuid4())}
    [told] = board(source([older], rubric_id)).items
    assert told.pinned_job is not None and told.ai_job is not None
    assert told.pinned_job.id != told.ai_job.id
    same_rubric = item(rubric_id, levels={"a": 5, "b": 4})
    same_rubric["pinned_job"] = same_rubric["ai_job"]
    assert board(source([same_rubric], rubric_id)).items[0].pinned_job is None
    # On the run's own rubric the same score is the row's confirmed score, and no note.
    same = board(source([item(rubric_id, levels={"a": 5, "b": 4}, total="2.00")], rubric_id))
    assert same.items[0].confirmed is not None and same.items[0].confirmed_elsewhere is None
    assert same.items[0].ai_estimate is None


def test_the_board_passes_on_the_newer_rubric() -> None:
    rubric_id = uuid4()
    offered = source([], rubric_id).model_copy(
        update={
            "newer_rubric": NewerRubric(
                rubric_definition_id=uuid4(), rubric_version=3, rescore_run_id=None
            )
        }
    )
    result = board(offered)
    assert result.newer_rubric == offered.newer_rubric
    assert board(source([], rubric_id)).newer_rubric is None


def test_run_title_is_one_trimmed_line() -> None:
    body = ScreeningRunCreate.model_validate({"position_id": str(uuid4()), "title": "  Lô 1  "})
    assert body.title == "Lô 1"
    for bad in ["", "   ", "a\nb", "x" * 121, "a​b"]:
        with pytest.raises(ValidationError):
            ScreeningRunCreate.model_validate({"position_id": str(uuid4()), "title": bad})


@pytest.mark.parametrize(
    ("page", "expected"),
    [
        ("NGUYỄN VĂN AN\nKế toán viên\nan@example.test", "Nguyễn Văn An"),
        ("Họ và tên: Trần Thị Bình\nSĐT 0901 234 567", "Trần Thị Bình"),
        ("CURRICULUM VITAE\n\nLê Minh Châu\n", "Lê Minh Châu"),
        ("Sơ yếu lý lịch\nPhạm Thu Hà", "Phạm Thu Hà"),
        ("Kinh nghiệm\nan@example.test\n0901234567", None),
        ("an@example.test\n2020 - 2024", None),
        ("", None),
    ],
)
def test_guess_display_name(page: str, expected: str | None) -> None:
    assert guess_display_name(page) == expected


def assertion(kind: str, value: str | None) -> Assertion:
    return Assertion.model_construct(kind=kind, normalized_value=value)


def test_preview_contacts_are_distinct_and_capped() -> None:
    found = preview_contacts(
        [
            assertion("contact", "an@example.test"),
            assertion("skill", "Excel"),
            assertion("contact", "0901234567"),
            assertion("contact", "an@example.test"),
            assertion("contact", None),
        ]
    )
    assert [(c.kind, c.value) for c in found] == [
        ("email", "an@example.test"),
        ("phone", "0901234567"),
    ]
    many = preview_contacts([assertion("contact", f"{n}@x.test") for n in range(30)], cap=20)
    assert len(many) == 20


def test_screening_settings_bounds() -> None:
    ScreeningSettings(max_files_per_batch=50, board_poll_ms=5000)
    for bad in [
        {"max_files_per_batch": 0, "board_poll_ms": 5000},
        {"max_files_per_batch": 201, "board_poll_ms": 5000},
        {"max_files_per_batch": 50, "board_poll_ms": 999},
        {"max_files_per_batch": "50", "board_poll_ms": 5000},
    ]:
        with pytest.raises(ValidationError):
            ScreeningSettings.model_validate(bad)


@pytest.mark.parametrize(
    ("source_state", "newer_job"),
    [
        ("replaced", None),  # a newer CV was uploaded since the proposal was made
        ("unavailable", None),  # the CV it read was removed or quarantined
        ("current", "queued"),  # a newer job is waiting for the current CV
        ("current", "failed"),  # the newer job failed: the old proposal still must not rank
    ],
)
def test_a_stale_proposal_never_ranks_the_row(source_state: str, newer_job: str | None) -> None:
    rubric_id = uuid4()
    result = board(
        source(
            [
                item(
                    rubric_id,
                    levels={"a": 5, "b": 5},
                    source_state=source_state,
                    newer_job=newer_job,
                )
            ],
            rubric_id,
        )
    )
    (row,) = result.items
    assert row.ai_estimate is None
    assert row.ai_proposal is not None
    assert row.ai_proposal.source_state == source_state
    assert row.ai_proposal.from_latest_job is (newer_job is None)


def test_the_newest_proposal_on_the_current_cv_estimates() -> None:
    rubric_id = uuid4()
    (row,) = board(source([item(rubric_id, levels={"a": 4, "b": 2})], rubric_id)).items
    assert row.ai_proposal is not None and row.ai_proposal.from_latest_job
    assert row.ai_estimate is not None and row.ai_estimate.total == "3.00"


def test_board_rows_carry_no_integrity_hint_unless_given() -> None:
    rubric_id = uuid4()
    (row,) = board(source([item(rubric_id, levels=None)], rubric_id)).items
    assert row.integrity is None
    assert row.model_dump(mode="json")["integrity"] is None
