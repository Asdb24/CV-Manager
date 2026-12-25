"""Real authoring transport, configuration, authority and atomicity boundaries."""

from __future__ import annotations

import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from queue import Queue
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_api.authentication import Authentication
from cv_api.positions import PositionError, Positions
from cv_api.rubrics import Rubrics
from cv_foundation.database import configured_database
from cv_foundation.rubric_contracts import RubricErrorRecord, RubricResult
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb
from test_companies import RoleAuthority, disable_staff
from test_positions import jd_body, prefix
from test_rubric_sql_structure import snapshot
from test_rubrics import body, counts, setup_job

pytest_plugins = ["test_companies"]


def endpoint(company: str, position: dict[str, Any]) -> str:
    return prefix(company) + "/" + str(position["id"]) + "/rubric-definitions"


@pytest.mark.parametrize("cap", [16, 64])
def test_selected_decimal_caps_roundtrip_exactly_on_real_database(
    workspace: AuthWorkspace, authority: RoleAuthority, cap: int
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    first = data["definition"]["criteria"][0]
    first["weight"] = "33." + "3" * (cap - 3)
    second = deepcopy(first)
    second.update(key="second", weight="66." + "6" * (cap - 4) + "7")
    data["definition"]["criteria"].append(second)
    data.update(
        status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice", "SEMANTIC_REVIEW:second"]
    )
    raw = w.settings.model_dump(mode="json")
    raw["resources"].update(
        rubric_decimal_characters=cap, position_page_size=1, position_max_page_size=2
    )
    with TestClient(create_app(Settings.model_validate(raw))) as client:
        response = client.post(endpoint(c, p), headers=a.headers(), json=data)
        assert response.status_code == 201, response.json().get("code")
        saved = RubricResult.model_validate(response.json())
        assert saved.rubric is not None and saved.rubric.quality.approval_ready
        assert saved.rubric.quality.weight_total == "100"
        assert saved.rubric.definition.criteria[0].weight == first["weight"]
        assert saved.rubric.definition.criteria[1].weight == second["weight"]
        before = counts(w)
        over = deepcopy(data)
        over.update(
            previous_id=str(saved.rubric.id),
            expected_revision=saved.position_revision,
            status="draft",
        )
        over["definition"]["criteria"][0]["weight"] += "1"
        denied = client.post(endpoint(c, p), headers=a.headers(), json=over)
        assert denied.status_code == 422 and counts(w) == before
        assert RubricErrorRecord.model_validate(denied.json()).code == "RUBRIC_LIMIT_EXCEEDED"
        page = client.get(endpoint(c, p), headers=a.headers(), params={})
        assert page.json()["bounds"]["decimal_characters"] == cap
        assert page.json()["items"][0] == response.json()["rubric"]


@pytest.mark.parametrize(
    "failure",
    [
        "missing",
        "null",
        "float",
        "bool",
        "extra",
        "precedence",
        "unapproved_source",
        "mandatory",
        "query",
    ],
)
def test_safe_transport_errors_deny_all_related_side_effects(
    workspace: AuthWorkspace,
    authority: RoleAuthority,
    failure: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    sentinel = "SYNTHETIC_PRIVATE_INPUT_" + uuid4().hex
    data["definition"]["title"] = sentinel
    if failure == "missing":
        data.pop("previous_id")
    elif failure == "null":
        data["definition"] = None
    elif failure == "float":
        data["definition"]["criteria"][0]["weight"] = 100.0
    elif failure == "bool":
        data["definition"]["policy"]["intervals"][0]["lower_closed"] = 1
    elif failure == "extra":
        data[sentinel] = sentinel
    elif failure == "precedence":
        data["definition"]["policy"].pop("precedence")
    elif failure == "mandatory":
        data["definition"]["criteria"][0]["mandatory"] = {"kind": sentinel, "level": 0}
    elif failure == "unapproved_source":
        draft = w.client.post(
            prefix(c) + "/" + p["id"] + "/job-source-versions",
            headers=a.headers(),
            json={
                "expected_revision": p["revision"],
                "previous_id": s["id"],
                "title": "SYNTHETIC draft",
                "content": sentinel,
                "provenance": "staff",
                "license": "synthetic",
                "status": "draft",
            },
        )
        assert draft.status_code == 201
        data["expected_revision"] = draft.json()["position_revision"]
        data["definition"]["criteria"][0]["source_ids"] = [draft.json()["source"]["id"]]
    before = counts(w)
    response = (
        w.client.get(endpoint(c, p), headers=a.headers(), params={"limit": "1.5"})
        if failure == "query"
        else w.client.post(endpoint(c, p), headers=a.headers(), json=data)
    )
    assert response.status_code == 422 and counts(w) == before
    error = RubricErrorRecord.model_validate(response.json())
    assert error.code and sentinel not in response.text and sentinel not in caplog.text
    assert {item.strip() for item in response.headers["cache-control"].split(",")} == {"no-store"}


@pytest.mark.parametrize("cause", ["disabled_account", "revoked_membership", "expired_session"])
def test_recruiter_replay_rechecks_current_authority(
    workspace: AuthWorkspace, authority: RoleAuthority, cause: str
) -> None:
    w, admin = workspace, authority
    c, p, j, s = setup_job(w, admin)
    password = secrets.token_urlsafe(32)
    user = w.client.post(
        "/staff/v1/users",
        headers=admin.headers(),
        json={
            "login_name": "synthetic-rubric-recruiter",
            "password": password,
            "role": "recruiter",
        },
    ).json()["user_id"]
    login = w.login("synthetic-rubric-recruiter", password)
    a = RoleAuthority(login["token"], admin.tenant, user)
    data = body(a, p, j, s)
    key = str(uuid4())
    committed = w.client.post(endpoint(c, p), headers=a.headers(key), json=data)
    assert committed.status_code == 201
    before = counts(w)
    if cause == "disabled_account":
        disable_staff(w, admin, user)
    else:
        with w.connect() as db:
            if cause == "revoked_membership":
                db.execute(
                    "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
                    (a.tenant, a.user),
                )
            else:
                db.execute(
                    "UPDATE cv.staff_session SET expires_at=clock_timestamp() "
                    "WHERE (tenant_id,user_id)=(%s,%s)",
                    (a.tenant, a.user),
                )
    replay = w.client.post(endpoint(c, p), headers=a.headers(key), json=data)
    read = w.client.get(endpoint(c, p), headers=a.headers(), params={})
    assert replay.status_code in {401, 403} and read.status_code in {401, 403}
    assert counts(w) == before
    assert w.client.get(endpoint(c, p), headers=admin.headers(), params={}).json()["items"] == [
        committed.json()["rubric"]
    ]


def test_uncommitted_rubric_policy_receipt_and_audit_roll_back_together(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    payload = {k: v for k, v in data.items() if k != "expected_revision"}
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    before = snapshot(w)
    key = uuid4()
    with pytest.raises(RuntimeError, match="^SYNTHETIC_INTERRUPT$"):
        with service.transaction(a.token) as (tx, _):
            tx.execute(
                "SELECT cv.rubric_write_v2(%s,%s,%s,%s,%s,%s)",
                ("definition", c, p["id"], p["revision"], key, Jsonb(payload)),
            )
            raise RuntimeError("SYNTHETIC_INTERRUPT")
    assert snapshot(w) == before
    with w.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.command_result_v2 WHERE operation_key=%s", (key,)
        ).fetchone() == (0,)
        assert db.execute(
            "SELECT revision,current_rubric_definition_id FROM cv.position WHERE id=%s", (p["id"],)
        ).fetchone() == (p["revision"], None)


def test_session_revocation_waits_for_rubric_commit_then_denies_read_replay_and_write(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    # auth_bind holds the bound session FOR SHARE. Revocation must serialize;
    # a synchronous UPDATE nested inside this transaction would only time out.
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    payload = {k: v for k, v in data.items() if k != "expected_revision"}
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    before_commit = snapshot(w)
    key = uuid4()
    ready: Queue[int] = Queue(maxsize=1)
    assert data["status"] == "draft"

    def revoke(session: str) -> tuple[int, float, float]:
        with w.connect() as db:
            pid = db.execute("SELECT pg_backend_pid()").fetchone()
            assert pid is not None
            started = time.monotonic()
            ready.put(pid[0])
            changed = db.execute(
                "UPDATE cv.staff_session SET revoked_at=clock_timestamp() "
                "WHERE (tenant_id,user_id,id)=(%s,%s,%s) AND revoked_at IS NULL "
                "RETURNING id",
                (a.tenant, a.user, session),
            ).fetchall()
            assert len(changed) == 1
        return pid[0], started, time.monotonic()

    with ThreadPoolExecutor(max_workers=1) as pool:
        with service.transaction(a.token) as (tx, _):
            writer = tx.execute(
                "SELECT pg_backend_pid(),cv.auth_current()->>'session_id'"
            ).fetchone()
            assert writer is not None
            result = tx.execute(
                "SELECT cv.rubric_write_v2(%s,%s,%s,%s,%s,%s)",
                ("definition", c, p["id"], p["revision"], key, Jsonb(payload)),
            ).fetchone()
            assert result is not None
            committed = dict(result[0])
            saved = Rubrics.rubric_record(
                tx, UUID(a.tenant), UUID(p["id"]), UUID(committed["result_id"])
            )
            future = pool.submit(revoke, writer[1])
            revoker = ready.get(timeout=w.configuration.connect_timeout_seconds)
            # Observe PostgreSQL's actual blocker relationship, not a guessed sleep.
            deadline = time.monotonic() + w.configuration.lock_timeout_ms / 2000
            blockers: list[int] = []
            with w.connect() as observer:
                while writer[0] not in blockers and time.monotonic() < deadline:
                    blocked = observer.execute("SELECT pg_blocking_pids(%s)", (revoker,)).fetchone()
                    assert blocked is not None
                    blockers = blocked[0]
                    if writer[0] not in blockers:
                        time.sleep(0.01)
            assert writer[0] in blockers
            assert not future.done()
            blocking_observed_at = time.monotonic()
        writer_finished_at = time.monotonic()
        pid, revoker_started_at, revoker_finished_at = future.result(
            timeout=w.configuration.connect_timeout_seconds + w.configuration.lock_timeout_ms / 1000
        )
    assert pid == revoker
    assert revoker_started_at <= blocking_observed_at <= writer_finished_at
    assert revoker_finished_at >= blocking_observed_at
    after_commit = snapshot(w)
    assert committed["position_revision"] == p["revision"] + 1
    assert committed["replayed"] is False
    assert str(saved.id) == committed["result_id"]
    assert saved.status == "draft" and saved.approved_by is None
    assert saved.author_id == UUID(a.user) and saved.position_id == UUID(p["id"])
    assert saved.version == 1 and saved.previous_id is None
    assert saved.definition.model_dump(mode="json") == data["definition"]
    assert saved.reviewed_warnings == data["reviewed_warnings"]
    assert saved.engine_binding_id is None and saved.execution_state == "unqualified"
    assert saved.quality.execution_ready is False
    for table, rows in before_commit.items():
        if table != "position":
            assert set(rows) <= set(after_commit[table]), table
    for table in [
        "rubric_definition",
        "recommendation_policy_version",
        "rubric_change",
        "audit_event",
        "command_result_v2",
    ]:
        assert len(after_commit[table]) == len(before_commit[table]) + 1
    with w.connect() as db:
        assert db.execute(
            "SELECT revoked_at IS NOT NULL FROM cv.staff_session WHERE id=%s", (writer[1],)
        ).fetchone() == (True,)
        assert db.execute(
            "SELECT revision,current_rubric_definition_id FROM cv.position WHERE id=%s", (p["id"],)
        ).fetchone() == (committed["position_revision"], None)
        assert db.execute(
            "SELECT status,author_id,approved_by,definition,reviewed_warnings,policy_id "
            "FROM cv.rubric_definition WHERE (tenant_id,position_id,id)=(%s,%s,%s)",
            (a.tenant, p["id"], saved.id),
        ).fetchone() == (
            "draft",
            UUID(a.user),
            None,
            data["definition"],
            data["reviewed_warnings"],
            saved.policy_id,
        )
        assert db.execute(
            "SELECT definition,status,author_id,approved_by "
            "FROM cv.recommendation_policy_version WHERE (tenant_id,id)=(%s,%s)",
            (a.tenant, saved.policy_id),
        ).fetchone() == (data["definition"]["policy"], "draft", UUID(a.user), None)
        assert db.execute(
            "SELECT actor_id,action,result_id,position_revision,purpose_id "
            "FROM cv.rubric_change WHERE (tenant_id,operation_key)=(%s,%s)",
            (a.tenant, key),
        ).fetchall() == [
            (UUID(a.user), "definition", saved.id, committed["position_revision"], None)
        ]
        assert db.execute(
            "SELECT actor_id,operation,result_id,result_revision "
            "FROM cv.command_result_v2 WHERE (tenant_id,operation_key)=(%s,%s)",
            (a.tenant, key),
        ).fetchall() == [
            (UUID(a.user), "rubric.definition", saved.id, committed["position_revision"])
        ]
        assert db.execute(
            "SELECT actor_id,action FROM cv.audit_event WHERE (tenant_id,record_id)=(%s,%s)",
            (a.tenant, saved.id),
        ).fetchall() == [(UUID(a.user), "rubric.definition")]
        assert db.execute(
            "SELECT (SELECT count(*) FROM cv.qualified_rubric_engine WHERE tenant_id=%s),"
            "(SELECT count(*) FROM cv.rubric_engine_activation "
            "WHERE (tenant_id,position_id)=(%s,%s))",
            (a.tenant, a.tenant, p["id"]),
        ).fetchone() == (0, 0)
    replay = w.client.post(endpoint(c, p), headers=a.headers(str(key)), json=data)
    read = w.client.get(endpoint(c, p), headers=a.headers())
    next_data = {
        **data,
        "expected_revision": committed["position_revision"],
        "previous_id": committed["result_id"],
    }
    denied_write = w.client.post(endpoint(c, p), headers=a.headers(), json=next_data)
    assert replay.status_code in {401, 403}
    assert read.status_code in {401, 403}
    assert denied_write.status_code in {401, 403}
    assert snapshot(w) == after_commit


def test_session_expiry_before_rubric_final_commit_rolls_back(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    payload = {k: v for k, v in data.items() if k != "expected_revision"}
    before = snapshot(w)
    with w.connect() as operator:
        deadline = operator.execute(
            "UPDATE cv.staff_session SET expires_at=clock_timestamp()+make_interval(secs=>%s) "
            "WHERE (tenant_id,user_id)=(%s,%s) AND revoked_at IS NULL RETURNING expires_at",
            (2, a.tenant, a.user),
        ).fetchone()
        assert deadline is not None
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    # Expiry before final commit ends the session: AUTH_DENIED (401) signs the desktop out.
    with pytest.raises(PositionError, match="^AUTH_DENIED$") as denied:
        with service.transaction(a.token) as (tx, _):
            tx.execute(
                "SELECT cv.rubric_write_v2(%s,%s,%s,%s,%s,%s)",
                ("definition", c, p["id"], p["revision"], uuid4(), Jsonb(payload)),
            )
            tx.execute(
                "SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM "
                "%s::timestamptz-clock_timestamp()))+0.05)",
                (deadline[0],),
            )
    assert denied.value.status == 401
    assert snapshot(w) == before


def test_actual_foreign_tenant_record_is_invisible_to_staff(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    tenant, company, position = uuid4(), uuid4(), uuid4()
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC foreign')",
            (tenant, str(tenant)),
        )
        db.execute(
            "INSERT INTO cv.company(tenant_id,id,name,revision) "
            "VALUES(%s,%s,'SYNTHETIC foreign',1)",
            (tenant, company),
        )
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "VALUES(%s,%s,%s,'SYNTHETIC foreign',1)",
            (tenant, position, company),
        )
    path = endpoint(str(company), {"id": str(position)})
    before = counts(w)
    assert w.client.get(path, headers=a.headers(), params={}).status_code == 404
    assert w.client.post(path, headers=a.headers(), json=body(a, p, j, s)).status_code == 404
    assert counts(w) == before


def test_runtime_cannot_admit_qualification_or_bypass_activation(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    # Qualification is not a staff-authored success flag. No synthetic accepted
    # engine is inserted, and no model inference/positive qualification is claimed.
    for role in ["cv_runtime", "cv_public"]:
        with w.connect(role) as db:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(
                    "INSERT INTO cv.qualified_rubric_engine(tenant_id,id) VALUES(%s,%s)",
                    (a.tenant, uuid4()),
                )
        with w.connect(role) as db:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(
                    "INSERT INTO cv.rubric_engine_activation(tenant_id,id) VALUES(%s,%s)",
                    (a.tenant, uuid4()),
                )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.qualified_rubric_engine").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.rubric_engine_activation").fetchone() == (0,)


def test_direct_guarded_sql_also_denies_explicit_protected_declarations(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    data["definition"]["criteria"][0]["description"] = "Select by gender"
    payload = {k: v for k, v in data.items() if k != "expected_revision"}
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    before = counts(w)
    with pytest.raises(PositionError, match="RUBRIC_APPROVAL_INCOMPLETE"):
        with service.transaction(a.token) as (tx, _):
            tx.execute(
                "SELECT cv.rubric_write_v2(%s,%s,%s,%s,%s,%s)",
                ("definition", c, p["id"], p["revision"], uuid4(), Jsonb(payload)),
            )
    assert counts(w) == before


def test_new_jd_never_silently_rebinds_an_approved_rubric_history(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    approved = w.client.post(endpoint(c, p), headers=a.headers(), json=data)
    assert approved.status_code == 201
    old = approved.json()["rubric"]
    path = prefix(c) + "/" + p["id"]
    current = w.client.get(path, headers=a.headers(), params={}).json()
    assert current["readiness"]["rubric_id"] == old["id"]
    changed = jd_body(a, current, status="approved")
    changed["content"] = "SYNTHETIC separately approved requirements; no silent rubric move."
    changed["previous_jd_id"] = j["id"]
    new_jd = w.client.post(path + "/jd-versions", headers=a.headers(), json=changed)
    assert new_jd.status_code == 201
    readiness = new_jd.json()["position"]["readiness"]
    assert readiness["rubric_id"] is None and readiness["total_out_of_5"] is None
    assert readiness["rubric_binding"] == "unbound"
    retained = w.client.get(endpoint(c, p) + "/" + old["id"], headers=a.headers(), params={})
    assert retained.status_code == 200 and retained.json() == old
    assert retained.json()["definition"]["jd_id"] == j["id"]


def test_approval_needs_the_current_jd(workspace: AuthWorkspace, authority: RoleAuthority) -> None:
    w, a = workspace, authority
    c, p, jd1, s = setup_job(w, a)
    path = prefix(c) + "/" + p["id"]
    changed = jd_body(a, p, status="approved")
    changed["content"] = "SYNTHETIC second approved JD; rubric approval must bind to it."
    changed["previous_jd_id"] = jd1["id"]
    new_jd = w.client.post(path + "/jd-versions", headers=a.headers(), json=changed)
    assert new_jd.status_code == 201, new_jd.json().get("code")
    jd2 = new_jd.json()["jd"]
    p = new_jd.json()["position"]

    on_jd2 = body(a, p, jd2, s)
    on_jd2.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    approved = w.client.post(endpoint(c, p), headers=a.headers(), json=on_jd2)
    assert approved.status_code == 201, approved.json().get("code")
    rubric2 = approved.json()["rubric"]
    revision = approved.json()["position_revision"]
    current = w.client.get(path, headers=a.headers(), params={}).json()
    assert current["revision"] == revision
    assert current["readiness"]["rubric_id"] == rubric2["id"]

    # Approving a new rubric version on the older approved JD1 is refused and changes nothing.
    before = counts(w)
    on_jd1 = body(a, {**p, "revision": revision}, jd1, s)
    on_jd1.update(
        previous_id=rubric2["id"],
        status="approved",
        reviewed_warnings=["SEMANTIC_REVIEW:practice"],
    )
    denied = w.client.post(endpoint(c, p), headers=a.headers(), json=on_jd1)
    assert denied.status_code == 422
    error = RubricErrorRecord.model_validate(denied.json())
    assert error.code == "RUBRIC_REFERENCE_INVALID"
    assert error.message == (
        "Nguồn hoặc JD thiếu, chưa duyệt, không thuộc vị trí này hoặc không phải JD đang dùng."
    )
    assert counts(w) == before
    after_denied = w.client.get(path, headers=a.headers(), params={}).json()
    assert after_denied["revision"] == revision
    assert after_denied["readiness"]["rubric_id"] == rubric2["id"]

    # Saving a draft on the older JD1 still works and leaves readiness on rubric2.
    draft_on_jd1 = deepcopy(on_jd1)
    draft_on_jd1["status"] = "draft"
    draft_on_jd1["reviewed_warnings"] = []
    saved = w.client.post(endpoint(c, p), headers=a.headers(), json=draft_on_jd1)
    assert saved.status_code == 201, saved.json().get("code")
    assert saved.json()["rubric"]["status"] == "draft"
    assert saved.json()["rubric"]["definition"]["jd_id"] == jd1["id"]
    after_draft = w.client.get(path, headers=a.headers(), params={}).json()
    assert after_draft["readiness"]["rubric_id"] == rubric2["id"]
