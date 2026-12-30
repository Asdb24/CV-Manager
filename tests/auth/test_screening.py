"""Batch screening (migration 0054) over actual loopback HTTP and PostgreSQL.

A run holds no personal data; an item lives in its application's privacy scope. The board
shows a staff-confirmed score and an AI estimate as different things and never both on one
row; reports and the CSV never see an estimate.
"""

from __future__ import annotations

import copy
import csv
import hashlib
import io
import threading
import time
from collections.abc import Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from queue import Empty, Queue
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_api.errors import APPLICATION_ACCESS_DENIED
from network_fixture import network_workspace
from psycopg.types.json import Jsonb
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from role_business_fixture import create_candidate
from test_ai_proposal_sql import (
    RUNNER,
    SECRET,
    claim,
    complete,
    create_job,
    fail_job,
    proposal,
    runtime,
    staff_call,
    store_upload,
)
from test_application_migration import migrate, migration_revision
from test_applications import (
    APPLICATIONS,
    Recruitment,
    approved_position,
    checked,
    refusal,
    setup_recruitment,
)
from test_assessments import write

RUNS = "/staff/v1/screening-runs"
PREVIEW = "/staff/v1/intake/preview"
LIMITS = "/staff/v1/intake/limits"
PREDECESSOR = "0053_reports"
# The database's head: the ACL snapshot below is taken there (0055 to 0070 came after 0054).
HEAD = "0075_latest_reading_facts"


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def open_run(
    r: Recruitment,
    *,
    position: str | None = None,
    key: str | None = None,
    title: str = "Lô thử nghiệm (hư cấu)",
) -> Any:
    return r.workspace.client.post(
        RUNS,
        headers=r.recruiter.headers(key),
        json={"position_id": position or r.position["position_id"], "title": title},
    )


def apply(r: Recruitment, name: str, position: str | None = None) -> dict[str, Any]:
    candidate = create_candidate(
        r.workspace,
        r.business,
        display_name=name,
        email=f"screening-{uuid4().hex[:8]}@example.invalid",
    )
    return checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={
                "candidate_id": candidate["id"],
                "position_id": position or r.position["position_id"],
            },
        ),
        201,
    )


def app_id(application: dict[str, Any]) -> str:
    return str(application["application"]["id"])


def add(r: Recruitment, run: str, application: dict[str, Any], key: str | None = None) -> Any:
    return r.workspace.client.post(
        f"{RUNS}/{run}/items",
        headers=r.recruiter.headers(key),
        json={"application_id": app_id(application)},
    )


def board(r: Recruitment, run: str) -> dict[str, Any]:
    return checked(r.workspace.client.get(f"{RUNS}/{run}/board", headers=r.recruiter.headers()))


def row_of(result: dict[str, Any], application: dict[str, Any]) -> dict[str, Any]:
    rows: list[dict[str, Any]] = [
        x for x in result["items"] if x["application_id"] == app_id(application)
    ]
    (row,) = rows
    return row


def item_count(r: Recruitment) -> int:
    with r.workspace.connect() as db:
        found = db.execute("SELECT count(*) FROM cv.screening_item").fetchone()
    assert found is not None
    return int(found[0])


def test_open_list_and_replay_a_run(recruitment: Recruitment) -> None:
    r = recruitment
    key = str(uuid4())
    created = checked(open_run(r, key=key), 201)
    run = created["run"]
    assert created["replayed"] is False
    assert run["position_id"] == r.position["position_id"]
    # The board's way back opens the position's company.
    assert run["company_id"] == r.position["company_id"]
    assert run["rubric_definition_id"] == r.position["rubric_definition_id"]
    assert run["title"] == "Lô thử nghiệm (hư cấu)"
    # The same key replays the stored run; another body under it is a conflict.
    again = checked(open_run(r, key=key), 201)
    assert again == {**created, "replayed": True}
    refusal(open_run(r, key=key, title="Lô khác"), 409, "IDEMPOTENCY_CONFLICT")
    # A title is one trimmed line.
    response = open_run(r, title="  Lô\u0007  ")
    assert response.status_code == 422
    listed = checked(
        r.workspace.client.get(
            RUNS, headers=r.recruiter.headers(), params={"position_id": r.position["position_id"]}
        )
    )
    assert [x["id"] for x in listed["items"]] == [run["id"]]
    refusal(open_run(r, position=str(uuid4())), 404, "SCREENING_NOT_FOUND")
    assert r.workspace.client.get(RUNS, params={"position_id": str(uuid4())}).status_code == 401


def test_a_run_needs_an_approved_rubric(recruitment: Recruitment) -> None:
    r = recruitment
    from test_rubrics import setup_job

    _, position, _, _ = setup_job(r.workspace, r.admin)
    refusal(open_run(r, position=position["id"]), 409, "SCREENING_RUBRIC_REQUIRED", "position_id")


