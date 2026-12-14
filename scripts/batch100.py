"""Measure one batch of up to 200 synthetic CVs through the installed application, end to end.

    uv run --offline python -m scripts.batch100 --pdfs DIR --fixture JSON --label LABEL
        [--device cpu|cuda|auto] [--cvs N] [--source FOLDER] [--postgres-bin FOLDER]
        [--no-preview] [--rescore] [--keep]
    uv run --offline python -m scripts.batch100 --report A.json [B.json]
    uv run --offline python -m scripts.batch100 --sweep A.json

The run builds a throwaway standalone installation in the temporary folder (the payload of
scripts/standalone_payload.py, the llama.cpp runtimes and the two models copied from
`--source`, default `.local` of this checkout), starts `serve`, creates the first
administrator with the one-time proof (the password lives only in this process), and then
calls the staff API exactly as the desktop's batch intake does (apps/desktop/src/screening:
orchestrator.ts, client.ts, intake-dialog.tsx), one CV at a time with the same retry budgets.
While it runs, a thread reads the board every `board_poll_ms` like the board screen, and two
samplers record the memory of every owned process (scripts/batch100_probe.py) and the VRAM.

The report is `.local/batch100/<label>.json` (schema batch100-v1), rewritten whole after each
CV, so a crash keeps what was measured. Every process the run starts sits in a job object that
dies with this process; the run stops the API and PostgreSQL itself first, then deletes the
temporary folder unless `--keep`. `--report` prints a markdown table of one or more reports.
To stop a run cleanly from anywhere (another terminal, a scheduled task), create the file
`.local/batch100/<label>.stop`: the run stops as on Ctrl+C, reports `aborted`, stops the API and
PostgreSQL and removes the temporary folder. A Ctrl+C sent from outside the run's own console
does not reach it on Windows.

Inputs: `--pdfs` holds the CV PDFs and the manifest.json of scripts/demo_pdfs.mjs (file,
fixture, display_name, email, sha256; optional phone and expected_rejection, a code the run is
expected to end with for that CV). `--fixture` is the ai_check fixture the PDFs came from; its
criteria become the rubric. When the cast file of scripts/batch100_cvs.py sits next to the
fixture (`<stem>.cast.json`), each CV's tier and suspicious flag are read from it, and the
report adds `totals.calibration`: per tier the ước tính AI of the board (the AI proposal's
levels totalled on the rubric, never a score), its rank correlation with the tiers, tiers out
of order, and whether each suspicious CV got an integrity hint on the board. Everything is
synthetic.

Each proposal keeps, per criterion, AI 2's probabilities for levels 1-5 with the p_max and
margin its thresholds read, the reason and the status (no CV text). `--sweep` replays a grid of
thresholds on them (sweep_markdown): how many Chưa rõ would get a level, at which levels and
tiers, and what the board would then estimate. It never changes the app's thresholds.
"""

from __future__ import annotations

import _thread
import argparse
import contextlib
import hashlib
import io
import itertools
import json
import math
import os
import platform
import re
import secrets
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import unicodedata
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from fractions import Fraction
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx

from scripts import batch100_probe as probe
from scripts.demo_paths import ROOT, guard

SCHEMA = "batch100-v1"
OUTPUT = ROOT / ".local" / "batch100"
STOP_FILE_POLL_S = 2.0
LABEL = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
DEVICES = ("auto", "cpu", "cuda")
# settings.py bounds screening.max_files_per_batch to 1..200.
MAX_CVS = 200
DEFAULT_POSTGRES_BIN = Path("C:/Program Files/PostgreSQL/18/bin")
CPU_MANIFEST = "model-manifest.json"
CUDA_MANIFEST = "model-manifest-cuda.json"
SYNTHETIC = "(giả định)"
LOGIN_NAME = "quantri-batch100"

# apps/desktop/src/screening/orchestrator.ts intakeTiming, and intake-dialog.tsx previews.
BUSY_RETRY_S = 3.0
BUSY_TRIES = 40
UPLOAD_BUSY_TRIES = 200
EXTRACTION_POLL_S = 2.0
EXTRACTION_POLLS = 200
AI_BUSY_RETRY_S = 15.0
AI_BUSY_TRIES = 240
PREVIEW_BUSY_TRIES = 40
PREVIEW_BUSY_WAIT_S = 1.5
# screening/client.ts: pages of a candidate's PDFs read before the upload gives up.
PDF_PAGES = 20
SLOT_BUSY = ("PDF_EXTRACTION_BUSY", "PDF_UPLOAD_BUSY")
TERMINAL = ("completed", "failed")
# The retention of the default policies, less the margin demo_seed keeps.
CONSENT_FOR = timedelta(days=7) - timedelta(hours=1)
# documents/timeouts.ts: 2 minutes plus 1 s per 32 KiB, never below the control timeout.
TRANSFER_CAP_S = 600.0

# Waits of the driver itself, not of the desktop.
READY_TIMEOUT_S = 180.0
AI_READY_TIMEOUT_S = 1200.0
COMMAND_TIMEOUT_S = 900.0
IMPORT_TIMEOUT_S = 3600.0
SERVE_STOP_S = 60.0
PROGRESS_EVERY_S = 60.0
# A wait on a child is cut into slices this long, so Ctrl+C reaches the driver between them
# (one long WaitForSingleObject on Windows cannot be interrupted).
WAIT_SLICE_S = 0.5
# Moving the report over the old one: tries, and the wait between them.
REPLACE_TRIES = 10
REPLACE_WAIT_S = 0.2


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


def parse_time(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


# --------------------------------------------------------------------------- pure logic


def percentile(values: Sequence[float], share: float) -> float | None:
    """The nearest-rank percentile (as scripts/rubric_assist_check.py): the smallest value at
    or above `share` of the values."""
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(share * len(ordered)) - 1)]


def latency_summary(values: Sequence[float]) -> dict[str, Any]:
    return {
        "count": len(values),
        "p50": percentile(values, 0.5),
        "p95": percentile(values, 0.95),
        "max": max(values) if values else None,
    }


