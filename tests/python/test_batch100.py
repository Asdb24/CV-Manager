"""scripts/batch100.py and scripts/batch100_probe.py without starting anything: the numbers,
the report table, the config patch, the process-tree bookkeeping and the intake steps on a
fake API."""

from __future__ import annotations

import argparse
import json
import random
import signal
import subprocess
import sys
import threading
from collections import Counter
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from typing import Any

import pytest
from cv_foundation.rubric_contracts import RubricDefinition

from scripts import batch100, batch100_probe
from scripts.batch100 import ApiError, Intake, Row, Session
from scripts.batch100_probe import MemoryStats, ProcessMemory, ProcessRow, VramStats

ROOT = Path(__file__).resolve().parents[2]
T0 = datetime(2026, 12, 12, 8, 0, tzinfo=UTC)


def at(seconds: float) -> str:
    return (T0 + timedelta(seconds=seconds)).isoformat()


# --------------------------------------------------------------------------- numbers


def test_percentile_is_nearest_rank() -> None:
    values = [float(v) for v in range(1, 21)]
    assert batch100.percentile(values, 0.5) == 10
    assert batch100.percentile(values, 0.95) == 19
    assert batch100.percentile([7.0], 0.95) == 7
    assert batch100.percentile([], 0.5) is None
    assert batch100.latency_summary([3.0, 1.0, 2.0]) == {"count": 3, "p50": 2, "p95": 3, "max": 3}


def timed_job(
    started: float | None, finished: float | None, state: str = "completed"
) -> dict[str, Any]:
    return {
        "state": state,
        "started_at": None if started is None else at(started),
        "finished_at": None if finished is None else at(finished),
    }


def test_batches_come_from_claim_and_finish_times_as_the_runner_writes_them() -> None:
    # As ai_assessments.py writes them: the jobs of a batch are claimed one by one a few ms
    # apart (clock_timestamp() each), an AI 1 failure finishes early, the AI 2 outcomes are
    # recorded together at the end, and the next batch is claimed only after that.
    jobs: list[dict[str, Any]] = [
        timed_job(0.004, 300.010),
        timed_job(0.000, 300.004),
        timed_job(0.008, 120.000, "failed"),
        timed_job(0.012, 300.015),
        timed_job(300.030, 400.002),
        timed_job(300.026, 400.000),
        # The queue ran empty: the third batch starts after an idle wait.
        timed_job(500.000, 560.000),
        timed_job(600.000, None, "running"),
        timed_job(None, 700.000, "failed"),
    ]
    batches = batch100.ai_batches(jobs)
    assert [(b["size"], b["completed"]) for b in batches] == [(4, 3), (2, 2), (1, 1)]
    assert [b["wall_s"] for b in batches] == pytest.approx([300.015, 99.976, 60.0])
    assert [b["per_cv_s"] for b in batches] == pytest.approx([75.00375, 49.988, 60.0])
    assert batches[0]["idle_before_s"] is None
    assert batches[1]["idle_before_s"] == pytest.approx(0.011)
    assert batches[2]["idle_before_s"] == pytest.approx(99.998)
    assert batches[0]["started_at"] == at(0) and batches[0]["finished_at"] == at(300.015)


def test_one_job_per_claim_never_splits_a_batch_into_jobs() -> None:
    # The old reading (one batch per equal started_at) made five batches of one here, each
    # with the whole batch's wall time as its "per CV" time.
    jobs = [timed_job(i * 0.003, 500.0 + i * 0.002) for i in range(5)]
    batches = batch100.ai_batches(jobs)
    assert len(batches) == 1 and batches[0]["size"] == 5
    assert batches[0]["per_cv_s"] == pytest.approx(100.0, abs=0.01)


def test_ai_throughput_counts_completed_jobs_over_the_span_and_the_busy_time() -> None:
    batches = batch100.ai_batches(
        [
            timed_job(0, 300),
            timed_job(0.01, 300),
            timed_job(0.02, 100, "failed"),
            timed_job(400, 700),
            timed_job(400.01, 700),
        ]
    )
    result = batch100.ai_throughput(batches)
    assert result["batches"] == 2 and result["jobs"] == 5 and result["completed"] == 4
    assert result["mean_batch_size"] == 2.5
    assert result["span_s"] == 700 and result["busy_s"] == 600
    # 4 completed jobs over 700 s; the failed one is not throughput.
    assert result["per_hour"] == pytest.approx(4 / 700 * 3600)
    assert result["per_hour_busy"] == pytest.approx(24.0)
    empty = batch100.ai_throughput([])
    assert empty["per_hour"] is None and empty["per_hour_busy"] is None
    assert empty["mean_batch_size"] is None


def test_board_summary_by_rows_and_failures() -> None:
    samples = [
        {"t_s": 0, "purpose": "poll", "ms": 50.0, "rows": 3, "code": None},
        {"t_s": 1, "purpose": "intake-check", "ms": 80.0, "rows": 15, "code": None},
        {"t_s": 2, "purpose": "poll", "ms": 120.0, "rows": 18, "code": None},
        {"t_s": 3, "purpose": "poll", "ms": 10000.0, "rows": None, "code": "INTAKE_TIMEOUT"},
    ]
    summary = batch100.board_summary(samples)
    assert summary["count"] == 3 and summary["max"] == 120 and summary["max_rows"] == 18
    assert summary["failures"] == {"INTAKE_TIMEOUT": 1}
    assert [(b["rows_from"], b["count"], b["max"]) for b in summary["by_rows"]] == [
        (0, 1, 50.0),
        (10, 2, 120.0),
    ]
    assert summary["by_purpose"]["poll"]["count"] == 2


# --------------------------------------------------------------------------- config and rubric


def test_patch_config_sets_the_device() -> None:
    raw = json.loads((ROOT / "infra/config/standalone.json").read_text(encoding="utf-8"))
    patched = batch100.patch_config(raw, "cuda")
    assert patched["local_ai"]["device"] == "cuda"
    assert "max_files_per_batch" not in patched["screening"]
    # The input is not changed.
    assert raw["local_ai"]["device"] == "auto"
    with pytest.raises(ValueError, match="BATCH100_DEVICE_INVALID"):
        batch100.patch_config(raw, "vulkan")
    parsed = batch100.arguments(
        ["--pdfs", "p", "--fixture", "f", "--label", "run-1", "--cvs", "250"]
    )
    assert parsed.cvs == 250
    with pytest.raises(SystemExit):
        batch100.arguments(["--pdfs", "p", "--fixture", "f", "--label", "run-1", "--cvs", "0"])


def test_patched_config_is_valid_settings(tmp_path: Path) -> None:
    from cv_api.standalone.runtime import DATABASE_SECRET_ENV
    from cv_foundation.settings import Settings

    raw = json.loads((ROOT / "infra/config/standalone.json").read_text(encoding="utf-8"))
    patched = batch100.patch_config(raw, "cpu")
    # What cv_api.standalone.runtime.write fills in for one machine.
    patched["dependencies"]["database_secret_env"] = DATABASE_SECRET_ENV
    patched["dependencies"]["document_root"] = str(tmp_path)
    settings = Settings.model_validate(patched)
    assert settings.local_ai.device == "cpu"
    assert not hasattr(settings.screening, "max_files_per_batch")


@pytest.mark.parametrize("count", [1, 3, 4, 7])
def test_weights_add_up_to_exactly_100(count: int) -> None:
    weights = batch100.split_weights(count)
    assert len(weights) == count and sum(int(w) for w in weights) == 100


def test_rubric_from_the_fixture_is_a_valid_definition() -> None:
    fixture = json.loads((ROOT / "tests/fixtures/ai/backend_python.json").read_text("utf-8"))
    jd, source = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
    definition = batch100.rubric_definition(fixture, jd, source, "Tiêu chí (giả định)")
    RubricDefinition.model_validate(definition)
    assert [c["key"] for c in definition["criteria"]] == [c["key"] for c in fixture["criteria"]]
    assert all(c["source_ids"] == [source] for c in definition["criteria"])
    assert all(isinstance(w, str) for w in batch100.reviewed_warnings(definition))


def test_identities_are_unique_and_marked_synthetic() -> None:
    people = batch100.unique_identities(
        [
            {"cv_id": "cv001", "display_name": "An", "email": "an@example.invalid"},
            {"cv_id": "cv002", "display_name": "Bình (giả định)", "email": "AN@example.invalid"},
            {"cv_id": "cv003", "phone": "0900 000 003"},
        ]
    )
    assert [p["email"] for p in people] == [
        "an@example.invalid",
        "cv002.batch100@example.invalid",
        "cv003.batch100@example.invalid",
    ]
    assert all(p["display_name"].endswith("(giả định)") for p in people)
    assert people[2]["phone"] == "0900 000 003" and people[0]["phone"] is None
    with pytest.raises(SystemExit, match="NOT_SYNTHETIC"):
        batch100.unique_identities([{"cv_id": "x", "email": "a@example.com"}])