def test_items_are_idempotent_and_stay_on_the_runs_position(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    first = apply(r, "Nguyễn Văn Lô (hư cấu)")
    key = str(uuid4())
    added = checked(add(r, run, first, key))
    assert added["added"] is True and added["replayed"] is False
    assert checked(add(r, run, first, key))["replayed"] is True
    # A second request for the same application returns its item, not a second one.
    again = checked(add(r, run, first))
    assert again["added"] is False and again["item"] == added["item"]
    assert item_count(r) == 1
    # An application of another position is refused and writes nothing.
    other = approved_position(r.workspace, r.admin)
    foreign = apply(r, "Trần Thị Khác (hư cấu)", other["position_id"])
    refusal(add(r, run, foreign), 409, "SCREENING_POSITION_MISMATCH", "application_id")
    refusal(add(r, str(uuid4()), first), 404, "SCREENING_NOT_FOUND")
    assert item_count(r) == 1


def test_adding_an_item_with_withdrawn_consent_reports_application_access_denied(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Trần Văn Rút Đồng Ý (hư cấu)")
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{application['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )
    response = add(r, run, application)
    assert response.status_code == 403
    assert response.json()["code"] == "APPLICATION_ACCESS_DENIED"
    assert response.json()["message"] == APPLICATION_ACCESS_DENIED[1]
    assert item_count(r) == 0


def seed_applications(r: Recruitment, count: int) -> list[str]:
    """Insert `count` synthetic candidates and applications on `r.position` in one SQL
    transaction, copying the live policy pins of `r.candidate`'s scope."""
    with r.workspace.connect() as db:
        db.execute(
            "CREATE TEMP TABLE _seed ON COMMIT DROP AS "
            "SELECT s AS n, gen_random_uuid() AS candidate_id, gen_random_uuid() AS scope_id, "
            "gen_random_uuid() AS contact_id, gen_random_uuid() AS application_id, "
            "gen_random_uuid() AS privacy_epoch FROM generate_series(1, %s) AS s",
            (count,),
        )
        db.execute(
            "INSERT INTO cv.candidate(tenant_id, id, revision) "
            "SELECT %s, candidate_id, 1 FROM _seed",
            (r.recruiter.tenant,),
        )
        db.execute(
            "INSERT INTO cv.privacy_scope(tenant_id, id, candidate_id, purpose_id, "
            "privacy_epoch, source_policy_id, consent_policy_id, retention_policy_id, "
            "erasure_policy_id, resource_policy_id, consent_at, consent_expires_at, synthetic) "
            "SELECT t.tenant_id, b.scope_id, b.candidate_id, t.purpose_id, b.privacy_epoch, "
            "t.source_policy_id, t.consent_policy_id, t.retention_policy_id, "
            "t.erasure_policy_id, t.resource_policy_id, t.consent_at, t.consent_expires_at, "
            "t.synthetic FROM _seed b "
            "JOIN cv.privacy_scope t ON (t.tenant_id, t.id) = (%s, %s)",
            (r.recruiter.tenant, r.candidate["scope_id"]),
        )
        db.execute(
            "INSERT INTO cv.contact_revision(tenant_id, scope_id, id, version, display_name, "
            "email, author_id) "
            "SELECT %s, scope_id, contact_id, 1, 'Ứng viên lô lớn ' || n || ' (hư cấu)', "
            "'bulk-' || n || '-' || replace(candidate_id::text, '-', '') || '@example.invalid', "
            "%s FROM _seed",
            (r.recruiter.tenant, r.recruiter.user),
        )
        db.execute(
            "INSERT INTO cv.candidate_assertion(tenant_id, scope_id, contact_id, source_kind, "
            "source_description, actor_id) "
            "SELECT %s, scope_id, contact_id, 'staff_entry', "
            "'Hồ sơ thử nghiệm tải lớn (hư cấu)', %s FROM _seed",
            (r.recruiter.tenant, r.recruiter.user),
        )
        db.execute(
            "INSERT INTO cv.candidate_profile_v2(tenant_id, candidate_id, current_scope_id, "
            "revision) SELECT %s, candidate_id, scope_id, 1 FROM _seed",
            (r.recruiter.tenant,),
        )
        db.execute(
            "INSERT INTO cv.application(tenant_id, scope_id, id, candidate_id, position_id, "
            "stage, revision, jd_id, rubric_definition_id) "
            "SELECT %s, scope_id, application_id, candidate_id, %s, 'received', 1, %s, %s "
            "FROM _seed",
            (
                r.recruiter.tenant,
                r.position["position_id"],
                r.position["jd_id"],
                r.position["rubric_definition_id"],
            ),
        )
        rows = db.execute("SELECT application_id::text FROM _seed ORDER BY n").fetchall()
        db.commit()
    return [str(row[0]) for row in rows]


def test_a_run_holds_more_than_100_items_without_a_cap(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    applications = seed_applications(r, 105)
    with runtime(r, r.recruiter.token) as db:
        for application_id in applications[:100]:
            row = db.execute(
                "SELECT cv.screening_item_add_v2(%s,%s,%s)",
                (run, application_id, uuid4()),
            ).fetchone()
            assert row is not None and row[0]["added"] is True
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    for application_id in applications[100:]:
        result = checked(
            r.workspace.client.post(
                f"{RUNS}/{run}/items",
                headers=r.recruiter.headers(),
                json={"application_id": application_id},
            )
        )
        assert result["added"] is True and result["replayed"] is False
    assert item_count(r) == 105
    assert len(board(r, run)["items"]) == 105
    approve_quarters_rubric(r)
    rescored = checked(
        r.workspace.client.post(
            f"{RUNS}/{run}/rescore",
            headers=r.recruiter.headers(),
            json={"title": "Chấm lại lô 105 CV (hư cấu)"},
        ),
        201,
    )
    assert rescored["created"] is True and rescored["replayed"] is False
    assert rescored["items"] == 105 and rescored["skipped"] == 0
    assert item_count(r) == 210
    assert len(board(r, rescored["run"]["id"])["items"]) == 105


def test_two_requests_at_once_add_the_same_application_once(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Dư Thị Thêm Cùng Lúc (hư cấu)")
    statement = "SELECT cv.screening_item_add_v2(%s,%s,%s)"
    second: list[Any] = []
    with runtime(r, r.recruiter.token) as db:
        row = db.execute(statement, (run, app_id(application), uuid4())).fetchone()
        assert row is not None
        first = row[0]
        waiting = threading.Thread(
            target=lambda: second.append(
                staff_call(r, statement, (run, app_id(application), uuid4()))
            )
        )
        waiting.start()
        time.sleep(0.5)
        assert second == []
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    waiting.join(30)
    assert not waiting.is_alive()
    assert first["added"] is True and first["replayed"] is False
    [other] = second
    assert other["added"] is False and other["replayed"] is False
    assert other["item"] == first["item"]
    assert item_count(r) == 1


def test_replaying_a_key_and_v1_runtime_revocation(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    first = apply(r, "Nguyễn Văn Khóa Lặp (hư cấu)")
    other = apply(r, "Trần Thị Khóa Khác (hư cấu)")
    item_key = str(uuid4())
    added = checked(add(r, run, first, item_key))
    assert added["added"] is True and added["replayed"] is False
    replayed = checked(add(r, run, first, item_key))
    assert replayed["replayed"] is True and replayed["added"] is False
    assert replayed["item"] == added["item"]
    refusal(add(r, run, other, item_key), 409, "IDEMPOTENCY_CONFLICT")

    approve_quarters_rubric(r)
    rescore_key = str(uuid4())
    rescored = checked(
        r.workspace.client.post(
            f"{RUNS}/{run}/rescore",
            headers=r.recruiter.headers(rescore_key),
            json={"title": "Chấm lại lặp khóa (hư cấu)"},
        ),
        201,
    )
    assert rescored["created"] is True and rescored["replayed"] is False
    replayed_rescore = checked(
        r.workspace.client.post(
            f"{RUNS}/{run}/rescore",
            headers=r.recruiter.headers(rescore_key),
            json={"title": "Chấm lại lặp khóa (hư cấu)"},
        ),
        201,
    )
    assert replayed_rescore["replayed"] is True and replayed_rescore["created"] is False
    assert replayed_rescore["run"] == rescored["run"]
    refusal(
        r.workspace.client.post(
            f"{RUNS}/{run}/rescore",
            headers=r.recruiter.headers(rescore_key),
            json={"title": "Chấm lại tên khác (hư cấu)"},
        ),
        409,
        "IDEMPOTENCY_CONFLICT",
    )

    for statement, params in (
        ("SELECT cv.screening_item_add_v1(%s,%s,%s,10)", (run, app_id(other), uuid4())),
        (
            "SELECT cv.screening_run_rescore_v1(%s,%s,%s,10)",
            (run, "Không gọi được v1 (hư cấu)", uuid4()),
        ),
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            staff_call(r, statement, params)


def test_populated_0067_upgrade_replays_item_and_rescore_keys_through_v2(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(
        pytestconfig, monkeypatch, tmp_path, revision="0067_consent_renewal"
    ) as w:
        assert migration_revision(w) == "0067_consent_renewal"
        r = setup_recruitment(w)
        run = staff_call(
            r,
            "SELECT cv.screening_run_create_v1(%s,%s,%s)",
            (r.position["position_id"], "Lô trước 0068 (hư cấu)", uuid4()),
        )["run"]["id"]
        application = staff_call(
            r,
            "SELECT cv.application_create_v1(%s,%s,%s)",
            (r.candidate["id"], r.position["position_id"], uuid4()),
        )
        other_candidate = create_candidate(
            r.workspace,
            r.business,
            display_name="Ứng viên đối chiếu (hư cấu)",
            email=f"upgrade-{uuid4().hex[:8]}@example.invalid",
        )
        other = staff_call(
            r,
            "SELECT cv.application_create_v1(%s,%s,%s)",
            (other_candidate["id"], r.position["position_id"], uuid4()),
        )
        item_key = uuid4()
        added_v1 = staff_call(
            r,
            "SELECT cv.screening_item_add_v1(%s,%s,%s,50)",
            (run, app_id(application), item_key),
        )
        assert added_v1["added"] is True and added_v1["replayed"] is False
        approve_quarters_rubric(r)
        rescore_key = uuid4()
        rescore_title = "Chấm lại trước 0068 (hư cấu)"
        rescored_v1 = staff_call(
            r,
            "SELECT cv.screening_run_rescore_v1(%s,%s,%s,50)",
            (run, rescore_title, rescore_key),
        )
        assert rescored_v1["created"] is True and rescored_v1["items"] == 1
        with w.connect() as db:
            runs_before = db.execute(
                "SELECT to_jsonb(x)::text FROM cv.screening_run x ORDER BY id"
            ).fetchall()
            items_before = db.execute(
                "SELECT to_jsonb(x)::text FROM cv.screening_item x ORDER BY run_id, application_id"
            ).fetchall()

        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        with w.connect() as db:
            assert (
                db.execute(
                    "SELECT to_jsonb(x)::text FROM cv.screening_run x ORDER BY id"
                ).fetchall()
                == runs_before
            )
            assert (
                db.execute(
                    "SELECT to_jsonb(x)::text FROM cv.screening_item x "
                    "ORDER BY run_id, application_id"
                ).fetchall()
                == items_before
            )

        replayed_item = checked(add(r, run, application, str(item_key)))
        assert replayed_item["replayed"] is True and replayed_item["added"] is False
        assert replayed_item["item"]["run_id"] == added_v1["item"]["run_id"]
        assert replayed_item["item"]["application_id"] == added_v1["item"]["application_id"]
        assert replayed_item["item"]["added_by"] == added_v1["item"]["added_by"]
        assert datetime.fromisoformat(replayed_item["item"]["added_at"]) == datetime.fromisoformat(
            added_v1["item"]["added_at"]
        )
        refusal(add(r, run, other, str(item_key)), 409, "IDEMPOTENCY_CONFLICT")

        replayed_rescore = checked(
            w.client.post(
                f"{RUNS}/{run}/rescore",
                headers=r.recruiter.headers(str(rescore_key)),
                json={"title": rescore_title},
            ),
            201,
        )
        assert replayed_rescore["replayed"] is True and replayed_rescore["created"] is False
        assert replayed_rescore["run"]["id"] == rescored_v1["run"]["id"]
        assert replayed_rescore["run"]["title"] == rescored_v1["run"]["title"]
        assert (
            replayed_rescore["run"]["rubric_definition_id"]
            == rescored_v1["run"]["rubric_definition_id"]
        )
        assert datetime.fromisoformat(
            replayed_rescore["run"]["created_at"]
        ) == datetime.fromisoformat(rescored_v1["run"]["created_at"])
        assert replayed_rescore["items"] == 1
        refusal(
            w.client.post(
                f"{RUNS}/{run}/rescore",
                headers=r.recruiter.headers(str(rescore_key)),
                json={"title": "Tiêu đề khác (hư cấu)"},
            ),
            409,
            "IDEMPOTENCY_CONFLICT",
        )
        for statement, params in (
            ("SELECT cv.screening_item_add_v1(%s,%s,%s,50)", (run, app_id(other), uuid4())),
            (
                "SELECT cv.screening_run_rescore_v1(%s,%s,%s,50)",
                (run, "Không gọi được v1 (hư cấu)", uuid4()),
            ),
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                staff_call(r, statement, params)


def test_board_separates_confirmed_scores_from_ai_estimates(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    plain = apply(r, "Lê Văn Chưa Chạy (hư cấu)")
    estimated = apply(r, "Phạm Thị Ước Tính (hư cấu)")
    unknown = apply(r, "Võ Văn Chưa Rõ (hư cấu)")
    confirmed = apply(r, "Đặng Thị Đã Chấm (hư cấu)")
    for application in (plain, estimated, unknown, confirmed):
        checked(add(r, run, application))
    for application, level in ((estimated, 4), (unknown, None), (confirmed, 4)):
        job = create_job(r, application)["job"]
        claim(r, job["id"])
        complete(r, job["id"], proposal(level))
    checked(write(r, confirmed, 2), 201)

    result = board(r, run)
    assert [x["application_id"] for x in result["items"]] == [
        app_id(x) for x in (plain, estimated, unknown, confirmed)
    ]
    row = row_of(result, plain)
    assert row["confirmed"] is None and row["ai_estimate"] is None and row["ai_job"] is None
    assert row["candidate_name"] == "Lê Văn Chưa Chạy (hư cấu)"
    assert row["document"] == {
        "upload": "none",
        "document_id": None,
        "version_number": None,
        "extraction": None,
        "extraction_error": None,
    }
    row = row_of(result, estimated)
    assert row["confirmed"] is None
    assert row["ai_estimate"]["kind"] == "ai_estimate"
    assert row["ai_estimate"]["total"] == "4.00" and row["ai_estimate"]["exact_total"] == "4"
    # An estimate never carries a recommendation.
    assert set(row["ai_estimate"]) == {"kind", "proposal_id", "total", "exact_total"}
    assert row["ai_job"]["state"] == "completed" and row["document"]["upload"] == "ready"
    assert row["rubric_matches_run"] is True
    # Unknown on a weighted criterion is no estimate at all, never 0.
    assert row_of(result, unknown)["ai_estimate"] is None
    # Once staff confirm, the row shows only their score, even though AI proposed 4.
    row = row_of(result, confirmed)
    assert row["ai_estimate"] is None
    assert row["confirmed"]["kind"] == "staff_confirmed"
    assert row["confirmed"]["total"] == "2.00" and row["confirmed"]["recommendation"] == "loai"
    assert row["confirmed"]["rubric_version"] == row["rubric_version"]
    assert all("total" not in x and "recommendation" not in x for x in result["items"])


def test_the_board_paces_the_ai_by_the_time_its_jobs_covered(recruitment: Recruitment) -> None:
    """The AI reads CVs in batches: jobs that ran together count their shared time once."""
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    applications = [apply(r, f"Ứng Viên Nhịp {n} (hư cấu)") for n in range(3)]
    for application in applications:
        checked(add(r, run, application))
    assert board(r, run)["ai_ms_per_cv"] is None
    jobs = []
    for application in applications:
        jobs.append(create_job(r, application)["job"]["id"])
        claim(r, jobs[-1])
        complete(r, jobs[-1], proposal(4))
    alone, *together = jobs
    with r.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        for job, started, seconds in ((alone, 200, 50), *((job, 100, 40) for job in together)):
            db.execute(
                "UPDATE cv.ai_assessment_job SET created_at=now()-make_interval(secs=>%s),"
                "started_at=now()-make_interval(secs=>%s),"
                "finished_at=now()-make_interval(secs=>%s) WHERE id=%s",
                (started, started, started - seconds, job),
            )
    # 50 s for one CV and 40 s for the two read together: 90 s for three.
    assert board(r, run)["ai_ms_per_cv"] == 30_000


# The demo rubric's weights; the fixture's one criterion keeps its key and opens the list.
QUARTERS: tuple[tuple[str, str, str, dict[str, Any] | None], ...] = (
    ("practice", "Kinh nghiệm thực hành", "30", {"kind": "minimum_level", "level": 3}),
    ("sql", "SQL", "25", None),
    ("docker", "Docker", "25", {"kind": "evidence_present"}),
    ("english", "Tiếng Anh", "20", None),
)


def approve_quarters_rubric(r: Recruitment) -> dict[str, Any]:
    """Staff approve a four-criterion rubric (30/25/25/20, a minimum level on the first) for
    the position; runs and applications opened from now on use it."""
    p = r.position
    base = f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}/rubric-definitions"
    definition = checked(
        r.workspace.client.get(f"{base}/{p['rubric_definition_id']}", headers=r.admin.headers())
    )["definition"]
    template = definition["criteria"][0]
    definition["title"] = "SYNTHETIC rubric, four criteria"
    definition["criteria"] = [
        copy.deepcopy(template)
        | {"key": key, "title": title, "weight": weight, "mandatory": mandatory}
        for key, title, weight, mandatory in QUARTERS
    ]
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
        reviewed_warnings=[f"SEMANTIC_REVIEW:{key}" for key, *_ in QUARTERS],
    )
    approved = checked(r.workspace.client.post(base, headers=r.admin.headers(), json=body), 201)
    r.position = {
        **p,
        "position_revision": approved["position_revision"],
        "rubric_definition_id": approved["rubric"]["id"],
    }
    rubric: dict[str, Any] = approved["rubric"]
    return rubric


def quarters_proposal(**levels: int | None) -> dict[str, Any]:
    """A valid proposal for the four-criterion rubric; a criterion not named is Unknown."""
    body = proposal(3)
    known, unknown = proposal(3)["criteria"][0], proposal(None)["criteria"][0]
    body["criteria"] = [
        copy.deepcopy(known if levels.get(key) is not None else unknown)
        | {"criterion_key": key, "level": levels.get(key)}
        for key, *_ in QUARTERS
    ]
    return body


def estimate_keys(row: dict[str, Any]) -> tuple[bool, bool, bool]:
    return (
        row["ai_estimate"] is not None,
        row["ai_partial_estimate"] is not None,
        row["ai_coverage"] is not None,
    )


def test_board_estimates_on_the_criteria_the_ai_knew(recruitment: Recruitment) -> None:
    r = recruitment
    approve_quarters_rubric(r)
    run = checked(open_run(r), 201)["run"]["id"]
    partly = apply(r, "Lý Thị Một Phần (hư cấu)")
    thin = apply(r, "Mai Văn Ít Rõ (hư cấu)")
    blank = apply(r, "Hà Thị Chưa Rõ (hư cấu)")
    full = apply(r, "Tô Văn Đủ (hư cấu)")
    for application, levels in (
        (partly, {"practice": 5, "docker": 4, "english": 4}),  # 75%: 330/75
        (thin, {"practice": 5}),  # one criterion: no number
        (blank, {}),
        (full, {"practice": 2, "sql": 5, "docker": 1, "english": 4}),
    ):
        checked(add(r, run, application))
        job = create_job(r, application)["job"]
        claim(r, job["id"])
        complete(r, job["id"], quarters_proposal(**levels))
    result = board(r, run)

    row = row_of(result, partly)
    assert estimate_keys(row) == (False, True, True)
    assert row["ai_partial_estimate"] == {
        "kind": "ai_partial_estimate",
        "proposal_id": row["ai_proposal"]["id"],
        "value": "4.40",
        "exact_value": "4.4",
    }
    coverage = row["ai_coverage"]
    assert (coverage["known"], coverage["weighted"]) == (3, 4)
    assert (coverage["known_weight_percent"], coverage["exact_share"]) == (75, "0.75")
    assert coverage["unknown"] == [{"key": "sql", "title": "SQL"}]
    assert coverage["mandatory_unknown"] == []
    row = row_of(result, thin)
    assert estimate_keys(row) == (False, False, True)
    assert row["ai_coverage"]["known"] == 1
    # Docker's rule asks for evidence: Unknown there is a mandatory note too.
    assert [n["key"] for n in row["ai_coverage"]["mandatory_unknown"]] == ["docker"]
    row = row_of(result, blank)
    assert estimate_keys(row) == (False, False, True)
    assert row["ai_coverage"]["known"] == 0
    assert [n["key"] for n in row["ai_coverage"]["mandatory_unknown"]] == ["practice", "docker"]
    assert result["partial_rule"] == {"min_known": 2, "min_share": "1/2", "min_weight_percent": 50}
    row = row_of(result, full)
    assert estimate_keys(row) == (True, False, True)
    assert set(row["ai_estimate"]) == {"kind", "proposal_id", "total", "exact_total"}
    assert row["ai_coverage"]["mandatory_below"] == [
        {"key": "practice", "title": "Kinh nghiệm thực hành", "level": 2, "minimum": 3}
    ]
    for item in result["items"]:
        assert "recommendation" not in (item["ai_partial_estimate"] or {})
        assert "total" not in (item["ai_partial_estimate"] or {})


def test_a_proposal_from_a_replaced_cv_or_an_older_job_never_estimates(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Trịnh Văn CV Mới (hư cấu)")
    checked(add(r, run, application))
    job = create_job(r, application)["job"]
    claim(r, job["id"])
    complete(r, job["id"], proposal(4))
    row = row_of(board(r, run), application)
    assert row["ai_proposal"]["source_state"] == "current"
    assert row["ai_proposal"]["from_latest_job"] is True
    assert row["ai_estimate"]["total"] == "4.00"
    # A newer CV: the proposal read the old one, so it no longer ranks the row.
    store_upload(r, application, "c" * 64)
    row = row_of(board(r, run), application)
    assert row["ai_proposal"]["source_state"] == "replaced"
    assert row["ai_estimate"] is None
    # A job queued for the new CV: the old proposal is not the newest job's either.
    newer = create_job(r, application)["job"]
    row = row_of(board(r, run), application)
    assert row["ai_job"]["id"] == newer["id"] and row["ai_job"]["state"] == "queued"
    assert row["ai_proposal"]["from_latest_job"] is False
    assert row["ai_estimate"] is None


def reserve(r: Recruitment, application: dict[str, Any]) -> None:
    """A staff PDF reservation as the upload route leaves it before any bytes arrive."""
    intent = uuid4()
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.file_intent(tenant_id,scope_id,id,object_key,purpose,state,byte_count,"
            "content_digest,expires_at,revision,storage_instance_id,storage_candidate_id,"
            "storage_epoch,storage_candidate_revision,storage_actor_id,storage_operation_key,"
            "storage_document_id,storage_scan_required) "
            "SELECT s.tenant_id,s.id,%s,%s,'resume','reserved',1000,%s,now()+interval '15 minutes',"
            "1,%s,s.candidate_id,s.privacy_epoch,1,%s,%s,%s,false "
            "FROM cv.application a JOIN cv.privacy_scope s "
            "ON (s.tenant_id,s.id)=(a.tenant_id,a.scope_id) WHERE a.id=%s",
            (
                intent,
                uuid4(),
                "b" * 64,
                r.workspace.instance_id,
                r.recruiter.user,
                uuid4(),
                uuid4(),
                app_id(application),
            ),
        )
        db.execute(
            "INSERT INTO cv.staff_pdf_upload(tenant_id,scope_id,intent_id,file_name,"
            "duplicate_allowed) SELECT i.tenant_id,i.scope_id,i.id,'cv.pdf',false "
            "FROM cv.file_intent i WHERE i.id=%s",
            (intent,),
        )


def test_upload_state_ignores_abandoned_intents_and_shows_held_cvs(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    receiving = apply(r, "Mai Văn Đang Tải (hư cấu)")
    held = apply(r, "Lý Thị Chờ Kiểm Tra (hư cấu)")
    checked(add(r, run, receiving))
    checked(add(r, run, held))
    reserve(r, receiving)
    store_upload(r, held, storage_invalidated_at=datetime.now(UTC))
    result = board(r, run)
    assert row_of(result, receiving)["document"]["upload"] == "receiving"
    # A quarantined CV was stored: it is held back, not missing.
    assert row_of(result, held)["document"]["upload"] == "held"
    # The reservation was abandoned (refused bytes, a crash): once it expires it is none,
    # even though nothing offline ever cleans it up.
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.file_intent SET expires_at=now()-interval '1 second' "
            "WHERE state='reserved' AND scope_id=(SELECT scope_id FROM cv.application "
            "WHERE id=%s)",
            (app_id(receiving),),
        )
    assert row_of(board(r, run), receiving)["document"]["upload"] == "none"


def test_board_follows_current_visibility(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    kept = apply(r, "Ngô Văn Ở Lại (hư cấu)")
    archived = apply(r, "Bùi Thị Lưu Trữ (hư cấu)")
    checked(add(r, run, kept))
    checked(add(r, run, archived))
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{archived['application']['candidate_id']}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ để kiểm tra bảng (hư cấu)."},
        )
    )
    assert [x["application_id"] for x in board(r, run)["items"]] == [app_id(kept)]


# --- Board v3 (0060) against v2 and integrity_board_v1 ---------------------------------------

OLD_READS = (
    "cv.screening_board_v3(uuid,cv.digest),cv.screening_board_v2(uuid,cv.digest),"
    "cv.integrity_board_v1(uuid,cv.digest)"
)


def parser_digest_of(r: Recruitment) -> str:
    from test_integrity_signals import parser_digest

    return parser_digest(r)


def board_reads(r: Recruitment, run: str) -> tuple[Any, Any, Any]:
    """screening_board_v3, screening_board_v2 and integrity_board_v1 of one run, read in one
    staff transaction as the API reads. The runtime lost the older two in 0060 and v3 in
    0070: they are granted back for the call only."""
    with r.workspace.connect() as db:
        db.execute("SET ROLE cv_guard")
        db.execute(f"GRANT EXECUTE ON FUNCTION {OLD_READS} TO cv_runtime")
    try:
        definition = parser_digest_of(r)
        with runtime(r, r.recruiter.token) as db:
            found = [
                db.execute(
                    f"SELECT cv.{name}(%s,%s::cv.digest)",  # noqa: S608 - fixed names
                    (run, definition),
                ).fetchone()
                for name in ("screening_board_v3", "screening_board_v2", "integrity_board_v1")
            ]
            db.execute("SET CONSTRAINTS ALL IMMEDIATE")
            db.execute("SELECT cv.auth_validate_transaction()")
    finally:
        with r.workspace.connect() as db:
            db.execute("SET ROLE cv_guard")
            db.execute(f"REVOKE EXECUTE ON FUNCTION {OLD_READS} FROM cv_runtime")
    v3, v2, keys = (row[0] if row is not None else None for row in found)
    return v3, v2, keys


def assert_board_v3_matches_v2(r: Recruitment, run: str) -> list[dict[str, Any]]:
    """v3 is v2 plus each row's `integrity_key`, which lists integrity_board_v1's entries."""
    v3, v2, keys = board_reads(r, run)
    outside = ("items", "as_of")
    assert {k: v for k, v in v3.items() if k not in outside} == {
        k: v for k, v in v2.items() if k not in outside
    }
    assert all("integrity_key" in item for item in v3["items"])
    assert [{k: v for k, v in item.items() if k != "integrity_key"} for item in v3["items"]] == v2[
        "items"
    ]
    assert [
        {"application_id": item["application_id"], **item["integrity_key"]}
        for item in v3["items"]
        if item["integrity_key"] is not None
    ] == keys
    items: list[dict[str, Any]] = v3["items"]
    return items


def parse_attempt(
    r: Recruitment,
    intent: Any,
    state: str,
    *,
    late: bool = False,
    saved: str | None = None,
    error: str | None = None,
) -> None:
    """A parse attempt of an upload under the API's parser and, when `saved` is given, the
    stored extraction it left (its result says `saved`)."""
    definition = parser_digest_of(r)
    with r.workspace.connect() as db:
        if saved is not None:
            db.execute(
                "INSERT INTO cv.staff_pdf_extraction(tenant_id,scope_id,instance_id,"
                "content_digest,definition_digest,result_digest,result) "
                "SELECT i.tenant_id,i.scope_id,i.storage_instance_id,i.content_digest,%s,%s,%s "
                "FROM cv.file_intent i WHERE i.id=%s",
                (
                    definition,
                    hashlib.sha256(f"{intent}:{saved}".encode()).hexdigest(),
                    Jsonb({"state": saved}),
                    intent,
                ),
            )
        db.execute(
            "INSERT INTO cv.staff_pdf_parse_attempt(tenant_id,scope_id,instance_id,id,"
            "document_id,document_revision,actor_id,session_id,definition_digest,deadline,"
            "state,error_code,closed_at) "
            "SELECT i.tenant_id,i.scope_id,i.storage_instance_id,%s,i.storage_document_id,"
            "i.revision,%s,%s,%s,now()+%s::interval,%s,%s,"
            "CASE WHEN %s='running' THEN NULL ELSE now() END "
            "FROM cv.file_intent i WHERE i.id=%s",
            (
                uuid4(),
                r.recruiter.user,
                uuid4(),
                definition,
                "-1 minute" if late else "1 minute",
                state,
                error,
                state,
                intent,
            ),
        )


def completed_job(r: Recruitment, application: dict[str, Any], body: Any) -> str:
    job = create_job(r, application)["job"]
    claim(r, job["id"])
    complete(r, job["id"], body)
    return str(job["id"])


def test_board_v3_matches_v2(recruitment: Recruitment) -> None:
    """Every CV state, AI job state, proposal source and confirmation the board shows, read by
    v3 and by v2 with integrity_board_v1 on the same database: the same rows, in the same
    order, with the same keys and values, and v3's integrity keys are the hint keys. Then the
    rows hidden from staff, and a rescore run on a newer rubric with pinned jobs."""
    from test_integrity_signals import CV, extract

    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    rows: dict[str, dict[str, Any]] = {}

    def row(name: str) -> dict[str, Any]:
        rows[name] = apply(r, f"Ứng viên {name} (hư cấu)")
        checked(add(r, run, rows[name]))
        return rows[name]

    row("không có CV")
    reserve(r, row("đang tải"))
    store_upload(r, row("chờ kiểm tra"), storage_invalidated_at=datetime.now(UTC))
    store_upload(r, row("chưa đọc"))
    for name, state, late, saved, error in (
        ("đang đọc", "running", False, None, None),
        ("bị ngắt", "running", True, None, None),
        ("đọc lỗi", "failed", False, None, "PDF_EXTRACTION_FAILED"),
        ("đọc một phần", "ready", False, "partial", None),
        ("không đọc được", "ready", False, "unreadable", None),
        ("mất bản đọc", "ready", False, None, None),
    ):
        parse_attempt(r, store_upload(r, row(name)), state, late=late, saved=saved, error=error)
    signals = row("có gợi ý")
    extract(r, store_upload(r, signals, "a" * 64), CV, "a" * 64)
    create_job(r, row("AI chờ"))
    claim(r, create_job(r, row("AI đang đọc"))["job"]["id"])
    failed = create_job(r, row("AI lỗi"))["job"]["id"]
    claim(r, failed)
    fail_job(r, failed, "AI_TIMEOUT")
    completed_job(r, row("AI xong"), proposal(4))
    completed_job(r, row("AI chưa rõ"), proposal(None))
    older = row("AI cũ hơn")
    completed_job(r, older, proposal(3))
    create_job(r, older)
    replaced = row("CV mới")
    completed_job(r, replaced, proposal(5))
    store_upload(r, replaced, "c" * 64)
    gone = row("CV đã gỡ")
    completed_job(r, gone, proposal(2))
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.file_intent SET storage_removed_at=now() WHERE scope_id="
            "(SELECT scope_id FROM cv.application WHERE id=%s)",
            (app_id(gone),),
        )
    confirmed = row("đã chấm")
    completed_job(r, confirmed, proposal(4))
    checked(write(r, confirmed, 2), 201)
    archived, withdrawn = row("lưu trữ"), row("rút đồng ý")

    items = assert_board_v3_matches_v2(r, run)
    assert len(items) == len(rows)
    by_name = {
        name: next(i for i in items if i["application_id"] == app_id(a)) for name, a in rows.items()
    }
    assert [
        by_name[n]["document"]["upload"] for n in ("không có CV", "đang tải", "chờ kiểm tra")
    ] == ["none", "receiving", "held"]
    assert [
        by_name[n]["document"]["extraction"]
        for n in ("chưa đọc", "đang đọc", "bị ngắt", "đọc lỗi", "đọc một phần", "không đọc được")
    ] == ["pending", "running", "failed", "failed", "partial", "unreadable"]
    assert by_name["mất bản đọc"]["document"]["extraction_error"] == "EXTRACTION_SOURCE_UNAVAILABLE"
    assert by_name["có gợi ý"]["integrity_key"] is not None
    assert by_name["mất bản đọc"]["integrity_key"] is None
    assert [
        by_name[n]["ai_job"]["state"] for n in ("AI chờ", "AI đang đọc", "AI lỗi", "AI xong")
    ] == [
        "queued",
        "running",
        "failed",
        "completed",
    ]
    assert by_name["AI cũ hơn"]["ai_job"]["state"] == "queued"
    assert [
        by_name[n]["ai_proposal"]["source_state"] for n in ("AI xong", "CV mới", "CV đã gỡ")
    ] == [
        "current",
        "replaced",
        "unavailable",
    ]
    assert by_name["đã chấm"]["assessment"]["total"] == "2.00"

    # Hidden from staff: an archived candidate, a withdrawn consent.
    for application, action, reason in (
        (archived, "archive", "Lưu trữ để so hai bảng (hư cấu)."),
        (withdrawn, "withdraw", "Ứng viên rút đồng ý (hư cấu)"),
    ):
        checked(
            r.workspace.client.post(
                f"/staff/v1/candidates/{application['application']['candidate_id']}/{action}",
                headers=r.recruiter.headers(),
                json={"expected_revision": 1, "reason": reason},
            )
        )
    items = assert_board_v3_matches_v2(r, run)
    assert {i["application_id"] for i in items} == {
        app_id(a) for a in rows.values() if a not in (archived, withdrawn)
    }

    # A rescore run on a newer rubric: the applications stay pinned to the older one, so each
    # has a pinned job and an assessment on another rubric; one also has a job on the run's.
    approve_quarters_rubric(r)
    assert board_reads(r, run)[0]["newer_rubric"] is not None
    assert_board_v3_matches_v2(r, run)
    rescored = checked(
        r.workspace.client.post(
            f"{RUNS}/{run}/rescore",
            headers=r.recruiter.headers(),
            json={"title": "Chấm lại để so hai bảng (hư cấu)"},
        ),
        201,
    )["run"]["id"]
    staff_call(
        r,
        "SELECT cv.ai_job_create_v2(%s,%s,%s,%s,%s)",
        (
            app_id(rows["AI xong"]),
            rescored,
            uuid4(),
            RUNNER,
            hashlib.sha256(SECRET).hexdigest(),
        ),
    )
    items = assert_board_v3_matches_v2(r, rescored)
    pinned = next(i for i in items if i["application_id"] == app_id(rows["AI xong"]))
    assert pinned["ai_job"]["state"] == "queued" and pinned["pinned_job"]["state"] == "completed"
    assert next(i for i in items if i["application_id"] == app_id(confirmed))["assessment"]


def item_state(r: Recruitment, run: str, application: str, headers: Any = None) -> Any:
    return r.workspace.client.get(
        f"{RUNS}/{run}/items/{application}",
        headers=r.recruiter.headers() if headers is None else headers,
    )


def test_item_state_is_the_intakes_view_of_one_board_row(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    plain = apply(r, "Lê Văn Một Dòng (hư cấu)")
    read = apply(r, "Phạm Thị Đã Đọc (hư cấu)")
    outside = apply(r, "Võ Văn Ngoài Lượt (hư cấu)")
    for application in (plain, read):
        checked(add(r, run, application))
    completed_job(r, read, proposal(4))

    def jobs_of(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "application_id": row["application_id"],
            "rubric_matches_run": row["rubric_matches_run"],
            "ai_job": row["ai_job"],
            "pinned_job": row["pinned_job"],
        }

    shown = board(r, run)
    for application in (plain, read):
        state = checked(item_state(r, run, app_id(application)))
        assert set(state) == {"run_id", "item", "as_of"} and state["run_id"] == run
        assert state["item"] == jobs_of(row_of(shown, application))
        # Nothing about the person: no name, no contact, no estimate.
        assert set(state["item"]) == {
            "application_id",
            "rubric_matches_run",
            "ai_job",
            "pinned_job",
        }
    # Not in the run: no row, as on the board.
    assert checked(item_state(r, run, app_id(outside)))["item"] is None
    assert checked(item_state(r, run, str(uuid4())))["item"] is None
    refusal(item_state(r, str(uuid4()), app_id(read)), 404, "SCREENING_NOT_FOUND")
    assert r.workspace.client.get(f"{RUNS}/{run}/items/{app_id(read)}").status_code == 401

    # Pinned to an older rubric in a rescore run: the pinned job, as the board shows it.
    approve_quarters_rubric(r)
    rescored = checked(
        r.workspace.client.post(
            f"{RUNS}/{run}/rescore",
            headers=r.recruiter.headers(),
            json={"title": "Chấm lại một dòng (hư cấu)"},
        ),
        201,
    )["run"]["id"]
    state = checked(item_state(r, rescored, app_id(read)))["item"]
    assert state == jobs_of(row_of(board(r, rescored), read))
    assert state["rubric_matches_run"] is False and state["ai_job"] is None
    assert state["pinned_job"]["state"] == "completed"

    # Archived: gone from the board and from the item read alike.
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{read['application']['candidate_id']}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ để kiểm tra một dòng (hư cấu)."},
        )
    )
    assert checked(item_state(r, run, app_id(read)))["item"] is None
    assert [x["application_id"] for x in board(r, run)["items"]] == [app_id(plain)]
    # The read needs candidate.read, like the board.
    with r.workspace.connect() as db:
        body = db.execute(
            "SELECT pg_get_functiondef('cv.screening_item_state_v1(uuid,uuid)'::regprocedure)"
        ).fetchone()
    assert body is not None and "staff_require_v2('candidate.read')" in body[0]


def test_erasing_a_scope_deletes_its_items(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Hồ Văn Xóa (hư cấu)")
    checked(add(r, run, application))
    with r.workspace.connect() as db:
        scope = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (app_id(application),)
        ).fetchone()
    assert scope is not None and item_count(r) == 1
    with runtime(r, r.admin.token) as db:
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert item_count(r) == 0
    # The run itself holds no personal data and stays.
    assert board(r, run)["items"] == []


def test_runtime_cannot_touch_the_tables_and_items_are_immutable(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, apply(r, "Mai Văn Bảng (hư cấu)")))
    for table in ("cv.screening_run", "cv.screening_item"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with r.workspace.connect("cv_runtime") as db:
                db.execute(f"SELECT count(*) FROM {table}")  # noqa: S608 - fixed names
    with pytest.raises(psycopg.Error):
        with r.workspace.connect() as db:
            db.execute("UPDATE cv.screening_item SET added_at=now()")
    with r.workspace.connect() as db:
        rows = db.execute(
            "SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class "
            "WHERE oid IN ('cv.screening_run'::regclass,'cv.screening_item'::regclass) "
            "ORDER BY relname"
        ).fetchall()
    assert rows == [("screening_item", True, True), ("screening_run", True, True)]


def report_rows(r: Recruitment) -> list[dict[str, Any]]:
    page = checked(
        r.workspace.client.get(
            "/staff/v1/reports/applications",
            headers=r.recruiter.headers(),
            params={"position_id": r.position["position_id"]},
        )
    )
    return list(page["items"])


def report_csv_table(r: Recruitment) -> list[list[str]]:
    response = r.workspace.client.get(
        "/staff/v1/reports/applications.csv",
        headers=r.recruiter.headers(),
        params={"position_id": r.position["position_id"]},
    )
    assert response.status_code == 200
    lines = list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))
    # Drop the provenance block (it carries the time of the snapshot).
    return lines[lines.index([]) + 1 :]


def test_reports_and_csv_never_see_a_run_or_an_estimate(recruitment: Recruitment) -> None:
    r = recruitment
    estimated = apply(r, "Trịnh Văn Báo Cáo (hư cấu)")
    job = create_job(r, estimated)["job"]
    claim(r, job["id"])
    complete(r, job["id"], proposal(5))
    before_rows, before_csv = report_rows(r), report_csv_table(r)
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, estimated))
    assert row_of(board(r, run), estimated)["ai_estimate"]["total"] == "5.00"
    assert report_rows(r) == before_rows and report_csv_table(r) == before_csv
    (row,) = before_rows
    assert row["assessment"] is None and row["score_group"] == "insufficient"


def test_reports_and_csv_never_see_a_partial_estimate(recruitment: Recruitment) -> None:
    """The printed report (PDF) is drawn from the same report rows, so it never sees one."""
    r = recruitment
    approve_quarters_rubric(r)
    partly = apply(r, "Lý Văn Báo Cáo (hư cấu)")
    job = create_job(r, partly)["job"]
    claim(r, job["id"])
    complete(r, job["id"], quarters_proposal(practice=5, docker=4, english=4))
    before_rows, before_csv = report_rows(r), report_csv_table(r)
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, partly))
    assert row_of(board(r, run), partly)["ai_partial_estimate"]["value"] == "4.40"
    rows, table = report_rows(r), report_csv_table(r)
    assert rows == before_rows and table == before_csv
    text = repr(rows) + repr(table)
    for word in ("ai_partial_estimate", "ai_coverage", "4.40", "4.4"):
        assert word not in text


def cv_pdf(*lines: bytes) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=400, height=300)
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/Font"): DictionaryObject(
                {
                    NameObject("/F1"): DictionaryObject(
                        {
                            NameObject("/Type"): NameObject("/Font"),
                            NameObject("/Subtype"): NameObject("/Type1"),
                            NameObject("/BaseFont"): NameObject("/Helvetica"),
                        }
                    )
                }
            )
        }
    )
    content = DecodedStreamObject()
    shown = b" 0 -20 Td ".join(b"(" + line + b") Tj" for line in lines)
    content.set_data(b"BT /F1 12 Tf 20 260 Td " + shown + b" ET")
    page[NameObject("/Contents")] = writer._add_object(content)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def test_preview_guesses_a_name_and_contacts_and_stores_nothing(recruitment: Recruitment) -> None:
    r = recruitment
    data = cv_pdf(
        b"NGUYEN VAN XEM TRUOC",
        b"Email: xem.truoc@example.invalid",
        b"Phone: 0901 234 567",
        b"Kinh nghiem: Python 3 nam",
    )
    before = item_count(r)
    with r.workspace.connect() as db:
        candidates = db.execute("SELECT count(*) FROM cv.candidate").fetchone()
    result = checked(
        r.workspace.client.post(
            PREVIEW,
            headers={**r.recruiter.headers(), "Content-Type": "application/pdf"},
            content=data,
        )
    )
    assert result["display_name"] == "Nguyen Van Xem Truoc"
    assert {"kind": "email", "value": "xem.truoc@example.invalid"} in result["contacts"]
    assert set(result) == {"display_name", "contacts"}
    with r.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.candidate").fetchone() == candidates
    assert item_count(r) == before
    # Not a PDF, the wrong media type, and no session are all refused.
    wrong = r.workspace.client.post(
        PREVIEW, headers={**r.recruiter.headers(), "Content-Type": "application/pdf"}, content=b"x"
    )
    assert wrong.status_code == 422
    media = r.workspace.client.post(
        PREVIEW, headers={**r.recruiter.headers(), "Content-Type": "text/plain"}, content=data
    )
    assert media.status_code == 415
    anonymous = r.workspace.client.post(
        PREVIEW, headers={"Content-Type": "application/pdf"}, content=data
    )
    assert anonymous.status_code == 401
    # The upload byte limit, so the desktop refuses a larger file before storing anything.
    limits = checked(r.workspace.client.get(LIMITS, headers=r.recruiter.headers()))
    assert set(limits) == {"max_bytes"} and limits["max_bytes"] > 0
    assert r.workspace.client.get(LIMITS).status_code == 401


