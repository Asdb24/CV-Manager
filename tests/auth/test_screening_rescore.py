"""Rescoring a screening run on the position's newer rubric (migration 0056).

Applications stay pinned to the rubric they were created under and staff only score on that pin.
A rescore run holds the same applications on the newer rubric; the AI reads each of them against
it, and for an application pinned to an older rubric that is an estimate on the rescore board
only: never a proposal staff can score with, never a score, and it never disturbs the source run.
"""

from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from phase12_fixture import network_workspace
from psycopg import sql
from test_ai_assessments import AiCase, store_extraction
from test_ai_assessments import ai as ai  # noqa: F401 - a pytest fixture
from test_ai_proposal_sql import (
    RUNNER,
    SECRET,
    assess,
    claim,
    complete,
    create_job,
    has_upload,
    proposal,
    staff_call,
    store_upload,
)
from test_assessments import write
from test_phase12_backend import Recruitment, checked, refusal, setup_recruitment
from test_phase12_migration import migrate, migration_revision
from test_screening import RUNS, add, app_id, apply, board, open_run, row_of

HEAD = "0056_screening_rescore"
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
    assert latest == {"job": None, "proposal": None}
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