# --------------------------------------------------------------------------- results


def proposal(levels: list[int | None], rejected: int = 0) -> dict[str, Any]:
    criteria = []
    for index, level in enumerate(levels):
        quotes = [] if level is None else [{"kind": "SUPPORTED"}, {"kind": "DECLARED"}]
        criteria.append(
            {
                "criterion_key": f"k{index}",
                "level": level,
                "status": "UNKNOWN" if level is None else "MATCH",
                "reason": "no_quotes" if level is None else "scored",
                "quotes": quotes,
            }
        )
    return {
        "id": "p",
        "job_id": "j",
        "rubric_definition_id": "r",
        "runtime_tag": "b11681-cuda",
        "manifest_digest": "d" * 64,
        "source": {"document_id": "doc", "state": "current"},
        "rejected_quotes": rejected,
        "criteria": criteria,
    }


def test_proposal_quality_keeps_counts_not_text() -> None:
    quality = batch100.proposal_quality(proposal([3, None], rejected=2))
    assert quality is not None
    assert quality["runtime_tag"] == "b11681-cuda" and quality["rejected_quotes"] == 2
    assert quality["criteria"][0] == {
        "key": "k0",
        "level": 3,
        "status": "MATCH",
        "reason": "scored",
        "quotes": 2,
        "quote_kinds": {"DECLARED": 1, "SUPPORTED": 1},
        "probabilities": None,
        "p_max": None,
        "margin": None,
    }
    assert batch100.proposal_quality(None) is None
    totals = batch100.quality_totals([{"quality": quality}, {"quality": None}])
    assert totals["criteria"] == 2 and totals["quotes"] == 2
    assert totals["unknown_share"] == 0.5 and totals["quotes_per_criterion"] == 1


def test_outcome_counts_split_expected_rejections() -> None:
    rows: list[dict[str, Any]] = [
        {"step": "done", "job": {"state": "completed"}},
        {
            "step": "done",
            "job": {"state": "failed", "error_code": "AI_INPUT_TOO_LONG"},
            "expected_rejection": "AI_INPUT_TOO_LONG",
        },
        {"step": "done", "job": {"state": "failed", "error_code": "AI_INTERRUPTED"}},
        {"step": "extract", "failure": {"code": "PDF_EXTRACTION_UNREADABLE"}, "job": None},
        {"step": "done", "job": {"state": "running"}},
    ]
    assert batch100.outcome_counts(rows) == {
        "attempted": 5,
        "succeeded": 1,
        "expected_rejection": 1,
        "unexpected_failure": 3,
        "codes": {"AI_INPUT_TOO_LONG": 1, "AI_INTERRUPTED": 1, "PDF_EXTRACTION_UNREADABLE": 1},
    }


def report(label: str, device: str, levels: list[int | None], vram: bool) -> dict[str, Any]:
    quality = batch100.proposal_quality(proposal(levels))
    job: dict[str, Any] = {"state": "completed", "quality": quality}
    rows: list[dict[str, Any]] = [{"cv_id": "cv001", "step": "done", "job": job}]
    jobs = [job]
    return {
        "schema": batch100.SCHEMA,
        "label": label,
        "status": "completed",
        "config": {"device": device},
        "rows": rows,
        "totals": {
            "outcome": batch100.outcome_counts(rows),
            "quality": batch100.quality_totals(jobs),
            "total_wall_s": 600.0,
            "cvs_per_hour": 6.0,
        },
        "board": {"summary": {"p50": 40.0, "p95": 90.5, "max": 120.0, "failures": {}}},
        "memory": {
            "peak_total_working_set": {"bytes": 6 * 1048576},
            "peak_total_dedup_working_set": {"bytes": 4 * 1048576},
            "peak_dedup_working_set": {"postgres": {"bytes": 1048576}},
            "available_memory_drop_bytes": 5 * 1048576,
        },
        "vram": (
            {"measured": True, "peak_mib": 6000, "peak_above_baseline_mib": 5100}
            if vram
            else {"measured": False}
        ),
    }


def test_comparison_table_has_one_column_per_report() -> None:
    cpu = report("cpu-1", "cpu", [3, 2, None], vram=False)
    cuda = report("cuda-1", "cuda", [3, 3, None], vram=True)
    table = batch100.comparison_table([cpu, cuda])
    lines = table.splitlines()
    assert lines[0] == "| Measure | cpu-1 | cuda-1 |"
    assert lines[1] == "|---|---|---|"
    assert all(line.startswith("| ") and line.endswith("|") for line in lines[2:])
    assert "| Device (requested) | cpu | cuda |" in lines
    assert "| VRAM peak (MiB) | not measured | 6000 |" in lines
    assert "| Peak sum of working sets (MiB, shared pages per process) | 6.00 | 6.00 |" in lines
    assert "| Peak RAM of the app, deduplicated (MiB) | 4.00 | 4.00 |" in lines
    assert "| Peak PostgreSQL, deduplicated (MiB) | 1.00 | 1.00 |" in lines
    assert "| System free RAM drop at its lowest (MiB) | 5.00 | 5.00 |" in lines
    assert "| Board read p50 / p95 (ms) | 40.0 / 90.5 | 40.0 / 90.5 |" in lines
    # No row reads the gaps between finished_at as a time per CV any more.
    assert "gaps" not in table
    assert lines[-1] == "| Level agreement (cpu-1 vs cuda-1) | 2/3 same level, 3/3 within one | |"
    # One report alone: no agreement row, and missing parts read as "-".
    single = batch100.comparison_table([{"label": "x", "schema": batch100.SCHEMA}])
    assert "Level agreement" not in single and "| Rescore of the run (ms) | - |" in single


def test_write_json_atomic_replaces_whole(tmp_path: Path) -> None:
    target = tmp_path / "out" / "run.json"
    batch100.write_json_atomic(target, {"a": "Nguyễn"})
    batch100.write_json_atomic(target, {"b": 2})
    assert json.loads(target.read_text(encoding="utf-8")) == {"b": 2}
    assert [p.name for p in target.parent.iterdir()] == ["run.json"]


def test_pdf_choice_and_intake_job_follow_the_desktop() -> None:
    items = [
        {"version_number": 1, "content_digest": "aa", "document_id": "d1", "removed_at": None,
         "invalidated_at": None},
        {"version_number": 2, "content_digest": "bb", "document_id": "d2", "removed_at": None,
         "invalidated_at": None},
    ]  # fmt: skip
    assert batch100.pdf_choice(items, "bb") == ("d2", False)
    assert batch100.pdf_choice(items, "aa") == (None, True)
    assert batch100.pdf_choice([], "aa") == (None, False)
    run_job, pinned = {"id": "run"}, {"id": "pinned"}
    row = {"rubric_matches_run": True, "ai_job": run_job, "pinned_job": pinned}
    assert batch100.intake_job(row) == run_job
    assert batch100.intake_job({**row, "rubric_matches_run": False}) == pinned
    assert batch100.intake_job(None) is None
    for state in ("queued", "running", "completed"):
        assert batch100.ai_job_active_or_done({"state": state}) is True
    assert batch100.ai_job_active_or_done({"state": "failed"}) is False
    assert batch100.ai_job_active_or_done(None) is False


# --------------------------------------------------------------------------- the intake steps


class FakeApi(batch100.Api):
    """Scripted answers by (method, path suffix); a list answers once per call, in order."""

    def __init__(self, answers: dict[tuple[str, str], list[Any]]) -> None:
        super().__init__("http://127.0.0.1:9", 1.0, Session())
        self.answers = answers
        self.sent: list[tuple[str, str, str | None]] = []

    def request(self, method: str, path: str, body: object = None, **options: Any) -> Any:
        self.calls += 1
        self.sent.append((method, path, options.get("key")))
        for (verb, suffix), queue in self.answers.items():
            if verb == method and path.endswith(suffix):
                answer = queue.pop(0) if len(queue) > 1 else queue[0]
                if isinstance(answer, ApiError):
                    raise answer
                return answer
        raise AssertionError(f"unexpected {method} {path}")


def busy(code: str, status: int = 503) -> ApiError:
    return ApiError("X", "/", status, {"code": code}, code)


def board(job: dict[str, Any] | None) -> dict[str, Any]:
    """The item route's answer (ScreeningItemState) for the row's application."""
    item = {"application_id": "app", "rubric_matches_run": True, "ai_job": job, "pinned_job": None}
    return {"run_id": "run", "item": item, "as_of": "2026-12-13T00:00:00+00:00"}


def intake_with(api: FakeApi) -> tuple[Intake, list[float]]:
    slept: list[float] = []
    log = batch100.ItemLog(0.0)
    return Intake(api, log, "run", "pos", {"synthetic": True}, 10.0, slept.append), slept


def row() -> Row:
    keys = {k: f"key-{k}" for k in ("candidate", "application", "item", "upload", "ai")}
    person = {"display_name": "A (giả định)", "email": "a@example.invalid", "phone": None}
    return Row(0, "cv001", Path("cv001.pdf"), b"%PDF", "ab" * 32, person, None, keys)