def acl_snapshot(db: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    return db.execute(
        "SELECT 'schema',nspname,nspacl::text FROM pg_namespace WHERE nspname='cv' "
        "UNION ALL SELECT 'function',p.oid::regprocedure::text,p.proacl::text FROM pg_proc p "
        "WHERE p.pronamespace='cv'::regnamespace "
        "UNION ALL SELECT 'table',c.relname,c.relacl::text FROM pg_class c "
        "WHERE c.relnamespace='cv'::regnamespace AND c.relkind='r' ORDER BY 1,2"
    ).fetchall()


def test_empty_database_downgrade_restores_privileges_and_upgrade_returns(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as w:
        with w.connect() as db:
            head = acl_snapshot(db)
        migrate(w, "downgrade", PREDECESSOR)
        assert migration_revision(w) == PREDECESSOR
        with w.connect() as db:
            before = acl_snapshot(db)
            assert db.execute(
                "SELECT to_regclass('cv.screening_run'),to_regclass('cv.screening_item'),"
                "has_schema_privilege('cv_guard','cv','CREATE'),"
                "(SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND left(proname,10)='screening_')"
            ).fetchone() == (None, None, False, 0)
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        with w.connect() as db:
            assert acl_snapshot(db) == head
            # The API reads the board 0070 added and the item state of 0060; no older board, and no
            # internal part of it, is granted.
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)
            for name, granted in (
                ("screening_item_add_v2(uuid,uuid,uuid)", True),
                ("screening_run_rescore_v2(uuid,text,uuid)", True),
                ("screening_board_v4(uuid,cv.digest)", True),
                ("screening_item_state_v1(uuid,uuid)", True),
                ("screening_consent_v1(uuid)", False),
                ("screening_item_add_v1(uuid,uuid,uuid,integer)", False),
                ("screening_run_rescore_v1(uuid,text,uuid,integer)", False),
                ("screening_board_v3(uuid,cv.digest)", False),
                ("screening_board_v2(uuid,cv.digest)", False),
                ("screening_board_v1(uuid,cv.digest)", False),
                ("screening_board_rows_v1(uuid,cv.screening_run,cv.digest)", False),
                ("screening_document_v1(uuid,uuid,cv.digest)", False),
                ("screening_document_v2(uuid,uuid,cv.digest,cv.file_intent)", False),
                ("integrity_board_v1(uuid,cv.digest)", False),
            ):
                assert db.execute(
                    "SELECT has_function_privilege('cv_runtime',%s,'EXECUTE'),"
                    "has_function_privilege('cv_public',%s,'EXECUTE'),"
                    "has_function_privilege('cv_probe',%s,'EXECUTE')",
                    (f"cv.{name}",) * 3,
                ).fetchone() == (granted, False, False), name
            # Every new SECURITY DEFINER function is guard-owned with a fixed search_path.
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND left(proname,10)='screening_' AND (NOT prosecdef OR "
                "pg_get_userbyid(proowner)<>'cv_guard' OR NOT "
                "('search_path=pg_catalog, cv'=ANY(proconfig) OR "
                "'search_path=pg_catalog,cv'=ANY(proconfig)))"
            ).fetchone() == (0,)
        migrate(w, "downgrade", PREDECESSOR)
        with w.connect() as db:
            assert acl_snapshot(db) == before


def test_board_names_when_each_consent_ends(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    first = apply(r, "Trần Văn Gia Hạn (hư cấu)")
    second = apply(r, "Phạm Thị Thu Hồi (hư cấu)")
    for application in (first, second):
        checked(add(r, run, application))

    def candidate_end(application: dict[str, Any]) -> str:
        cid = application["application"]["candidate_id"]
        record = checked(
            r.workspace.client.get(f"/staff/v1/candidates/{cid}", headers=r.recruiter.headers())
        )
        return str(record["consent_expires_at"])

    first_end, second_end = candidate_end(first), candidate_end(second)
    shown = board(r, run)
    assert datetime.fromisoformat(
        row_of(shown, first)["consent_expires_at"]
    ) == datetime.fromisoformat(first_end)
    assert datetime.fromisoformat(
        row_of(shown, second)["consent_expires_at"]
    ) == datetime.fromisoformat(second_end)

    # Renewing consent updates the board's consent_expires_at on the same row.
    with r.workspace.connect() as db:
        later = db.execute("SELECT clock_timestamp() + interval '22 minutes'").fetchone()
    assert later is not None
    renewed = checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{first['application']['candidate_id']}/consent-renewal",
            headers=r.recruiter.headers(),
            json={
                "expected_revision": 1,
                "reason": "Ứng viên đồng ý gia hạn (hư cấu)",
                "consent_expires_at": later[0].isoformat(),
                "consent_confirmed": True,
                "contact": None,
            },
        )
    )["candidate"]
    assert datetime.fromisoformat(
        row_of(board(r, run), first)["consent_expires_at"]
    ) == datetime.fromisoformat(renewed["consent_expires_at"])

    # Withdrawing consent removes the row from the board.
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{second['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )
    assert [x["application_id"] for x in board(r, run)["items"]] == [app_id(first)]

    # Callers without candidate.read authority are refused.
    assert r.workspace.client.get(f"{RUNS}/{run}/board").status_code == 401
    definition = parser_digest_of(r)
    for role in ("cv_runtime", "cv_public", "cv_probe"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with r.workspace.connect(role) as db:
                db.execute("SELECT cv.screening_board_v4(%s,%s::cv.digest)", (run, definition))
    replacement = f"SYNTHETIC reset {uuid4().hex}"
    created = checked(
        r.workspace.client.post(
            "/staff/v1/users",
            headers=r.admin.headers(),
            json={
                "login_name": "synthetic-restricted-" + uuid4().hex[:8],
                "password": r.workspace.password,
                "role": "recruiter",
            },
        )
    )
    checked(
        r.workspace.client.post(
            f"/staff/v1/users/{created['user_id']}/password",
            headers=r.admin.headers(),
            json={"password": replacement, "expected_revision": created["revision"]},
        )
    )
    restricted = r.workspace.login(created["login_name"], replacement)
    refusal(
        r.workspace.client.get(
            f"{RUNS}/{run}/board",
            headers={"Authorization": "Bearer " + restricted["token"]},
        ),
        403,
        "PASSWORD_CHANGE_REQUIRED",
    )


def test_consent_dates_come_only_with_visible_rows(recruitment: Recruitment) -> None:
    r = recruitment
    run = checked(open_run(r), 201)["run"]["id"]
    visible = apply(r, "Nguyễn Thị Hiện Hữu (hư cấu)")
    expired = apply(r, "Trần Văn Hết Hạn (hư cấu)")
    archived = apply(r, "Lê Thị Lưu Trữ (hư cấu)")
    corrected = apply(r, "Phạm Văn Sửa Liên Hệ (hư cấu)")
    for application in (visible, expired, archived, corrected):
        checked(add(r, run, application))

    visible_record = checked(
        r.workspace.client.get(
            f"/staff/v1/candidates/{visible['application']['candidate_id']}",
            headers=r.recruiter.headers(),
        )
    )
    with r.workspace.connect() as db:
        db.execute("SET LOCAL session_replication_role=replica")
        db.execute(
            "UPDATE cv.privacy_scope SET consent_at=clock_timestamp()-interval '2 days',"
            "consent_expires_at=clock_timestamp()-interval '1 day' WHERE candidate_id=%s",
            (expired["application"]["candidate_id"],),
        )
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{archived['application']['candidate_id']}/archive",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Lưu trữ để kiểm tra ngày đồng ý (hư cấu)."},
        )
    )
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{corrected['application']['candidate_id']}",
            headers=r.recruiter.headers(),
            json={
                **r.business.body,
                "email": f"corrected-{uuid4().hex[:8]}@example.invalid",
                "expected_revision": 1,
                "correction_reason": "Sửa liên hệ để kiểm tra ngày đồng ý (hư cấu)",
                "display_name": "Phạm Văn Đã Sửa (hư cấu)",
            },
        )
    )

    shown = board(r, run)
    assert [row["application_id"] for row in shown["items"]] == [app_id(visible)]
    assert datetime.fromisoformat(
        shown["items"][0]["consent_expires_at"]
    ) == datetime.fromisoformat(str(visible_record["consent_expires_at"]))

    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        staff_call(r, "SELECT cv.screening_consent_v1(%s)", (run,))