def board_summary(samples: Sequence[dict[str, Any]], bucket: int = 10) -> dict[str, Any]:
    """Board read latency overall, per purpose, and against the number of rows (buckets of
    `bucket` rows: 0-9, 10-19, ...). A read that failed counts in `failures` only."""
    ok = [s for s in samples if s.get("code") is None]
    failures = Counter(str(s.get("code")) for s in samples if s.get("code") is not None)
    by_purpose: dict[str, list[float]] = {}
    by_rows: dict[int, list[float]] = {}
    for sample in ok:
        by_purpose.setdefault(str(sample["purpose"]), []).append(float(sample["ms"]))
        rows = int(sample.get("rows") or 0)
        by_rows.setdefault(rows // bucket * bucket, []).append(float(sample["ms"]))
    return {
        **latency_summary([float(s["ms"]) for s in ok]),
        "failures": dict(sorted(failures.items())),
        "max_rows": max((int(s.get("rows") or 0) for s in ok), default=0),
        "by_purpose": {name: latency_summary(v) for name, v in sorted(by_purpose.items())},
        "by_rows": [
            {"rows_from": start, "rows_to": start + bucket - 1, **latency_summary(values)}
            for start, values in sorted(by_rows.items())
        ],
    }


def ai_batches(jobs: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """The AI runner's batches, found from the job times.

    The runner (apps/api/src/cv_api/ai_assessments.py) claims a batch's jobs one by one, each
    claim its own transaction with started_at = clock_timestamp(), so no two jobs share a
    started_at. It claims every job of a batch before it evaluates any of them, and records
    every outcome of a batch before it claims the next one (_loop: _settle, then _next/_run).
    So, in started_at order, a job opens a new batch exactly when its started_at is later than
    every finished_at of the batch so far.

    A batch's wall time runs from its first claim to its last finish (both model loads and
    every AI 1 and AI 2 run of the batch); per CV is that over the batch's size. Its finished_at
    say nothing per CV: AI 2 outcomes of a batch are all recorded together at its end.
    `idle_before_s` is the wait since the previous batch ended (the queue was empty)."""
    timed = sorted(
        (
            (started, finished, job)
            for job in jobs
            if (started := parse_time(job.get("started_at"))) is not None
            and (finished := parse_time(job.get("finished_at"))) is not None
        ),
        key=lambda entry: entry[0],
    )
    groups: list[list[tuple[datetime, datetime, dict[str, Any]]]] = []
    last_finish: datetime | None = None
    for started, finished, job in timed:
        if last_finish is None or started > last_finish:
            groups.append([])
            last_finish = finished
        groups[-1].append((started, finished, job))
        last_finish = max(last_finish, finished)
    batches: list[dict[str, Any]] = []
    previous_end: datetime | None = None
    for members in groups:
        first = members[0][0]
        last = max(finished for _, finished, _ in members)
        wall = (last - first).total_seconds()
        batches.append(
            {
                "started_at": first.isoformat(),
                "finished_at": last.isoformat(),
                "size": len(members),
                "completed": sum(1 for _, _, job in members if job.get("state") == "completed"),
                "wall_s": wall,
                "per_cv_s": wall / len(members),
                "idle_before_s": (
                    None if previous_end is None else (first - previous_end).total_seconds()
                ),
            }
        )
        previous_end = last
    return batches


def ai_throughput(batches: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Completed jobs per hour, over the AI's active span (first claim to last finish, waits
    for the intake included) and over its busy time only (the batches' wall times added up).
    A failed job is no throughput. Nothing here uses the gaps between finished_at: a batch's
    outcomes are recorded together, so those gaps are about 0 s or a whole batch."""
    completed = sum(int(b["completed"]) for b in batches)
    busy = sum(float(b["wall_s"]) for b in batches)
    first = parse_time(batches[0]["started_at"]) if batches else None
    last = parse_time(batches[-1]["finished_at"]) if batches else None
    span = (last - first).total_seconds() if first and last else None
    return {
        "batches": len(batches),
        "jobs": sum(int(b["size"]) for b in batches),
        "completed": completed,
        "mean_batch_size": (sum(int(b["size"]) for b in batches) / len(batches))
        if batches
        else None,
        "span_s": span,
        "busy_s": busy if batches else None,
        "per_hour": completed / span * 3600 if span else None,
        "per_hour_busy": completed / busy * 3600 if busy else None,
    }


def patch_config(raw: dict[str, Any], device: str, cvs: int) -> dict[str, Any]:
    """The payload's standalone.json for this run: the AI device, and a run cap that holds
    `cvs` (never lowered: the config may already allow more)."""
    if device not in DEVICES:
        raise ValueError(f"BATCH100_DEVICE_INVALID: {device}")
    if not 1 <= cvs <= MAX_CVS:
        raise ValueError(f"BATCH100_CVS_INVALID: 1..{MAX_CVS}")
    patched: dict[str, Any] = json.loads(json.dumps(raw))
    patched["local_ai"]["device"] = device
    screening = patched["screening"]
    screening["max_files_per_batch"] = max(int(screening["max_files_per_batch"]), cvs)
    return patched


def split_weights(count: int) -> list[str]:
    """Whole-number weights that add up to exactly 100 (the rubric refuses any other total)."""
    if count < 1:
        raise ValueError("BATCH100_NO_CRITERIA")
    base, extra = divmod(100, count)
    return [str(base + (1 if index < extra else 0)) for index in range(count)]


def requirement_lines(jd_text: Sequence[str]) -> str:
    start = next((i for i, line in enumerate(jd_text) if line.startswith("Yêu cầu")), 0)
    return "\n".join(line for line in jd_text[start:] if line).strip()


def rubric_definition(
    fixture: dict[str, Any], jd_id: str, source_id: str, title: str
) -> dict[str, Any]:
    """The fixture's criteria as an ordinal rubric, as scripts/demo_seed.py builds it."""
    criteria = fixture["criteria"]
    weights = split_weights(len(criteria))
    intervals = [
        ("1", "2.5", True, False, "loai"),
        ("2.5", "3.75", True, False, "xem_xet"),
        ("3.75", "5", True, True, "tot"),
    ]
    return {
        "title": title[:120],
        "jd_id": jd_id,
        "calculation": "ordinal-1-5-unknown-v1",
        "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
        "rounding": "half_up_once_two_decimal_places",
        "criteria": [
            {
                "key": criterion["key"],
                "title": criterion["title"],
                "description": criterion["description"],
                "feature_kind": "job_requirement",
                "weight": weight,
                "levels": [
                    {"level": level["level"], "description": level["description"], "duration": None}
                    for level in criterion["levels"]
                ],
                "evidence_requirement": criterion["evidence_requirement"]
                + " Thiếu căn cứ thì để Chưa rõ.",
                "source_ids": [source_id],
                "mandatory": None,
            }
            for criterion, weight in zip(criteria, weights, strict=True)
        ],
        "policy": {
            "intervals": [
                {
                    "lower": lower,
                    "upper": upper,
                    "lower_closed": lower_closed,
                    "upper_closed": upper_closed,
                    "recommendation": recommendation,
                }
                for lower, upper, lower_closed, upper_closed, recommendation in intervals
            ],
            "mandatory_fail": "loai",
            "mandatory_unknown": "pending",
            "weighted_unknown": "pending",
            "missing_policy": "pending",
            "precedence": "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
        },
        "declared_engine": {
            "profile_reference": "Nhân viên chấm; AI chỉ đề xuất, chưa kiểm định",
            "rating_contract": "ordinal-1-5-unknown-v1",
            "execution_state": "unqualified",
        },
    }


def reviewed_warnings(definition: dict[str, Any]) -> list[str]:
    """Every warning the server raises for this rubric, acknowledged (as demo_seed does)."""
    from cv_foundation.rubric_contracts import RubricDefinition, quality

    report = quality(RubricDefinition.model_validate(definition), [])
    errors = [issue.id for issue in report.issues if issue.severity == "error"]
    if errors:
        raise SystemExit(f"BATCH100_RUBRIC_INVALID: {errors}")
    return sorted(issue.id for issue in report.issues if issue.severity == "warning")


def pdf_choice(items: Sequence[dict[str, Any]], digest: str) -> tuple[str | None, bool]:
    """matching.ts pdfChoice: reuse the newest open PDF with the same bytes; otherwise upload,
    confirming a duplicate when any non-quarantined upload has those bytes."""
    open_items = [
        i for i in items if i.get("removed_at") is None and i.get("invalidated_at") is None
    ]
    newest = max(open_items, key=lambda i: int(i.get("version_number") or 0), default=None)
    if newest and newest.get("content_digest") == digest and newest.get("document_id"):
        return str(newest["document_id"]), False
    duplicate = any(
        i.get("invalidated_at") is None and i.get("content_digest") == digest for i in items
    )
    return None, duplicate


def intake_job(row: dict[str, Any] | None) -> dict[str, Any] | None:
    """matching.ts intakeJob: the job on the run's rubric, or for an application pinned to
    another rubric its newest job there."""
    if row is None:
        return None
    job = row.get("ai_job") if row.get("rubric_matches_run") else row.get("pinned_job")
    return job if isinstance(job, dict) else None


def job_record(
    job: dict[str, Any], document_id: str | None, quality: dict[str, Any] | None
) -> dict[str, Any]:
    """What a row keeps of its AI job (a board's job object)."""
    created, started, finished = (
        parse_time(job.get(name)) for name in ("created_at", "started_at", "finished_at")
    )
    return {
        "id": job.get("id"),
        "state": job.get("state"),
        "error_code": job.get("error_code"),
        "created_at": job.get("created_at"),
        "started_at": job.get("started_at"),
        "finished_at": job.get("finished_at"),
        "queue_s": (started - created).total_seconds() if created and started else None,
        # Includes the runs of the other jobs of its batch (see ai_batches): not a per-CV time.
        "claimed_to_finished_s": (
            (finished - started).total_seconds() if started and finished else None
        ),
        "reads_row_cv": job.get("source_document_id") == document_id,
        "quality": quality,
    }


LEVEL_KEYS: tuple[str, ...] = ("1", "2", "3", "4", "5")


def level_probabilities(value: object) -> dict[str, Decimal] | None:
    """AI 2's probabilities for levels "1".."5" as the app reads them (ai2._probability): each
    float in its shortest decimal form, so 0.6 - 0.5 is exactly 0.1 at a margin threshold. None
    when they are missing or not exactly those five finite numbers in [0, 1]."""
    if not isinstance(value, dict) or set(value) != set(LEVEL_KEYS):
        return None
    exact: dict[str, Decimal] = {}
    for key in LEVEL_KEYS:
        number = value[key]
        if isinstance(number, bool) or not isinstance(number, int | float):
            return None
        if not math.isfinite(float(number)) or not 0 <= float(number) <= 1:
            return None
        exact[key] = Decimal(repr(float(number)))
    return exact


def confidence(probabilities: dict[str, Decimal]) -> tuple[Decimal, Decimal]:
    """(p_max, margin) as ai2.admitted_choice computes them: the largest probability and its
    lead over the second largest."""
    ranked = sorted(probabilities.values(), reverse=True)
    return ranked[0], ranked[0] - ranked[1]


def proposal_quality(proposal: dict[str, Any] | None) -> dict[str, Any] | None:
    """What the run keeps of a proposal: no CV text, only counts, levels and versions, and per
    criterion AI 2's probabilities with the p_max and margin its thresholds read (the app
    stores only the probabilities, in cv.ai_assessment_proposal.criteria, and derives the other
    two; `--sweep` replays the thresholds on them)."""
    if proposal is None:
        return None
    criteria = []
    for criterion in proposal.get("criteria", []):
        quotes = criterion.get("quotes", [])
        probabilities = level_probabilities(criterion.get("probabilities"))
        p_max, margin = confidence(probabilities) if probabilities else (None, None)
        criteria.append(
            {
                "key": criterion.get("criterion_key"),
                "level": criterion.get("level"),
                "status": criterion.get("status"),
                "reason": criterion.get("reason"),
                "quotes": len(quotes),
                "quote_kinds": dict(sorted(Counter(str(q.get("kind")) for q in quotes).items())),
                "probabilities": (
                    None
                    if probabilities is None
                    else {key: float(value) for key, value in probabilities.items()}
                ),
                "p_max": None if p_max is None else float(p_max),
                "margin": None if margin is None else float(margin),
            }
        )
    source = proposal.get("source") or {}
    return {
        "proposal_id": proposal.get("id"),
        "job_id": proposal.get("job_id"),
        "rubric_definition_id": proposal.get("rubric_definition_id"),
        "runtime_tag": proposal.get("runtime_tag"),
        "manifest_digest": proposal.get("manifest_digest"),
        "source_document_id": source.get("document_id"),
        "source_state": source.get("state"),
        "rejected_quotes": proposal.get("rejected_quotes"),
        "criteria": criteria,
    }


def quality_totals(jobs: Sequence[dict[str, Any]]) -> dict[str, Any]:
    criteria = [c for job in jobs if job.get("quality") for c in job["quality"]["criteria"]]
    quotes = sum(int(c["quotes"]) for c in criteria)
    kinds: Counter[str] = Counter()
    for c in criteria:
        kinds.update(c["quote_kinds"])
    return {
        "proposals": sum(1 for job in jobs if job.get("quality")),
        "criteria": len(criteria),
        "quotes": quotes,
        "quotes_per_criterion": quotes / len(criteria) if criteria else None,
        "quote_kinds": dict(sorted(kinds.items())),
        "rejected_quotes": sum(
            int(job["quality"].get("rejected_quotes") or 0) for job in jobs if job.get("quality")
        ),
        "unknown_share": (
            sum(1 for c in criteria if c["level"] is None) / len(criteria) if criteria else None
        ),
        "statuses": dict(sorted(Counter(str(c["status"]) for c in criteria).items())),
        "levels": dict(sorted(Counter(str(c["level"]) for c in criteria).items())),
        "runtime_tags": sorted(
            {str(j["quality"]["runtime_tag"]) for j in jobs if j.get("quality")}
        ),
        "manifest_digests": sorted(
            {str(j["quality"]["manifest_digest"]) for j in jobs if j.get("quality")}
        ),
    }


def outcome_counts(rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """attempted = succeeded + expected_rejection + unexpected_failure (LOCAL_AI_CONTRACT.md 5):
    a row succeeds when its intake is done and its AI job completed; a row whose intake or job
    ended with the code its manifest declared is an expected rejection; anything else is an
    unexpected failure, including a job that never ended."""
    succeeded = expected = 0
    codes: Counter[str] = Counter()
    for row in rows:
        job = row.get("job") or {}
        failure = (row.get("failure") or {}).get("code")
        code = failure or (job.get("error_code") if job.get("state") == "failed" else None)
        if code:
            codes[str(code)] += 1
        if row.get("step") == "done" and job.get("state") == "completed":
            succeeded += 1
        elif code is not None and code == row.get("expected_rejection"):
            expected += 1
    return {
        "attempted": len(rows),
        "succeeded": succeeded,
        "expected_rejection": expected,
        "unexpected_failure": len(rows) - succeeded - expected,
        "codes": dict(sorted(codes.items())),
    }


# --------------------------------------------------------------------------- tiers and ước tính AI

# The tiers the generator's cast gives each CV, best first.
TIERS: tuple[str, ...] = ("outstanding", "strong", "average", "weak", "poor")
# A tier's place for the rank correlation: a better tier is a larger number.
TIER_RANK: dict[str, int] = {tier: len(TIERS) - index for index, tier in enumerate(TIERS)}
ESTIMATE = "ước tính AI"
KNOWN_MEAN = "mức AI trung bình trên tiêu chí đã rõ"


def cast_file_for(fixture_path: Path) -> Path:
    """scripts/batch100_cvs.py writes the cast next to the fixture: `<stem>.cast.json`."""
    return fixture_path.with_name(f"{fixture_path.stem}.cast.json")


def suspicion_flag(item: dict[str, Any]) -> bool | None:
    """Whether the generator built the CV to raise an integrity hint. None when the cast does
    not say. Older casts wrote the kind of suspicion (a string) or null instead of a bool."""
    if "suspicious" not in item:
        return None
    value = item["suspicious"]
    if isinstance(value, bool):
        return value
    return isinstance(value, str) and value != ""


def cast_entries(cast: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Per CV id: its tier (None when the cast has none or an unknown one) and whether it is
    suspicious. Only a cast marked synthetic is read."""
    if cast.get("synthetic") is not True:
        raise SystemExit("BATCH100_CAST_NOT_SYNTHETIC: the cast file lacks synthetic: true")
    entries: dict[str, dict[str, Any]] = {}
    for item in cast.get("items", []):
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            continue
        tier = item.get("tier")
        entries[item["id"]] = {
            "tier": tier if isinstance(tier, str) and tier in TIERS else None,
            "suspicious": suspicion_flag(item),
        }
    return entries


def estimate_record(value: object) -> dict[str, Any] | None:
    """What a row keeps of the board's ai_estimate: the AI proposal's levels totalled on the
    run's rubric. It is an estimate only, never a score, and carries no recommendation."""
    if not isinstance(value, dict) or value.get("kind") != "ai_estimate":
        return None
    return {
        "proposal_id": value.get("proposal_id"),
        "total": value.get("total"),
        "exact_total": value.get("exact_total"),
    }


def partial_record(value: object) -> dict[str, Any] | None:
    """What a row keeps of the board's ai_partial_estimate: the proposal's levels averaged on
    the criteria the AI knew (Chưa rõ left out, never 0). An estimate only, never a score, and
    never mixed into the calibration, which reads the full estimate alone."""
    if not isinstance(value, dict) or value.get("kind") != "ai_partial_estimate":
        return None
    return {
        "proposal_id": value.get("proposal_id"),
        "value": value.get("value"),
        "exact_value": value.get("exact_value"),
    }


def coverage_record(value: object) -> dict[str, Any] | None:
    """What a row keeps of the board's ai_coverage: how much of the rubric the AI knew."""
    if not isinstance(value, dict):
        return None
    return {
        "known": value.get("known"),
        "weighted": value.get("weighted"),
        "known_weight_percent": value.get("known_weight_percent"),
        "exact_share": value.get("exact_share"),
        "unknown": [n.get("key") for n in value.get("unknown") or [] if isinstance(n, dict)],
    }


def _exact(text: object) -> Fraction | None:
    if not isinstance(text, str):
        return None
    try:
        return Fraction(text)
    except (ValueError, ZeroDivisionError):
        return None


def board_order_key(row: dict[str, Any]) -> tuple[int, Fraction, Fraction, int]:
    """The desktop's pending order (matching.ts compareEstimated) for a report row: rows with
    a full or partial estimate by its exact value, then the known share; then rows with a
    coverage only, by the known share; then the rest; each in intake order."""
    full = row.get("ai_estimate") or {}
    partial = row.get("ai_partial_estimate") or {}
    coverage = row.get("ai_coverage") or {}
    value = _exact(full.get("exact_total")) if full else _exact(partial.get("exact_value"))
    share = Fraction(1) if full else (_exact(coverage.get("exact_share")) or Fraction(0))
    band = 0 if value is not None else 1 if coverage else 2
    return (band, -(value or Fraction(0)), -share, int(row.get("index") or 0))


def estimate_kinds(rows: Sequence[dict[str, Any]]) -> dict[str, int]:
    """How many rows the board gave a full estimate, a partial one, a coverage without a
    number, or nothing from the AI."""
    kinds = Counter(
        "full"
        if row.get("ai_estimate")
        else "partial"
        if row.get("ai_partial_estimate")
        else "coverage_only"
        if row.get("ai_coverage")
        else "none"
        for row in rows
    )
    return {kind: kinds[kind] for kind in ("full", "partial", "coverage_only", "none")}


def board_order_spearman(rows: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Spearman's rho between the generator's tier and the place the board's pending order
    gives each CV (the first place is the best). Suspicious CVs are left out, as in the
    calibration."""
    known = [r for r in rows if r.get("tier") in TIERS and r.get("suspicious") is not True]
    ordered = sorted(known, key=board_order_key)
    tiers = [float(TIER_RANK[row["tier"]]) for row in ordered]
    places = [float(-place) for place in range(len(ordered))]
    return {"rho": spearman(tiers, places), "n": len(ordered)}


def estimate_value(record: object) -> float | None:
    """The estimate as a number. exact_total is a decimal or, when it does not end, a
    fraction such as "7/3"; total is the same rounded to two places."""
    if not isinstance(record, dict):
        return None
    for key in ("exact_total", "total"):
        text = record.get(key)
        if isinstance(text, str):
            try:
                return float(Fraction(text))
            except (ValueError, ZeroDivisionError):
                continue
    return None


def average_ranks(values: Sequence[float]) -> list[float]:
    """Ranks from 1, smallest first; equal values share the mean of their ranks."""
    order = sorted(range(len(values)), key=lambda index: values[index])
    ranks = [0.0] * len(values)
    start = 0
    while start < len(order):
        end = start
        while end + 1 < len(order) and values[order[end + 1]] == values[order[start]]:
            end += 1
        for position in range(start, end + 1):
            ranks[order[position]] = (start + end) / 2 + 1
        start = end + 1
    return ranks


def spearman(xs: Sequence[float], ys: Sequence[float]) -> float | None:
    """Spearman's rank correlation (Pearson on average ranks, so ties are fair). None with
    fewer than three pairs (two distinct pairs always give +1 or -1, which says nothing) or
    when either side has one value only."""
    if len(xs) != len(ys):
        raise ValueError("BATCH100_SPEARMAN_LENGTHS")
    if len(xs) < 3:
        return None
    rx, ry = average_ranks(xs), average_ranks(ys)
    mx, my = statistics.fmean(rx), statistics.fmean(ry)
    cov = sum((a - mx) * (b - my) for a, b in zip(rx, ry, strict=True))
    vx = sum((a - mx) ** 2 for a in rx)
    vy = sum((b - my) ** 2 for b in ry)
    if vx == 0 or vy == 0:
        return None
    return cov / math.sqrt(vx * vy)


def _level_key(level: str) -> tuple[int, str]:
    return (0, level.zfill(4)) if level.isdigit() else (1, level)


def tier_inversions(estimates: dict[str, list[float]]) -> dict[str, Any]:
    """Tiers out of order. For each two neighbouring tiers that have estimates (a tier with
    none is skipped), the CVs of the lower tier estimated above the higher tier's median, and
    whether the lower tier's median is the higher one. `extremes` does the same for the best
    and the worst tier with estimates (e.g. a poor CV above the outstanding median)."""
    present = [tier for tier in TIERS if estimates.get(tier)]

    def compare(upper: str, lower: str) -> dict[str, Any]:
        cut = statistics.median(estimates[upper])
        below = statistics.median(estimates[lower])
        return {
            "upper": upper,
            "lower": lower,
            "upper_median": cut,
            "lower_median": below,
            "lower_count": len(estimates[lower]),
            "lower_above_upper_median": sum(1 for v in estimates[lower] if v > cut),
            "medians_inverted": below > cut,
        }

    adjacent = [compare(upper, lower) for upper, lower in itertools.pairwise(present)]
    return {
        "adjacent": adjacent,
        "total": sum(int(pair["lower_above_upper_median"]) for pair in adjacent),
        "medians_inverted": sum(1 for pair in adjacent if pair["medians_inverted"]),
        "extremes": compare(present[0], present[-1]) if len(present) >= 2 else None,
    }


def integrity_codes(row: dict[str, Any]) -> list[str] | None:
    """The kinds of review hint the board showed for the row, or None when it showed none."""
    hint = row.get("integrity")
    if not isinstance(hint, dict) or not hint.get("count"):
        return None
    return sorted(str(code) for code in hint.get("codes") or [])


def suspicious_summary(rows: Sequence[dict[str, Any]], integrity_read: bool) -> dict[str, Any]:
    """Each CV built to be suspicious, and whether the final board showed it an integrity
    hint. Before the final board is read (`integrity_read` false) that is not known: None."""
    items = []
    for row in rows:
        if row.get("suspicious") is not True:
            continue
        codes = integrity_codes(row)
        items.append(
            {
                "cv_id": row.get("cv_id"),
                "tier": row.get("tier"),
                "integrity_shown": (codes is not None) if integrity_read else None,
                "codes": codes or [],
                "ai_completed": (row.get("job") or {}).get("state") == "completed",
                "estimate": estimate_value(row.get("ai_estimate")),
            }
        )
    others = [row for row in rows if row.get("suspicious") is False]
    return {
        "known": any(row.get("suspicious") is not None for row in rows),
        "integrity_read": integrity_read,
        "count": len(items),
        "shown": sum(1 for item in items if item["integrity_shown"]) if integrity_read else None,
        # Hints on CVs not built to raise one: worth a look, not by itself an error.
        "shown_on_others": (
            sum(1 for row in others if integrity_codes(row) is not None) if integrity_read else None
        ),
        "others": len(others),
        "items": items,
    }


def _criteria(row: dict[str, Any]) -> list[dict[str, Any]]:
    return list((((row.get("job") or {}).get("quality") or {}).get("criteria")) or [])


def known_level_mean(row: dict[str, Any]) -> float | None:
    """The plain mean of the proposal's levels on the criteria the AI could judge, for this
    report only. The app shows no estimate when a weighted criterion is Chưa rõ (Chưa rõ is
    never 0), so this lets the tiers be compared on what the AI did judge. Never a score."""
    levels = [c["level"] for c in _criteria(row) if isinstance(c.get("level"), int)]
    return statistics.fmean(levels) if levels else None


def criteria_by_tier(members: Sequence[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Per rubric criterion: the mean known level and how many proposals left it Chưa rõ."""
    found: dict[str, list[int | None]] = {}
    for row in members:
        for criterion in _criteria(row):
            level = criterion.get("level")
            found.setdefault(str(criterion.get("key")), []).append(
                level if isinstance(level, int) else None
            )
    result: dict[str, dict[str, Any]] = {}
    for key, levels in found.items():
        known = [level for level in levels if level is not None]
        result[key] = {
            "mean_known": statistics.fmean(known) if known else None,
            "unknown": len(levels) - len(known),
            "count": len(levels),
        }
    return result


def calibration(rows: Sequence[dict[str, Any]], integrity_read: bool) -> dict[str, Any]:
    """How the ước tính AI follows the tiers the generator gave the CVs: per tier the count,
    the completed AI jobs, the estimate's mean and median and the levels of the proposals;
    Spearman's rho between tier and estimate; tiers out of order; and the suspicious CVs.
    The CVs built to be suspicious are left out of the tier figures, rho and inversions: they
    are made to mislead the AI, so a fooled AI would otherwise look like a badly calibrated
    one. They are reported on their own, in `suspicious`."""
    tiered = [row for row in rows if row.get("tier") in TIERS]
    known = [row for row in tiered if row.get("suspicious") is not True]
    estimates: dict[str, list[float]] = {tier: [] for tier in TIERS}
    known_means: dict[str, list[float]] = {tier: [] for tier in TIERS}
    tiers = []
    for tier in TIERS:
        members = [row for row in known if row["tier"] == tier]
        values = [
            value
            for row in members
            if (value := estimate_value(row.get("ai_estimate"))) is not None
        ]
        estimates[tier] = values
        means = [value for row in members if (value := known_level_mean(row)) is not None]
        known_means[tier] = means
        judged = [c for row in members for c in _criteria(row)]
        levels = Counter(
            "unknown" if criterion.get("level") is None else str(criterion["level"])
            for row in members
            for criterion in (((row.get("job") or {}).get("quality") or {}).get("criteria") or [])
        )
        tiers.append(
            {
                "tier": tier,
                "count": len(members),
                "ai_completed": sum(
                    1 for row in members if (row.get("job") or {}).get("state") == "completed"
                ),
                "with_estimate": len(values),
                "estimate_mean": statistics.fmean(values) if values else None,
                "estimate_median": statistics.median(values) if values else None,
                "estimate_min": min(values) if values else None,
                "estimate_max": max(values) if values else None,
                "levels": dict(sorted(levels.items(), key=lambda entry: _level_key(entry[0]))),
                "known_mean_mean": statistics.fmean(means) if means else None,
                "known_mean_median": statistics.median(means) if means else None,
                "unknown_share": (
                    sum(1 for c in judged if not isinstance(c.get("level"), int)) / len(judged)
                    if judged
                    else None
                ),
                "criteria": criteria_by_tier(members),
            }
        )
    pairs = [(float(TIER_RANK[tier]), value) for tier in TIERS for value in estimates[tier]]
    known_pairs = [(float(TIER_RANK[tier]), value) for tier in TIERS for value in known_means[tier]]
    return {
        "label": ESTIMATE,
        "tiers_known": len(known),
        "tiers_unknown": len(rows) - len(tiered),
        "suspicious_left_out": len(tiered) - len(known),
        "tiers": tiers,
        "spearman": {
            "rho": spearman([p[0] for p in pairs], [p[1] for p in pairs]),
            "n": len(pairs),
        },
        "inversions": tier_inversions(estimates),
        "spearman_known": {
            "rho": spearman([p[0] for p in known_pairs], [p[1] for p in known_pairs]),
            "n": len(known_pairs),
        },
        "inversions_known": tier_inversions(known_means),
        "suspicious": suspicious_summary(rows, integrity_read),
        # The board's order, partial estimates included; the figures above use full ones only.
        "estimate_kinds": estimate_kinds(rows),
        "board_order_spearman": board_order_spearman(rows),
    }


def write_json_atomic(
    path: Path,
    value: object,
    tries: int = REPLACE_TRIES,
    wait_s: float = REPLACE_WAIT_S,
    replace: Callable[[Path, Path], None] = os.replace,
) -> None:
    """Written whole to a sibling file, then moved over the old one. The move is tried again
    a few times: on Windows it fails while another process (a virus scan, a viewer) holds the
    old file open without delete sharing."""
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(path.name + ".partial")
    partial.write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    for attempt in range(1, tries + 1):
        try:
            replace(partial, path)
            return
        except PermissionError:
            if attempt >= tries:
                raise
            time.sleep(wait_s)


def unique_identities(items: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """The person of each CV, with an e-mail no other row of the batch has (the duplicate check
    and candidate search treat equal e-mails as the same person)."""
    seen: set[str] = set()
    people = []
    for item in items:
        cv_id = str(item["cv_id"])
        email = str(item.get("email") or f"{cv_id}.batch100@example.invalid")
        if not email.endswith("@example.invalid"):
            raise SystemExit(f"BATCH100_EMAIL_NOT_SYNTHETIC: {cv_id}")
        if email.lower() in seen:
            email = f"{re.sub(r'[^a-z0-9]+', '', cv_id.lower())}.batch100@example.invalid"
        seen.add(email.lower())
        name = str(item.get("display_name") or f"Ứng viên {cv_id}")
        if SYNTHETIC not in name:
            name = f"{name} {SYNTHETIC}"
        phone = item.get("phone")
        people.append({"display_name": name, "email": email, "phone": phone if phone else None})
    return people


# --------------------------------------------------------------------------- report table


def _mib(value: object) -> float | None:
    return None if not isinstance(value, int | float) else value / 1048576


def _get(report: dict[str, Any], *path: str) -> Any:
    value: Any = report
    for part in path:
        if not isinstance(value, dict):
            return None
        value = value.get(part)
    return value


SUMMARY_ROWS: list[tuple[str, Callable[[dict[str, Any]], Any]]] = [
    ("Device (requested)", lambda r: _get(r, "config", "device")),
    ("Runtime tag", lambda r: ", ".join(_get(r, "totals", "quality", "runtime_tags") or [])),
    ("Status", lambda r: r.get("status")),
    ("CVs attempted", lambda r: _get(r, "totals", "outcome", "attempted")),
    ("Succeeded", lambda r: _get(r, "totals", "outcome", "succeeded")),
    ("Expected rejections", lambda r: _get(r, "totals", "outcome", "expected_rejection")),
    ("Unexpected failures", lambda r: _get(r, "totals", "outcome", "unexpected_failure")),
    ("Previews ran", lambda r: _get(r, "config", "preview")),
    (
        "Wall time, previews to last AI result (min)",
        lambda r: _div(_get(r, "totals", "end_to_end_wall_s"), 60),
    ),
    (
        "Wall time, run creation to last AI result (min)",
        lambda r: _div(_get(r, "totals", "total_wall_s"), 60),
    ),
    ("Preview phase (min)", lambda r: _div(_get(r, "preview", "total_s"), 60)),
    ("Intake wall time (min)", lambda r: _div(_get(r, "totals", "intake_wall_s"), 60)),
    ("CVs per hour, previews to last AI result", lambda r: _get(r, "totals", "cvs_per_hour")),
    (
        "CVs per hour, run creation to last AI result",
        lambda r: _get(r, "totals", "cvs_per_hour_from_run"),
    ),
    ("AI batches (count)", lambda r: _get(r, "totals", "ai", "batches")),
    ("AI batch size (mean)", lambda r: _get(r, "totals", "ai", "mean_batch_size")),
    (
        "AI throughput (completed CV/h, first claim to last finish)",
        lambda r: _get(r, "totals", "ai", "per_hour"),
    ),
    (
        "AI throughput while busy (completed CV/h)",
        lambda r: _get(r, "totals", "ai", "per_hour_busy"),
    ),
    (
        "AI time per CV p50 / p95 (s, batch wall / batch size)",
        lambda r: _pair(r, "totals", "ai_batch_per_cv_s"),
    ),
    ("Intake per CV p50 (s)", lambda r: _get(r, "totals", "intake_row_s", "p50")),
    ("Preview p50 / p95 (ms)", lambda r: _pair(r, "preview", "summary")),
    ("Board read p50 / p95 (ms)", lambda r: _pair(r, "board", "summary")),
    ("Intake row read p50 / p95 (ms)", lambda r: _pair(r, "item", "summary")),
    ("Board read max (ms)", lambda r: _get(r, "board", "summary", "max")),
    ("Board rows at most", lambda r: _get(r, "board", "summary", "max_rows")),
    (
        "Board read failures",
        lambda r: sum((_get(r, "board", "summary", "failures") or {}).values()),
    ),
    (
        "System free RAM drop at its lowest (MiB)",
        lambda r: _mib(_get(r, "memory", "available_memory_drop_bytes")),
    ),
    (
        "Peak RAM of the app, deduplicated (MiB)",
        lambda r: _mib(_peak(r, "peak_total_dedup_working_set")),
    ),
    ("Peak PostgreSQL, deduplicated (MiB)", lambda r: _mib(_role(r, "postgres"))),
    ("Peak API / Python, deduplicated (MiB)", lambda r: _mib(_role(r, "api"))),
    ("Peak llama-server, deduplicated (MiB)", lambda r: _mib(_role(r, "llama-server"))),
    (
        "Peak sum of working sets (MiB, shared pages per process)",
        lambda r: _mib(_peak(r, "peak_total_working_set")),
    ),
    (
        "Peak total private bytes (MiB, mapped model left out)",
        lambda r: _mib(_peak(r, "peak_total_private")),
    ),
    ("llama-servers alive at once (max)", lambda r: _get(r, "memory", "max_llama_servers_alive")),
    (
        "Least free RAM (MiB)",
        lambda r: _mib(_get(r, "memory", "min_available_memory", "bytes")),
    ),
    ("VRAM peak (MiB)", lambda r: _vram(r, "peak_mib")),
    ("VRAM peak above idle (MiB)", lambda r: _vram(r, "peak_above_baseline_mib")),
    ("Rescore of the run (ms)", lambda r: _get(r, "rescore", "ms")),
    ("Quotes per criterion", lambda r: _get(r, "totals", "quality", "quotes_per_criterion")),
    ("Rejected quotes", lambda r: _get(r, "totals", "quality", "rejected_quotes")),
    ("Unknown share", lambda r: _get(r, "totals", "quality", "unknown_share")),
    ("Error codes", lambda r: _codes(_get(r, "totals", "outcome", "codes"))),
    (f"Spearman rho, tier vs {ESTIMATE} (n)", lambda r: _rho(_calibration(r))),
    (
        f"Spearman rho, tier vs {KNOWN_MEAN} (n)",
        lambda r: _rho(_calibration(r), "spearman_known"),
    ),
    (
        "Spearman rho, tier vs board order (n)",
        lambda r: _rho(_calibration(r), "board_order_spearman"),
    ),
    (
        "Tier inversions (lower tier above the next tier's median)",
        lambda r: _inversions(_calibration(r)),
    ),
    (
        "Suspicious CVs with an integrity hint on the board",
        lambda r: _flagged(_calibration(r)),
    ),
]


def _calibration(report: dict[str, Any]) -> dict[str, Any]:
    """The report's stored calibration; for a report written before it existed, one worked
    out from its rows (whose integrity hints were then read at the final board)."""
    stored = _get(report, "totals", "calibration")
    if isinstance(stored, dict) and "spearman_known" in stored:
        return stored
    return calibration(report.get("rows") or [], integrity_read=True)


def _rho(data: dict[str, Any], key: str = "spearman") -> str:
    found = data.get(key)
    if not isinstance(found, dict) or found.get("rho") is None:
        return "-"
    return f"{found['rho']:.2f} (n = {found['n']})"


def _inversions(data: dict[str, Any]) -> str:
    """The inversion count, or "-" when fewer than two tiers had estimates to compare."""
    if not data["tiers_known"] or not data["inversions"]["adjacent"]:
        return "-"
    return str(data["inversions"]["total"])


def _flagged(data: dict[str, Any]) -> str:
    found = data["suspicious"]
    if not found["known"] or found["shown"] is None:
        return "-"
    return f"{found['shown']}/{found['count']}"


def _div(value: object, by: float) -> float | None:
    return value / by if isinstance(value, int | float) else None


def _pair(report: dict[str, Any], *path: str) -> str:
    summary = _get(report, *path) or {}
    return f"{_cell(summary.get('p50'))} / {_cell(summary.get('p95'))}"


def _peak(report: dict[str, Any], name: str) -> Any:
    return _get(report, "memory", name, "bytes")


def _role(report: dict[str, Any], role: str) -> Any:
    return _get(report, "memory", "peak_dedup_working_set", role, "bytes")


def _vram(report: dict[str, Any], key: str) -> Any:
    vram = report.get("vram") or {}
    return vram.get(key) if vram.get("measured") else "not measured"


def _codes(codes: object) -> str:
    if not isinstance(codes, dict) or not codes:
        return "none"
    return ", ".join(f"{code} x{count}" for code, count in codes.items())


def _cell(value: object) -> str:
    if value is None or value == "":
        return "-"
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, float):
        return f"{value:.2f}" if abs(value) < 10 else f"{value:.1f}"
    return str(value).replace("|", "/")


def level_agreement(a: dict[str, Any], b: dict[str, Any]) -> dict[str, Any]:
    """Criteria both runs scored for the same CV: how many got the same level (Unknown counts
    as a level of its own)."""

    def levels(report: dict[str, Any]) -> dict[tuple[str, str], object]:
        found = {}
        for row in report.get("rows", []):
            quality = (row.get("job") or {}).get("quality")
            for criterion in (quality or {}).get("criteria", []):
                found[(str(row.get("cv_id")), str(criterion["key"]))] = criterion["level"]
        return found

    def close(x: object, y: object) -> bool:
        if x == y:
            return True
        return isinstance(x, int) and isinstance(y, int) and abs(x - y) <= 1

    left, right = levels(a), levels(b)
    shared = sorted(set(left) & set(right))
    same = sum(1 for key in shared if left[key] == right[key])
    within = sum(1 for key in shared if close(left[key], right[key]))
    return {"criteria": len(shared), "same_level": same, "within_one": within}


def comparison_table(reports: Sequence[dict[str, Any]]) -> str:
    """A markdown table, one column per report, ready for the docs."""
    labels = [str(report.get("label")) for report in reports]
    lines = [
        "| Measure | " + " | ".join(labels) + " |",
        "|---|" + "---|" * len(labels),
    ]
    for title, read in SUMMARY_ROWS:
        cells = []
        for report in reports:
            try:
                cells.append(_cell(read(report)))
            except (KeyError, TypeError, ValueError):
                cells.append("-")
        lines.append(f"| {title} | " + " | ".join(cells) + " |")
    if len(reports) == 2:
        agreement = level_agreement(reports[0], reports[1])
        shared = agreement["criteria"]
        text = (
            f"{agreement['same_level']}/{shared} same level, "
            f"{agreement['within_one']}/{shared} within one"
            if shared
            else "-"
        )
        lines.append(f"| Level agreement ({labels[0]} vs {labels[1]}) | {text} | |")
    return "\n".join(lines)


def _levels_text(levels: dict[str, int]) -> str:
    return ", ".join(f"{level}: {count}" for level, count in levels.items()) or "-"


def calibration_markdown(report: dict[str, Any]) -> str:
    """One report's tiers against the ước tính AI and its suspicious CVs, in markdown. The
    estimate is the AI proposal's levels totalled on the rubric: never a score."""
    data = _calibration(report)
    lines = [f"### {_cell(report.get('label'))}: tiers and {ESTIMATE}", ""]
    if not data["tiers_known"]:
        lines.append(
            "Every CV with a tier was built to be suspicious: no figures per tier."
            if data.get("suspicious_left_out")
            else "The cast gave no tier for any CV: no figures per tier."
        )
    else:
        lines += [
            f"| Tier | CVs | AI completed | With {ESTIMATE} | {ESTIMATE}, mean "
            f"| {ESTIMATE}, median | {ESTIMATE}, min - max | Levels |",
            "|---|---|---|---|---|---|---|---|",
        ]
        for tier in data["tiers"]:
            span = (
                f"{_cell(tier['estimate_min'])} - {_cell(tier['estimate_max'])}"
                if tier["with_estimate"]
                else "-"
            )
            lines.append(
                f"| {tier['tier']} | {tier['count']} | {tier['ai_completed']} "
                f"| {tier['with_estimate']} | {_cell(tier['estimate_mean'])} "
                f"| {_cell(tier['estimate_median'])} | {span} "
                f"| {_levels_text(tier['levels'])} |"
            )
        if data["tiers_unknown"]:
            lines.append(f"\nCVs without a tier: {data['tiers_unknown']}.")
        if data.get("suspicious_left_out"):
            lines.append(
                f"\nSuspicious CVs left out of these figures (see below): "
                f"{data['suspicious_left_out']}."
            )
        lines += ["", f"Spearman rho, tier vs {ESTIMATE}: {_rho(data)}."]
        if any("known_mean_mean" in tier for tier in data["tiers"]):
            keys = sorted({key for tier in data["tiers"] for key in tier.get("criteria") or {}})
            lines += [
                "",
                f"{KNOWN_MEAN.capitalize()}: the plain mean of the levels on the criteria the "
                "AI judged (the app shows no estimate when a weighted criterion is Chưa rõ). "
                "For this report only: the app never shows or keeps it.",
                "",
                f"| Tier | {KNOWN_MEAN}, mean | median | Chưa rõ share | "
                + " | ".join(f"{key} (mean, Chưa rõ)" for key in keys)
                + " |",
                "|---|---|---|---|" + "---|" * len(keys),
            ]
            for tier in data["tiers"]:
                per = tier.get("criteria") or {}
                cells = [
                    f"{_cell(per[key]['mean_known'])}, {per[key]['unknown']}/{per[key]['count']}"
                    if key in per
                    else "-"
                    for key in keys
                ]
                lines.append(
                    f"| {tier['tier']} | {_cell(tier.get('known_mean_mean'))} "
                    f"| {_cell(tier.get('known_mean_median'))} "
                    f"| {_cell(tier.get('unknown_share'))} | " + " | ".join(cells) + " |"
                )
            lines += [
                "",
                f"Spearman rho, tier vs {KNOWN_MEAN}: {_rho(data, 'spearman_known')}.",
            ]
        inversions = data["inversions"]
        if inversions["adjacent"]:
            lines += [
                "",
                f"| Higher tier | Lower tier | Lower CVs above the higher median "
                f"| Medians ({ESTIMATE}) | Medians out of order |",
                "|---|---|---|---|---|",
            ]
            pairs = list(inversions["adjacent"])
            extremes = inversions["extremes"]
            if extremes is not None and len(pairs) > 1:
                pairs.append(extremes)
            for pair in pairs:
                lines.append(
                    f"| {pair['upper']} | {pair['lower']} "
                    f"| {pair['lower_above_upper_median']}/{pair['lower_count']} "
                    f"| {_cell(pair['upper_median'])} / {_cell(pair['lower_median'])} "
                    f"| {_cell(pair['medians_inverted'])} |"
                )
            lines.append(
                f"\nInversions between neighbouring tiers: {inversions['total']} CVs; "
                f"medians out of order: {inversions['medians_inverted']}."
            )
    found = data["suspicious"]
    lines.append("")
    if not found["known"]:
        lines.append("The cast does not say which CVs are suspicious.")
    elif not found["items"]:
        lines.append("No CV in this run was built to be suspicious.")
    else:
        lines += [
            f"| Suspicious CV | Tier | Integrity hint on the board | Codes | {ESTIMATE} |",
            "|---|---|---|---|---|",
        ]
        for item in found["items"]:
            shown = item["integrity_shown"]
            lines.append(
                f"| {_cell(item['cv_id'])} | {_cell(item['tier'])} "
                f"| {'not read' if shown is None else _cell(shown)} "
                f"| {_cell(', '.join(item['codes']))} | {_cell(item['estimate'])} |"
            )
        if found["shown_on_others"] is not None:
            lines.append(
                f"\nHints on the board for CVs not built to be suspicious: "
                f"{found['shown_on_others']}/{found['others']}."
            )
    return "\n".join(lines)


def report_markdown(reports: Sequence[dict[str, Any]]) -> str:
    """The comparison table, then each report's tiers and suspicious CVs."""
    parts = [comparison_table(reports)]
    parts += [calibration_markdown(report) for report in reports]
    return "\n\n".join(parts)


# --------------------------------------------------------------------------- threshold sweep

# AI 2 gives a level only when p_max >= the minimum probability and margin >= the minimum
# margin (ai2.admitted_choice, local_ai.ai2_min_probability and ai2_min_margin). `--sweep`
# replays other thresholds on the probabilities a report kept, for the owner to decide on: it
# never changes the app's thresholds.
SWEEP_MIN_PROBABILITY: tuple[Decimal, ...] = tuple(
    Decimal("0.30") + Decimal("0.05") * step for step in range(7)
)
SWEEP_MIN_MARGIN: tuple[Decimal, ...] = tuple(Decimal("0.05") * step for step in range(4))
# The app's thresholds (infra/config/*.json), for a report that did not record them.
APP_THRESHOLDS = (Decimal("0.40"), Decimal("0.10"))
# Mirrors of cv_foundation constants (ai_proposal_contracts.DECLARED_LEVEL_CAP,
# screening_contracts.PARTIAL_MIN_SHARE and PARTIAL_MIN_KNOWN); a test keeps them equal.
DECLARED_LEVEL_CAP = 2
PARTIAL_MIN_SHARE = Fraction(1, 2)
PARTIAL_MIN_KNOWN = 2
# Levels that look out of place for a CV's tier, among the levels a threshold newly gives:
# worth a look, not by themselves an error.
ODD_LEVELS: dict[str, frozenset[int]] = {
    "outstanding": frozenset({1, 2}),
    "strong": frozenset({1, 2}),
    "weak": frozenset({4, 5}),
    "poor": frozenset({4, 5}),
}


def app_thresholds(report: dict[str, Any]) -> tuple[Decimal, Decimal]:
    """The minimum probability and margin the measured app ran with."""
    local_ai = _get(report, "config", "app", "local_ai")
    try:
        return (
            Decimal(str(local_ai["ai2_min_probability"])),
            Decimal(str(local_ai["ai2_min_margin"])),
        )
    except (KeyError, TypeError, InvalidOperation):
        return APP_THRESHOLDS


def sweep_grid(current: tuple[Decimal, Decimal]) -> list[tuple[Decimal, Decimal]]:
    """Every minimum probability by every minimum margin, plus the app's own pair."""
    grid = {(p, m) for p in SWEEP_MIN_PROBABILITY for m in SWEEP_MIN_MARGIN}
    # A set of Decimals compares by value: 0.5 and 0.50 are one threshold.
    grid.add(current)
    return sorted(grid)


def threshold_level(criterion: dict[str, Any], min_p: Decimal, min_margin: Decimal) -> int | None:
    """The level a criterion would get at these thresholds, None for Chưa rõ: the argmax of its
    probabilities when p_max >= min_p and margin >= min_margin (a value equal to a threshold
    passes), held at DECLARED_LEVEL_CAP when every quote is DECLARED (ai2.capped). A criterion
    without probabilities (no quotes, or a report from before they were kept) keeps its stored
    level. A tie for p_max (margin 0) gives None: the model's choice between the tied levels is
    not in the report."""
    probabilities = level_probabilities(criterion.get("probabilities"))
    if probabilities is None:
        level = criterion.get("level")
        return level if isinstance(level, int) else None
    p_max, margin = confidence(probabilities)
    if p_max < min_p or margin < min_margin:
        return None
    top = [key for key in LEVEL_KEYS if probabilities[key] == p_max]
    if len(top) != 1:
        return None
    level = int(top[0])
    kinds = criterion.get("quote_kinds") or {}
    if set(kinds) == {"DECLARED"} and level > DECLARED_LEVEL_CAP:
        return DECLARED_LEVEL_CAP
    return level


def row_weights(report: dict[str, Any], criteria: Sequence[dict[str, Any]]) -> list[Fraction]:
    """Each criterion's rubric weight: the report's rubric when it recorded one, else the
    generator's rule (split_weights over the criteria, in rubric order as the proposal lists
    them)."""
    stored = _get(report, "rubric", "weights")
    if isinstance(stored, dict) and all(str(c.get("key")) in stored for c in criteria):
        return [Fraction(str(stored[str(c.get("key"))])) for c in criteria]
    return [Fraction(weight) for weight in split_weights(len(criteria))]


def estimate_kind(levels: Sequence[int | None], weights: Sequence[Fraction]) -> str:
    """What the board would show for these levels (screening_contracts.ai_reading): "full"
    when every weighted criterion is known, "partial" past the PARTIAL_MIN_* thresholds,
    else "none"."""
    weighted = [(level, weight) for level, weight in zip(levels, weights, strict=True) if weight]
    known = [weight for level, weight in weighted if level is not None]
    total = sum((weight for _, weight in weighted), Fraction(0))
    if not weighted:
        return "none"
    if len(known) == len(weighted):
        return "full"
    if len(known) >= PARTIAL_MIN_KNOWN and sum(known, Fraction(0)) >= PARTIAL_MIN_SHARE * total:
        return "partial"
    return "none"


def sweep_point(report: dict[str, Any], min_p: Decimal, min_margin: Decimal) -> dict[str, Any]:
    """The report's proposals replayed at one pair of thresholds, against the levels stored.

    Every CV with a proposal counts in the criteria, unknowns and estimate rows. The tier
    figures (new levels per tier, Spearman's rho of tier against the plain mean of the known
    levels, odd-looking new levels) leave out the CVs built to be suspicious, as the
    calibration does."""
    criteria_total = with_level = given = withdrawn = changed = odd = 0
    without_probabilities = 0
    new_all: list[int] = []
    new_by_tier: dict[str, list[int]] = {tier: [] for tier in TIERS}
    pairs: list[tuple[float, float]] = []
    kinds: Counter[str] = Counter()
    for row in report.get("rows") or []:
        criteria = _criteria(row)
        if not criteria:
            continue
        tier = row.get("tier")
        tiered = tier in TIERS and row.get("suspicious") is not True
        levels: list[int | None] = []
        for criterion in criteria:
            stored = criterion.get("level")
            before = stored if isinstance(stored, int) else None
            after = threshold_level(criterion, min_p, min_margin)
            levels.append(after)
            criteria_total += 1
            if criterion.get("reason") != "no_quotes" and criterion.get("probabilities") is None:
                without_probabilities += 1
            if after is not None:
                with_level += 1
            if before is None and after is not None:
                given += 1
                new_all.append(after)
                if tiered:
                    new_by_tier[tier].append(after)
                    if after in ODD_LEVELS.get(tier, frozenset()):
                        odd += 1
            elif before is not None and after is None:
                withdrawn += 1
            elif before != after:
                changed += 1
        known = [level for level in levels if level is not None]
        if tiered and known:
            pairs.append((float(TIER_RANK[tier]), statistics.fmean(known)))
        kinds[estimate_kind(levels, row_weights(report, criteria))] += 1
    return {
        "min_probability": str(min_p),
        "min_margin": str(min_margin),
        "criteria": criteria_total,
        "with_level": with_level,
        "without_probabilities": without_probabilities,
        "given": given,
        "withdrawn": withdrawn,
        # A stored level the replay moves to another level: only a tie or a stale report.
        "changed": changed,
        "unknowns_removed": given - withdrawn,
        "new_mean": statistics.fmean(new_all) if new_all else None,
        "new_by_tier": {
            tier: {"count": len(found), "mean": statistics.fmean(found) if found else None}
            for tier, found in new_by_tier.items()
        },
        "spearman_known": {
            "rho": spearman([p[0] for p in pairs], [p[1] for p in pairs]),
            "n": len(pairs),
        },
        "odd_new_levels": odd,
        "rows": {kind: kinds[kind] for kind in ("full", "partial", "none")},
    }


def sweep(report: dict[str, Any]) -> list[dict[str, Any]]:
    current = app_thresholds(report)
    points = []
    for min_p, min_margin in sweep_grid(current):
        point = sweep_point(report, min_p, min_margin)
        point["current"] = min_p == current[0] and min_margin == current[1]
        points.append(point)
    return points


def _mean_cell(count: int, mean: float | None) -> str:
    return "0" if mean is None else f"{count} ({mean:.2f})"


def sweep_markdown(report: dict[str, Any]) -> str:
    """The sweep as two markdown tables: one row per pair of thresholds."""
    points = sweep(report)
    current = next(point for point in points if point["current"])
    lines = [
        f"### {report.get('label', '?')}: AI 2 thresholds replayed",
        "",
        "AI 2 gives a level (the argmax of its probabilities) only when p_max >= the minimum "
        "probability and margin (p_max minus the second probability) >= the minimum margin; "
        "otherwise the criterion is Chưa rõ (low_confidence). Replayed on the probabilities "
        "this report kept; the app's thresholds are unchanged. New levels are Chưa rõ in the "
        "report and given at that pair; withdrawn ones the reverse. Tier figures leave out the "
        "CVs built to be suspicious. Odd-looking: a new 1-2 on an outstanding or strong CV, or "
        "a new 4-5 on a weak or poor one. Full and partial estimate rows follow the board's "
        f"rule (partial: at least {PARTIAL_MIN_KNOWN} criteria and {PARTIAL_MIN_SHARE} of the "
        "weight known). * marks the app's thresholds.",
        "",
    ]
    if current["without_probabilities"]:
        lines += [
            f"{current['without_probabilities']} criteria with quotes carry no probabilities "
            "(a report made before they were kept); they keep their stored level at every "
            "pair.",
            "",
        ]
    if current["given"] or current["withdrawn"] or current["changed"]:
        lines += [
            "At the app's thresholds the replay differs from the stored levels on "
            f"{current['given'] + current['withdrawn'] + current['changed']} criteria "
            "(ties, or thresholds the report did not record).",
            "",
        ]
    lines += [
        "| Min probability | Min margin | Criteria with a level | Unknowns removed "
        "(new - withdrawn) | New levels (mean) | Spearman rho, tier vs mean known level (n) "
        "| Odd-looking new levels | Rows with a full estimate | Rows with a partial estimate |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for point in points:
        share = point["with_level"] / point["criteria"] if point["criteria"] else 0.0
        mark = " *" if point["current"] else ""
        lines.append(
            f"| {point['min_probability']}{mark} | {point['min_margin']} "
            f"| {point['with_level']}/{point['criteria']} ({share:.1%}) "
            f"| {point['unknowns_removed']} ({point['given']} - {point['withdrawn']}) "
            f"| {_mean_cell(point['given'], point['new_mean'])} "
            f"| {_rho(point, 'spearman_known')} | {point['odd_new_levels']} "
            f"| {point['rows']['full']} | {point['rows']['partial']} |"
        )
    lines += [
        "",
        "New levels per tier: count (mean level).",
        "",
        "| Min probability | Min margin | " + " | ".join(TIERS) + " |",
        "| --- | --- | " + " | ".join("---" for _ in TIERS) + " |",
    ]
    for point in points:
        mark = " *" if point["current"] else ""
        cells = " | ".join(
            _mean_cell(point["new_by_tier"][tier]["count"], point["new_by_tier"][tier]["mean"])
            for tier in TIERS
        )
        lines.append(f"| {point['min_probability']}{mark} | {point['min_margin']} | {cells} |")
    return "\n".join(lines)


# --------------------------------------------------------------------------- API client


class ApiError(Exception):
    """A refusal (status 4xx/5xx with the API's code) or a lost connection (status 0)."""

    def __init__(self, method: str, path: str, status: int, body: object, code: str) -> None:
        self.status = status
        self.body = body
        self.code = code
        super().__init__(f"{method} {path}: {status} {code}")

    @property
    def refused(self) -> bool:
        """client.ts received(): a 4xx stored nothing; a timeout, throttle or 5xx is unknown."""
        return 400 <= self.status < 500 and self.status not in (408, 429)


class IntakeFailed(Exception):
    def __init__(self, code: str, refused: bool) -> None:
        self.code = code
        self.refused = refused
        super().__init__(code)


@dataclass
class Session:
    """The signed-in session, shared by the driver's clients. The password is held here only,
    in memory, to sign in again if the session ends during a long AI wait."""

    instance_id: str = ""
    login_name: str = ""
    password: str = field(default="", repr=False)
    token: str = field(default="", repr=False)
    relogins: int = 0
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)


class Api:
    def __init__(self, origin: str, timeout_s: float, session: Session) -> None:
        # No proxy (trust_env=False) and no Origin header: the installed API accepts a request
        # without Origin and refuses any Origin but its own WebView's (auth_boundary.py).
        self.client = httpx.Client(base_url=origin, timeout=timeout_s, trust_env=False)
        self.session = session
        self.calls = 0

    def close(self) -> None:
        self.client.close()

    def request(
        self,
        method: str,
        path: str,
        body: object = None,
        *,
        key: str | None = None,
        params: dict[str, Any] | None = None,
        content: bytes | None = None,
        headers: dict[str, str] | None = None,
        timeout_s: float | None = None,
        authorized: bool = True,
    ) -> Any:
        sent = dict(headers or {})
        if key is not None:
            sent["Idempotency-Key"] = key
        if content is not None:
            sent["Content-Type"] = "application/pdf"
        for attempt in range(2):
            token = self.session.token
            if authorized and token:
                sent["Authorization"] = "Bearer " + token
            self.calls += 1
            try:
                response = self.client.request(
                    method,
                    path,
                    json=body if content is None else None,
                    content=content,
                    params=params,
                    headers=sent,
                    timeout=timeout_s if timeout_s is not None else httpx.USE_CLIENT_DEFAULT,
                )
            except httpx.TimeoutException:
                raise ApiError(method, path, 0, None, "INTAKE_TIMEOUT") from None
            except httpx.TransportError:
                raise ApiError(method, path, 0, None, "INTAKE_CONNECTION_LOST") from None
            if response.status_code == 401 and authorized and attempt == 0 and self.relogin(token):
                continue
            break
        try:
            payload = response.json()
        except ValueError:
            payload = None
        if response.status_code >= 400:
            code = payload.get("code") if isinstance(payload, dict) else None
            if not isinstance(code, str):
                code = f"HTTP_{response.status_code}"
            raise ApiError(method, path, response.status_code, payload, code)
        return payload

    def relogin(self, stale: str) -> bool:
        """Sign in again once when the session ended (a long AI wait can outlast it)."""
        with self.session.lock:
            if self.session.token != stale:
                return True
            if not self.session.password:
                return False
            self.session.token = ""
            result = self.request(
                "POST",
                "/auth/v1/login",
                {
                    "instance_id": self.session.instance_id,
                    "login_name": self.session.login_name,
                    "password": self.session.password,
                    "replace_oldest_session": True,
                },
                authorized=False,
            )
            self.session.token = str(result["token"])
            self.session.relogins += 1
            return True


def transfer_timeout_s(size: int, control_s: float) -> float:
    return min(TRANSFER_CAP_S, max(control_s, 120 + math.ceil(max(0, size) / 32768)))


# --------------------------------------------------------------------------- board log


class BoardLog:
    """Every board read of the run: when, how long, how many rows, and the refusal if any."""

    def __init__(self, start: float) -> None:
        self.start = start
        self.samples: list[dict[str, Any]] = []
        self.lock = threading.Lock()

    def read(self, api: Api, run_id: str, purpose: str) -> dict[str, Any]:
        began = time.monotonic()
        code: str | None = None
        board: dict[str, Any] | None = None
        try:
            board = api.request("GET", f"/staff/v1/screening-runs/{run_id}/board")
            return board
        except ApiError as error:
            code = error.code
            raise
        finally:
            ms = (time.monotonic() - began) * 1000
            with self.lock:
                self.samples.append(
                    {
                        "t_s": round(began - self.start, 2),
                        "purpose": purpose,
                        "ms": round(ms, 1),
                        "rows": len(board["items"]) if board else None,
                        "code": code,
                    }
                )

    def as_json(self) -> dict[str, Any]:
        with self.lock:
            samples = list(self.samples)
        return {
            "columns": ["t_s", "purpose", "ms", "rows", "code"],
            "samples": [[s["t_s"], s["purpose"], s["ms"], s["rows"], s["code"]] for s in samples],
            "summary": board_summary(samples),
        }


class ItemLog:
    """Every read of one application's row by the intake (client.ts getItemState, purpose
    "intake-row"), apart from the board's reads: when, how long, for which step of the AI
    request, and the refusal if any."""

    def __init__(self, start: float) -> None:
        self.start = start
        self.samples: list[dict[str, Any]] = []
        self.lock = threading.Lock()

    def read(self, api: Api, run_id: str, application_id: str, step: str) -> dict[str, Any] | None:
        """The application's ScreeningItemJobs, or None when it is not a row of the run."""
        began = time.monotonic()
        code: str | None = None
        try:
            state = api.request("GET", f"/staff/v1/screening-runs/{run_id}/items/{application_id}")
            item = state.get("item")
            return item if isinstance(item, dict) else None
        except ApiError as error:
            code = error.code
            raise
        finally:
            ms = (time.monotonic() - began) * 1000
            with self.lock:
                self.samples.append(
                    {
                        "t_s": round(began - self.start, 2),
                        "purpose": "intake-row",
                        "step": step,
                        "ms": round(ms, 1),
                        "code": code,
                    }
                )

    def as_json(self) -> dict[str, Any]:
        with self.lock:
            samples = list(self.samples)
        ok = [s for s in samples if s["code"] is None]
        by_step: dict[str, list[float]] = {}
        for sample in ok:
            by_step.setdefault(str(sample["step"]), []).append(float(sample["ms"]))
        return {
            "columns": ["t_s", "purpose", "step", "ms", "code"],
            "samples": [[s["t_s"], s["purpose"], s["step"], s["ms"], s["code"]] for s in samples],
            "summary": {
                **latency_summary([float(s["ms"]) for s in ok]),
                "failures": dict(
                    sorted(Counter(str(s["code"]) for s in samples if s["code"]).items())
                ),
                "by_step": {name: latency_summary(v) for name, v in sorted(by_step.items())},
            },
        }


class BoardPoller(threading.Thread):
    """The board screen: one read every `board_poll_ms` after the previous one ended."""

    def __init__(self, api: Api, run_id: str, interval_s: float, log: BoardLog) -> None:
        super().__init__(name="batch100-board", daemon=True)
        self.api = api
        self.run_id = run_id
        self.interval_s = interval_s
        self.log = log
        # The newest board read in full, and when that read began (time.monotonic()).
        self.latest: tuple[dict[str, Any], float] | None = None
        self.lock = threading.Lock()
        self._stop_event = threading.Event()

    def stop(self) -> None:
        self._stop_event.set()

    def board(self) -> tuple[dict[str, Any], float] | None:
        with self.lock:
            return self.latest

    def run(self) -> None:
        while not self._stop_event.is_set():
            began = time.monotonic()
            try:
                board = self.log.read(self.api, self.run_id, "poll")
                with self.lock:
                    self.latest = (board, began)
            except Exception:  # noqa: BLE001, S110 - the poller only observes; the log has it
                pass
            self._stop_event.wait(self.interval_s)


# --------------------------------------------------------------------------- installation


class StepFailed(Exception):
    pass


def wait_process(process: subprocess.Popen[bytes], timeout_s: float) -> int:
    """process.wait(timeout_s) in short slices: on Windows one wait is a single uninterruptible
    WaitForSingleObject, and the child, in a process group of its own, never sees Ctrl+C. Between
    slices Python delivers a pending KeyboardInterrupt. Raises TimeoutExpired at the deadline."""
    deadline = time.monotonic() + timeout_s
    while True:
        left = deadline - time.monotonic()
        try:
            return process.wait(timeout=max(0.0, min(WAIT_SLICE_S, left)))
        except subprocess.TimeoutExpired:
            if time.monotonic() >= deadline:
                raise subprocess.TimeoutExpired(process.args, timeout_s) from None


@dataclass
class Installation:
    root: Path
    payload: Path
    data: Path
    postgres_bin: Path
    job: probe.OwnedJob | None
    serve_process: subprocess.Popen[bytes] | None = None
    calls: int = 0

    @property
    def logs(self) -> Path:
        return self.root / "driver-logs"

    def arguments(self, command: str) -> list[str]:
        return [
            sys.executable,
            "-m",
            "cv_api.standalone",
            command,
            "--payload",
            str(self.payload),
            "--data",
            str(self.data),
            "--postgres-bin",
            str(self.postgres_bin),
        ]

    def _start(
        self, command: str, options: Sequence[str], stdin: int | None, piped: bool = False
    ) -> tuple[subprocess.Popen[bytes], Path, Path]:
        self.calls += 1
        self.logs.mkdir(parents=True, exist_ok=True)
        out = self.logs / f"{self.calls:02d}-{command}.out"
        err = self.logs / f"{self.calls:02d}-{command}.err"
        # Files, not pipes: PostgreSQL started by `prepare` inherits the handles. `piped` (a
        # command that starts nothing lasting, whose output must not reach the disk) reads
        # stdout through a pipe instead. A process group of its own: Ctrl+C reaches only this
        # driver, which then stops everything in order.
        with out.open("wb") as stdout, err.open("wb") as stderr:
            process = subprocess.Popen(  # noqa: S603 - this interpreter and module
                [*self.arguments(command), *options],
                stdin=stdin,
                stdout=subprocess.PIPE if piped else stdout,
                stderr=stderr,
                creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
            )
        if piped:
            out.unlink()
        if self.job is not None:
            self.job.assign(process.pid)
        return process, out, err

    def _kill(self, process: subprocess.Popen[bytes]) -> None:
        process.kill()
        try:
            wait_process(process, 30)
        except subprocess.TimeoutExpired:
            pass

    def run(self, command: str, *options: str, timeout_s: float = COMMAND_TIMEOUT_S) -> Any:
        process, out, err = self._start(command, options, subprocess.DEVNULL)
        try:
            code = wait_process(process, timeout_s)
        except subprocess.TimeoutExpired:
            self._kill(process)
            raise StepFailed(f"{command}: timed out after {timeout_s:.0f} s") from None
        except BaseException:
            # Ctrl+C: the child is stopped here, the rest by the teardown.
            self._kill(process)
            raise
        if code != 0:
            raise StepFailed(f"{command}: exit {code} {self._reason(err)}")
        lines = [line for line in out.read_text(encoding="utf-8").splitlines() if line.strip()]
        return json.loads(lines[-1]) if lines else None

    def run_secret(self, command: str, timeout_s: float = 120.0) -> Any:
        """A command whose output is a secret (`proof`): stdout is read through a pipe and kept
        in memory only, never in a log file."""
        process, _, err = self._start(command, (), subprocess.DEVNULL, piped=True)
        try:
            output, _ = process.communicate(timeout=timeout_s)
        except subprocess.TimeoutExpired:
            self._kill(process)
            raise StepFailed(f"{command}: timed out after {timeout_s:.0f} s") from None
        except BaseException:
            self._kill(process)
            raise
        if process.returncode != 0:
            raise StepFailed(f"{command}: exit {process.returncode} {self._reason(err)}")
        lines = [line for line in output.decode("utf-8").splitlines() if line.strip()]
        return json.loads(lines[-1]) if lines else None

    @staticmethod
    def _reason(err: Path) -> str:
        return err.read_text(encoding="utf-8", errors="replace").strip()[-400:]

    def start_serve(self) -> subprocess.Popen[bytes]:
        process, _, _ = self._start("serve", (), subprocess.PIPE)
        self.serve_process = process
        return process

    def stop_serve(self) -> str:
        process = self.serve_process
        if process is None or process.poll() is not None:
            return "not running"
        try:
            if process.stdin is None:
                raise OSError("no stdin")
            process.stdin.write(b"STOP\n")
            process.stdin.flush()
            wait_process(process, SERVE_STOP_S)
            return f"stopped (exit {process.returncode})"
        except (OSError, subprocess.TimeoutExpired):
            self._kill(process)
            return "killed after STOP was not honoured"

    def stop_cluster(self) -> str:
        if not (self.data / "pg").is_dir():
            return "no cluster"
        try:
            result = self.run("stop", timeout_s=180)
        except StepFailed as error:
            return f"stop failed: {error}"
        return "stopped" if isinstance(result, dict) and result.get("stopped") else "not running"


def manifest_assets(contracts: Path, name: str, role: str) -> list[dict[str, Any]]:
    manifest = json.loads((contracts / name).read_text(encoding="utf-8"))
    return [asset for asset in manifest["assets"] if asset["role"] == role]


def copy_runtime(contracts: Path, manifest: str, source: Path, target: Path) -> int:
    """Copy exactly the runtime files the manifest pins (an unpinned ggml*.dll beside the
    server makes the runtime refuse to start). Sizes are checked here; the API hashes them."""
    copied = 0
    for asset in manifest_assets(contracts, manifest, "runtime"):
        origin = source / asset["path"]
        if not origin.is_file() or origin.stat().st_size != asset["bytes"]:
            raise SystemExit(f"BATCH100_RUNTIME_MISMATCH: {origin} (manifest {manifest})")
        destination = target / asset["path"]
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(origin, destination)
        copied += asset["bytes"]
    return copied


# --------------------------------------------------------------------------- intake


@dataclass
class Row:
    index: int
    cv_id: str
    file: Path
    data: bytes = field(repr=False)
    sha256: str
    person: dict[str, Any]
    expected_rejection: str | None
    keys: dict[str, str] = field(default_factory=dict)
    step: str = "candidate"
    candidate: dict[str, Any] | None = None
    application_id: str | None = None
    application_scope: str | None = None
    document_id: str | None = None
    parked_until: float | None = None
    ai_busy_count: int = 0
    upload_key_fresh: bool = False
    failure: dict[str, Any] | None = None
    steps: list[dict[str, Any]] = field(default_factory=list)
    started_at: str | None = None
    finished_at: str | None = None
    intake_s: float = 0.0
    calls: int = 0
    job: dict[str, Any] | None = None
    integrity: dict[str, Any] | None = None
    # From the generator's cast: the tier the CV was written for and whether it was built to
    # raise an integrity hint. None when the cast does not say.
    tier: str | None = None
    suspicious: bool | None = None
    # The board's ai_estimate for the row (estimate_record): never a score.
    ai_estimate: dict[str, Any] | None = None
    # The board's ai_partial_estimate and ai_coverage (partial_record, coverage_record).
    ai_partial_estimate: dict[str, Any] | None = None
    ai_coverage: dict[str, Any] | None = None

    def waiting(self) -> bool:
        return self.step != "done" and self.failure is None

    def as_json(self) -> dict[str, Any]:
        return {
            "index": self.index,
            "cv_id": self.cv_id,
            "file": self.file.name,
            "bytes": len(self.data),
            "sha256": self.sha256,
            "expected_rejection": self.expected_rejection,
            "step": self.step,
            "failure": self.failure,
            "candidate_id": (self.candidate or {}).get("id"),
            "application_id": self.application_id,
            "document_id": self.document_id,
            "ai_busy_count": self.ai_busy_count,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "intake_s": round(self.intake_s, 3),
            "calls": self.calls,
            "steps": self.steps,
            "job": self.job,
            "integrity": self.integrity,
            "tier": self.tier,
            "suspicious": self.suspicious,
            "ai_estimate": self.ai_estimate,
            "ai_partial_estimate": self.ai_partial_estimate,
            "ai_coverage": self.ai_coverage,
        }


class Intake:
    """orchestrator.ts advance/runRow/IntakeQueue.run with client.ts as the ports."""

    def __init__(
        self,
        api: Api,
        item_log: ItemLog,
        run_id: str,
        position_id: str,
        shared: dict[str, Any],
        control_s: float,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.api = api
        self.item_log = item_log
        self.run_id = run_id
        self.position_id = position_id
        self.shared = shared
        self.control_s = control_s
        self.sleep = sleep

    # ----- ports (client.ts intakePorts)

    def board_row(self, application_id: str, step: str) -> dict[str, Any] | None:
        """client.ts boardRow: the application's row of the run (its AI jobs only), read by
        the item route, never the whole board."""
        return self.item_log.read(self.api, self.run_id, application_id, step)

    def create_candidate(self, row: Row) -> dict[str, Any]:
        result = self.api.request(
            "POST",
            "/staff/v1/candidates",
            {**self.shared, **row.person},
            key=row.keys["candidate"],
        )["candidate"]
        return {"id": result["id"], "revision": result["revision"], "scope": result["scope_id"]}

    def reload_candidate(self, candidate_id: str) -> dict[str, Any]:
        record = self.api.request("GET", f"/staff/v1/candidates/{candidate_id}")
        return {"id": record["id"], "revision": record["revision"], "scope": record["scope_id"]}

    def upload(self, candidate: dict[str, Any], row: Row) -> str:
        base = f"/staff/v1/candidates/{candidate['id']}/pdfs"
        revision = candidate["revision"]
        stored: list[dict[str, Any]] = []
        after: object = None
        for _ in range(PDF_PAGES):
            params = {"revision": revision, **({} if after is None else {"after": after})}
            page = self.api.request("GET", base, params=params)
            stored.extend(page["items"])
            after = page.get("next_after")
            if after is None:
                break
        else:
            raise IntakeFailed("SCREENING_PDF_LIST_TOO_LONG", True)
        reuse, duplicate = pdf_choice(stored, row.sha256)
        if reuse is not None:
            return reuse
        key = row.keys["upload"]
        self.api.request(
            "POST",
            base + "/uploads",
            {
                "file_name": unicodedata.normalize("NFC", row.file.name),
                "byte_count": len(row.data),
                "content_digest": row.sha256,
                "allow_duplicate": duplicate,
            },
            key=key,
            params={"revision": revision},
        )
        record = self.api.request(
            "PUT",
            f"{base}/uploads/{key}/bytes",
            params={"revision": revision},
            content=row.data,
            timeout_s=transfer_timeout_s(len(row.data), self.control_s),
        )
        if not record.get("document_id"):
            raise IntakeFailed("PDF_UPLOAD_PENDING", False)
        return str(record["document_id"])

    def extraction(self, method: str, candidate: dict[str, Any], document_id: str) -> str:
        path = f"/staff/v1/candidates/{candidate['id']}/pdfs/{document_id}/extraction"
        status = self.api.request(method, path, params={"revision": candidate["revision"]})
        return str(status["state"])

    # ----- retries (orchestrator.ts untilFree)

    def until_free(
        self,
        codes: Sequence[str],
        call: Callable[[], Any],
        record: dict[str, Any],
        tries: int = BUSY_TRIES,
        wait_s: float = BUSY_RETRY_S,
    ) -> Any:
        attempt = 1
        while True:
            try:
                return call()
            except ApiError as error:
                if error.code not in codes or attempt >= tries:
                    raise
                record["busy_retries"] = record.get("busy_retries", 0) + 1
                self.sleep(wait_s)
                attempt += 1

    # ----- steps (orchestrator.ts advance)

    def on_current_revision(self, row: Row, step: Callable[[dict[str, Any]], None]) -> None:
        candidate = row.candidate
        if candidate is None:
            raise IntakeFailed("INTAKE_STATE_INVALID", False)
        try:
            step(candidate)
        except ApiError as error:
            if error.code != "STORAGE_CONFLICT":
                raise
            current = self.reload_candidate(candidate["id"])
            if current["scope"] != (row.application_scope or candidate["scope"]):
                raise IntakeFailed("SCREENING_CANDIDATE_CORRECTED", True) from None
            moved = current["revision"] != candidate["revision"]
            if not moved and (row.step != "upload" or row.upload_key_fresh):
                raise
            row.candidate = current
            row.step = "upload"
            row.document_id = None
            row.keys["upload"] = str(uuid4())
            row.upload_key_fresh = True

    def advance(self, row: Row, record: dict[str, Any]) -> None:
        if row.step == "candidate":
            row.candidate = self.create_candidate(row)
            row.step = "application"
        elif row.step == "application":
            candidate = row.candidate or {}
            try:
                application = self.api.request(
                    "POST",
                    "/staff/v1/applications",
                    {"candidate_id": candidate["id"], "position_id": self.position_id},
                    key=row.keys["application"],
                )["application"]
            except ApiError as error:
                if error.code != "APPLICATION_DUPLICATE":
                    raise
                page = self.api.request(
                    "GET",
                    "/staff/v1/applications",
                    params={"candidate_id": candidate["id"], "position_id": self.position_id},
                )
                if not page["items"]:
                    raise
                application = page["items"][0]
            row.application_id = str(application["id"])
            row.application_scope = str(application["scope_id"])
            row.step = "item"
        elif row.step == "item":
            self.api.request(
                "POST",
                f"/staff/v1/screening-runs/{self.run_id}/items",
                {"application_id": row.application_id},
                key=row.keys["item"],
            )
            row.step = "upload"
        elif row.step == "upload":

            def upload(candidate: dict[str, Any]) -> None:
                row.document_id = self.until_free(
                    ["PDF_UPLOAD_BUSY"],
                    lambda: self.upload(candidate, row),
                    record,
                    tries=UPLOAD_BUSY_TRIES,
                )
                row.step = "extract"
                row.upload_key_fresh = False

            self.on_current_revision(row, upload)
        elif row.step == "extract":
            self.on_current_revision(row, lambda candidate: self.extract(row, candidate, record))
        elif row.step == "ai":
            self.request_ai(row, record)

    def extract(self, row: Row, candidate: dict[str, Any], record: dict[str, Any]) -> None:
        document_id = row.document_id
        if document_id is None:
            raise IntakeFailed("INTAKE_STATE_INVALID", False)
        state = self.until_free(
            SLOT_BUSY, lambda: self.extraction("POST", candidate, document_id), record
        )
        polls = 0
        while state in ("pending", "running") and polls < EXTRACTION_POLLS:
            self.sleep(EXTRACTION_POLL_S)
            state = self.until_free(
                SLOT_BUSY, lambda: self.extraction("GET", candidate, document_id), record
            )
            polls += 1
        record["polls"] = polls
        record["extraction"] = state
        if state == "unreadable":
            raise IntakeFailed("PDF_EXTRACTION_UNREADABLE", True)
        if state == "failed":
            raise IntakeFailed("PDF_EXTRACTION_FAILED", True)
        if state not in ("complete", "partial"):
            raise IntakeFailed("PDF_EXTRACTION_TIMEOUT", False)
        row.step = "ai"

    def request_ai(self, row: Row, record: dict[str, Any]) -> None:
        application_id = row.application_id
        if application_id is None or row.document_id is None:
            raise IntakeFailed("INTAKE_STATE_INVALID", False)
        busy: ApiError | None = None
        try:
            # client.ts requestAi: the row decides which route the job goes through.
            board_row = self.board_row(application_id, "request")
            if board_row is not None and not board_row.get("rubric_matches_run"):
                path = f"/staff/v1/applications/{application_id}/ai-assessments"
                record["route"] = "application"
            else:
                path = (
                    f"/staff/v1/screening-runs/{self.run_id}/items/{application_id}/ai-assessments"
                )
                record["route"] = "run"
            job = self.api.request("POST", path, key=row.keys["ai"])
            record["job_id"] = job.get("id")
        except ApiError as error:
            if error.code != "AI_BUSY":
                raise
            busy = error
        # client.ts aiReads: the row is done only when the AI reads this row's CV.
        found = intake_job(self.board_row(application_id, "check"))
        if found is not None and found.get("source_document_id") == row.document_id:
            row.step = "done"
            row.parked_until = None
            return
        if busy is not None:
            raise busy
        raise IntakeFailed("SCREENING_CV_REPLACED", True)

    # ----- one row (orchestrator.ts runRow)

    def run_row(self, row: Row, save: Callable[[], None]) -> None:
        row.parked_until = None
        row.started_at = row.started_at or now_iso()
        began = time.monotonic()
        calls = self.api.calls
        try:
            while row.step != "done":
                record: dict[str, Any] = {"step": row.step, "at": now_iso()}
                step_began = time.monotonic()
                try:
                    self.advance(row, record)
                except (ApiError, IntakeFailed) as error:
                    record["code"] = error.code
                    raise
                finally:
                    record["ms"] = round((time.monotonic() - step_began) * 1000, 1)
                    row.steps.append(record)
        except ApiError as error:
            if error.code == "AI_BUSY" and row.ai_busy_count + 1 < AI_BUSY_TRIES:
                row.ai_busy_count += 1
                row.parked_until = time.monotonic() + AI_BUSY_RETRY_S
            else:
                row.failure = {"code": error.code, "status": error.status, "refused": error.refused}
        except IntakeFailed as error:
            row.failure = {"code": error.code, "status": None, "refused": error.refused}
        finally:
            row.intake_s += time.monotonic() - began
            row.calls += self.api.calls - calls
            if row.step == "done" or row.failure is not None:
                row.finished_at = now_iso()
            save()

    def run(self, rows: list[Row], save: Callable[[], None], log: Callable[[str], None]) -> None:
        """IntakeQueue.run: rows in order; a parked row comes back when its time is due, after
        the rows that can go on now."""
        while True:
            now = time.monotonic()
            waiting = [row for row in rows if row.waiting()]
            if not waiting:
                return
            due = [row for row in waiting if row.parked_until is None or row.parked_until <= now]
            if not due:
                self.sleep(max(min(r.parked_until or now for r in waiting) - now, 0))
                continue
            row = due[0]
            self.run_row(row, save)
            state = "done" if row.step == "done" else (row.failure or {}).get("code", "parked")
            log(f"CV {row.index + 1}/{len(rows)} {row.cv_id}: {state} ({row.intake_s:.1f} s)")


# --------------------------------------------------------------------------- the run


@dataclass
class Inputs:
    fixture: dict[str, Any]
    fixture_path: Path
    fixture_sha256: str
    pdfs: Path
    manifest_sha256: str | None
    items: list[dict[str, Any]]
    # The cast file next to the fixture (name, digest, what it holds), or None without one.
    cast: dict[str, Any] | None = None


def load_inputs(pdfs: Path, fixture_path: Path, cvs: int | None) -> Inputs:
    from scripts.ai_check import Fixture

    pdfs, fixture_path = guard(pdfs), guard(fixture_path)
    raw = fixture_path.read_bytes()
    fixture = Fixture.model_validate_json(raw).model_dump(mode="json")
    manifest_path = pdfs / "manifest.json"
    manifest_sha: str | None = None
    if manifest_path.is_file():
        manifest_bytes = manifest_path.read_bytes()
        manifest_sha = hashlib.sha256(manifest_bytes).hexdigest()
        manifest = json.loads(manifest_bytes)
        if manifest.get("synthetic") is not True:
            raise SystemExit("BATCH100_PDFS_NOT_SYNTHETIC: manifest.json lacks synthetic: true")
        listed = manifest["items"]
    else:
        listed = [{"file": path.name} for path in sorted(pdfs.glob("*.pdf"))]
    by_id = {cv["id"]: cv for cv in fixture["cvs"]}
    cast_path = guard(cast_file_for(fixture_path))
    cast: dict[str, Any] | None = None
    entries: dict[str, dict[str, Any]] = {}
    if cast_path.is_file():
        cast_bytes = cast_path.read_bytes()
        entries = cast_entries(json.loads(cast_bytes))
        cast = {
            "file": cast_path.name,
            "sha256": hashlib.sha256(cast_bytes).hexdigest(),
            "items": len(entries),
            "with_tier": sum(1 for entry in entries.values() if entry["tier"] is not None),
        }
    items = []
    for entry in listed[: cvs if cvs is not None else None]:
        file = guard(pdfs / entry["file"])
        data = file.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if entry.get("sha256") not in (None, digest):
            raise SystemExit(f"BATCH100_PDF_CHANGED: {file.name}; render the PDFs again")
        cv_id = str(entry.get("fixture") or file.stem)
        display = entry.get("display_name")
        if not display and cv_id in by_id:
            display = by_id[cv_id]["pages"][0][0]
        items.append(
            {
                **entry,
                "cv_id": cv_id,
                "path": file,
                "data": data,
                "sha256": digest,
                "display_name": display,
                "checked": entry.get("checked"),
                "tier": entries.get(cv_id, {}).get("tier"),
                "suspicious": entries.get(cv_id, {}).get("suspicious"),
            }
        )
    if not items:
        raise SystemExit(f"BATCH100_NO_PDFS: {pdfs}")
    if len(items) > MAX_CVS:
        raise SystemExit(f"BATCH100_TOO_MANY_CVS: at most {MAX_CVS}")
    return Inputs(
        fixture, fixture_path, hashlib.sha256(raw).hexdigest(), pdfs, manifest_sha, items, cast
    )


def git_commit() -> dict[str, Any]:
    """Read-only: the checkout's commit and whether it has local changes."""
    git = shutil.which("git")
    if git is None:
        return {"commit": None, "dirty": None}
    try:
        head = subprocess.run(  # noqa: S603 - git, read-only
            [git, "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, timeout=10
        ).stdout.strip()
        dirty = subprocess.run(  # noqa: S603 - git, read-only
            [git, "status", "--porcelain"], cwd=ROOT, capture_output=True, text=True, timeout=30
        ).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return {"commit": None, "dirty": None}
    return {"commit": head or None, "dirty": bool(dirty)}


class Run:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.start = time.monotonic()
        self.output = guard(OUTPUT / f"{args.label}.json")
        self.stop_file = guard(OUTPUT / f"{args.label}.stop")
        self.report: dict[str, Any] = {}
        self.rows: list[Row] = []
        self.board_log = BoardLog(self.start)
        self.item_log = ItemLog(self.start)
        self.session = Session()
        self.install: Installation | None = None
        self.job: probe.OwnedJob | None = None
        self.memory: probe.MemorySampler | None = None
        self.vram: probe.VramSampler | None = None
        self.vram_tool = probe.nvidia_smi()
        self.poller: BoardPoller | None = None
        self.apis: list[Api] = []
        self.lock = threading.Lock()
        # Set once collect() has read every row's job and proposal.
        self.collected = False

    def watch_stop_file(self) -> None:
        """Stop the run as on Ctrl+C once `<label>.stop` appears (removed first if stale)."""
        self.stop_file.unlink(missing_ok=True)

        def watch() -> None:
            while not self.stop_file.exists():
                time.sleep(STOP_FILE_POLL_S)
            self.log(f"{self.stop_file.name} found: stopping")
            _thread.interrupt_main()

        threading.Thread(target=watch, name="stop-file", daemon=True).start()

    # ----- output

    def log(self, line: str) -> None:
        print(f"[{time.monotonic() - self.start:8.1f}s] {line}", flush=True)

    def save(self, final: bool = False) -> None:
        """Rewrite the report. A progress save that fails (write_json_atomic already retried)
        is counted and logged, never allowed to end the run; only the final one raises."""
        try:
            self._write()
        except OSError as error:
            if final:
                raise
            with self.lock:
                self.report["save_failures"] = int(self.report.get("save_failures") or 0) + 1
            self.log(f"report not saved this time: {error}")

    def _write(self) -> None:
        with self.lock:
            self.report["updated_at"] = now_iso()
            self.report["rows"] = [row.as_json() for row in self.rows]
            self.report["board"] = self.board_log.as_json()
            self.report["item"] = self.item_log.as_json()
            self.report["memory"] = self.memory.as_json() if self.memory else None
            if self.vram is not None:
                self.report["vram"] = self.vram.as_json()
            elif not self.vram_tool:
                self.report["vram"] = {"measured": False, "reason": "nvidia-smi not found"}
            else:
                self.report["vram"] = {"measured": False, "reason": "sampler not started"}
            self.report["totals"] = self.totals()
            write_json_atomic(self.output, self.report)

    def totals(self) -> dict[str, Any]:
        rows = [row.as_json() for row in self.rows]
        jobs = [row["job"] for row in rows if row.get("job")]
        finished = [t for job in jobs if (t := parse_time(job.get("finished_at"))) is not None]
        batches = ai_batches(jobs)
        timeline = self.report.get("timeline", {})
        run_at = parse_time(timeline.get("run_created_at"))
        # The previews (intake-dialog.tsx) run before the run exists; a user waits for them too.
        first_at = parse_time(timeline.get("previews_started_at")) or run_at
        intake_end = parse_time(timeline.get("intake_finished_at"))
        last = max(finished) if finished else None
        total_s = (last - run_at).total_seconds() if run_at and last else None
        end_to_end_s = (last - first_at).total_seconds() if first_at and last else None
        outcome = outcome_counts(rows)
        return {
            "outcome": outcome,
            "intake_wall_s": (
                (intake_end - run_at).total_seconds() if run_at and intake_end else None
            ),
            "total_wall_s": total_s,
            "end_to_end_wall_s": end_to_end_s,
            "cvs_per_hour": outcome["succeeded"] / end_to_end_s * 3600 if end_to_end_s else None,
            "cvs_per_hour_from_run": outcome["succeeded"] / total_s * 3600 if total_s else None,
            "intake_row_s": latency_summary([r["intake_s"] for r in rows if r["finished_at"]]),
            "ai": ai_throughput(batches),
            "ai_batches": batches,
            "ai_batch_per_cv_s": latency_summary([b["per_cv_s"] for b in batches]),
            "ai_queue_s": latency_summary(
                [
                    (s - c).total_seconds()
                    for job in jobs
                    if (c := parse_time(job.get("created_at"))) is not None
                    and (s := parse_time(job.get("started_at"))) is not None
                ]
            ),
            "quality": quality_totals(jobs),
            # Integrity hints are read once, at the final board (collect).
            "calibration": calibration(rows, integrity_read=self.collected),
            "relogins": self.session.relogins,
            "driver_wall_s": round(time.monotonic() - self.start, 1),
        }

    # ----- setup

    def preflight(self) -> None:
        running = [r for r in probe.snapshot().values() if probe.role_of(r.image) == "llama-server"]
        if running:
            raise SystemExit(
                "BATCH100_LLAMA_RUNNING: another llama-server runs; the AI's free-memory check "
                "and the measurement need it stopped"
            )

    def build(self, source: Path, inputs: Inputs) -> Installation:
        from scripts.standalone_payload import write_app

        device, cvs = self.args.device, len(inputs.items)
        contracts = ROOT / "contracts"
        needed = sum(
            a["bytes"]
            for role in ("ai1", "ai2", "runtime")
            for a in manifest_assets(contracts, CPU_MANIFEST, role)
        )
        if device != "cpu":
            needed += sum(a["bytes"] for a in manifest_assets(contracts, CUDA_MANIFEST, "runtime"))
        needed += sum(len(item["data"]) for item in inputs.items) + 2 * 1024**3
        temp = Path(tempfile.gettempdir()).resolve()
        free = shutil.disk_usage(temp).free
        if free < needed:
            raise SystemExit(f"BATCH100_DISK: {free // 1024**2} MiB free, need {needed // 1024**2}")
        root = temp / f"cv-batch100-{self.args.label}-{uuid4().hex[:8]}"
        root.mkdir()
        self.log(f"temporary installation: {root}")
        self.job = probe.OwnedJob()
        install = Installation(
            root, root / "payload", root / "data", self.args.postgres_bin, self.job
        )
        self.install = install
        write_app(install.payload)
        config_path = install.payload / "app" / "config" / "standalone.json"
        raw = json.loads(config_path.read_text(encoding="utf-8"))
        config = patch_config(raw, device, cvs)
        config_path.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
        self.report["config"]["app"] = {
            "local_ai": config["local_ai"],
            "screening": config["screening"],
            "request_timeout_ms": config["network"]["request_timeout_ms"],
            "worker_concurrency": config["resources"]["worker_concurrency"],
        }
        copy_runtime(contracts, CPU_MANIFEST, source / "runtime", install.payload / "llama-cpu")
        cuda = source / "runtime-cuda"
        if device == "cuda" or (device == "auto" and cuda.is_dir()):
            # Before `prepare`, so that Layout.ensure makes the folder private.
            copy_runtime(contracts, CUDA_MANIFEST, cuda, install.data / "runtime-cuda")
        self.report["config"]["cuda_runtime_copied"] = (install.data / "runtime-cuda").is_dir()
        return install

    def bring_up(self, install: Installation, source: Path) -> str:
        began = time.monotonic()
        prepared = install.run("prepare")
        self.mark("prepare_s", began)
        origin = str(prepared["api_origin"])
        self.log(f"prepared, API {origin}; copying the models (about 5.6 GB)")
        began = time.monotonic()
        install.run("models-import", "--from", str(source / "models"), timeout_s=IMPORT_TIMEOUT_S)
        self.mark("models_import_s", began)

        def roots() -> list[int]:
            # Read at each sample: serve starts after the sampler, and the postmaster may restart.
            found = [probe.postmaster_pid(install.data / "pg")]
            if install.serve_process is not None:
                found.append(install.serve_process.pid)
            return [pid for pid in found if pid is not None]

        self.memory = probe.MemorySampler(
            self.start, self.job, roots, baseline_available=self.report["available_at_start"]
        )
        self.memory.start()
        if self.vram_tool:
            baseline = self.report["vram_baseline_mib"]
            self.vram = probe.VramSampler(self.vram_tool, self.start, baseline)
            self.vram.start()
        began = time.monotonic()
        process = install.start_serve()
        api = self.api(origin)
        deadline = time.monotonic() + READY_TIMEOUT_S
        ready: dict[str, Any] = {}
        while True:
            if process.poll() is not None:
                raise StepFailed(f"serve exited with {process.returncode}")
            try:
                ready = api.request("GET", "/ready", authorized=False)
                break
            except ApiError:
                if time.monotonic() > deadline:
                    raise StepFailed("API not ready") from None
                time.sleep(0.5)
        self.mark("api_ready_s", began)
        deadline = time.monotonic() + AI_READY_TIMEOUT_S
        while (ready.get("capabilities", {}).get("local_ai") or {}).get("state") != "ready":
            if time.monotonic() > deadline or process.poll() is not None:
                code = (ready.get("capabilities", {}).get("local_ai") or {}).get("code")
                raise StepFailed(f"local AI not ready: {code}")
            time.sleep(2)
            try:
                ready = api.request("GET", "/ready", authorized=False)
            except ApiError as error:
                ready = error.body if isinstance(error.body, dict) else {}
        self.mark("ai_ready_s", began)
        self.report["readiness"] = ready.get("capabilities", {}).get("local_ai")
        return origin

    def api(self, origin: str) -> Api:
        control_s = self.report["config"]["app"]["request_timeout_ms"] / 1000
        client = Api(origin, control_s, self.session)
        self.apis.append(client)
        return client

    def mark(self, name: str, began: float) -> None:
        self.report["setup"][name] = round(time.monotonic() - began, 2)

    def sign_in(self, install: Installation, api: Api) -> None:
        instance = api.request("GET", "/auth/v1/instance", authorized=False)
        if instance.get("state") != "new":
            raise StepFailed(f"installation not new: {instance.get('state')}")
        startup = install.run_secret("proof")["startup"]
        password = secrets.token_urlsafe(24)
        account = {
            "instance_id": instance["instance_id"],
            "login_name": LOGIN_NAME,
            "password": password,
        }
        api.request(
            "POST",
            "/auth/v1/bootstrap",
            {**account, "agency_name": f"Cơ quan đo tải {SYNTHETIC}"},
            headers={"X-Bootstrap-Authority": startup},
            authorized=False,
        )
        result = api.request("POST", "/auth/v1/login", account, authorized=False)
        self.session.instance_id = str(instance["instance_id"])
        self.session.login_name = LOGIN_NAME
        self.session.password = password
        self.session.token = str(result["token"])

    def position(self, api: Api, fixture: dict[str, Any]) -> dict[str, Any]:
        """One-time setup: default policies, a company, a position with an approved JD and job
        source, and a rubric from the fixture's criteria (draft, then approved)."""
        timings: dict[str, float] = {}

        def timed(name: str, call: Callable[[], Any]) -> Any:
            began = time.monotonic()
            try:
                return call()
            finally:
                timings[name] = round((time.monotonic() - began) * 1000, 1)

        policies = timed("policies_ms", lambda: api.request("POST", "/staff/v1/policies/defaults"))
        pins = {
            f"{kind}_policy_id": str(policies[kind])
            for kind in ("source", "consent", "retention", "erasure", "resource")
        }
        company = timed(
            "company_ms",
            lambda: api.request(
                "POST",
                "/staff/v1/companies",
                {"name": f"Công ty Đo Tải Mẫu {SYNTHETIC}", "office_location": "Hà Nội"},
                key=str(uuid4()),
            ),
        )["company"]
        positions = f"/staff/v1/companies/{company['id']}/positions"
        title = str(fixture["position_title"])
        if SYNTHETIC not in title:
            title = f"{title} {SYNTHETIC}"
        position = timed(
            "position_ms",
            lambda: api.request("POST", positions, {"title": title[:200]}, key=str(uuid4())),
        )["position"]
        path = f"{positions}/{position['id']}"
        jd = timed(
            "jd_ms",
            lambda: api.request(
                "POST",
                path + "/jd-versions",
                {
                    "expected_revision": position["revision"],
                    "content": "\n".join(fixture["jd_text"]).strip(),
                    "source": f"Mô tả công việc do nhân viên viết {SYNTHETIC}",
                    "status": "approved",
                    "reference_date": None,
                    "previous_jd_id": position["current_jd_id"],
                },
                key=str(uuid4()),
            ),
        )
        current = api.request("GET", path)
        source = timed(
            "source_ms",
            lambda: api.request(
                "POST",
                path + "/job-source-versions",
                {
                    "expected_revision": current["revision"],
                    "previous_id": None,
                    "title": f"Yêu cầu năng lực {SYNTHETIC}",
                    "content": requirement_lines(fixture["jd_text"]),
                    "provenance": f"Nhân viên soạn từ JD {SYNTHETIC}",
                    "license": "Chỉ dùng để đo tải",
                    "status": "approved",
                },
                key=str(uuid4()),
            ),
        )
        definition = rubric_definition(
            fixture, jd["jd"]["id"], source["source"]["id"], f"Tiêu chí {title}"
        )
        current = api.request("GET", path)
        draft = timed(
            "rubric_draft_ms",
            lambda: api.request(
                "POST",
                path + "/rubric-definitions",
                {
                    "expected_revision": current["revision"],
                    "previous_id": None,
                    "status": "draft",
                    "definition": definition,
                    "reviewed_warnings": [],
                },
                key=str(uuid4()),
            ),
        )
        approved = timed(
            "rubric_approve_ms",
            lambda: api.request(
                "POST",
                path + "/rubric-definitions",
                {
                    "expected_revision": draft["position_revision"],
                    "previous_id": draft["rubric"]["id"],
                    "status": "approved",
                    "definition": definition,
                    "reviewed_warnings": reviewed_warnings(definition),
                },
                key=str(uuid4()),
            ),
        )
        self.report["setup"]["requests_ms"] = timings
        return {
            "pins": pins,
            "company_id": company["id"],
            "position_id": position["id"],
            "position_path": path,
            "rubric_id": approved["rubric"]["id"],
            "definition": definition,
        }

    def previews(self, api: Api) -> None:
        """intake-dialog.tsx: each dropped file is read once, in order, before the run starts."""
        results: list[dict[str, Any]] = []
        began = time.monotonic()
        self.report["timeline"]["previews_started_at"] = now_iso()
        for row in self.rows:
            started = time.monotonic()
            tries, code, found = 0, None, None
            for attempt in range(1, PREVIEW_BUSY_TRIES + 1):
                tries = attempt
                try:
                    preview = api.request(
                        "POST",
                        "/staff/v1/intake/preview",
                        content=row.data,
                        timeout_s=transfer_timeout_s(len(row.data), api.client.timeout.read or 10),
                    )
                    code = None
                    found = {
                        "name": bool(preview.get("display_name")),
                        "contacts": len(preview.get("contacts") or []),
                    }
                    break
                except ApiError as error:
                    code = error.code
                    if error.code != "PDF_UPLOAD_BUSY" or attempt >= PREVIEW_BUSY_TRIES:
                        break
                    time.sleep(PREVIEW_BUSY_WAIT_S)
            results.append(
                {
                    "cv_id": row.cv_id,
                    "ms": round((time.monotonic() - started) * 1000, 1),
                    "tries": tries,
                    "code": code,
                    "found": found,
                }
            )
        ok = [r["ms"] for r in results if r["code"] is None]
        self.report["preview"] = {
            "items": results,
            "total_s": round(time.monotonic() - began, 2),
            "summary": latency_summary(ok),
            "failures": dict(Counter(str(r["code"]) for r in results if r["code"])),
        }
        self.log(f"previewed {len(results)} PDFs in {self.report['preview']['total_s']} s")

    def wait_for_ai(self, install: Installation, intake_end: float) -> None:
        """Until no AI job of the run is queued or running, from the board the poller reads.
        Only a board read that began after the intake ended counts: an older one may miss the
        last row's job."""
        deadline = time.monotonic() + self.args.ai_timeout_minutes * 60
        last_note = 0.0
        done = {row.application_id for row in self.rows if row.step == "done"}
        absorbed: dict[str, Any] | None = None
        while True:
            if install.serve_process is not None and install.serve_process.poll() is not None:
                raise StepFailed(f"serve exited with {install.serve_process.returncode}")
            latest = self.poller.board() if self.poller else None
            if latest is not None and latest[0] is not absorbed:
                # Every progress save carries the job times, so an aborted run keeps them.
                absorbed = latest[0]
                self.absorb(absorbed)
            if latest is not None and latest[1] >= intake_end:
                board = latest[0]
                jobs = {i["application_id"]: intake_job(i) for i in board["items"]}
                states = Counter(str(job["state"]) for job in jobs.values() if job is not None)
                pending = states.get("queued", 0) + states.get("running", 0)
                missing = sum(1 for app in done if jobs.get(app) is None)
                if pending == 0 and missing == 0:
                    self.log(f"AI finished: {dict(states)}")
                    return
                if time.monotonic() - last_note >= PROGRESS_EVERY_S:
                    last_note = time.monotonic()
                    self.log(f"AI jobs: {dict(states)}")
                    self.save()
            if time.monotonic() > deadline:
                raise StepFailed("AI jobs still pending at --ai-timeout-minutes")
            time.sleep(5)

    def collect(self, api: Api, run_id: str) -> None:
        """The final board (read until its integrity hints stop changing: a read derives at most
        10 of them) and each application's latest proposal."""
        board: dict[str, Any] = {}
        previous: object = None
        for _ in range(12):
            board = self.board_log.read(api, run_id, "final")
            hints = [item.get("integrity") for item in board["items"]]
            if hints == previous:
                break
            previous = hints
            time.sleep(1)
        by_app = {item["application_id"]: item for item in board["items"]}
        self.report["timeline"]["ai_median_ms"] = board.get("ai_median_ms")
        for row in self.rows:
            item = by_app.get(row.application_id or "")
            if item is None:
                continue
            row.integrity = item.get("integrity")
            row.ai_estimate = estimate_record(item.get("ai_estimate"))
            row.ai_partial_estimate = partial_record(item.get("ai_partial_estimate"))
            row.ai_coverage = coverage_record(item.get("ai_coverage"))
            job = intake_job(item)
            if job is None:
                continue
            latest = api.request(
                "GET", f"/staff/v1/applications/{row.application_id}/ai-assessments/latest"
            )
            proposal = latest.get("proposal")
            if proposal is not None and proposal.get("job_id") != job["id"]:
                proposal = None
            row.job = job_record(job, row.document_id, proposal_quality(proposal))
        self.collected = True

    def absorb(self, board: dict[str, Any]) -> None:
        """Each row's job as the board shows it (no quality: that needs a request per row)."""
        by_app = {item["application_id"]: item for item in board.get("items", [])}
        with self.lock:
            for row in self.rows:
                item = by_app.get(row.application_id or "")
                if item is not None:
                    row.ai_estimate = estimate_record(item.get("ai_estimate"))
                    row.ai_partial_estimate = partial_record(item.get("ai_partial_estimate"))
                    row.ai_coverage = coverage_record(item.get("ai_coverage"))
                job = intake_job(item)
                if job is not None:
                    row.job = job_record(job, row.document_id, None)

    def salvage(self, api: Api | None, run_id: str | None) -> None:
        """After an abort or failure in the AI phase: the final board and each finished job's
        proposal, when the API still answers, so hours of AI timing are not lost. Best effort;
        a second Ctrl+C skips it."""
        if api is None or run_id is None or self.collected:
            return
        serve = self.install.serve_process if self.install else None
        if serve is None or serve.poll() is not None:
            return
        if self.poller is not None:
            self.poller.stop()
        self.log("reading what the AI finished before teardown (Ctrl+C again skips this)")
        try:
            self.collect(api, run_id)
            self.report["salvaged"] = True
        except (Exception, KeyboardInterrupt) as error:  # noqa: BLE001 - best effort only
            self.report["salvaged"] = f"{type(error).__name__}: {error}"

    def rescore(self, api: Api, setup: dict[str, Any], run_id: str) -> None:
        """Approve a second rubric version (same criteria, new title), then time the rescore of
        the whole run: one transaction that copies every item (0056 screening_run_rescore_v1)."""
        path = setup["position_path"]
        definition = dict(setup["definition"])
        definition["title"] = (definition["title"] + " - bản 2")[:120]
        current = api.request("GET", path)
        draft = api.request(
            "POST",
            path + "/rubric-definitions",
            {
                "expected_revision": current["revision"],
                "previous_id": setup["rubric_id"],
                "status": "draft",
                "definition": definition,
                "reviewed_warnings": [],
            },
            key=str(uuid4()),
        )
        api.request(
            "POST",
            path + "/rubric-definitions",
            {
                "expected_revision": draft["position_revision"],
                "previous_id": draft["rubric"]["id"],
                "status": "approved",
                "definition": definition,
                "reviewed_warnings": reviewed_warnings(definition),
            },
            key=str(uuid4()),
        )
        began = time.monotonic()
        result = api.request(
            "POST",
            f"/staff/v1/screening-runs/{run_id}/rescore",
            {"title": f"Chấm lại {self.args.label}"},
            key=str(uuid4()),
        )
        ms = round((time.monotonic() - began) * 1000, 1)
        board = self.board_log.read(api, result["run"]["id"], "rescore-board")
        self.report["rescore"] = {
            "ms": ms,
            "created": result.get("created"),
            "items": result.get("items"),
            "skipped": result.get("skipped"),
            "board_rows": len(board["items"]),
        }
        self.log(f"rescore of {result.get('items')} items took {ms} ms")

    # ----- the whole run

    def execute(self) -> int:
        args = self.args
        source = (args.source or ROOT / ".local").resolve()
        inputs = load_inputs(args.pdfs, args.fixture, args.cvs)
        people = unique_identities(inputs.items)
        self.rows = [
            Row(
                index=index,
                cv_id=item["cv_id"],
                file=item["path"],
                data=item["data"],
                sha256=item["sha256"],
                person=person,
                expected_rejection=item.get("expected_rejection"),
                tier=item.get("tier"),
                suspicious=item.get("suspicious"),
                keys={
                    k: str(uuid4()) for k in ("candidate", "application", "item", "upload", "ai")
                },
            )
            for index, (item, person) in enumerate(zip(inputs.items, people, strict=True))
        ]
        self.report = {
            "schema": SCHEMA,
            "label": args.label,
            "status": "running",
            "started_at": now_iso(),
            "machine": {
                "platform": platform.platform(),
                "processor": platform.processor(),
                "logical_cpus": os.cpu_count(),
                "total_memory_bytes": probe.total_memory_bytes(),
                "gpu": probe.gpu_name(self.vram_tool),
            },
            "code": git_commit(),
            "config": {
                "device": args.device,
                "cvs": len(self.rows),
                "preview": not args.no_preview,
                "rescore": args.rescore,
                "fixture": inputs.fixture_path.name,
                "fixture_sha256": inputs.fixture_sha256,
                "fixture_note": inputs.fixture.get("note"),
                "criteria": [c["key"] for c in inputs.fixture["criteria"]],
                "pdfs": inputs.pdfs.name,
                "pdf_manifest_sha256": inputs.manifest_sha256,
                "pdfs_unchecked": sum(1 for i in inputs.items if i.get("checked") is None),
                "cast": inputs.cast,
            },
            "setup": {},
            "timeline": {},
            "vram_baseline_mib": None,
            # Free physical RAM before anything of the app started (the RAM-drop baseline).
            "available_at_start": probe.available_memory_bytes(),
            "rescore": None,
            "preview": None,
            "cleanup": None,
        }
        self.preflight()
        if self.vram_tool:
            self.report["vram_baseline_mib"] = probe.vram_baseline(self.vram_tool)
        self.save()
        self.watch_stop_file()
        api: Api | None = None
        run_id: str | None = None
        try:
            install = self.build(source, inputs)
            origin = self.bring_up(install, source)
            api = self.api(origin)
            self.sign_in(install, api)
            self.log("signed in as the first administrator")
            setup = self.position(api, inputs.fixture)
            # The weights `--sweep` needs to tell a full or partial estimate.
            self.report["rubric"] = {
                "weights": {c["key"]: c["weight"] for c in setup["definition"]["criteria"]}
            }
            shared = {
                "source_kind": "staff_entry",
                "source_description": f"Nhân viên nạp CV hàng loạt để đo tải {SYNTHETIC}",
                **setup["pins"],
                "consent_expires_at": (datetime.now(UTC) + CONSENT_FOR)
                .replace(microsecond=0)
                .isoformat(),
                "consent_confirmed": True,
                "synthetic": True,
            }
            if not args.no_preview:
                self.previews(api)
            run = api.request(
                "POST",
                "/staff/v1/screening-runs",
                {"position_id": setup["position_id"], "title": f"Đo tải {len(self.rows)} CV"},
                key=str(uuid4()),
            )["run"]
            self.report["timeline"]["run_created_at"] = now_iso()
            self.report["run_id"] = run_id = run["id"]
            poll_s = self.report["config"]["app"]["screening"]["board_poll_ms"] / 1000
            self.poller = BoardPoller(self.api(origin), run["id"], poll_s, self.board_log)
            self.poller.start()
            intake = Intake(
                api,
                self.item_log,
                run["id"],
                setup["position_id"],
                shared,
                api.client.timeout.read or 10,
            )
            self.log(f"intake of {len(self.rows)} CVs into run {run['id']}")
            intake.run(self.rows, self.save, self.log)
            intake_end = time.monotonic()
            self.report["timeline"]["intake_finished_at"] = now_iso()
            self.save()
            self.wait_for_ai(install, intake_end)
            self.report["timeline"]["ai_finished_at"] = now_iso()
            self.poller.stop()
            self.collect(api, run["id"])
            if args.rescore:
                self.rescore(api, setup, run["id"])
            self.report["status"] = "completed"
        except KeyboardInterrupt:
            self.report["status"] = "aborted"
            self.report["error"] = "interrupted"
            self.log("interrupted: stopping everything")
            self.salvage(api, run_id)
        except (StepFailed, ApiError, IntakeFailed, OSError, SystemExit) as error:
            self.report["status"] = "failed"
            self.report["error"] = str(error)
            self.log(f"failed: {error}")
            self.salvage(api, run_id)
        except Exception as error:  # noqa: BLE001 - a driver bug: still stop and report
            self.report["status"] = "failed"
            self.report["error"] = f"{type(error).__name__}: {error}"
            traceback.print_exc()
            self.salvage(api, run_id)
        finally:
            saved = self.teardown()
        print(self.summary(), flush=True)
        return 0 if self.report["status"] == "completed" and saved else 1

    def teardown(self) -> bool:
        """Stop everything this run started and write the report a last time; True when that
        write succeeded. Ctrl+C is held off meanwhile: a second interrupt must not skip stopping
        PostgreSQL, closing the job, removing the temporary folder or the final save."""
        presses = 0

        def held(_signum: int, _frame: object) -> None:
            nonlocal presses
            presses += 1
            with contextlib.suppress(OSError):
                # os.write, not print: a signal handler may run in the middle of a print.
                os.write(2, b"cleanup in progress: Ctrl+C is held until it ends\n")

        previous = signal.signal(signal.SIGINT, held)
        try:
            cleanup = self._stop_all()
            if presses:
                cleanup["interrupts_held"] = presses
            self.report["cleanup"] = cleanup
            self.report["finished_at"] = now_iso()
            try:
                self.save(final=True)
            except OSError as error:
                self.log(f"the final report could not be written: {error}")
                return False
            return True
        finally:
            signal.signal(signal.SIGINT, previous)

    def _stop_all(self) -> dict[str, Any]:
        """Each step on its own: one that fails does not skip the ones after it."""
        cleanup: dict[str, Any] = {}

        def step(name: str, action: Callable[[], object]) -> None:
            try:
                result = action()
                if result is not None:
                    cleanup[name] = result
            except Exception as error:  # noqa: BLE001 - the later steps must still run
                cleanup[name] = f"error: {type(error).__name__}: {error}"

        if self.poller is not None:
            step("poller", self.poller.stop)
        if self.session.token and self.apis:
            step("logout", lambda: self.logout(self.apis[0]))
        self.session.password = ""
        self.session.token = ""
        for client in self.apis:
            step("clients", client.close)
        install = self.install
        if install is not None:
            step("serve", install.stop_serve)
            step("cluster", install.stop_cluster)
        if self.memory is not None:
            step("memory", lambda: self.stop_thread(self.memory))
        if self.vram is not None:
            step("vram", lambda: self.stop_thread(self.vram))
        if self.job is not None:
            step("left_running", self.close_job)
        if install is not None:
            step(
                "postmaster_pid_left",
                lambda: (install.data / "pg" / "postmaster.pid").exists(),
            )
            step("root", lambda: self.remove_root(install))
        return cleanup

    @staticmethod
    def logout(api: Api) -> str:
        try:
            api.request("POST", "/auth/v1/logout")
        except ApiError as error:
            return error.code
        return "done"

    @staticmethod
    def stop_thread(thread: probe.MemorySampler | probe.VramSampler | None) -> None:
        if thread is not None:
            thread.stop()
            thread.join(timeout=5)

    def close_job(self) -> int:
        """Whatever is still in the job is killed; the count is reported."""
        job = self.job
        if job is None:
            return 0
        left = job.members()
        if left:
            job.terminate()
            time.sleep(2)
        job.close()
        return len(left)

    def remove_root(self, install: Installation) -> str:
        if self.args.keep:
            return f"kept: {install.root}"
        shutil.rmtree(install.root, ignore_errors=True)
        return "removed" if not install.root.exists() else "partly left"

    def summary(self) -> str:
        totals = self.report.get("totals", {})
        outcome = totals.get("outcome", {})
        board = (self.report.get("board") or {}).get("summary", {})
        memory = self.report.get("memory") or {}
        vram = self.report.get("vram") or {}
        peaks = memory.get("peak_dedup_working_set", {})
        ai = totals.get("ai") or {}
        per_cv = totals.get("ai_batch_per_cv_s") or {}

        def mib(value: object) -> str:
            return "-" if not isinstance(value, int | float) else f"{value / 1048576:.0f} MiB"

        lines = [
            f"batch100 {self.report.get('label')}: {self.report.get('status')}"
            + (f" ({self.report.get('error')})" if self.report.get("error") else ""),
            f"  CVs: {outcome.get('attempted')} attempted, {outcome.get('succeeded')} succeeded, "
            f"{outcome.get('expected_rejection')} expected rejections, "
            f"{outcome.get('unexpected_failure')} unexpected failures {outcome.get('codes')}",
            f"  wall: {_cell(_div(totals.get('end_to_end_wall_s'), 60))} min with previews, "
            f"{_cell(_div(totals.get('total_wall_s'), 60))} min from run creation, "
            f"{_cell(_div(totals.get('intake_wall_s'), 60))} min intake; "
            f"{_cell(totals.get('cvs_per_hour'))} CV/h with previews",
            f"  AI: {ai.get('batches')} batches, {_cell(ai.get('per_hour'))} completed CV/h "
            f"(first claim to last finish), {_cell(ai.get('per_hour_busy'))} while busy; "
            f"per CV p50 {_cell(per_cv.get('p50'))} s, p95 {_cell(per_cv.get('p95'))} s",
            f"  board: p50 {_cell(board.get('p50'))} ms, p95 {_cell(board.get('p95'))} ms, "
            f"max {_cell(board.get('max'))} ms at up to {board.get('max_rows')} rows; "
            f"failures {board.get('failures')}",
            "  memory: free RAM drop "
            + mib(memory.get("available_memory_drop_bytes"))
            + "; peak deduplicated total "
            + mib((memory.get("peak_total_dedup_working_set") or {}).get("bytes"))
            + ", "
            + ", ".join(
                f"{role} {mib((peaks.get(role) or {}).get('bytes'))}" for role in probe.ROLES
            ),
            "  VRAM: "
            + (
                f"peak {vram.get('peak_mib')} MiB, {vram.get('peak_above_baseline_mib')} MiB above "
                f"idle {vram.get('baseline_mib')} MiB"
                if vram.get("measured")
                else "not measured"
            ),
            f"  cleanup: {self.report.get('cleanup')}",
            f"  report: {self.output}",
        ]
        return "\n".join(lines)


# --------------------------------------------------------------------------- entry point


def label(value: str) -> str:
    if not LABEL.fullmatch(value):
        raise argparse.ArgumentTypeError("1-40 lowercase letters, digits or '-'")
    return value


def arguments(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m scripts.batch100",
        description="Measure a batch of synthetic CVs through a throwaway installed app.",
    )
    parser.add_argument("--report", nargs="+", type=Path, help="print a table of these reports")
    parser.add_argument(
        "--sweep",
        type=Path,
        metavar="REPORT",
        help="replay AI 2's thresholds on this report's probabilities and print the tables",
    )
    parser.add_argument("--pdfs", type=Path, help="folder with the PDFs and manifest.json")
    parser.add_argument("--fixture", type=Path, help="ai_check fixture JSON the PDFs came from")
    parser.add_argument("--label", type=label, help="report name: .local/batch100/<label>.json")
    parser.add_argument("--device", choices=DEVICES, default="auto")
    parser.add_argument("--cvs", type=int, help=f"use the first N PDFs (at most {MAX_CVS})")
    parser.add_argument(
        "--source",
        type=Path,
        help="a .local folder with models/, runtime/ and runtime-cuda/ (default: this .local)",
    )
    parser.add_argument(
        "--postgres-bin",
        type=Path,
        default=Path(shutil.which("pg_ctl") or DEFAULT_POSTGRES_BIN / "pg_ctl.exe").parent,
    )
    parser.add_argument("--no-preview", action="store_true", help="skip the preview phase")
    parser.add_argument("--rescore", action="store_true", help="also time a rescore of the run")
    parser.add_argument("--keep", action="store_true", help="keep the temporary installation")
    parser.add_argument("--ai-timeout-minutes", type=float, default=900.0)
    args = parser.parse_args(argv)
    if args.report and args.sweep:
        parser.error("--report and --sweep go alone")
    if args.report or args.sweep:
        return args
    missing = [name for name in ("pdfs", "fixture", "label") if getattr(args, name) is None]
    if missing:
        parser.error("needs --" + ", --".join(missing) + " (or --report)")
    if args.cvs is not None and not 1 <= args.cvs <= MAX_CVS:
        parser.error(f"--cvs must be 1..{MAX_CVS}")
    return args


def main(argv: Sequence[str] | None = None) -> int:
    args = arguments(argv)
    if args.report or args.sweep:
        paths = args.report or [args.sweep]
        reports = [json.loads(guard(path).read_text(encoding="utf-8")) for path in paths]
        for path, report in zip(paths, reports, strict=True):
            if report.get("schema") != SCHEMA:
                raise SystemExit(f"BATCH100_REPORT_UNKNOWN: {path}")
        # The tables carry Vietnamese text; a Windows console may default to a code page
        # that cannot print it.
        if isinstance(sys.stdout, io.TextIOWrapper):
            sys.stdout.reconfigure(encoding="utf-8")
        print(sweep_markdown(reports[0]) if args.sweep else report_markdown(reports))
        return 0
    output = guard(OUTPUT / f"{args.label}.json")
    if output.exists():
        raise SystemExit(f"BATCH100_LABEL_USED: {output} exists; choose another --label")
    return Run(args).execute()


if __name__ == "__main__":
    sys.exit(main())