def answers(ai: list[Any], board_answers: list[Any]) -> dict[tuple[str, str], list[Any]]:
    candidate = {"candidate": {"id": "c", "revision": 1, "scope_id": "s"}}
    return {
        ("POST", "/staff/v1/candidates"): [candidate],
        ("POST", "/staff/v1/applications"): [{"application": {"id": "app", "scope_id": "s"}}],
        ("POST", "/items"): [{"added": True}],
        ("GET", "/pdfs"): [{"items": [], "next_after": None}],
        ("POST", "/pdfs/uploads"): [{}],
        ("PUT", "/bytes"): [busy("PDF_UPLOAD_BUSY"), {"document_id": "doc"}],
        ("POST", "/extraction"): [busy("PDF_EXTRACTION_BUSY"), {"state": "pending"}],
        ("GET", "/extraction"): [{"state": "running"}, {"state": "complete"}],
        ("GET", "/items/app"): board_answers,
        ("POST", "/ai-assessments"): ai,
    }


def test_a_row_runs_every_step_with_the_desktops_retries() -> None:
    reading = {"id": "job", "state": "queued", "source_document_id": "doc"}
    api = FakeApi(answers([{"id": "job"}], [board(None), board(reading)]))
    intake, slept = intake_with(api)
    current = row()
    saved: list[str] = []
    intake.run([current], lambda: saved.append(current.step), lambda _: None)
    assert current.step == "done" and current.failure is None and saved == ["done"]
    assert [s["step"] for s in current.steps] == [
        "candidate", "application", "item", "upload", "extract", "ai",
    ]  # fmt: skip
    # One busy upload and one busy extraction start wait 3 s; two polls wait 2 s.
    assert slept == [3.0, 3.0, 2.0, 2.0]
    upload = next(s for s in current.steps if s["step"] == "upload")
    assert upload["busy_retries"] == 1
    # Every write carries the row's own key, the same on a retry.
    puts = [key for method, path, key in api.sent if path.endswith("/uploads")]
    assert puts == ["key-upload", "key-upload"]
    ai_posts = [(path, key) for method, path, key in api.sent if path.endswith("ai-assessments")]
    assert ai_posts == [("/staff/v1/screening-runs/run/items/app/ai-assessments", "key-ai")]
    # The AI step reads the application's row twice, as client.ts requestAi and aiReads do,
    # and never the whole board.
    reads = [(s["purpose"], s["step"]) for s in intake.item_log.samples]
    assert reads == [("intake-row", "request"), ("intake-row", "check")]
    assert not [path for _, path, _ in api.sent if path.endswith("/board")]
    assert [p for m, p, _ in api.sent if m == "GET" and "/items/" in p] == [
        "/staff/v1/screening-runs/run/items/app"
    ] * 2
    summary = intake.item_log.as_json()["summary"]
    assert summary["count"] == 2 and set(summary["by_step"]) == {"request", "check"}


def test_a_row_outside_the_run_reads_as_none() -> None:
    api = FakeApi({("GET", "/items/app"): [{"run_id": "run", "item": None, "as_of": "x"}]})
    intake, _ = intake_with(api)
    assert intake.board_row("app", "check") is None
    api = FakeApi({("GET", "/items/app"): [busy("SCREENING_NOT_FOUND", 404)]})
    intake, _ = intake_with(api)
    with pytest.raises(ApiError):
        intake.board_row("app", "check")
    assert intake.item_log.as_json()["summary"]["failures"] == {"SCREENING_NOT_FOUND": 1}


def test_an_older_ai_job_parks_the_row_and_a_refusal_fails_it() -> None:
    other = {"id": "old", "state": "running", "source_document_id": "other-doc"}
    api = FakeApi(answers([busy("AI_BUSY", 409)], [board(other)]))
    intake, _ = intake_with(api)
    current = row()
    intake.run_row(current, lambda: None)
    assert current.step == "ai" and current.failure is None
    assert current.ai_busy_count == 1 and current.parked_until is not None

    api = FakeApi(answers([busy("AI_UNAVAILABLE", 409)], [board(None)]))
    intake, _ = intake_with(api)
    current = row()
    intake.run_row(current, lambda: None)
    assert current.failure == {"code": "AI_UNAVAILABLE", "status": 409, "refused": True}
    assert current.finished_at is not None


def test_ai_busy_with_prior_failed_job_on_same_cv_parks_the_row() -> None:
    failed = {"id": "old-failed", "state": "failed", "source_document_id": "doc"}
    pinned_board = {
        "run_id": "run",
        "item": {
            "application_id": "app",
            "rubric_matches_run": False,
            "ai_job": {"id": "other-running", "state": "running", "source_document_id": "doc"},
            "pinned_job": failed,
        },
        "as_of": "2026-12-13T00:00:00+00:00",
    }
    for item_board in (board(failed), pinned_board):
        api = FakeApi(answers([busy("AI_BUSY", 409)], [item_board]))
        intake, _ = intake_with(api)
        current = row()
        intake.run_row(current, lambda: None)
        assert current.step == "ai" and current.failure is None
        assert current.ai_busy_count == 1 and current.parked_until is not None

    for state in ("queued", "running", "completed"):
        active = {"id": f"job-{state}", "state": state, "source_document_id": "doc"}
        api = FakeApi(answers([busy("AI_BUSY", 409)], [board(active)]))
        intake, _ = intake_with(api)
        current = row()
        intake.run_row(current, lambda: None)
        assert current.step == "done" and current.failure is None

    # After HTTP 202 (not AI_BUSY), a failed job on this row's CV still counts as read.
    api = FakeApi(answers([{"id": "job"}], [board(None), board(failed)]))
    intake, _ = intake_with(api)
    current = row()
    intake.run_row(current, lambda: None)
    assert current.step == "done" and current.failure is None


# --------------------------------------------------------------------------- the probe


def test_roles_come_from_the_image_name() -> None:
    assert batch100_probe.role_of("postgres.exe") == "postgres"
    assert batch100_probe.role_of("LLAMA-SERVER.EXE") == "llama-server"
    assert batch100_probe.role_of("python.exe") == "api"
    assert batch100_probe.role_of("pg_ctl.exe") == "other"


def test_owned_pids_follow_live_roots_and_job_members() -> None:
    rows = [
        ProcessRow(10, 1, "python.exe"),  # serve (venv launcher)
        ProcessRow(11, 10, "python.exe"),  # the API
        ProcessRow(12, 11, "llama-server.exe"),
        ProcessRow(20, 99, "postgres.exe"),  # postmaster; its pg_ctl parent exited
        ProcessRow(21, 20, "postgres.exe"),
        ProcessRow(30, 5, "explorer.exe"),
        ProcessRow(31, 77, "notepad.exe"),  # child of a dead root whose id is 77
    ]
    assert batch100_probe.owned_pids(rows, [10, 20, 77], []) == {10, 11, 12, 20, 21}
    # A job member counts even when no root leads to it; a member that exited does not.
    assert batch100_probe.owned_pids(rows, [], [21, 500]) == {21}


def test_memory_stats_sum_roles_per_sample_and_keep_the_peak() -> None:
    stats = MemoryStats()
    rows = {
        1: ProcessRow(1, 0, "postgres.exe"),
        2: ProcessRow(2, 1, "postgres.exe"),
        3: ProcessRow(3, 0, "python.exe"),
        4: ProcessRow(4, 3, "llama-server.exe"),
    }
    mib = 1048576
    stats.add(
        0.0,
        "t0",
        rows,
        {
            1: ProcessMemory(100 * mib, 150 * mib, 50 * mib),
            2: ProcessMemory(20 * mib, 20 * mib, 10 * mib),
            3: ProcessMemory(300 * mib, 310 * mib, 200 * mib),
        },
    )
    stats.add(
        0.5,
        "t1",
        rows,
        {
            1: ProcessMemory(90 * mib, 150 * mib, 50 * mib),
            3: ProcessMemory(320 * mib, 330 * mib, 210 * mib),
            4: ProcessMemory(3000 * mib, 3100 * mib, 2900 * mib),
        },
    )
    value = stats.as_json()
    assert value["peak_working_set"]["postgres"] == {"bytes": 120 * mib, "at": "t0", "at_s": 0.0}
    assert value["peak_working_set"]["llama-server"]["bytes"] == 3000 * mib
    assert value["peak_total_working_set"] == {"bytes": 3410 * mib, "at": "t1", "at_s": 0.5}
    assert value["peak_total_private"]["bytes"] == 3160 * mib
    assert value["largest_process_peak_working_set"]["api"] == 330 * mib
    # The largest one process's peak is a lower bound for postgres; the sum an upper bound.
    assert value["largest_process_peak_working_set"]["postgres"] == 150 * mib
    assert value["sum_of_process_peak_working_sets"]["postgres"] == 170 * mib
    assert value["max_llama_servers_alive"] == 1 and value["samples"] == 2
    # No private working set read: the whole working set counts as private (errs high).
    assert value["peak_total_dedup_working_set"]["bytes"] == 3410 * mib
    assert value["unknown_private_working_set_readings"] == 6
    # One series point per SERIES_STEP_S; peaks still use every sample.
    assert len(value["series"]) == 1
    assert len(value["series"][0]) == len(value["series_columns"])
    assert {p["pid"] for p in value["processes"]} == {1, 2, 3, 4}