@pytest.mark.parametrize(
    "call",
    [
        "screening_board_v4",
        "screening_item_state_v1",
        "screening_item_add_v2",
        "ai_job_create_v1",
        "ai_job_create_v2",
        "assessment_write_v3",
    ],
)
def test_company_deletion_and_screening_never_deadlock(recruitment: Recruitment, call: str) -> None:
    r = recruitment
    company = str(r.position["company_id"])
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Lê Văn Không Kẹt Khóa (hư cấu)")
    checked(add(r, run, application))
    # The deletion stops here holding the company but, for a write, not yet the application.
    writes = call in (
        "screening_item_add_v2",
        "ai_job_create_v1",
        "ai_job_create_v2",
        "assessment_write_v3",
    )
    if writes:
        job_id = str(create_job(r, application)["job"]["id"])
        if call == "ai_job_create_v1":
            # Settle the job so ai_job_create_v1 passes AI_BUSY and reaches application_get_v1.
            fail_job(r, job_id, "AI_TIMEOUT")
        held = ("SELECT 1 FROM cv.ai_assessment_job WHERE id=%s FOR SHARE", job_id)
    else:
        held = ("SELECT 1 FROM cv.application WHERE id=%s FOR SHARE", app_id(application))
    company_record = checked(
        r.workspace.client.get(f"/staff/v1/companies/{company}", headers=r.admin.headers())
    )
    revision = int(company_record["revision"])
    definition = parser_digest_of(r)
    timeout_s = r.workspace.configuration.lock_timeout_ms / 1000
    wait_s = max(timeout_s * 2, r.workspace.configuration.connect_timeout_seconds + timeout_s)
    assessment_body = {
        "ratings": [{"criterion_key": "practice", "level": 4, "evidence_confirmed": True}],
        "exact_total": "4",
        "total": "4.00",
        "recommendation": "tot",
        "mandatory": {"practice": "pass"},
        "reasons": [],
        "reason": None,
    }

    pid1: Queue[int] = Queue(maxsize=1)
    pid2: Queue[int] = Queue(maxsize=1)

    def delete_company() -> Any:
        with runtime(r, r.admin.token) as db:
            row = db.execute("SELECT pg_backend_pid()").fetchone()
            assert row is not None
            pid1.put(int(row[0]))
            deleted = db.execute(
                "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
                (company, revision, 1, 1, uuid4()),
            ).fetchone()
            db.execute("SET CONSTRAINTS ALL IMMEDIATE")
            db.execute("SELECT cv.auth_validate_transaction()")
        assert deleted is not None
        return deleted[0]

    def screening() -> Any:
        with runtime(r, r.recruiter.token) as db:
            row = db.execute("SELECT pg_backend_pid()").fetchone()
            assert row is not None
            pid2.put(int(row[0]))
            values: dict[str, tuple[Any, ...]] = {
                "screening_board_v4": (run, definition),
                "screening_item_state_v1": (run, app_id(application)),
                "screening_item_add_v2": (run, app_id(application), uuid4()),
                "ai_job_create_v1": (app_id(application), uuid4(), uuid4(), "0" * 64),
                "ai_job_create_v2": (app_id(application), run, uuid4(), uuid4(), "0" * 64),
                "assessment_write_v3": (
                    app_id(application),
                    0,
                    uuid4(),
                    Jsonb(assessment_body),
                    500,
                    None,
                ),
            }
            found = db.execute(
                f"SELECT cv.{call}({','.join(['%s'] * len(values[call]))})", values[call]
            ).fetchone()
            if call == "ai_job_create_v1":
                # AiAssessments.create calls candidate_name (application_get_v1) in the same
                # transaction, which takes the company share lock.
                db.execute("SELECT cv.application_get_v1(%s)", (app_id(application),)).fetchone()
            db.execute("SET CONSTRAINTS ALL IMMEDIATE")
            db.execute("SELECT cv.auth_validate_transaction()")
        assert found is not None
        return found[0]

    def wait_pid(queue: Queue[int], future: Future[Any]) -> int:
        deadline = time.monotonic() + wait_s
        while time.monotonic() < deadline:
            try:
                return queue.get(timeout=0.05)
            except Empty:
                if future.done():
                    future.result()
        raise AssertionError("worker did not report its backend pid in time")

    def wait_locked(observer: psycopg.Connection[Any], pid: int, future: Future[Any]) -> bool:
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            if future.done():
                return False
            row = observer.execute(
                "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                "AND usename='cv_runtime' AND pid=%s AND wait_event_type='Lock'",
                (pid,),
            ).fetchone()
            if row and row[0] > 0:
                return True
            time.sleep(0.01)
        return False

    conn0 = r.workspace.connect()
    observer = r.workspace.connect()
    observer.autocommit = True
    try:
        conn0.execute(held[0], (held[1],))
        with ThreadPoolExecutor(max_workers=2) as pool:
            try:
                f_delete = pool.submit(delete_company)
                delete_pid = wait_pid(pid1, f_delete)
                assert wait_locked(observer, delete_pid, f_delete), (
                    "company_delete_v2 did not block on the held row"
                )

                f_read = pool.submit(screening)
                read_pid = wait_pid(pid2, f_read)
                assert wait_locked(observer, read_pid, f_read), (
                    f"{call} did not block on company lock"
                )
            finally:
                conn0.rollback()
            deleted = f_delete.result(timeout=wait_s)
            assert deleted == {"id": company, "replayed": False}
            code, state = (
                ("APPLICATION_NOT_FOUND", "P1208") if writes else ("SCREENING_NOT_FOUND", "P1902")
            )
            with pytest.raises(psycopg.Error, match=code) as missing:
                f_read.result(timeout=wait_s)
            assert missing.value.sqlstate == state
    finally:
        conn0.rollback()
        conn0.close()
        observer.close()
    with r.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.company WHERE id=%s", (company,)).fetchone() == (
            0,
        )


