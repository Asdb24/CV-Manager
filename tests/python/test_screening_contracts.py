"""Batch screening contracts: AI estimates stay apart from staff scores (phase 3)."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from fractions import Fraction
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from cv_api.screening import guess_display_name, preview_contacts
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.screening_contracts import (
    PARTIAL_MIN_KNOWN,
    PARTIAL_MIN_SHARE,
    AiEstimate,
    AiPartialEstimate,
    BoardRow,
    IntegrityKey,
    NewerRubric,
    ScreeningBoardSource,
    ScreeningItemJobs,
    ScreeningItemState,
    ScreeningProposalSource,
    ScreeningRunCreate,
    ai_estimate,
    ai_reading,
    board,
)
from cv_foundation.settings import (
    ClientConfiguration,
    Component,
    Profile,
    ScreeningSettings,
    client_projection,
    load_settings,
)
from cv_worker.pdf_normalization import Assertion
from pydantic import ValidationError

AT = datetime(2026, 12, 4, 8, 0, tzinfo=UTC)
ROOT = Path(__file__).resolve().parents[2]


def criterion(
    key: str, weight: str, mandatory: dict[str, Any] | None = None, title: str | None = None
) -> dict[str, Any]:
    return {
        "key": key,
        "title": title or key,
        "description": key,
        "feature_kind": "job_requirement",
        "weight": weight,
        "levels": [{"level": n, "description": f"mức {n}", "duration": None} for n in range(1, 6)],
        "evidence_requirement": "trích dẫn CV",
        "source_ids": [],
        "mandatory": mandatory,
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


def source(
    items: list[dict[str, Any]], rubric_id: Any, definition: RubricDefinition = HALVES
) -> ScreeningBoardSource:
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
            "rubric": {
                "id": str(rubric_id),
                "version": 2,
                "definition": definition.model_dump(),
            },
            "items": items,
            "ai_ms_per_cv": 150000,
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
        ("NGUYỄN AN\nKỹ sư phần mềm\nHọ và tên: Nguyễn Văn An", "Nguyễn Văn An"),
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
    good = {"board_poll_ms": 5000, "ai_queue_order": "arrival"}
    ScreeningSettings.model_validate(good)
    ScreeningSettings.model_validate({**good, "ai_queue_order": "keyword"})
    without_order = {key: value for key, value in good.items() if key != "ai_queue_order"}
    for bad in [
        {**good, "board_poll_ms": 999},
        {**good, "board_poll_ms": "5000"},
        # Removed cap field is rejected by extra="forbid".
        {**good, "max_files_per_batch": 100},
        # The queue order is required (no hidden default) and closed.
        without_order,
        {**good, "ai_queue_order": "by_score"},
        {**good, "ai_queue_order": None},
    ]:
        with pytest.raises(ValidationError):
            ScreeningSettings.model_validate(bad)


@pytest.mark.parametrize(
    ("profile", "expected"),
    [("standalone", "keyword"), ("development", "keyword"), ("test", "arrival")],
)
def test_ai_queue_order_per_profile(profile: str, expected: str) -> None:
    raw = json.loads((ROOT / f"infra/config/{profile}.json").read_text(encoding="utf-8"))
    assert raw["screening"]["ai_queue_order"] == expected


def test_the_desktop_learns_the_ai_queue_order_from_its_configuration() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    projected = client_projection(settings)
    assert isinstance(projected, ClientConfiguration)
    assert projected.screening.ai_queue_order == "arrival"


def test_no_staff_schema_carries_a_keyword_score_or_rank() -> None:
    # The keyword queue order is never stored or shown: no response or request schema gains a
    # keyword, kr_ or rank_score property. jd_keywords is AI 1's own output (the JD's words it
    # names in a criterion card), older than the queue order and not made by it.
    schema = json.loads((ROOT / "contracts/generated/full.openapi.json").read_text("utf-8"))
    found: set[str] = set()

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            properties = node.get("properties")
            if isinstance(properties, dict):
                found.update(properties)
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(schema)
    flagged = {name for name in found if re.search("keyword|kr_|rank_score", name)}
    assert flagged == {"jd_keywords"}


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


# --- Partial AI estimate -------------------------------------------------------------------

# The demo rubric's weights (30/25/25/20), with a minimum level on the first criterion.
QUARTERS = rubric(
    criterion("python", "30", {"kind": "minimum_level", "level": 3}, "Kinh nghiệm Python"),
    criterion("sql", "25", title="SQL"),
    criterion("docker", "25", {"kind": "evidence_present"}, "Docker"),
    criterion("english", "20", title="Tiếng Anh"),
)


def reading(definition: RubricDefinition, levels: dict[str, int | None]) -> Any:
    return ai_reading(definition, proposal(levels))


def test_the_thresholds_are_one_half_and_two_criteria() -> None:
    assert (PARTIAL_MIN_SHARE, PARTIAL_MIN_KNOWN) == (Fraction(1, 2), 2)


def test_the_board_sends_the_thresholds_it_applies() -> None:
    # The desktop words the rule from these fields, so a changed threshold changes them too.
    rule = board(source([], uuid4())).partial_rule
    assert rule.model_dump() == {
        "min_known": PARTIAL_MIN_KNOWN,
        "min_share": str(PARTIAL_MIN_SHARE),
        "min_weight_percent": 50,
    }
    assert Fraction(rule.min_share) == PARTIAL_MIN_SHARE
    assert rule.min_weight_percent >= PARTIAL_MIN_SHARE * 100


def test_the_weight_threshold_in_words_is_rounded_up(monkeypatch: pytest.MonkeyPatch) -> None:
    from cv_foundation import screening_contracts

    monkeypatch.setattr(screening_contracts, "PARTIAL_MIN_SHARE", Fraction(2, 3))
    monkeypatch.setattr(screening_contracts, "PARTIAL_MIN_KNOWN", 3)
    rule = screening_contracts.partial_rule()
    assert (rule.min_known, rule.min_share, rule.min_weight_percent) == (3, "2/3", 67)


def test_three_known_criteria_of_four_give_a_partial_estimate() -> None:
    estimate, partial, coverage = reading(
        QUARTERS, {"python": 5, "sql": None, "docker": 4, "english": 4}
    )
    assert estimate is None
    # (30×5 + 25×4 + 20×4) / 75 = 330/75 = 4.4; "sql" counts in neither sum.
    assert partial is not None and partial.kind == "ai_partial_estimate"
    assert (partial.value, partial.exact_value) == ("4.40", "4.4")
    assert coverage is not None
    assert (coverage.known, coverage.weighted, coverage.known_weight_percent) == (3, 4, 75)
    assert coverage.exact_share == "0.75"
    assert [(c.key, c.title) for c in coverage.unknown] == [("sql", "SQL")]
    assert coverage.mandatory_unknown == [] and coverage.mandatory_below == []


def test_seventy_percent_known() -> None:
    _, partial, coverage = reading(QUARTERS, {"python": None, "sql": 5, "docker": 4, "english": 1})
    assert partial is not None and (partial.value, partial.exact_value) == ("3.50", "3.5")
    assert coverage is not None
    assert (coverage.known, coverage.weighted, coverage.known_weight_percent) == (3, 4, 70)
    assert coverage.exact_share == "0.7"
    assert [c.key for c in coverage.unknown] == ["python"]
    assert [(c.key, c.title) for c in coverage.mandatory_unknown] == [
        ("python", "Kinh nghiệm Python")
    ]


@pytest.mark.parametrize(
    ("definition", "levels", "estimated"),
    [
        # One known criterion is never enough, even with half the weight.
        (HALVES, {"a": 5, "b": None}, False),
        # 25×4 with two known: exactly half the weight.
        (
            rubric(*(criterion(k, "25") for k in "abcd")),
            {"a": 4, "b": 2, "c": None, "d": None},
            True,
        ),
        # 30/25/25/20 knowing 25 + 20 = 45%: under half.
        (QUARTERS, {"python": None, "sql": 5, "docker": None, "english": 5}, False),
        # 30/25/25/20 knowing 30 + 20 = 50%.
        (QUARTERS, {"python": 5, "sql": None, "docker": None, "english": 5}, True),
        # 60/20/20 knowing the two 20s: 40%.
        (
            rubric(criterion("a", "60"), criterion("b", "20"), criterion("c", "20")),
            {"a": None, "b": 5, "c": 5},
            False,
        ),
    ],
)
def test_the_partial_estimate_boundaries(
    definition: RubricDefinition, levels: dict[str, int | None], estimated: bool
) -> None:
    estimate, partial, coverage = reading(definition, levels)
    assert estimate is None and coverage is not None
    assert (partial is not None) is estimated


def test_the_known_share_is_rounded_down() -> None:
    # 49.99% of the weight: shown as 49, never 50, and under half, so no number.
    definition = rubric(criterion("a", "49.98"), criterion("b", "50.01"), criterion("c", "0.01"))
    _, partial, coverage = reading(definition, {"a": 5, "b": None, "c": 5})
    assert coverage is not None
    assert coverage.known_weight_percent == 49 and coverage.exact_share == "0.4999"
    assert partial is None
    third = rubric(criterion("a", "1"), criterion("b", "1"), criterion("c", "1"))
    _, partial, coverage = reading(third, {"a": 5, "b": 4, "c": None})
    assert coverage is not None and coverage.known_weight_percent == 66
    assert coverage.exact_share == "2/3"
    assert partial is not None and (partial.value, partial.exact_value) == ("4.50", "4.5")


def test_nothing_known_gives_coverage_only() -> None:
    estimate, partial, coverage = reading(
        QUARTERS, {"python": None, "sql": None, "docker": None, "english": None}
    )
    assert estimate is None and partial is None
    assert coverage is not None and coverage.known == 0 and coverage.known_weight_percent == 0
    assert [c.key for c in coverage.unknown] == ["python", "sql", "docker", "english"]


def test_a_full_row_keeps_its_estimate_and_gets_coverage_and_notes() -> None:
    estimate, partial, coverage = reading(
        QUARTERS, {"python": 2, "sql": 5, "docker": 1, "english": 4}
    )
    assert estimate is not None and partial is None
    assert coverage is not None and coverage.known == coverage.weighted == 4
    assert coverage.exact_share == "1" and coverage.known_weight_percent == 100
    # The minimum level is a note: the estimate is the plain weighted total.
    assert estimate.exact_total == "2.9"
    assert [(b.key, b.title, b.level, b.minimum) for b in coverage.mandatory_below] == [
        ("python", "Kinh nghiệm Python", 2, 3)
    ]


def test_unscorable_levels_give_nothing() -> None:
    zero = rubric(criterion("a", "0"), criterion("b", "0"))
    assert reading(zero, {"a": 3, "b": None}) == (None, None, None)
    assert ai_reading(HALVES, None) == (None, None, None)


def test_a_partial_estimate_is_no_total_and_no_recommendation() -> None:
    assert set(AiPartialEstimate.model_fields) == {"kind", "proposal_id", "value", "exact_value"}
    assert set(AiEstimate.model_fields) == {"kind", "proposal_id", "total", "exact_total"}


def test_the_board_carries_the_partial_estimate_and_never_both() -> None:
    rubric_id = uuid4()
    levels: list[dict[str, int | None]] = [
        {"python": 5, "sql": None, "docker": 4, "english": 4},  # partial
        {"python": 5, "sql": 5, "docker": 5, "english": 5},  # full
        {"python": 5, "sql": None, "docker": None, "english": None},  # 30%: coverage only
        {"python": None, "sql": None, "docker": None, "english": None},  # nothing known
    ]
    result = board(source([item(rubric_id, levels=x) for x in levels], rubric_id, QUARTERS))
    partial, full, under, blank = result.items
    assert partial.ai_estimate is None and partial.ai_partial_estimate is not None
    assert partial.ai_partial_estimate.value == "4.40"
    assert full.ai_estimate is not None and full.ai_partial_estimate is None
    assert full.ai_coverage is not None and full.ai_coverage.exact_share == "1"
    assert under.ai_partial_estimate is None and under.ai_coverage is not None
    assert under.ai_coverage.known == 1 and under.ai_coverage.known_weight_percent == 30
    assert blank.ai_coverage is not None and blank.ai_coverage.known == 0
    for row in result.items:
        assert row.ai_estimate is None or row.ai_partial_estimate is None
    dumped = result.model_dump(mode="json")["items"][0]
    assert "total" not in dumped["ai_partial_estimate"]
    assert "recommendation" not in dumped["ai_partial_estimate"]


def test_a_confirmed_row_has_no_partial_estimate_and_no_coverage() -> None:
    rubric_id = uuid4()
    levels = {"python": 5, "sql": None, "docker": 4, "english": 4}
    result = board(source([item(rubric_id, levels=levels, total="3.00")], rubric_id, QUARTERS))
    (row,) = result.items
    assert row.confirmed is not None
    assert (row.ai_estimate, row.ai_partial_estimate, row.ai_coverage) == (None, None, None)


@pytest.mark.parametrize(
    ("source_state", "newer_job"),
    [("replaced", None), ("unavailable", None), ("current", "queued"), ("current", "failed")],
)
def test_a_stale_proposal_has_no_partial_estimate_and_no_coverage(
    source_state: str, newer_job: str | None
) -> None:
    rubric_id = uuid4()
    levels = {"python": 5, "sql": None, "docker": 4, "english": 4}
    stale = item(rubric_id, levels=levels, source_state=source_state, newer_job=newer_job)
    (row,) = board(source([stale], rubric_id, QUARTERS)).items
    assert (row.ai_estimate, row.ai_partial_estimate, row.ai_coverage) == (None, None, None)


def test_older_board_rows_still_validate() -> None:
    """A row without the two new keys (as a client of the earlier contract sent it) is valid."""
    rubric_id = uuid4()
    (row,) = board(source([item(rubric_id, levels={"a": 4, "b": 3})], rubric_id)).items
    dumped = row.model_dump(mode="json")
    del dumped["ai_partial_estimate"], dumped["ai_coverage"]
    assert BoardRow.model_validate(dumped).ai_partial_estimate is None


def test_the_integrity_key_stays_in_the_source() -> None:
    """cv.screening_board_v3 adds each row's hint cache key; the API reads it and the board
    row never carries it. A source without the key (null or absent) reads the same."""
    rubric_id = uuid4()
    document = uuid4()
    keyed = item(rubric_id, levels={"a": 4, "b": 3})
    keyed["integrity_key"] = {"document_id": str(document), "result_digest": "a" * 64}
    plain = item(rubric_id, levels=None)
    plain["integrity_key"] = None
    absent = item(rubric_id, levels=None)
    read = source([keyed, plain, absent], rubric_id)
    assert read.items[0].integrity_key == IntegrityKey(document_id=document, result_digest="a" * 64)
    assert read.items[1].integrity_key is None and read.items[2].integrity_key is None
    result = board(read)
    assert "integrity_key" not in BoardRow.model_fields
    for row in result.items:
        assert "integrity_key" not in row.model_dump(mode="json")
    with pytest.raises(ValidationError):
        ScreeningBoardSource.model_validate(
            {
                **read.model_dump(mode="json"),
                "items": [{**keyed, "integrity_key": {"document_id": str(document)}}],
            }
        )


def test_the_item_state_is_the_intakes_part_of_a_row_and_nothing_else() -> None:
    job = {
        "id": str(uuid4()),
        "state": "queued",
        "error_code": None,
        "created_at": AT.isoformat(),
        "source_document_id": str(uuid4()),
        "started_at": None,
        "finished_at": None,
    }
    application = uuid4()
    state = ScreeningItemState.model_validate(
        {
            "run_id": str(uuid4()),
            "item": {
                "application_id": str(application),
                "rubric_matches_run": False,
                "ai_job": None,
                "pinned_job": job,
            },
            "as_of": AT.isoformat(),
        }
    )
    assert state.item is not None and state.item.pinned_job is not None
    assert state.item.application_id == application
    # No name, no contact, no estimate: exactly what intakeJob reads.
    assert set(ScreeningItemJobs.model_fields) == {
        "application_id",
        "rubric_matches_run",
        "ai_job",
        "pinned_job",
    }
    empty = ScreeningItemState.model_validate(
        {"run_id": str(uuid4()), "item": None, "as_of": AT.isoformat()}
    )
    assert empty.item is None
    for wrong in ({"candidate_name": "x"}, {"rubric_matches_run": "true"}):
        with pytest.raises(ValidationError):
            ScreeningItemJobs.model_validate(
                {
                    "application_id": str(application),
                    "rubric_matches_run": False,
                    "ai_job": None,
                    "pinned_job": None,
                    **wrong,
                }
            )


def test_consents_never_change_the_board() -> None:
    rubric_id = uuid4()
    first = item(rubric_id, levels={"a": 4, "b": 3})
    second = item(rubric_id, levels={"a": 2, "b": 5})
    third = item(rubric_id, levels=None)
    read = source([first, second, third], rubric_id)
    plain = board(read)
    assert all(row.consent_expires_at is None for row in plain.items)

    end_first = AT + timedelta(days=2)
    end_third = AT + timedelta(days=10)
    with_consents = board(
        source(
            [
                {**first, "consent_expires_at": end_first.isoformat()},
                {**second, "consent_expires_at": None},
                {**third, "consent_expires_at": end_third.isoformat()},
            ],
            rubric_id,
        )
    )
    assert [row.application_id for row in with_consents.items] == [
        row.application_id for row in plain.items
    ]
    assert [row.consent_expires_at for row in with_consents.items] == [
        end_first,
        None,
        end_third,
    ]
    assert [row.model_dump(exclude={"consent_expires_at"}) for row in with_consents.items] == [
        row.model_dump(exclude={"consent_expires_at"}) for row in plain.items
    ]
    dumped = with_consents.items[0].model_dump(mode="json")
    del dumped["consent_expires_at"]
    assert BoardRow.model_validate(dumped).consent_expires_at is None