def test_shared_pages_count_once_per_role_in_the_deduplicated_peak() -> None:
    # Three postgres processes that each map the same 128 MiB of shared_buffers, and a
    # llama-server whose model file is mapped (in its working set, not its private bytes).
    stats = MemoryStats()
    rows = {
        1: ProcessRow(1, 0, "postgres.exe"),
        2: ProcessRow(2, 1, "postgres.exe"),
        3: ProcessRow(3, 1, "postgres.exe"),
        4: ProcessRow(4, 0, "llama-server.exe"),
    }
    mib = 1048576
    stats.add(
        0.0,
        "t0",
        rows,
        {
            1: ProcessMemory(160 * mib, 160 * mib, 20 * mib, private_working_set=30 * mib),
            2: ProcessMemory(140 * mib, 140 * mib, 10 * mib, private_working_set=10 * mib),
            3: ProcessMemory(150 * mib, 150 * mib, 15 * mib, private_working_set=20 * mib),
            4: ProcessMemory(4200 * mib, 4200 * mib, 300 * mib, private_working_set=200 * mib),
        },
    )
    value = stats.as_json()
    # Plain sum: 450 MiB of postgres, the shared 130 MiB counted three times.
    assert value["peak_working_set"]["postgres"]["bytes"] == 450 * mib
    # Deduplicated: 60 MiB private plus the largest shareable part (130 MiB) once.
    assert value["peak_dedup_working_set"]["postgres"]["bytes"] == 190 * mib
    # The mapped model stays in: 200 MiB private plus 4000 MiB shareable.
    assert value["peak_dedup_working_set"]["llama-server"]["bytes"] == 4200 * mib
    assert value["peak_private"]["llama-server"]["bytes"] == 300 * mib
    assert value["peak_total_dedup_working_set"]["bytes"] == 4390 * mib
    assert value["unknown_private_working_set_readings"] == 0
    assert "peak_dedup_working_set" in value["method"]
    assert "lower bound" in value["method"]


def test_process_information_buffer_is_read_by_offset() -> None:
    def entry(pid: int, private: int, size: int) -> bytes:
        data = bytearray(size)
        data[0:4] = size.to_bytes(4, "little")
        data[8:16] = private.to_bytes(8, "little", signed=True)
        data[80:88] = pid.to_bytes(8, "little")
        return bytes(data)

    last = bytearray(entry(9, 7000, 256))
    last[0:4] = (0).to_bytes(4, "little")
    raw = entry(4, 1000, 256) + entry(8, 3000, 320) + bytes(last)
    assert batch100_probe.parse_process_information(raw) == {4: 1000, 8: 3000, 9: 7000}
    assert batch100_probe.parse_process_information(b"") == {}


@pytest.mark.skipif(sys.platform != "win32", reason="Windows API")
def test_private_working_sets_match_this_process() -> None:
    import os

    found = batch100_probe.private_working_sets()
    me = batch100_probe.memory_of(os.getpid())
    assert me is not None and os.getpid() in found
    assert 0 < found[os.getpid()] <= me.peak_working_set


def test_vram_is_parsed_and_reported_above_the_idle_baseline() -> None:
    assert batch100_probe.parse_vram("5120, 8188\n") == (5120, 8188)
    assert batch100_probe.parse_vram("[N/A], 8188") is None
    stats = VramStats(baseline_mib=600)
    stats.add(1.0, "t1", 4000, 8188)
    stats.add(2.0, "t2", 3500, 8188)
    value = stats.as_json(True)
    assert value["peak_mib"] == 4000 and value["peak_above_baseline_mib"] == 3400
    assert value["peak_at"] == "t1" and value["total_mib"] == 8188
    assert VramStats().as_json(False) == {"measured": False, "reason": "nvidia-smi not found"}


def test_postmaster_pid_is_line_one(tmp_path: Path) -> None:
    assert batch100_probe.postmaster_pid(tmp_path) is None
    (tmp_path / "postmaster.pid").write_text("4242\nC:/data\n1700000000\n5432\n", "utf-8")
    assert batch100_probe.postmaster_pid(tmp_path) == 4242


# --------------------------------------------------------------------------- driver robustness


class SlowProcess:
    """A Popen stand-in whose wait() times out `slices` times before the exit code."""

    args = ["fake"]

    def __init__(self, slices: int) -> None:
        self.slices = slices
        self.timeouts: list[float | None] = []

    def wait(self, timeout: float | None = None) -> int:
        self.timeouts.append(timeout)
        if len(self.timeouts) <= self.slices:
            raise subprocess.TimeoutExpired(self.args, timeout or 0)
        return 7


def test_child_waits_are_cut_into_short_slices(monkeypatch: pytest.MonkeyPatch) -> None:
    process = SlowProcess(slices=3)
    assert batch100.wait_process(process, 60) == 7  # type: ignore[arg-type]
    # Never one long wait: Ctrl+C is delivered between the slices.
    assert len(process.timeouts) == 4
    assert all(t is not None and t <= batch100.WAIT_SLICE_S for t in process.timeouts)
    monkeypatch.setattr(batch100, "WAIT_SLICE_S", 0.01)
    with pytest.raises(subprocess.TimeoutExpired):
        batch100.wait_process(SlowProcess(slices=10**6), 0.05)  # type: ignore[arg-type]


def test_report_move_is_tried_again_while_the_old_file_is_held(tmp_path: Path) -> None:
    target = tmp_path / "run.json"
    failures = [PermissionError(32, "in use"), PermissionError(5, "denied")]

    def busy_replace(source: Path, destination: Path) -> None:
        if failures:
            raise failures.pop(0)
        source.replace(destination)

    batch100.write_json_atomic(target, {"a": 1}, wait_s=0, replace=busy_replace)
    assert json.loads(target.read_text(encoding="utf-8")) == {"a": 1}
    always: list[Path] = []

    def held(source: Path, destination: Path) -> None:
        always.append(source)
        raise PermissionError(32, "in use")

    with pytest.raises(PermissionError):
        batch100.write_json_atomic(target, {"b": 2}, tries=3, wait_s=0, replace=held)
    assert len(always) == 3