def test_adding_item_after_concurrent_company_delete_returns_404_not_found(
    recruitment: Recruitment,
) -> None:
    """When company_delete_v2 removes an application while keeping its privacy_scope, an
    in-flight HTTP item-add returns 404 APPLICATION_NOT_FOUND instead of 403."""
    r = recruitment
    company = str(r.position["company_id"])
    run = checked(open_run(r), 201)["run"]["id"]
    application = apply(r, "Nguyễn Văn Xóa Công Ty (hư cấu)")
    job_id = str(create_job(r, application)["job"]["id"])
    company_record = checked(
        r.workspace.client.get(f"/staff/v1/companies/{company}", headers=r.admin.headers())
    )
    revision = int(company_record["revision"])
    timeout_s = r.workspace.configuration.lock_timeout_ms / 1000
    wait_s = max(timeout_s * 2, r.workspace.configuration.connect_timeout_seconds + timeout_s)
    delete_pid_q: Queue[int] = Queue(maxsize=1)

    def delete_company() -> Any:
        with runtime(r, r.admin.token) as db:
            row = db.execute("SELECT pg_backend_pid()").fetchone()
            assert row is not None
            delete_pid_q.put(int(row[0]))
            deleted = db.execute(
                "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
                (company, revision, 1, 1, uuid4()),
            ).fetchone()
            db.execute("SET CONSTRAINTS ALL IMMEDIATE")
            db.execute("SELECT cv.auth_validate_transaction()")
        assert deleted is not None
        return deleted[0]

    conn0 = r.workspace.connect()
    observer = r.workspace.connect()
    observer.autocommit = True
    try:
        conn0.execute("SELECT 1 FROM cv.ai_assessment_job WHERE id=%s FOR SHARE", (job_id,))
        with ThreadPoolExecutor(max_workers=2) as pool:
            try:
                f_delete = pool.submit(delete_company)
                deadline = time.monotonic() + wait_s
                delete_pid = delete_pid_q.get(timeout=wait_s)
                while time.monotonic() < deadline:
                    row = observer.execute(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND usename='cv_runtime' AND pid=%s AND wait_event_type='Lock'",
                        (delete_pid,),
                    ).fetchone()
                    if row and row[0] > 0:
                        break
                    time.sleep(0.01)
                else:
                    raise AssertionError("company_delete_v2 did not block on ai_assessment_job")

                f_add = pool.submit(add, r, run, application)
                deadline = time.monotonic() + wait_s
                while time.monotonic() < deadline:
                    assert not f_add.done(), f_add.result().text
                    row = observer.execute(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND usename='cv_runtime' AND pid<>%s AND wait_event_type='Lock'",
                        (delete_pid,),
                    ).fetchone()
                    if row and row[0] > 0:
                        break
                    time.sleep(0.01)
                else:
                    raise AssertionError("HTTP item add did not block on company lock")
            finally:
                conn0.rollback()

            assert f_delete.result(timeout=wait_s) == {"id": company, "replayed": False}
            response = f_add.result(timeout=wait_s)
    finally:
        conn0.rollback()
        conn0.close()
        observer.close()

    refusal(response, 404, "APPLICATION_NOT_FOUND")
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.privacy_scope WHERE id=%s AND revoked_at IS NULL",
            (application["application"]["scope_id"],),
        ).fetchone() == (1,)
