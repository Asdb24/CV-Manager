"""Rescoring a screening run on the position's newer rubric (migration 0056).

Applications stay pinned to the rubric they were created under and staff only score on that pin.
A rescore run holds the same applications on the newer rubric; the AI reads each of them against
it, and for an application pinned to an older rubric that is an estimate on the rescore board
only: never a proposal staff can score with, never a score, and it never disturbs the source run.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_api.assessments import ai_state
from cv_api.time_limits import LARGE_OPERATION_TIMEOUT_MS
from cv_foundation.ai_proposal_contracts import AiAssessmentLatest
from cv_foundation.candidate_contracts import candidate_constraints
from cv_foundation.database import Transaction
from network_fixture import network_workspace
from psycopg import sql
from psycopg.types.json import Jsonb
from test_ai_assessments import AiCase, store_extraction
from test_ai_assessments import ai as ai  # noqa: F401 - a pytest fixture
from test_ai_proposal_sql import (
    RUNNER,
    SECRET,
    assess,
    claim,
    complete,
    create_job,
    fail_job,
    has_upload,
    proposal,
    runtime,
    staff_call,
    store_upload,
)
from test_application_migration import migrate, migration_revision
from test_applications import Recruitment, checked, refusal, setup_recruitment
from test_assessments import write
from test_screening import (
    RUNS,
    add,
    app_id,
    apply,
    approve_quarters_rubric,
    board,
    open_run,
    quarters_proposal,
    report_csv_table,
    report_rows,
    row_of,
)

HEAD = "0075_latest_reading_facts"
PREDECESSOR = "0055_integrity_signals"
NEW_TITLE = "Kinh nghiệm thực hành theo bộ tiêu chí mới"
WAIT_S = 30


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def approve_next_rubric(r: Recruitment) -> dict[str, Any]:
    """Staff approve a second rubric for the position (the one criterion keeps its key, so
    the fixture proposals still fit); new applications are pinned to it from now on."""
    p = r.position
    base = f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}/rubric-definitions"
    definition = checked(
        r.workspace.client.get(f"{base}/{p['rubric_definition_id']}", headers=r.admin.headers())
    )["definition"]
    definition["title"] = "SYNTHETIC rubric, second version"
    definition["criteria"][0]["title"] = NEW_TITLE
    body: dict[str, Any] = {
        "expected_revision": p["position_revision"],
        "previous_id": p["rubric_definition_id"],
        "status": "draft",
        "definition": definition,
        "reviewed_warnings": [],
    }
    draft = checked(r.workspace.client.post(base, headers=r.admin.headers(), json=body), 201)
    body.update(
        expected_revision=draft["position_revision"],
        previous_id=draft["rubric"]["id"],
        status="approved",
        reviewed_warnings=["SEMANTIC_REVIEW:practice"],
    )
    approved = checked(r.workspace.client.post(base, headers=r.admin.headers(), json=body), 201)
    r.position = {
        **p,
        "position_revision": approved["position_revision"],
        "rubric_definition_id": approved["rubric"]["id"],
    }
    rubric: dict[str, Any] = approved["rubric"]
    return rubric


def rescore(
    r: Recruitment, run: str, key: str | None = None, title: str = "Chấm lại (hư cấu)"
) -> Any:
    return r.workspace.client.post(
        f"{RUNS}/{run}/rescore", headers=r.recruiter.headers(key), json={"title": title}
    )


def run_job(r: Recruitment, application: dict[str, Any], run: str, key: Any = None) -> Any:
    """Queues a job for the run as the API does (ai_job_create_v2), on a stored upload."""
    if not has_upload(r, application):
        store_upload(r, application)
    return staff_call(
        r,
        "SELECT cv.ai_job_create_v2(%s,%s,%s,%s,%s)",
        (app_id(application), run, key or uuid4(), RUNNER, hashlib.sha256(SECRET).hexdigest()),
    )


def pins(r: Recruitment) -> list[tuple[Any, ...]]:
    with r.workspace.connect() as db:
        return db.execute(
            "SELECT id,rubric_definition_id,revision FROM cv.application ORDER BY id"
        ).fetchall()


def assessments(r: Recruitment) -> int:
    with r.workspace.connect() as db:
        row = db.execute("SELECT count(*) FROM cv.assessment").fetchone()
    assert row is not None
    return int(row[0])


def test_reading_or_copying_a_whole_run_gets_the_long_time_limit(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch
) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    approve_next_rubric(r)
    limits: dict[str, int] = {}
    execute = Transaction.execute

    def watched(tx: Transaction, statement: str, parameters: Any = None) -> Any:
        for name in ("screening_board_v4", "screening_run_rescore_v2", "screening_run_list"):
            if name in statement:
                row = execute(
                    tx, "SELECT setting::integer FROM pg_settings WHERE name='statement_timeout'"
                ).fetchone()
                assert row is not None
                limits[name] = int(row[0])
        return execute(tx, statement, parameters)

    monkeypatch.setattr(Transaction, "execute", watched)
    board(r, run)
    checked(rescore(r, run), 201)
    checked(
        r.workspace.client.get(
            RUNS,
            headers=r.recruiter.headers(),
            params={"position_id": str(r.position["position_id"])},
        )
    )
    assert limits["screening_board_v4"] == LARGE_OPERATION_TIMEOUT_MS
    assert limits["screening_run_rescore_v2"] == LARGE_OPERATION_TIMEOUT_MS
    # The next transaction on the same pool is back at the ordinary limit.
    assert limits["screening_run_list"] < LARGE_OPERATION_TIMEOUT_MS


def test_a_run_is_rescored_once_on_the_newer_rubric_with_its_visible_applications(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    created = checked(open_run(r), 201)["run"]
    source = created["id"]
    first = apply(r, "Đỗ Văn Một (hư cấu)")
    second = apply(r, "Lâm Thị Hai (hư cấu)")
    archived = apply(r, "Tạ Văn Lưu Trữ (hư cấu)")
    for application in (first, second, archived):
        checked(add(r, source, application))
    # Nothing newer to rescore on yet.
    assert board(r, source)["newer_rubric"] is None
    refusal(rescore(r, source), 409, "SCREENING_RUBRIC_UNCHANGED")
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{archived['application']['candidate_id']}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ để kiểm tra chấm lại (hư cấu)."},
        )
    )
    newer = approve_next_rubric(r)
    before = pins(r)
    offered = board(r, source)["newer_rubric"]
    assert offered["rubric_definition_id"] == newer["id"]
    assert offered["rubric_version"] > created["rubric_version"]
    assert offered["rescore_run_id"] is None

    key = str(uuid4())
    result = checked(rescore(r, source, key), 201)
    run = result["run"]
    assert (result["created"], result["replayed"], result["items"], result["skipped"]) == (
        True,
        False,
        2,
        1,
    )
    assert run["rubric_definition_id"] == newer["id"]
    assert run["rubric_version"] == offered["rubric_version"]
    assert run["title"] == "Chấm lại (hư cấu)"
    assert run["source"] == {
        "id": source,
        "title": created["title"],
        "rubric_version": created["rubric_version"],
    }
    # The same key replays the run; another body under it is a conflict.
    again = checked(rescore(r, source, key), 201)
    assert again["run"] == run and again["replayed"] is True and again["created"] is False
    refusal(rescore(r, source, key, "Lô khác (hư cấu)"), 409, "IDEMPOTENCY_CONFLICT")
    # A run is rescored once per rubric: asking again opens the same run.
    other = checked(rescore(r, source), 201)
    assert other["run"]["id"] == run["id"] and other["created"] is False
    assert board(r, source)["newer_rubric"]["rescore_run_id"] == run["id"]
    # The rescore run is on the current rubric: nothing newer to rescore it on.
    rescored = board(r, run["id"])
    assert rescored["newer_rubric"] is None and rescored["run"]["source"] == run["source"]
    assert [x["application_id"] for x in rescored["items"]] == [app_id(first), app_id(second)]
    # Copied applications keep their rubric: staff still score them on it.
    assert all(x["rubric_matches_run"] is False for x in rescored["items"])
    assert pins(r) == before and assessments(r) == 0
    listed = checked(
        r.workspace.client.get(
            RUNS, headers=r.recruiter.headers(), params={"position_id": r.position["position_id"]}
        )
    )
    assert [(x["id"], x["source"]) for x in listed["items"]] == [
        (run["id"], run["source"]),
        (source, None),
    ]
    refusal(rescore(r, run["id"]), 409, "SCREENING_RUBRIC_UNCHANGED")
    refusal(rescore(r, str(uuid4())), 404, "SCREENING_NOT_FOUND")
    assert rescore(r, source, title="  Lô\u0007  ").status_code == 422
    assert (
        r.workspace.client.post(f"{RUNS}/{source}/rescore", json={"title": "x"}).status_code == 401
    )


def test_a_run_job_reads_the_run_rubric_and_leaves_the_source_run_alone(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Quách Văn Chấm Lại (hư cấu)")
    checked(add(r, source, application))
    old = create_job(r, application)["job"]
    claim(r, old["id"])
    complete(r, old["id"], proposal(4))
    newer = approve_next_rubric(r)
    run = checked(rescore(r, source), 201)["run"]["id"]
    # Created after the approval: pinned to the newer rubric, but not in the rescore run.
    outsider = apply(r, "Kha Thị Ngoài Lượt (hư cấu)")

    key = uuid4()
    queued = run_job(r, application, run, key)
    job = queued["job"]
    assert queued["replayed"] is False and job["state"] == "queued"
    with r.workspace.connect() as db:
        stored = db.execute(
            "SELECT rubric_definition_id::text,screening_run_id::text FROM cv.ai_assessment_job "
            "WHERE id=%s",
            (job["id"],),
        ).fetchone()
    assert stored == (newer["id"], run)
    assert run_job(r, application, run, key) == {"job": job, "replayed": True}
    with pytest.raises(psycopg.Error, match="IDEMPOTENCY_CONFLICT"):
        run_job(r, application, source, key)
    with pytest.raises(psycopg.Error, match="SCREENING_ITEM_NOT_FOUND"):
        run_job(r, outsider, run)
    with pytest.raises(psycopg.Error, match="SCREENING_NOT_FOUND"):
        run_job(r, application, str(uuid4()))
    # One unfinished job per application, whatever its run.
    with pytest.raises(psycopg.Error, match="AI_BUSY"):
        create_job(r, application)

    # The source run keeps the estimate of its own rubric's job.
    kept = row_of(board(r, source), application)
    assert kept["ai_job"]["id"] == old["id"] and kept["ai_proposal"]["from_latest_job"] is True
    assert kept["ai_estimate"]["total"] == "4.00"
    waiting = row_of(board(r, run), application)
    assert waiting["ai_job"]["id"] == job["id"] and waiting["ai_job"]["state"] == "queued"
    assert waiting["ai_proposal"] is None and waiting["ai_estimate"] is None

    claim(r, job["id"])
    done = complete(r, job["id"], proposal(2))
    assert done["rubric_definition_id"] == newer["id"]
    estimated = row_of(board(r, run), application)
    assert estimated["rubric_matches_run"] is False and estimated["confirmed"] is None
    assert estimated["ai_estimate"]["total"] == "2.00"
    assert row_of(board(r, source), application)["ai_estimate"]["total"] == "4.00"
    # The review screen only ever offers proposals on the application's own rubric.
    latest = staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (app_id(application),))
    assert latest["job"]["id"] == old["id"] and latest["proposal"]["job_id"] == old["id"]
    shown = checked(
        r.workspace.client.get(
            f"/staff/v1/applications/{app_id(application)}/assessments",
            headers=r.recruiter.headers(),
        )
    )
    assert shown["job"]["id"] == old["id"] and shown["proposal"]["id"] != done["id"]
    # A proposal on another rubric can never be scored with.
    refused = assess(r, application, 2, expected=0, proposal_id=done["id"])
    assert refused.status_code == 409 and refused.json()["code"] == "ASSESSMENT_PROPOSAL_INVALID"
    assert assessments(r) == 0
    # A job's run never changes.
    with r.workspace.connect() as db:
        with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT"):
            db.execute(
                "UPDATE cv.ai_assessment_job SET screening_run_id=NULL WHERE id=%s", (job["id"],)
            )
        db.rollback()


def test_a_score_on_the_older_rubric_never_ranks_in_the_rescore_run(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Viên Thị Đã Chấm (hư cấu)")
    checked(add(r, source, application))
    checked(write(r, application, 2), 201)
    approve_next_rubric(r)
    run = checked(rescore(r, source), 201)["run"]["id"]
    job = run_job(r, application, run)["job"]
    claim(r, job["id"])
    complete(r, job["id"], proposal(4))

    old = row_of(board(r, source), application)
    assert old["confirmed"]["total"] == "2.00" and old["confirmed_elsewhere"] is None
    assert old["ai_estimate"] is None
    row = row_of(board(r, run), application)
    # The older score is a note on the row; the row ranks by the estimate on the run's rubric.
    assert row["confirmed"] is None
    assert row["confirmed_elsewhere"]["total"] == "2.00"
    assert row["confirmed_elsewhere"]["rubric_version"] == old["rubric_version"]
    assert row["ai_estimate"]["total"] == "4.00"
    assert set(row["ai_estimate"]) == {"kind", "proposal_id", "total", "exact_total"}


def test_a_row_of_the_older_rubric_gets_a_partial_estimate_as_an_estimate_only(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Viên Văn Một Phần (hư cấu)")
    checked(add(r, source, application))
    checked(write(r, application, 2), 201)
    approve_quarters_rubric(r)
    run = checked(rescore(r, source), 201)["run"]["id"]
    job = run_job(r, application, run)["job"]
    claim(r, job["id"])
    complete(r, job["id"], quarters_proposal(practice=5, docker=4, english=4))

    row = row_of(board(r, run), application)
    assert row["rubric_matches_run"] is False and row["confirmed"] is None
    # The older score stays a note; the row ranks by the estimate on the known criteria.
    assert row["confirmed_elsewhere"]["total"] == "2.00"
    assert row["ai_estimate"] is None
    assert row["ai_partial_estimate"]["value"] == "4.40"
    assert row["ai_coverage"]["known"] == 3


def test_the_ai_is_unavailable_and_a_resent_run_request_still_gets_its_job(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Hà Văn Chưa Có AI (hư cấu)")
    checked(add(r, source, application))
    approve_next_rubric(r)
    run = checked(rescore(r, source), 201)["run"]["id"]
    path = f"{RUNS}/{run}/items/{app_id(application)}/ai-assessments"
    refused = r.workspace.client.post(path, headers=r.recruiter.headers())
    assert refused.status_code == 409 and refused.json()["code"] == "AI_UNAVAILABLE"
    # A job queued before the AI stopped is returned to a resent request.
    key = str(uuid4())
    job = run_job(r, application, run, key)["job"]
    replayed = checked(r.workspace.client.post(path, headers=r.recruiter.headers(key)), 202)
    assert replayed["id"] == job["id"]
    missing = r.workspace.client.post(
        f"{RUNS}/{str(uuid4())}/items/{app_id(application)}/ai-assessments",
        headers=r.recruiter.headers(),
    )
    assert missing.status_code == 409 and missing.json()["code"] == "AI_UNAVAILABLE"


def test_the_api_runs_the_ai_on_the_rescore_runs_rubric(ai: AiCase) -> None:
    r = ai.r
    application = r.create()
    store_extraction(r, application)
    source = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, source, application))
    approve_next_rubric(r)
    run = checked(rescore(r, source), 201)["run"]["id"]
    path = f"{RUNS}/{run}/items/{app_id(application)}/ai-assessments"
    key = str(uuid4())
    job = checked(r.workspace.client.post(path, headers=r.recruiter.headers(key)), 202)
    deadline = time.monotonic() + WAIT_S
    while (row := row_of(board(r, run), application))["ai_job"]["state"] != "completed":
        assert time.monotonic() < deadline, row
        time.sleep(0.05)
    assert row["ai_job"]["id"] == job["id"] and row["ai_estimate"]["total"] == "4.00"
    # AI 1 read the rescore run's rubric, not the one the application is pinned to.
    [given] = ai.stub.inputs
    assert [c.title for c in given.criteria] == [NEW_TITLE]
    # The review screen still has nothing on the application's own rubric.
    latest = checked(
        r.workspace.client.get(
            f"/staff/v1/applications/{app_id(application)}/ai-assessments/latest",
            headers=r.recruiter.headers(),
        )
    )
    assert latest == {"job": None, "proposal": None, "busy": None}
    again = checked(r.workspace.client.post(path, headers=r.recruiter.headers(key)), 202)
    assert again["id"] == job["id"] and len(ai.stub.inputs) == 1
    other = r.workspace.client.post(
        f"{RUNS}/{source}/items/{str(uuid4())}/ai-assessments", headers=r.recruiter.headers()
    )
    assert other.status_code == 404 and other.json()["code"] == "APPLICATION_NOT_FOUND"
    outsider = r.workspace.client.post(
        f"{RUNS}/{str(uuid4())}/items/{app_id(application)}/ai-assessments",
        headers=r.recruiter.headers(),
    )
    assert outsider.status_code == 404 and outsider.json()["code"] == "SCREENING_NOT_FOUND"


def review(r: Recruitment, application: dict[str, Any]) -> dict[str, Any]:
    """What the review screen reads for an application."""
    return checked(
        r.workspace.client.get(
            f"/staff/v1/applications/{app_id(application)}/assessments",
            headers=r.recruiter.headers(),
        )
    )


def ai_jobs(r: Recruitment) -> dict[str, int]:
    counted: dict[str, int] = checked(
        r.workspace.client.get(
            "/staff/v1/reports/summary",
            headers=r.recruiter.headers(),
            params={"position_id": r.position["position_id"]},
        )
    )["ai_jobs"]
    return counted


def test_a_rescore_job_stays_out_of_reports_and_is_busy_on_the_review_screen(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Âu Văn Báo Cáo (hư cấu)")
    checked(add(r, source, application))
    old = create_job(r, application)["job"]
    claim(r, old["id"])
    complete(r, old["id"], proposal(4))
    before = report_rows(r), report_csv_table(r), ai_jobs(r)
    assert before[0][0]["ai_job_state"] == "completed" and before[2]["completed"] == 1
    approve_next_rubric(r)
    run = checked(rescore(r, source), 201)["run"]["id"]

    job = run_job(r, application, run)["job"]
    # Reports and the CSV tell the AI state on the application's own rubric only.
    assert (report_rows(r), report_csv_table(r), ai_jobs(r)) == before
    # The review screen says the AI is busy with the application, without offering its result.
    latest = staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (app_id(application),))
    assert latest["job"]["id"] == old["id"] and latest["busy"]["id"] == job["id"]
    # (The AI is off in this workspace, so the state is worked out as the API does.)
    assert ai_state(None, AiAssessmentLatest.model_validate(latest)) == ("running", None)
    shown = review(r, application)
    assert shown["job"]["id"] == old["id"] and shown["proposal"]["job_id"] == old["id"]
    # The rescore board tells the two jobs apart; the source board has only its own.
    row = row_of(board(r, run), application)
    assert row["ai_job"]["id"] == job["id"] and row["pinned_job"]["id"] == old["id"]
    kept = row_of(board(r, source), application)
    assert kept["ai_job"]["id"] == old["id"] and kept["pinned_job"] is None

    claim(r, job["id"])
    fail_job(r, job["id"], "AI_TIMEOUT")
    # A failed estimate is not a failed proposal.
    assert (report_rows(r), report_csv_table(r), ai_jobs(r)) == before
    latest = staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (app_id(application),))
    assert latest["busy"] is None and latest["job"]["id"] == old["id"]
    assert ai_state(None, AiAssessmentLatest.model_validate(latest)) == ("idle", None)
    again = run_job(r, application, run)["job"]
    claim(r, again["id"])
    complete(r, again["id"], proposal(2))
    assert (report_rows(r), report_csv_table(r), ai_jobs(r)) == before
    assert row_of(board(r, run), application)["ai_estimate"]["total"] == "2.00"


def test_an_application_without_a_proposal_gets_none_from_a_rescore(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Bế Thị Chưa Có Đề Xuất (hư cấu)")
    checked(add(r, source, application))
    approve_next_rubric(r)
    run = checked(rescore(r, source), 201)["run"]["id"]
    job = run_job(r, application, run)["job"]
    claim(r, job["id"])
    complete(r, job["id"], proposal(5))
    # An estimate on the run's board is no proposal anywhere else.
    (row,) = report_rows(r)
    assert row["ai_job_state"] is None and row["assessment"] is None
    assert ai_jobs(r) == {"none": 1, "queued": 0, "running": 0, "completed": 0, "failed": 0}
    shown = review(r, application)
    assert (shown["job"], shown["proposal"]) == (None, None)
    assert row_of(board(r, run), application)["pinned_job"] is None


def test_erasing_a_scope_removes_its_run_jobs_and_their_proposals(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Cù Văn Xóa Lượt (hư cấu)")
    checked(add(r, run, application))
    # A job queued through the run on the application's own rubric: staff score with it.
    job = run_job(r, application, run)["job"]
    claim(r, job["id"])
    done = complete(r, job["id"], proposal(3))
    checked(assess(r, application, 3, expected=0, proposal_id=done["id"]), 201)
    approve_next_rubric(r)
    rescored = checked(rescore(r, run), 201)["run"]["id"]
    estimate = run_job(r, application, rescored)["job"]
    claim(r, estimate["id"])
    complete(r, estimate["id"], proposal(4))
    with r.workspace.connect() as db:
        scope = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (app_id(application),)
        ).fetchone()
    assert scope is not None
    with runtime(r, r.admin.token) as db:
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT (SELECT count(*) FROM cv.screening_item),"
            "(SELECT count(*) FROM cv.ai_assessment_job),"
            "(SELECT count(*) FROM cv.ai_assessment_proposal),"
            "(SELECT count(*) FROM cv.assessment),(SELECT count(*) FROM cv.screening_run)"
        ).fetchone() == (0, 0, 0, 0, 2)
    # The runs hold no personal data and stay, with nothing on their boards.
    assert board(r, run)["items"] == [] and board(r, rescored)["items"] == []


def test_two_requests_at_once_rescore_a_run_once(recruitment: Recruitment) -> None:
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, source, apply(r, "Dư Thị Cùng Lúc (hư cấu)")))
    approve_next_rubric(r)
    statement = "SELECT cv.screening_run_rescore_v2(%s,%s,%s)"
    second: list[Any] = []
    # The first request holds its transaction open while the second one arrives.
    with runtime(r, r.recruiter.token) as db:
        row = db.execute(statement, (source, "Chấm lại A (hư cấu)", uuid4())).fetchone()
        assert row is not None
        first = row[0]
        waiting = threading.Thread(
            target=lambda: second.append(
                staff_call(r, statement, (source, "Chấm lại B (hư cấu)", uuid4()))
            )
        )
        waiting.start()
        time.sleep(0.5)
        assert second == []
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    waiting.join(WAIT_S)
    assert first["created"] is True
    [other] = second
    assert other["created"] is False and other["run"]["id"] == first["run"]["id"]
    assert other["run"]["title"] == "Chấm lại A (hư cấu)"
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.screening_run WHERE source_run_id=%s", (source,)
        ).fetchone() == (1,)


def test_an_application_added_while_a_run_is_rescored_is_not_copied(
    recruitment: Recruitment,
) -> None:
    """Its candidate was not locked, and locking it later could deadlock with an erasure."""
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    kept = apply(r, "Dư Thị Có Sẵn (hư cấu)")
    checked(add(r, source, kept))
    late = apply(r, "Dư Thị Đến Sau (hư cấu)")
    approve_next_rubric(r)
    done: list[Any] = []
    with r.workspace.connect() as db:
        # The rescore waits for this candidate, after it has listed the applications.
        db.execute(
            "SELECT 1 FROM cv.candidate WHERE id=(SELECT candidate_id FROM cv.application"
            " WHERE id=%s) FOR UPDATE",
            (app_id(kept),),
        )
        rescoring = threading.Thread(
            target=lambda: done.append(
                staff_call(
                    r,
                    "SELECT cv.screening_run_rescore_v2(%s,%s,%s)",
                    (source, "Chấm lại lúc đang nạp (hư cấu)", uuid4()),
                )
            )
        )
        rescoring.start()
        time.sleep(0.5)
        assert done == []
        checked(add(r, source, late))
    rescoring.join(WAIT_S)
    [result] = done
    assert result["created"] is True
    assert [row["application_id"] for row in board(r, result["run"]["id"])["items"]] == [
        app_id(kept)
    ]


def test_the_runtime_reads_only_the_versions_0056_added(recruitment: Recruitment) -> None:
    # 0060 added the intake's item read; 0070's screening_board_v4 is the board since then;
    # 0068 replaced screening_item_add_v1 and screening_run_rescore_v1 with capless v2.
    granted = (
        "screening_run_list_v2(uuid,integer)",
        "screening_item_add_v2(uuid,uuid,uuid)",
        "screening_run_rescore_v2(uuid,text,uuid)",
        "screening_board_v4(uuid,cv.digest)",
        "screening_item_state_v1(uuid,uuid)",
        "ai_job_create_v2(uuid,uuid,uuid,uuid,cv.digest)",
        "ai_job_replay_v2(uuid,uuid,uuid)",
        "ai_assessment_latest_v2(uuid)",
        "report_summary_v2(uuid,uuid)",
        "report_rows_v2(uuid,uuid,text,text,uuid,integer)",
    )
    withheld = (
        "screening_run_list_v1(uuid,integer)",
        "screening_item_add_v1(uuid,uuid,uuid,integer)",
        "screening_run_rescore_v1(uuid,text,uuid,integer)",
        "screening_board_v1(uuid,cv.digest)",
        "screening_board_v2(uuid,cv.digest)",
        "screening_board_v3(uuid,cv.digest)",
        "screening_board_rows_v1(uuid,cv.screening_run,cv.digest)",
        "screening_consent_v1(uuid)",
        "screening_document_v2(uuid,uuid,cv.digest,cv.file_intent)",
        "ai_assessment_latest_v1(uuid)",
        "report_summary_v1(uuid,uuid)",
        "report_rows_v1(uuid,uuid,text,text,uuid,integer)",
        "report_base_v2(uuid,uuid,uuid)",
        "screening_run_record_v2(cv.screening_run)",
        "screening_newer_rubric_v1(cv.screening_run)",
        "screening_rescore_result_v1(cv.screening_run,boolean,boolean)",
        "ai_job_run_binding_v1()",
    )
    with recruitment.workspace.connect() as db:
        for name in granted + withheld:
            row = db.execute(
                "SELECT has_function_privilege('cv_runtime',%s,'EXECUTE'),"
                "has_function_privilege('cv_public',%s,'EXECUTE'),"
                "has_function_privilege('cv_probe',%s,'EXECUTE')",
                (f"cv.{name}",) * 3,
            ).fetchone()
            assert row == (name in granted, False, False), name


def rows(r: Recruitment, table: str) -> list[tuple[Any, ...]]:
    with r.workspace.connect() as db:
        query = sql.SQL("SELECT to_jsonb(x)::text FROM cv.{} x ORDER BY 1").format(
            sql.Identifier(table)
        )
        return db.execute(query).fetchall()


def test_a_populated_0055_upgrade_keeps_runs_and_jobs_as_they_were(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path, revision=PREDECESSOR) as w:
        assert migration_revision(w) == PREDECESSOR
        r = setup_recruitment(w)
        run = staff_call(
            r,
            "SELECT cv.screening_run_create_v1(%s,%s,%s)",
            (r.position["position_id"], "Lô trước 0056 (hư cấu)", uuid4()),
        )["run"]["id"]
        # The API refuses a schema older than its own: everything goes through SQL here.
        application = staff_call(
            r,
            "SELECT cv.application_create_v1(%s,%s,%s)",
            (r.candidate["id"], r.position["position_id"], uuid4()),
        )
        staff_call(
            r, "SELECT cv.screening_item_add_v1(%s,%s,%s,50)", (run, app_id(application), uuid4())
        )
        job = create_job(r, application)["job"]
        claim(r, job["id"])
        complete(r, job["id"], proposal(4))
        tables = ("screening_run", "screening_item", "ai_assessment_job", "ai_assessment_proposal")
        before = {table: rows(r, table) for table in tables}
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        after = {table: rows(r, table) for table in tables}
        # Only the new columns appear, empty: an older run is no rescore and an older job
        # names no run.
        for table, column in (
            ("screening_run", "source_run_id"),
            ("ai_assessment_job", "screening_run_id"),
        ):
            assert [
                json.dumps({k: v for k, v in json.loads(x).items() if k != column}, sort_keys=True)
                for (x,) in after[table]
            ] == [json.dumps(json.loads(x), sort_keys=True) for (x,) in before[table]]
            assert all(json.loads(x)[column] is None for (x,) in after[table])
        assert after["screening_item"] == before["screening_item"]
        assert after["ai_assessment_proposal"] == before["ai_assessment_proposal"]
        # The upgraded board reads the older job's estimate as before.
        row = row_of(board(r, run), application)
        assert row["ai_job"]["id"] == job["id"] and row["ai_estimate"]["total"] == "4.00"
        assert row["rubric_matches_run"] is True


@pytest.mark.parametrize("kind", ["withdraw", "edit", "erase", "direct_scope_revoke"])
def test_rescore_skips_candidate_changed_concurrently_without_failing_run(
    recruitment: Recruitment, kind: str
) -> None:
    """When one candidate concurrently withdraws consent, edits contact, or is erased while a
    rescore runs, only that candidate is skipped; the rescore still succeeds with HTTP 201."""
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    kept = apply(r, "Nguyễn Văn Giữ Lại (hư cấu)")
    leaving = apply(r, "Trần Thị Rút Cùng Lúc (hư cấu)")
    for application in (kept, leaving):
        checked(add(r, source, application))
    approve_next_rubric(r)

    leaving_cid = str(leaving["application"]["candidate_id"])
    leaving_scope = str(leaving["application"]["scope_id"])
    bounds = candidate_constraints(r.workspace.settings.resources).model_dump()

    if kind == "direct_scope_revoke":
        blocker = r.workspace.connect()
        blocker.execute("SET LOCAL session_replication_role=replica")
        blocker.execute(
            "UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE id=%s",
            (leaving_scope,),
        )
    elif kind == "erase":
        blocker = runtime(r, r.admin.token)
        blocker.execute("SELECT cv.candidate_erase_v2(%s,%s)", (leaving_cid, 1))
    else:
        blocker = runtime(r, r.admin.token)
        payload: dict[str, Any] = (
            {"reason": "Ứng viên rút đồng ý giữa lúc chấm lại (hư cấu)"}
            if kind == "withdraw"
            else {
                **r.business.body,
                "email": f"edited-race-{uuid4().hex[:8]}@example.invalid",
                "correction_reason": "Sửa liên hệ giữa lúc chấm lại (hư cấu)",
                "display_name": "Trần Thị Đã Sửa Cùng Lúc (hư cấu)",
            }
        )
        blocker.execute(
            "SELECT cv.candidate_write_v2(%s,%s,%s,%s,%s,%s)",
            (kind, leaving_cid, 1, uuid4(), Jsonb(payload), Jsonb(bounds)),
        )

    blocker_pid_row = blocker.execute("SELECT pg_backend_pid()").fetchone()
    assert blocker_pid_row is not None
    blocker_pid = int(blocker_pid_row[0])

    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(rescore, r, source, title=f"Chấm lại đồng thời {kind} (hư cấu)")
            deadline = time.monotonic() + 10.0
            while time.monotonic() < deadline:
                assert not pending.done(), pending.result().text
                with r.workspace.connect() as probe:
                    waiting = probe.execute(
                        "SELECT count(*) FROM pg_stat_activity "
                        "WHERE datname=current_database() AND usename='cv_runtime' "
                        "AND pid<>%s AND wait_event_type='Lock'",
                        (blocker_pid,),
                    ).fetchone()
                if waiting is not None and waiting[0] > 0:
                    break
                time.sleep(0.01)
            else:
                raise AssertionError(f"rescore did not block on concurrent {kind}")
            if kind != "direct_scope_revoke":
                blocker.execute("SET CONSTRAINTS ALL IMMEDIATE")
                blocker.execute("SELECT cv.auth_validate_transaction()")
            blocker.commit()
            response = pending.result(timeout=WAIT_S)
    finally:
        blocker.rollback()
        blocker.close()

    result = checked(response, 201)
    assert result["created"] is True and result["replayed"] is False
    expected_skipped = 0 if kind == "erase" else 1
    assert (result["items"], result["skipped"]) == (1, expected_skipped)
    assert [row["application_id"] for row in board(r, result["run"]["id"])["items"]] == [
        app_id(kept)
    ]


@pytest.mark.parametrize("state", ["archived_candidate", "removed_application", "edited_candidate"])
def test_rescore_skips_non_visible_items_without_registering_scope_obligation(
    recruitment: Recruitment, state: str
) -> None:
    """Skipped items must never register a commit-time scope obligation: even if a skipped
    candidate's consent expires before commit, the rescore still commits cleanly."""
    r = recruitment
    source = checked(open_run(r), 201)["run"]["id"]
    kept = apply(r, "Phạm Văn Hợp Lệ (hư cấu)")
    skipped = apply(r, "Lê Thị Bỏ Qua (hư cấu)")
    for application in (kept, skipped):
        checked(add(r, source, application))
    approve_next_rubric(r)

    skipped_cid = str(skipped["application"]["candidate_id"])
    expiring_scope = str(skipped["application"]["scope_id"])
    if state == "archived_candidate":
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{skipped_cid}/archive",
                headers=r.recruiter.headers(),
                json={"expected_revision": 1, "reason": "Lưu trữ trước chấm lại (hư cấu)."},
            )
        )
    elif state == "removed_application":
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
                (app_id(skipped),),
            )
    else:
        edited = checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{skipped_cid}",
                headers=r.recruiter.headers(),
                json={
                    **r.business.body,
                    "email": f"edited-skip-{uuid4().hex[:8]}@example.invalid",
                    "expected_revision": 1,
                    "correction_reason": "Đổi phạm vi trước chấm lại (hư cấu)",
                    "display_name": "Lê Thị Đã Đổi Phạm Vi (hư cấu)",
                },
            )
        )
        # Old scope is revoked while the new current_scope_id is still live during rescore.
        expiring_scope = str(edited["candidate"]["scope_id"])

    with r.workspace.connect() as db:
        db.execute("SET LOCAL session_replication_role=replica")
        row = db.execute(
            "UPDATE cv.privacy_scope SET consent_expires_at=clock_timestamp()+interval '2 seconds' "
            "WHERE id=%s RETURNING consent_expires_at",
            (expiring_scope,),
        ).fetchone()
    assert row is not None
    expiry = row[0]

    with runtime(r, r.recruiter.token) as db:
        res = db.execute(
            "SELECT cv.screening_run_rescore_v2(%s,%s,%s)",
            (source, f"Chấm lại không đăng ký nghĩa vụ {state} (hư cấu)", uuid4()),
        ).fetchone()
        assert res is not None
        payload = res[0]
        assert db.execute("SELECT clock_timestamp()<%s", (expiry,)).fetchone() == (True,)
        db.execute("SELECT pg_sleep_until(%s)", (expiry + timedelta(milliseconds=50),))
        assert db.execute("SELECT clock_timestamp()>=%s", (expiry,)).fetchone() == (True,)
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")

    assert payload["created"] is True and (payload["items"], payload["skipped"]) == (1, 1)
    assert [row["application_id"] for row in board(r, payload["run"]["id"])["items"]] == [
        app_id(kept)
    ]