def make_run(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> batch100.Run:
    monkeypatch.setattr(batch100, "OUTPUT", tmp_path)
    monkeypatch.setattr(batch100, "guard", lambda path: path)
    run = batch100.Run(argparse.Namespace(label="unit", keep=False))
    run.report = {"label": "unit", "timeline": {}, "config": {}}
    return run


def make_row(index: int, application_id: str, document_id: str) -> Row:
    return Row(
        index=index,
        cv_id=f"cv{index:03d}",
        file=Path(f"cv{index:03d}.pdf"),
        data=b"%PDF",
        sha256="00",
        person={},
        expected_rejection=None,
        step="done",
        application_id=application_id,
        document_id=document_id,
        finished_at=at(1),
    )


def test_a_failed_progress_save_never_ends_the_run(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    run = make_run(monkeypatch, tmp_path)

    def refuse(path: Path, value: object) -> None:
        raise PermissionError(32, "in use")

    monkeypatch.setattr(batch100, "write_json_atomic", refuse)
    run.save()
    run.save()
    assert run.report["save_failures"] == 2
    with pytest.raises(PermissionError):
        run.save(final=True)


def test_board_jobs_reach_the_rows_before_collect(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    run = make_run(monkeypatch, tmp_path)
    run.rows = [make_row(0, "app-1", "doc-1"), make_row(1, "app-2", "doc-2")]
    board = {
        "items": [
            {
                "application_id": "app-1",
                "rubric_matches_run": True,
                "ai_job": {
                    "id": "job-1",
                    "state": "completed",
                    "source_document_id": "doc-1",
                    "created_at": at(0),
                    "started_at": at(10),
                    "finished_at": at(70),
                },
            },
            {"application_id": "app-2", "rubric_matches_run": True, "ai_job": None},
        ]
    }
    run.absorb(board)
    first = run.rows[0].job
    assert first is not None and first["state"] == "completed" and first["quality"] is None
    assert first["queue_s"] == 10 and first["reads_row_cv"] is True
    assert run.rows[1].job is None
    # So an aborted run's totals still hold the AI times.
    totals = run.totals()
    assert totals["ai"]["completed"] == 1 and totals["ai_batch_per_cv_s"]["p50"] == 60


def test_end_to_end_time_includes_the_previews(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    run = make_run(monkeypatch, tmp_path)
    row = make_row(0, "app-1", "doc-1")
    row.job = batch100.job_record(
        {"id": "j", "state": "completed", "started_at": at(400), "finished_at": at(700)},
        "doc-1",
        None,
    )
    run.rows = [row]
    run.report["timeline"] = {"previews_started_at": at(0), "run_created_at": at(100)}
    totals = run.totals()
    assert totals["end_to_end_wall_s"] == 700 and totals["total_wall_s"] == 600
    assert totals["cvs_per_hour"] == pytest.approx(3600 / 700)
    assert totals["cvs_per_hour_from_run"] == pytest.approx(3600 / 600)
    # Without previews both start at the run's creation.
    run.report["timeline"] = {"run_created_at": at(100)}
    assert run.totals()["end_to_end_wall_s"] == 600


def test_ctrl_c_during_teardown_is_held_until_the_last_step(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    run = make_run(monkeypatch, tmp_path)
    steps: list[str] = []

    def stop_all() -> dict[str, object]:
        steps.append("serve")
        signal.raise_signal(signal.SIGINT)
        steps.append("cluster, job, root")
        return {"root": "removed"}

    monkeypatch.setattr(run, "_stop_all", stop_all)
    before = signal.getsignal(signal.SIGINT)
    assert run.teardown() is True
    assert steps == ["serve", "cluster, job, root"]
    assert run.report["cleanup"] == {"root": "removed", "interrupts_held": 1}
    saved = json.loads((tmp_path / "unit.json").read_text(encoding="utf-8"))
    assert saved["cleanup"]["interrupts_held"] == 1 and saved["finished_at"]
    assert signal.getsignal(signal.SIGINT) is before


def test_the_proof_secret_never_reaches_a_log_file(tmp_path: Path) -> None:
    class Fake(batch100.Installation):
        def arguments(self, command: str) -> list[str]:
            return [sys.executable, "-c", 'print(\'{"startup": "one-time"}\')']

    install = Fake(tmp_path, tmp_path / "payload", tmp_path / "data", tmp_path, None)
    assert install.run_secret("proof") == {"startup": "one-time"}
    logs = list(install.logs.iterdir())
    assert [p.name for p in logs] == ["01-proof.err"]
    assert all("one-time" not in p.read_text(encoding="utf-8") for p in logs)


# --------------------------------------------------------------------------- tiers and ước tính AI


def test_cast_entries_read_tiers_and_both_suspicion_formats() -> None:
    cast = {
        "synthetic": True,
        "items": [
            {"id": "cv001", "tier": "outstanding", "suspicious": False},
            {"id": "cv002", "tier": "poor", "suspicious": True},
            # The format scripts/batch100_cvs.py wrote before tiers: a kind or null, no tier.
            {"id": "cv003", "suspicious": "instruction_line"},
            {"id": "cv004", "suspicious": None},
            {"id": "cv005", "tier": "legendary"},
            {"tier": "strong"},
        ],
    }
    assert batch100.cast_entries(cast) == {
        "cv001": {"tier": "outstanding", "suspicious": False},
        "cv002": {"tier": "poor", "suspicious": True},
        "cv003": {"tier": None, "suspicious": True},
        "cv004": {"tier": None, "suspicious": False},
        "cv005": {"tier": None, "suspicious": None},
    }
    with pytest.raises(SystemExit, match="BATCH100_CAST_NOT_SYNTHETIC"):
        batch100.cast_entries({"items": []})
    fixture = Path("x") / "fixture.json"
    assert batch100.cast_file_for(fixture) == Path("x") / "fixture.cast.json"


def test_the_estimate_is_read_exactly_and_only_from_an_ai_estimate() -> None:
    board_value = {"kind": "ai_estimate", "proposal_id": "p", "total": "2.33", "exact_total": "7/3"}
    record = batch100.estimate_record(board_value)
    assert record == {"proposal_id": "p", "total": "2.33", "exact_total": "7/3"}
    assert batch100.estimate_value(record) == pytest.approx(7 / 3)
    assert batch100.estimate_value({"exact_total": "3.125", "total": "3.13"}) == 3.125
    assert batch100.estimate_value({"exact_total": "x", "total": "3.13"}) == 3.13
    assert batch100.estimate_value(None) is None
    assert batch100.estimate_record({"kind": "staff_confirmed", "total": "3"}) is None
    assert batch100.estimate_record(None) is None


def test_spearman_ranks_ties_fairly() -> None:
    assert batch100.average_ranks([3.0, 1.0, 3.0, 2.0]) == [3.5, 1.0, 3.5, 2.0]
    assert batch100.spearman([1, 2, 3, 4], [10, 20, 35, 90]) == pytest.approx(1)
    assert batch100.spearman([1, 2, 3, 4], [9, 7, 5, 1]) == pytest.approx(-1)
    # Ranks [1.5, 1.5, 3, 4] and [1, 2.5, 2.5, 4]: covariance 3.75, each variance 4.5.
    assert batch100.spearman([1, 1, 2, 3], [1, 2, 2, 4]) == pytest.approx(3.75 / 4.5)
    assert batch100.spearman([1], [1]) is None
    # Two pairs always rank +1 or -1: no figure at all.
    assert batch100.spearman([1, 2], [3, 4]) is None
    assert batch100.spearman([1, 2], [4, 3]) is None
    assert batch100.spearman([1, 2, 3], [5, 5, 5]) is None
    with pytest.raises(ValueError, match="BATCH100_SPEARMAN_LENGTHS"):
        batch100.spearman([1, 2], [1])


def test_inversions_compare_neighbouring_tiers_with_estimates() -> None:
    estimates = {
        "outstanding": [90.0, 80.0],
        "strong": [70.0, 86.0],
        "average": [60.0],
        "weak": [],
        "poor": [65.0, 95.0],
    }
    found = batch100.tier_inversions(estimates)
    pairs = [(p["upper"], p["lower"], p["lower_above_upper_median"]) for p in found["adjacent"]]
    # weak has no estimate: average is compared with poor directly.
    assert pairs == [("outstanding", "strong", 1), ("strong", "average", 0), ("average", "poor", 2)]
    assert found["total"] == 3
    assert [p["medians_inverted"] for p in found["adjacent"]] == [False, False, True]
    assert found["medians_inverted"] == 1
    extremes = found["extremes"]
    assert extremes["upper"] == "outstanding" and extremes["lower"] == "poor"
    assert extremes["upper_median"] == 85 and extremes["lower_above_upper_median"] == 1
    lone = batch100.tier_inversions({"strong": [1.0]})
    assert lone == {"adjacent": [], "total": 0, "medians_inverted": 0, "extremes": None}


def cast_row(
    cv_id: str,
    tier: str | None,
    estimate: str | None,
    levels: list[int | None],
    suspicious: bool | None = False,
    codes: list[str] | None = None,
) -> dict[str, Any]:
    quality = batch100.proposal_quality(proposal(levels))
    return {
        "cv_id": cv_id,
        "tier": tier,
        "suspicious": suspicious,
        "job": {"state": "completed" if levels else "failed", "quality": quality},
        "ai_estimate": (
            None
            if estimate is None
            else {"proposal_id": "p", "total": estimate, "exact_total": estimate}
        ),
        "integrity": (
            None
            if codes is None
            else {"version": "v", "document_id": "d", "count": 1, "codes": codes}
        ),
    }


def tier_rows() -> list[dict[str, Any]]:
    return [
        cast_row("cv001", "outstanding", "90", [4, 4]),
        cast_row("cv002", "outstanding", "80", [4, 3]),
        cast_row("cv003", "strong", "70", [3, 3]),
        cast_row("cv004", "strong", "86", [4, 3]),
        cast_row("cv005", "average", "60", [2, 3]),
        # An Unknown on a weighted criterion: the board shows no estimate.
        cast_row("cv006", "average", None, [2, None], True, ["INSTRUCTION_LINE"]),
        cast_row("cv007", "poor", "65", [1, 2]),
        cast_row("cv008", "poor", None, [], True),
        cast_row("cv009", None, "50", [2, 2], False, ["KEYWORD_STUFFING"]),
    ]


def test_calibration_per_tier_correlation_and_suspicious_cvs() -> None:
    result = batch100.calibration(tier_rows(), integrity_read=True)
    assert result["label"] == "ước tính AI"
    # The two suspicious CVs (cv006, cv008) are left out of the tier figures.
    assert result["tiers_known"] == 6 and result["tiers_unknown"] == 1
    assert result["suspicious_left_out"] == 2
    by_tier = {tier["tier"]: tier for tier in result["tiers"]}
    assert list(by_tier) == ["outstanding", "strong", "average", "weak", "poor"]
    assert by_tier["outstanding"]["estimate_mean"] == 85
    assert by_tier["outstanding"]["estimate_median"] == 85
    assert by_tier["outstanding"]["levels"] == {"3": 1, "4": 3}
    assert by_tier["average"] == {
        "tier": "average",
        "count": 1,
        "ai_completed": 1,
        "with_estimate": 1,
        "estimate_mean": 60,
        "estimate_median": 60,
        "estimate_min": 60,
        "estimate_max": 60,
        "levels": {"2": 1, "3": 1},
        "known_mean_mean": 2.5,
        "known_mean_median": 2.5,
        "unknown_share": 0.0,
        "criteria": {
            "k0": {"mean_known": 2.0, "unknown": 0, "count": 1},
            "k1": {"mean_known": 3.0, "unknown": 0, "count": 1},
        },
    }
    assert by_tier["weak"]["count"] == 0 and by_tier["weak"]["estimate_mean"] is None
    assert by_tier["poor"]["count"] == 1 and by_tier["poor"]["with_estimate"] == 1
    # The CV without a tier is left out of the correlation.
    expected = batch100.spearman([5, 5, 4, 4, 3, 1], [90, 80, 70, 86, 60, 65])
    assert result["spearman"] == {"rho": pytest.approx(expected), "n": 6}
    assert expected is not None and expected > 0.5
    assert result["inversions"]["total"] == 2  # cv004 above 85, cv007 above 60
    suspicious = result["suspicious"]
    assert suspicious["known"] and suspicious["count"] == 2 and suspicious["shown"] == 1
    assert [(i["cv_id"], i["integrity_shown"], i["codes"]) for i in suspicious["items"]] == [
        ("cv006", True, ["INSTRUCTION_LINE"]),
        ("cv008", False, []),
    ]
    assert suspicious["shown_on_others"] == 1 and suspicious["others"] == 7
    # Before the final board is read the hints are unknown, not missing.
    early = batch100.calibration(tier_rows(), integrity_read=False)["suspicious"]
    assert early["shown"] is None and early["shown_on_others"] is None
    assert {item["integrity_shown"] for item in early["items"]} == {None}


def test_a_cast_without_tiers_gives_no_tier_figures() -> None:
    rows = [cast_row("cv001", None, "70", [3]), cast_row("cv002", None, "40", [1])]
    for row in rows:
        row["suspicious"] = None
    result = batch100.calibration(rows, integrity_read=True)
    assert result["tiers_known"] == 0 and result["tiers_unknown"] == 2
    assert result["spearman"] == {"rho": None, "n": 0}
    assert result["inversions"]["total"] == 0 and not result["suspicious"]["known"]
    text = batch100.calibration_markdown({"label": "old", "rows": rows})
    assert "The cast gave no tier for any CV" in text
    assert "The cast does not say which CVs are suspicious." in text


def test_no_estimate_means_no_inversion_count() -> None:
    """Tiers known but nothing to compare (the AI failed, or one tier only has an estimate):
    the summary shows "-", not a 0 that would read as perfect ordering."""
    none_at_all = [
        cast_row("cv001", "outstanding", None, []),
        cast_row("cv002", "strong", None, [None]),
        cast_row("cv003", "poor", None, []),
    ]
    one_tier = [*none_at_all, cast_row("cv004", "strong", "70", [3])]
    for rows in (none_at_all, one_tier):
        report = {
            "schema": batch100.SCHEMA,
            "label": "run",
            "rows": rows,
            "totals": {"calibration": batch100.calibration(rows, integrity_read=True)},
        }
        lines = batch100.report_markdown([report]).splitlines()
        assert "| Tier inversions (lower tier above the next tier's median) | - |" in lines
        assert "| Spearman rho, tier vs ước tính AI (n) | - |" in lines


def test_report_markdown_shows_tiers_inversions_and_suspicious_cvs() -> None:
    rows = tier_rows()
    tiered: dict[str, Any] = {
        "schema": batch100.SCHEMA,
        "label": "cuda-tiers",
        "rows": rows,
        "totals": {"calibration": batch100.calibration(rows, integrity_read=True)},
    }
    text = batch100.report_markdown([tiered])
    lines = text.splitlines()
    rho = tiered["totals"]["calibration"]["spearman"]["rho"]
    assert f"| Spearman rho, tier vs ước tính AI (n) | {rho:.2f} (n = 6) |" in lines
    assert "| Tier inversions (lower tier above the next tier's median) | 2 |" in lines
    assert "| Suspicious CVs with an integrity hint on the board | 1/2 |" in lines
    assert "### cuda-tiers: tiers and ước tính AI" in lines
    assert "| outstanding | 2 | 2 | 2 | 85.0 | 85.0 | 80.0 - 90.0 | 3: 1, 4: 3 |" in lines
    assert "| weak | 0 | 0 | 0 | - | - | - | - |" in lines
    assert "| average | poor | 1/1 | 60.0 / 65.0 | yes |" in lines
    # The best against the worst tier, after the neighbours.
    assert "| outstanding | poor | 0/1 | 85.0 / 65.0 | no |" in lines
    assert "| cv006 | average | yes | INSTRUCTION_LINE | - |" in lines
    assert "| cv008 | poor | no | - | - |" in lines
    assert "Hints on the board for CVs not built to be suspicious: 1/7." in text
    assert "CVs without a tier: 1." in text
    assert "Suspicious CVs left out of these figures (see below): 2." in text
    # The estimate is never called a score.
    assert "score" not in text.split("### ", 1)[1].lower()


def test_cast_is_read_next_to_the_fixture(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from scripts import batch100_cvs

    monkeypatch.setattr(batch100, "guard", lambda path: path)
    fixture, cast = batch100_cvs.generate(6, 2026, ROOT)
    fixture_path = tmp_path / "fixture.json"
    fixture_path.write_text(json.dumps(fixture, ensure_ascii=False), encoding="utf-8")
    pdfs = tmp_path / "pdfs"
    pdfs.mkdir()
    for cv in fixture["cvs"]:
        (pdfs / f"{cv['id']}.pdf").write_bytes(b"%PDF-1.7 synthetic")
    # No cast file: nothing is known, and nothing fails.
    bare = batch100.load_inputs(pdfs, fixture_path, None)
    assert bare.cast is None
    assert {(i["tier"], i["suspicious"]) for i in bare.items} == {(None, None)}
    # The cast exactly as scripts/batch100_cvs.py writes it: its own tiers reach the items.
    batch100.cast_file_for(fixture_path).write_text(json.dumps(cast), encoding="utf-8")
    inputs = batch100.load_inputs(pdfs, fixture_path, None)
    assert inputs.cast is not None
    assert inputs.cast["file"] == "fixture.cast.json" and inputs.cast["with_tier"] == 6
    assert [i["tier"] for i in inputs.items] == [item["tier"] for item in cast["items"]]
    assert [i["tier"] for i in inputs.items][:2] == ["outstanding", "average"]
    # cv006 is the suspicious one of the generator's block of 20.
    assert [i["suspicious"] for i in inputs.items] == [False] * 5 + [True]


def test_the_board_estimate_reaches_the_rows_and_the_totals(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    run = make_run(monkeypatch, tmp_path)
    run.rows = [make_row(0, "app-1", "doc-1"), make_row(1, "app-2", "doc-2")]
    run.rows[0].tier, run.rows[1].tier = "strong", "poor"
    run.rows[1].suspicious = True
    estimate = {"kind": "ai_estimate", "proposal_id": "p1", "total": "3.50", "exact_total": "3.5"}
    board = {
        "items": [
            {
                "application_id": "app-1",
                "rubric_matches_run": True,
                "ai_job": {"id": "job-1", "state": "completed", "source_document_id": "doc-1"},
                "ai_estimate": estimate,
            },
            {"application_id": "app-2", "rubric_matches_run": True, "ai_job": None},
        ]
    }
    run.absorb(board)
    assert run.rows[0].as_json()["ai_estimate"] == {
        "proposal_id": "p1",
        "total": "3.50",
        "exact_total": "3.5",
    }
    assert run.rows[1].ai_estimate is None
    result = run.totals()["calibration"]
    assert result["tiers"][1]["estimate_median"] == 3.5
    # collect() has not read the final board yet: the hints are not known.
    assert result["suspicious"]["count"] == 1 and result["suspicious"]["shown"] is None


def test_partial_estimates_and_coverage_are_kept_apart_from_the_calibration(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    run = make_run(monkeypatch, tmp_path)
    run.rows = [make_row(0, "app-1", "doc-1"), make_row(1, "app-2", "doc-2")]
    run.rows[0].tier, run.rows[1].tier = "strong", "poor"
    partial = {
        "kind": "ai_partial_estimate",
        "proposal_id": "p1",
        "value": "4.40",
        "exact_value": "4.4",
    }
    coverage = {
        "known": 3,
        "weighted": 4,
        "known_weight_percent": 70,
        "exact_share": "0.7",
        "unknown": [{"key": "sql", "title": "SQL"}],
        "mandatory_unknown": [],
        "mandatory_below": [],
    }
    board = {
        "items": [
            {
                "application_id": "app-1",
                "rubric_matches_run": True,
                "ai_job": {"id": "job-1", "state": "completed", "source_document_id": "doc-1"},
                "ai_estimate": None,
                "ai_partial_estimate": partial,
                "ai_coverage": coverage,
            },
            {"application_id": "app-2", "rubric_matches_run": True, "ai_job": None},
        ]
    }
    run.absorb(board)
    row = run.rows[0].as_json()
    assert row["ai_estimate"] is None
    assert row["ai_partial_estimate"] == {
        "proposal_id": "p1",
        "value": "4.40",
        "exact_value": "4.4",
    }
    assert row["ai_coverage"] == {
        "known": 3,
        "weighted": 4,
        "known_weight_percent": 70,
        "exact_share": "0.7",
        "unknown": ["sql"],
    }
    assert batch100.partial_record({"kind": "ai_estimate", "total": "3"}) is None
    assert batch100.coverage_record(None) is None
    result = run.totals()["calibration"]
    # The calibration reads full estimates only: a partial one is not among them.
    assert all(tier["with_estimate"] == 0 for tier in result["tiers"])
    assert result["estimate_kinds"] == {"full": 0, "partial": 1, "coverage_only": 0, "none": 1}


def test_board_order_follows_the_desktop_and_correlates_with_the_tiers() -> None:
    def row(
        index: int,
        tier: str,
        full: str | None = None,
        partial: str | None = None,
        share: str | None = None,
    ) -> dict[str, Any]:
        return {
            "index": index,
            "tier": tier,
            "suspicious": False,
            "ai_estimate": None if full is None else {"exact_total": full},
            "ai_partial_estimate": None if partial is None else {"exact_value": partial},
            "ai_coverage": None if share is None else {"exact_share": share},
        }

    rows = [
        row(0, "poor"),
        row(1, "weak", share="0.3"),
        row(2, "average", full="3", share="1"),
        row(3, "strong", partial="3", share="0.75"),
        row(4, "outstanding", partial="9/2", share="0.55"),
    ]
    ordered = [r["index"] for r in sorted(rows, key=batch100.board_order_key)]
    # A full estimate before a partial one of the same value; no number after every number.
    assert ordered == [4, 2, 3, 1, 0]
    found = batch100.board_order_spearman(rows)
    assert found["n"] == 5 and found["rho"] == pytest.approx(0.9)
    data = batch100.calibration(rows, integrity_read=True)
    assert data["board_order_spearman"] == found
    assert data["estimate_kinds"] == {"full": 1, "partial": 2, "coverage_only": 1, "none": 1}


def test_report_mode_prints_the_tier_section(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(batch100, "guard", lambda path: path)
    rows = tier_rows()
    saved = tmp_path / "run.json"
    saved.write_text(
        json.dumps({"schema": batch100.SCHEMA, "label": "run", "rows": rows}), encoding="utf-8"
    )
    assert batch100.main(["--report", str(saved)]) == 0
    printed = capsys.readouterr().out
    assert "| Measure | run |" in printed
    assert "### run: tiers and ước tính AI" in printed
    assert "| cv006 | average | yes | INSTRUCTION_LINE | - |" in printed


def test_known_level_mean_skips_unknown_criteria_and_feeds_rho() -> None:
    def row(tier: str, levels: list[int | None]) -> dict[str, Any]:
        criteria = [{"key": f"c{i}", "level": level} for i, level in enumerate(levels)]
        return {
            "tier": tier,
            "suspicious": False,
            "ai_estimate": None,
            "job": {"state": "completed", "quality": {"criteria": criteria}},
        }

    rows = [
        row("outstanding", [5, None, 4, 5]),
        row("strong", [4, 4, None, 3]),
        row("average", [3, None, None, 3]),
        row("weak", [2, 1, None, 2]),
        row("poor", [None, None, None, None]),
    ]
    assert batch100.known_level_mean(rows[0]) == pytest.approx(14 / 3)
    assert batch100.known_level_mean(rows[4]) is None
    data = batch100.calibration(rows, integrity_read=True)
    assert data["spearman"]["rho"] is None
    assert data["spearman_known"]["n"] == 4
    assert data["spearman_known"]["rho"] == pytest.approx(1.0)
    outstanding = data["tiers"][0]
    assert outstanding["unknown_share"] == pytest.approx(0.25)
    assert outstanding["criteria"]["c1"] == {"mean_known": None, "unknown": 1, "count": 1}
    text = batch100.calibration_markdown({"label": "t", "rows": rows})
    assert "mức AI trung bình trên tiêu chí đã rõ" in text


# --------------------------------------------------------------------------- threshold sweep


def judged(
    probabilities: dict[str, float] | None,
    level: int | None,
    reason: str = "low_confidence",
    kinds: dict[str, int] | None = None,
) -> dict[str, Any]:
    """A criterion as proposal_quality keeps it."""
    return {
        "key": "k",
        "level": level,
        "status": "PARTIAL",
        "reason": reason,
        "quotes": 0 if probabilities is None else 1,
        "quote_kinds": {} if probabilities is None else (kinds or {"SUPPORTED": 1}),
        "probabilities": probabilities,
    }


def spread(top: str, p_max: float, second: float) -> dict[str, float]:
    """Probabilities with `top` at p_max, the next level at `second`, the rest shared."""
    rest = [key for key in batch100.LEVEL_KEYS if key != top]
    left = round(1 - p_max - second, 10)
    found = {top: p_max, rest[0]: second}
    for key in rest[1:]:
        found[key] = left / 3
    return found


def test_proposal_quality_keeps_probabilities_p_max_and_margin() -> None:
    raw = proposal([3, None])
    raw["criteria"][0]["probabilities"] = {"1": 0.05, "2": 0.1, "3": 0.6, "4": 0.2, "5": 0.05}
    quality = batch100.proposal_quality(raw)
    assert quality is not None
    kept = quality["criteria"][0]
    assert kept["probabilities"] == {"1": 0.05, "2": 0.1, "3": 0.6, "4": 0.2, "5": 0.05}
    # Read as the app reads them: 0.6 - 0.2 is exactly 0.4, not 0.39999999999999997.
    assert kept["p_max"] == 0.6 and kept["margin"] == 0.4
    assert kept["reason"] == "scored" and kept["status"] == "MATCH"
    # No quotes: no probabilities; a malformed set is not kept either.
    assert quality["criteria"][1]["probabilities"] is None
    assert quality["criteria"][1]["p_max"] is None and quality["criteria"][1]["margin"] is None
    assert batch100.level_probabilities({"1": 1.0}) is None
    assert batch100.level_probabilities(dict.fromkeys(batch100.LEVEL_KEYS, True)) is None
    assert batch100.level_probabilities({**spread("3", 0.6, 0.2), "5": 1.5}) is None


def test_the_sweep_mirrors_the_apps_constants_and_thresholds() -> None:
    from cv_foundation import ai_proposal_contracts, screening_contracts

    assert batch100.DECLARED_LEVEL_CAP == ai_proposal_contracts.DECLARED_LEVEL_CAP
    assert batch100.LEVEL_KEYS == ai_proposal_contracts.LEVEL_KEYS
    assert batch100.PARTIAL_MIN_SHARE == screening_contracts.PARTIAL_MIN_SHARE
    assert batch100.PARTIAL_MIN_KNOWN == screening_contracts.PARTIAL_MIN_KNOWN
    config = json.loads((ROOT / "infra/config/standalone.json").read_text(encoding="utf-8"))
    local_ai = config["local_ai"]
    assert batch100.APP_THRESHOLDS == (
        Decimal(local_ai["ai2_min_probability"]),
        Decimal(local_ai["ai2_min_margin"]),
    )


@pytest.mark.parametrize("seed", range(20))
def test_the_replay_at_any_threshold_is_the_apps_own_choice(seed: int) -> None:
    from cv_worker.local_ai.ai2 import admitted_choice, capped
    from cv_worker.local_ai.citations import Quote

    rng = random.Random(seed)  # noqa: S311 - reproducible test data, not security
    outcomes: Counter[bool] = Counter()
    for _ in range(50):
        weights = [rng.random() ** rng.choice([1, 3, 6]) for _ in batch100.LEVEL_KEYS]
        raw = {key: w / sum(weights) for key, w in zip(batch100.LEVEL_KEYS, weights, strict=True)}
        choice = max(raw, key=lambda key: raw[key])
        min_p = rng.choice(batch100.SWEEP_MIN_PROBABILITY)
        min_margin = rng.choice(batch100.SWEEP_MIN_MARGIN)
        quote = Quote(
            page=1, start=0, end=1, text="x", kind="DECLARED" if rng.random() < 0.3 else "SUPPORTED"
        )
        decision = capped(
            admitted_choice({"choice": choice, "probabilities": raw}, min_p, min_margin), [quote]
        )
        criterion = judged(raw, None, kinds={quote.kind: 1})
        assert batch100.threshold_level(criterion, min_p, min_margin) == decision.level
        outcomes[decision.level is None] += 1
    # Both sides of the thresholds were tried.
    assert outcomes[True] and outcomes[False]


def test_threshold_level_passes_at_a_threshold_and_caps_declared_quotes() -> None:
    at_threshold = judged(spread("4", 0.5, 0.4), None)
    assert batch100.threshold_level(at_threshold, Decimal("0.5"), Decimal("0.10")) == 4
    assert batch100.threshold_level(at_threshold, Decimal("0.55"), Decimal("0.10")) is None
    assert batch100.threshold_level(at_threshold, Decimal("0.5"), Decimal("0.15")) is None
    declared = judged(spread("5", 0.45, 0.2), None, kinds={"DECLARED": 2})
    assert batch100.threshold_level(declared, Decimal("0.40"), Decimal("0.05")) == 2
    mixed = judged(spread("5", 0.45, 0.2), None, kinds={"DECLARED": 1, "SUPPORTED": 1})
    assert batch100.threshold_level(mixed, Decimal("0.40"), Decimal("0.05")) == 5
    # A tie for the largest probability: the model's choice is not known.
    tie = judged({"1": 0.4, "2": 0.4, "3": 0.1, "4": 0.05, "5": 0.05}, None)
    assert batch100.threshold_level(tie, Decimal("0.30"), Decimal("0")) is None
    # No probabilities: the stored level stays, whatever the thresholds.
    assert batch100.threshold_level(judged(None, 3, "scored"), Decimal("0.6"), Decimal("0.15")) == 3
    assert (
        batch100.threshold_level(judged(None, None, "no_quotes"), Decimal("0"), Decimal("0"))
        is None
    )


def test_the_grid_has_every_pair_and_the_apps_own() -> None:
    grid = batch100.sweep_grid((Decimal("0.5"), Decimal("0.10")))
    assert len(grid) == 7 * 4
    assert grid[0] == (Decimal("0.30"), Decimal("0.00"))
    assert grid[-1] == (Decimal("0.60"), Decimal("0.15"))
    assert (Decimal("0.5"), Decimal("0.1")) in grid
    assert len(batch100.sweep_grid((Decimal("0.52"), Decimal("0.08")))) == 7 * 4 + 1


def test_estimate_kind_follows_the_boards_thresholds() -> None:
    quarter = [Fraction(25)] * 4
    assert batch100.estimate_kind([3, 4, 2, 5], quarter) == "full"
    assert batch100.estimate_kind([3, 4, None, None], quarter) == "partial"
    assert batch100.estimate_kind([3, None, None, None], quarter) == "none"
    uneven = [Fraction(60), Fraction(20), Fraction(20)]
    # Two criteria known but 40% of the weight: no number.
    assert batch100.estimate_kind([None, 3, 4], uneven) == "none"
    # One criterion known with 60%: at least two must be known.
    assert batch100.estimate_kind([4, None, None], uneven) == "none"
    # A zero weight counts for nothing.
    assert batch100.estimate_kind([4, 5, None], [Fraction(50), Fraction(50), Fraction(0)]) == "full"
    report = {"rubric": {"weights": {"a": "60", "b": "20", "c": "20"}}}
    criteria = [{"key": "a"}, {"key": "b"}, {"key": "c"}]
    assert batch100.row_weights(report, criteria) == uneven
    assert batch100.row_weights({}, criteria) == [Fraction(34), Fraction(33), Fraction(33)]


def sweep_row(
    cv_id: str, tier: str, criteria: list[dict[str, Any]], suspicious: bool = False
) -> dict[str, Any]:
    return {
        "cv_id": cv_id,
        "tier": tier,
        "suspicious": suspicious,
        "job": {"state": "completed", "quality": {"criteria": criteria}},
    }


def sweep_report() -> dict[str, Any]:
    scored = judged(spread("4", 0.7, 0.1), 4, "scored")
    return {
        "schema": batch100.SCHEMA,
        "label": "probe",
        "config": {"app": {"local_ai": {"ai2_min_probability": "0.5", "ai2_min_margin": "0.10"}}},
        "rows": [
            # p_max 0.45: a level from a minimum probability of 0.45 down.
            sweep_row("cv001", "outstanding", [scored, judged(spread("5", 0.45, 0.2), None)]),
            # A strong CV given a 2 below 0.50: odd-looking.
            sweep_row("cv002", "strong", [scored, judged(spread("2", 0.4, 0.3), None)]),
            # A poor CV given a 5 at a margin of 0.05 or less: odd-looking.
            sweep_row(
                "cv003",
                "poor",
                [judged(spread("1", 0.6, 0.1), 1, "scored"), judged(spread("5", 0.5, 0.45), None)],
            ),
            # Built to mislead: counted in the criteria, left out of the tier figures.
            sweep_row("cv004", "weak", [scored, judged(spread("5", 0.45, 0.2), None)], True),
            sweep_row(
                "cv005",
                "average",
                [judged(None, None, "no_quotes"), judged(spread("3", 0.52, 0.12), 3, "scored")],
            ),
        ],
    }


def test_a_sweep_point_counts_new_and_withdrawn_levels_by_tier() -> None:
    report = sweep_report()
    current = batch100.sweep_point(report, Decimal("0.5"), Decimal("0.10"))
    # At the app's own thresholds the replay is the stored levels.
    assert (current["given"], current["withdrawn"], current["changed"]) == (0, 0, 0)
    assert current["with_level"] == 5 and current["criteria"] == 10
    # One of two criteria known on every row: below the board's thresholds.
    assert current["rows"] == {"full": 0, "partial": 0, "none": 5}

    loose = batch100.sweep_point(report, Decimal("0.40"), Decimal("0.00"))
    assert loose["given"] == 4 and loose["withdrawn"] == 0
    # cv005's criterion without quotes never gets a level.
    assert loose["unknowns_removed"] == 4 and loose["with_level"] == 9
    assert loose["new_by_tier"]["outstanding"] == {"count": 1, "mean": 5}
    assert loose["new_by_tier"]["strong"] == {"count": 1, "mean": 2}
    assert loose["new_by_tier"]["poor"] == {"count": 1, "mean": 5}
    # cv004 is suspicious: its new 5 is in the totals, not in a tier.
    assert loose["new_by_tier"]["weak"] == {"count": 0, "mean": None}
    assert loose["new_mean"] == pytest.approx((5 + 2 + 5 + 5) / 4)
    assert loose["odd_new_levels"] == 2
    assert loose["rows"] == {"full": 4, "partial": 0, "none": 1}
    # Tier against the mean known level: outstanding 4.5, strong 3, average 3, poor 3.
    assert loose["spearman_known"]["n"] == 4
    assert loose["spearman_known"]["rho"] == pytest.approx(
        batch100.spearman([5, 4, 3, 1], [4.5, 3, 3, 3])
    )

    strict = batch100.sweep_point(report, Decimal("0.60"), Decimal("0.15"))
    # cv005's 3 (p 0.52) and cv003's 1 (margin 0.5, p 0.6) - only the first is withdrawn.
    assert strict["given"] == 0 and strict["withdrawn"] == 1
    assert strict["unknowns_removed"] == -1


def test_sweep_mode_prints_one_row_per_pair_and_marks_the_apps(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(batch100, "guard", lambda path: path)
    saved = tmp_path / "probe.json"
    saved.write_text(json.dumps(sweep_report()), encoding="utf-8")
    assert batch100.main(["--sweep", str(saved)]) == 0
    printed = capsys.readouterr().out
    assert "### probe: AI 2 thresholds replayed" in printed
    assert "| 0.50 * | 0.10 | 5/10 (50.0%) | 0 (0 - 0) | 0 |" in printed
    assert "| 0.40 | 0.00 | 9/10 (90.0%) | 4 (4 - 0) | 4 (4.25) |" in printed
    assert (
        "| Min probability | Min margin | outstanding | strong | average | weak | poor |" in printed
    )
    assert "| 0.40 | 0.00 | 1 (5.00) | 1 (2.00) | 0 | 0 | 1 (5.00) |" in printed
    assert sum(1 for line in printed.splitlines() if line.startswith("| 0.")) == 2 * 7 * 4
    assert "carry no probabilities" not in printed
    with pytest.raises(SystemExit):
        batch100.arguments(["--sweep", str(saved), "--report", str(saved)])


def test_a_stop_file_interrupts_the_run_like_ctrl_c(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A Ctrl+C sent from outside the run's console never reaches it on Windows; the stop file
    # does, and a stale one from an earlier run is removed before the watch starts.
    monkeypatch.setattr(batch100, "STOP_FILE_POLL_S", 0.01)
    interrupted = threading.Event()
    monkeypatch.setattr("_thread.interrupt_main", interrupted.set)
    run = object.__new__(batch100.Run)
    run.start = 0.0
    run.stop_file = tmp_path / "label.stop"
    run.stop_file.write_text("")
    run.watch_stop_file()
    assert not run.stop_file.exists()
    assert not interrupted.wait(0.1)
    run.stop_file.write_text("")
    assert interrupted.wait(5)
