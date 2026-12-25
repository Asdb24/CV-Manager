"""Actual dependency failure, socket and query-plan evidence for Phase 07."""

from __future__ import annotations

import secrets
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from queue import Queue
from typing import Any
from uuid import UUID, uuid4

import httpx
import psycopg
import pytest
import uvicorn
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_api.authentication import Authentication
from cv_api.companies import (
    ACTIVE_PAGE_SQL,
    ACTIVE_SEARCH_SQL,
    DUPLICATE_SQL,
    Companies,
    CompanyError,
)
from cv_foundation.company_contracts import CompanyCreate
from cv_foundation.database import Database, configured_database
from psycopg import sql
from psycopg.types.json import Jsonb
from test_companies import PREFIX, RoleAuthority, create, disable_staff

from scripts.verification.storage import Child

pytest_plugins = ["test_companies"]


def service(workspace: AuthWorkspace) -> Companies:
    return Companies(
        Authentication(configured_database(workspace.settings), workspace.settings),
        workspace.settings.resources,
    )


def bounds(workspace: AuthWorkspace) -> Jsonb:
    return Jsonb(
        workspace.settings.resources.model_dump(
            include={
                "company_name_characters",
                "company_location_characters",
                "company_email_characters",
                "company_phone_characters",
            }
        )
    )


def test_recruiter_owner_and_account_revocation(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    password = secrets.token_urlsafe(32)
    response = workspace.client.post(
        "/staff/v1/users",
        headers=a.headers(),
        json={"login_name": "synthetic-recruiter", "password": password, "role": "recruiter"},
    )
    assert response.status_code == 200, response.json().get("code")
    user = response.json()["user_id"]
    recruiter = workspace.login("synthetic-recruiter", password)
    r = RoleAuthority(recruiter["token"], a.tenant, user)
    record = create(workspace, r, "SYNTHETIC recruiter", recruiter_owner_id=a.user)
    assert record["recruiter_owner_id"] == a.user
    assert workspace.client.get(PREFIX, headers=r.headers(), params={}).status_code == 200
    disable_staff(workspace, a, user)
    # A disabled account has no live session: 401 signs the desktop out.
    assert workspace.client.get(PREFIX, headers=r.headers(), params={}).status_code == 401
    assert (
        workspace.client.post(
            PREFIX, headers=r.headers(), json={"name": "SYNTHETIC denied"}
        ).status_code
        == 401
    )
    assert workspace.client.get(PREFIX, headers=a.headers(), params={}).status_code == 200
    with workspace.connect("cv_public") as connection:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            connection.execute("SELECT * FROM cv.company")
        connection.rollback()
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            connection.execute("SELECT cv.company_authorize_v2()")


def company_snapshot(workspace: AuthWorkspace) -> dict[str, list[Any]]:
    with workspace.connect() as db:
        return {
            table: db.execute(
                sql.SQL("SELECT to_jsonb(r)::text FROM cv.{} r ORDER BY 1").format(
                    sql.Identifier(table)
                )
            ).fetchall()
            for table in ["company", "company_change", "audit_event", "command_result_v2"]
        }


def test_company_caller_interruption_rolls_back_history_receipt_and_audit(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    before = company_snapshot(workspace)
    with pytest.raises(RuntimeError, match="^SYNTHETIC_INTERRUPT$"):
        with service(workspace).transaction(a.token) as (tx, _):
            tx.execute(
                "SELECT cv.company_write_v2(%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    None,
                    None,
                    uuid4(),
                    Jsonb(
                        CompanyCreate(name="SYNTHETIC interrupted company").model_dump(mode="json")
                    ),
                    bounds(workspace),
                ),
            )
            raise RuntimeError("SYNTHETIC_INTERRUPT")
    assert company_snapshot(workspace) == before


def test_company_session_revocation_serializes_then_denies_read_replay_and_write(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    before = company_snapshot(w)
    body = CompanyCreate(name="SYNTHETIC serialization before revocation").model_dump(mode="json")
    key = uuid4()
    ready: Queue[int] = Queue(maxsize=1)

    def revoke(session: str) -> tuple[int, float, float]:
        with w.connect() as db:
            pid = db.execute("SELECT pg_backend_pid()").fetchone()
            assert pid is not None
            started = time.monotonic()
            ready.put(pid[0])
            changed = db.execute(
                "UPDATE cv.staff_session SET revoked_at=clock_timestamp() "
                "WHERE (tenant_id,user_id,id)=(%s,%s,%s) AND revoked_at IS NULL RETURNING id",
                (a.tenant, a.user, session),
            ).fetchall()
            assert len(changed) == 1
        return pid[0], started, time.monotonic()

    with ThreadPoolExecutor(max_workers=1) as pool:
        with service(w).transaction(a.token) as (tx, _):
            writer = tx.execute(
                "SELECT pg_backend_pid(),cv.auth_current()->>'session_id'"
            ).fetchone()
            assert writer is not None
            saved = tx.execute(
                "SELECT cv.company_write_v2(%s,%s,%s,%s,%s,%s)",
                ("create", None, None, key, Jsonb(body), bounds(w)),
            ).fetchone()
            assert saved is not None
            company = saved[0]["company"]
            future = pool.submit(revoke, writer[1])
            revoker = ready.get(timeout=w.configuration.connect_timeout_seconds)
            deadline = time.monotonic() + w.configuration.lock_timeout_ms / 2000
            blockers: list[int] = []
            with w.connect() as observer:
                while writer[0] not in blockers and time.monotonic() < deadline:
                    row = observer.execute("SELECT pg_blocking_pids(%s)", (revoker,)).fetchone()
                    assert row is not None
                    blockers = row[0]
                    if writer[0] not in blockers:
                        time.sleep(0.01)
            assert writer[0] in blockers and not future.done()
            blocked_at = time.monotonic()
        writer_finished_at = time.monotonic()
        pid, revoker_started_at, revoker_finished_at = future.result(
            timeout=w.configuration.connect_timeout_seconds + w.configuration.lock_timeout_ms / 1000
        )
    assert pid == revoker and revoker_started_at <= blocked_at <= writer_finished_at
    assert revoker_finished_at >= blocked_at
    after_commit = company_snapshot(w)
    for table in before:
        assert len(after_commit[table]) == len(before[table]) + 1
    with w.connect() as db:
        assert db.execute(
            "SELECT revoked_at IS NOT NULL FROM cv.staff_session WHERE id=%s", (writer[1],)
        ).fetchone() == (True,)
        assert db.execute(
            "SELECT count(*) FROM cv.command_result_v2 WHERE operation_key=%s", (key,)
        ).fetchone() == (1,)
        assert db.execute(
            "SELECT name,revision FROM cv.company WHERE id=%s", (company["id"],)
        ).fetchone() == (body["name"], 1)
    read = w.client.get(PREFIX + "/" + company["id"], headers=a.headers())
    replay = w.client.post(PREFIX, headers=a.headers(str(key)), json=body)
    denied_write = w.client.post(
        PREFIX, headers=a.headers(), json={**body, "name": "SYNTHETIC denied"}
    )
    # The revoked session is dead: every later request is unauthenticated.
    for response in [read, replay, denied_write]:
        assert response.status_code == 401
        assert response.json()["code"] == "AUTH_DENIED"
    assert company_snapshot(w) == after_commit


def test_company_lock_timeout_capacity_and_same_key_recovery(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    record = create(workspace, a, "SYNTHETIC resource failure")
    database = configured_database(workspace.settings)
    assert database is not None
    limited = Database(
        database.settings.model_copy(
            update={
                "connection_limit": 1,
                "connect_timeout_seconds": 1,
                "lock_timeout_ms": 50,
                "statement_timeout_ms": 100,
            }
        )
    )
    api = Companies(Authentication(limited, workspace.settings), workspace.settings.resources)
    key = uuid4()
    from cv_foundation.company_contracts import CompanyUpdate

    update = CompanyUpdate(name="SYNTHETIC after timeout", expected_revision=1)
    with workspace.connect() as blocker:
        blocker.execute("SELECT id FROM cv.company WHERE id=%s FOR UPDATE", (record["id"],))
        with pytest.raises(CompanyError) as busy:
            api.command("update", a.token, key, update, UUID(record["id"]))
        assert busy.value.record.code == "DATABASE_BUSY" and busy.value.status == 503
    assert api.command("update", a.token, key, update, UUID(record["id"])).company.revision == 2
    with limited._connection():
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(api.get, a.token, UUID(record["id"]))
            with pytest.raises(CompanyError) as capacity:
                pending.result(timeout=workspace.settings.network.request_timeout_ms / 1000)
        assert capacity.value.record.code == "DATABASE_BUSY"
    with pytest.raises(CompanyError) as timeout:
        with api.transaction(a.token) as (tx, _):
            tx.execute("SELECT pg_sleep(%s)", (0.2,))
    assert timeout.value.record.code == "DATABASE_TIMEOUT"
    assert api.get(a.token, UUID(record["id"])).revision == 2


def test_company_connection_interruption_rolls_back(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    with pytest.raises(CompanyError) as interrupted:
        with service(workspace).transaction(a.token) as (tx, _):
            pid = tx.execute("SELECT pg_backend_pid()").fetchone()
            assert pid is not None
            tx.execute(
                "SELECT cv.company_write_v2(%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    None,
                    None,
                    uuid4(),
                    Jsonb({"name": "SYNTHETIC interrupted connection"}),
                    bounds(workspace),
                ),
            )
            with workspace.connect() as operator:
                assert operator.execute(
                    "SELECT pg_terminate_backend(%s) WHERE EXISTS(SELECT 1 FROM pg_stat_activity "
                    "WHERE pid=%s AND datname=current_database() AND usename='cv_runtime')",
                    (pid[0], pid[0]),
                ).fetchone() == (True,)
    assert interrupted.value.status == 503
    with workspace.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.company").fetchone() == (0,)
        assert connection.execute("SELECT count(*) FROM cv.company_change").fetchone() == (0,)
    assert create(workspace, a, "SYNTHETIC fresh connection")["revision"] == 1


def test_company_session_expires_before_final_commit(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    with workspace.connect() as operator:
        deadline = operator.execute(
            "UPDATE cv.staff_session SET expires_at=clock_timestamp()+make_interval(secs=>%s) "
            "WHERE (tenant_id,user_id)=(%s,%s) AND revoked_at IS NULL RETURNING expires_at",
            (2, a.tenant, a.user),
        ).fetchone()
        assert deadline is not None
    with pytest.raises(CompanyError) as expired:
        with service(workspace).transaction(a.token) as (tx, _):
            tx.execute(
                "SELECT cv.company_write_v2(%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    None,
                    None,
                    uuid4(),
                    Jsonb({"name": "SYNTHETIC expires before final commit"}),
                    bounds(workspace),
                ),
            )
            # The actual DB deadline, including time spent entering the transaction.
            tx.execute(
                "SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM "
                "%s::timestamptz-clock_timestamp()))+0.05)",
                (deadline[0],),
            )
    assert expired.value.status == 401
    with workspace.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.company").fetchone() == (0,)
        assert connection.execute("SELECT count(*) FROM cv.company_change").fetchone() == (0,)
        assert connection.execute("SELECT count(*) FROM cv.command_result_v2").fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action='company.create'"
        ).fetchone() == (0,)


def test_active_position_creation_serializes_with_archive(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    record = create(workspace, a, "SYNTHETIC parent race")
    blocker = workspace.connect()
    try:
        blocker.execute(
            "INSERT INTO cv.position VALUES(%s,%s,%s,'SYNTHETIC concurrent position',1,NULL)",
            (a.tenant, uuid4(), record["id"]),
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                workspace.client.post,
                PREFIX + "/" + record["id"] + "/archive",
                headers=a.headers(),
                json={"expected_revision": 1},
            )
            deadline = time.monotonic() + workspace.configuration.lock_timeout_ms / 1000
            waited = False
            while time.monotonic() < deadline:
                with workspace.connect() as observer:
                    row = observer.execute(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND usename='cv_runtime' AND wait_event_type='Lock'"
                    ).fetchone()
                if row and row[0] > 0:
                    waited = True
                    break
                time.sleep(0.01)
            blocker.commit()
            response = future.result(timeout=workspace.settings.network.request_timeout_ms / 1000)
        assert waited  # real backend lock wait, rather than only thread scheduling
        assert response.status_code == 409
        assert response.json()["code"] == "COMPANY_ACTIVE_POSITIONS"
    finally:
        blocker.close()
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT removed_at FROM cv.company WHERE id=%s", (record["id"],)
        ).fetchone() == (None,)
        assert connection.execute(
            "SELECT count(*) FROM cv.company_change WHERE company_id=%s", (record["id"],)
        ).fetchone() == (1,)


def test_actual_runtime_plans(
    workspace: AuthWorkspace, authority: RoleAuthority, pytestconfig: pytest.Config
) -> None:
    a = authority
    count = workspace.configuration.synthetic_company_count
    foreign = uuid4()
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC plans foreign')",
            (foreign, str(foreign)),
        )
        for tenant in [a.tenant, str(foreign)]:
            connection.execute(
                "INSERT INTO cv.company(tenant_id,id,name,revision,office_location) "
                "SELECT %s,gen_random_uuid(),'Công ty synthetic '||n,1,"
                "CASE WHEN n=1 THEN 'Điểm-hiếm synthetic' "
                "ELSE 'Hà Nội synthetic '||n END FROM generate_series(1,%s) n",
                (tenant, count),
            )
        connection.execute("ANALYZE cv.company")
    results: dict[str, Any] = {
        "observed_at": datetime.now(UTC).isoformat(),
        "companies_per_agency": count,
        "synthetic_agencies": 2,
        "role": "cv_runtime",
        "forced_rls": True,
        "planner_forcing": False,
        "plans": {},
    }
    with workspace.connect("cv_runtime") as connection:
        connection.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, a.token))
        connection.execute("SELECT cv.company_authorize_v2()")
        queries = {
            "keyset": (
                ACTIVE_PAGE_SQL,
                (a.tenant, None, None, workspace.settings.resources.company_page_size + 1),
            ),
            "location_substring": (
                ACTIVE_SEARCH_SQL,
                (
                    a.tenant,
                    None,
                    None,
                    "%điểm-hiếm%",
                    "%điểm-hiếm%",
                    workspace.settings.resources.company_page_size + 1,
                ),
            ),
            "exact_duplicate": (
                DUPLICATE_SQL,
                (
                    a.tenant,
                    uuid4(),
                    "CÔNG TY SYNTHETIC 1",
                    workspace.settings.resources.company_duplicate_limit,
                ),
            ),
        }
        for name, (statement, parameters) in queries.items():
            row = connection.execute(
                "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) " + statement, parameters
            ).fetchone()
            assert row is not None
            results["plans"][name] = row[0][0]
        connection.execute("SELECT cv.auth_validate_transaction()")
    response = workspace.client.get(PREFIX, headers=a.headers(), params={"q": "điểm-hiếm"})
    assert response.status_code == 200 and len(response.json()["items"]) == 1
    if pytestconfig.getoption("evidence_export"):
        Child.from_environment().json("company-query-plans.json", results)


def test_actual_socket_commit_response_retry_and_logout(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind((workspace.settings.network.api_binding.host, 0))
    port = sock.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(
            create_app(workspace.settings),
            log_level="critical",
            access_log=False,
            proxy_headers=False,
        )
    )
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + workspace.settings.network.request_timeout_ms / 1000
        while not server.started and thread.is_alive() and time.monotonic() < deadline:
            time.sleep(0.01)
        assert server.started
        with httpx.Client(
            base_url=f"http://{workspace.settings.network.api_binding.host}:{port}",
            timeout=workspace.settings.network.request_timeout_ms / 1000,
            trust_env=False,
        ) as client:
            key = str(uuid4())
            body = {"name": "SYNTHETIC actual HTTP"}
            first = client.post(PREFIX, headers=a.headers(key), json=body)
            assert first.status_code == 201
            assert first.headers["cache-control"] == "no-store"
            company = first.json()["company"]
            with workspace.connect() as connection:
                assert connection.execute(
                    "SELECT revision FROM cv.company WHERE id=%s", (company["id"],)
                ).fetchone() == (1,)
            # Discard a committed response, then send an actual retry with the same key.
            replay = client.post(PREFIX, headers=a.headers(key), json=body)
            assert replay.status_code == 201 and replay.json()["replayed"] is True
            assert replay.json()["company"]["id"] == company["id"]
            assert (
                client.get(
                    PREFIX + "/" + company["id"],
                    headers=a.headers(),
                    params={},
                ).status_code
                == 200
            )
            assert client.post("/auth/v1/logout", headers=a.headers()).status_code == 200
            assert client.get(PREFIX, headers=a.headers(), params={}).status_code == 401
    finally:
        server.should_exit = True
        thread.join(workspace.settings.network.shutdown_timeout_ms / 1000)
        sock.close()
        assert not thread.is_alive()


def test_company_delete_recruiter_denied_and_function_privileges(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    password = secrets.token_urlsafe(32)
    created_user = workspace.client.post(
        "/staff/v1/users",
        headers=a.headers(),
        json={
            "login_name": "synthetic-delete-recruiter",
            "password": password,
            "role": "recruiter",
        },
    )
    assert created_user.status_code == 200, created_user.json().get("code")
    recruiter = workspace.login("synthetic-delete-recruiter", password)
    r = RoleAuthority(recruiter["token"], a.tenant, created_user.json()["user_id"])
    record = create(workspace, a, "SYNTHETIC recruiter cannot delete")

    denied = workspace.client.post(
        PREFIX + "/" + record["id"] + "/delete",
        headers=r.headers(),
        json={"expected_revision": 1, "positions": 0, "applications": 0},
    )
    assert denied.status_code == 403 and denied.json()["code"] == "COMPANY_ACCESS_DENIED"
    denied_preview = workspace.client.post(
        PREFIX + "/delete-preview",
        headers={"Authorization": "Bearer " + r.token},
        json={"company_ids": [record["id"]]},
    )
    assert (
        denied_preview.status_code == 403
        and denied_preview.json()["code"] == "COMPANY_ACCESS_DENIED"
    )
    assert workspace.client.get(PREFIX + "/" + record["id"], headers=a.headers()).status_code == 200

    with workspace.connect() as db:
        rows = db.execute(
            "SELECT p.proname,p.prosecdef,pg_get_userbyid(p.proowner),p.proconfig,"
            "has_function_privilege('public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
            "pg_get_functiondef(p.oid) FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace AND p.proname IN "
            "('candidate_only_in_companies_v1','company_change_immutable_v1',"
            "'company_delete_preview_v1','company_delete_v2') "
            "ORDER BY 1"
        ).fetchall()
    assert [row[0] for row in rows] == [
        "candidate_only_in_companies_v1",
        "company_change_immutable_v1",
        "company_delete_preview_v1",
        "company_delete_v2",
    ]
    for name, definer, owner, config, public, runtime_ok, web, probe, body in rows:
        assert definer and owner == "cv_guard", name
        assert config == ["search_path=pg_catalog, cv"], name
        assert not public and not web and not probe, name
        assert runtime_ok == (name != "company_change_immutable_v1"), name
        if runtime_ok:
            assert "staff_require_v2('staff.manage')" in body, name

    with workspace.connect("cv_public") as connection:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            connection.execute(
                "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
                (UUID(record["id"]), 1, 0, 0, uuid4()),
            )
        connection.rollback()
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            connection.execute(
                "SELECT cv.company_delete_preview_v1(%s)",
                ([UUID(record["id"])],),
            )
        connection.rollback()


def test_company_delete_interruption_rolls_back_all_changes(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    record = create(workspace, a, "SYNTHETIC interrupted delete")
    before = company_snapshot(workspace)
    with pytest.raises(RuntimeError, match="^SYNTHETIC_INTERRUPT$"):
        with service(workspace).transaction(a.token) as (tx, _):
            tx.execute(
                "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
                (UUID(record["id"]), 1, 0, 0, uuid4()),
            )
            raise RuntimeError("SYNTHETIC_INTERRUPT")
    assert company_snapshot(workspace) == before


def test_company_delete_and_position_creation_serialize_both_orders(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    first = create(workspace, a, "SYNTHETIC delete race position first")
    blocker = workspace.connect()
    try:
        blocker.execute("SELECT 1 FROM cv.company WHERE id=%s FOR SHARE", (first["id"],))
        blocker.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "VALUES(%s,%s,%s,'SYNTHETIC race position',1)",
            (a.tenant, uuid4(), first["id"]),
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                workspace.client.post,
                PREFIX + "/" + first["id"] + "/delete",
                headers=a.headers(),
                json={"expected_revision": 1, "positions": 0, "applications": 0},
            )
            deadline = time.monotonic() + workspace.configuration.lock_timeout_ms / 1000
            waited = False
            while time.monotonic() < deadline:
                with workspace.connect() as observer:
                    row = observer.execute(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND usename='cv_runtime' AND wait_event_type='Lock'"
                    ).fetchone()
                if row and row[0] > 0:
                    waited = True
                    break
                time.sleep(0.01)
            blocker.commit()
            response = future.result(timeout=workspace.settings.network.request_timeout_ms / 1000)
        assert waited
        assert response.status_code == 409
        assert response.json()["code"] == "COMPANY_CONTENTS_CHANGED"
    finally:
        blocker.close()
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (first["id"],)
        ).fetchone() == (1,)

    second = create(workspace, a, "SYNTHETIC delete race delete first")
    del_conn = workspace.connect("cv_runtime")
    try:
        pid_row = del_conn.execute("SELECT pg_backend_pid()").fetchone()
        assert pid_row is not None
        del_pid = pid_row[0]
        del_conn.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, a.token))
        del_conn.execute("SELECT cv.company_authorize_v2()")
        deleted_row = del_conn.execute(
            "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
            (second["id"], 1, 0, 0, uuid4()),
        ).fetchone()
        assert deleted_row is not None
        assert deleted_row[0] == {"id": second["id"], "replayed": False}
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                workspace.client.post,
                PREFIX + "/" + second["id"] + "/positions",
                headers=a.headers(),
                json={"title": "SYNTHETIC race position"},
            )
            deadline = time.monotonic() + workspace.configuration.lock_timeout_ms / 1000
            waited = False
            while time.monotonic() < deadline:
                with workspace.connect() as observer:
                    row = observer.execute(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND usename='cv_runtime' AND pid<>%s AND wait_event_type='Lock'",
                        (del_pid,),
                    ).fetchone()
                if row and row[0] > 0:
                    waited = True
                    break
                time.sleep(0.01)
            del_conn.execute("SET CONSTRAINTS ALL IMMEDIATE")
            del_conn.execute("SELECT cv.auth_validate_transaction()")
            del_conn.commit()
            response = future.result(timeout=workspace.settings.network.request_timeout_ms / 1000)
        assert waited
        assert response.status_code == 404
        assert response.json()["code"] == "POSITION_PARENT_NOT_FOUND"
    finally:
        del_conn.close()
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (second["id"],)
        ).fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.position WHERE company_id=%s", (second["id"],)
        ).fetchone() == (0,)


def test_screening_item_add_and_company_delete_concurrent(workspace: AuthWorkspace) -> None:
    from test_applications import checked, setup_recruitment
    from test_screening import add, open_run

    r = setup_recruitment(workspace)
    company_id = str(r.position["company_id"])
    position_id = str(r.position["position_id"])
    company = checked(workspace.client.get(f"{PREFIX}/{company_id}", headers=r.admin.headers()))
    run = checked(open_run(r), 201)["run"]["id"]
    application = r.create()
    barrier = threading.Barrier(2)

    def run_add() -> Any:
        barrier.wait(timeout=5)
        return add(r, run, application)

    def run_delete() -> Any:
        barrier.wait(timeout=5)
        return workspace.client.post(
            f"{PREFIX}/{company_id}/delete",
            headers=r.admin.headers(),
            json={"expected_revision": company["revision"], "positions": 1, "applications": 1},
        )

    timeout_s = workspace.settings.network.request_timeout_ms / 1000 + 5
    with ThreadPoolExecutor(max_workers=2) as pool:
        add_future = pool.submit(run_add)
        del_future = pool.submit(run_delete)
        add_response = add_future.result(timeout=timeout_s)
        del_response = del_future.result(timeout=timeout_s)

    assert add_response.status_code < 500 or (
        add_response.status_code == 503 and add_response.json()["code"] == "RETRY_TRANSACTION"
    )
    assert del_response.status_code < 500 or (
        del_response.status_code == 503 and del_response.json()["code"] == "RETRY_TRANSACTION"
    )
    with workspace.connect() as db:
        counts = db.execute(
            "SELECT (SELECT count(*) FROM cv.company WHERE id=%s),"
            "(SELECT count(*) FROM cv.position WHERE id=%s),"
            "(SELECT count(*) FROM cv.screening_run WHERE id=%s),"
            "(SELECT count(*) FROM cv.application WHERE position_id=%s),"
            "(SELECT count(*) FROM cv.screening_item WHERE run_id=%s)",
            (company_id, position_id, run, position_id, run),
        ).fetchone()
    if del_response.status_code == 200:
        assert counts == (0, 0, 0, 0, 0)
    else:
        assert del_response.status_code == 503
        assert del_response.json()["code"] == "RETRY_TRANSACTION"
        assert counts is not None and counts[:4] == (1, 1, 1, 1)
        retry = workspace.client.post(
            f"{PREFIX}/{company_id}/delete",
            headers=r.admin.headers(),
            json={"expected_revision": company["revision"], "positions": 1, "applications": 1},
        )
        assert retry.status_code == 200


def test_company_delete_while_ai_job_running_lets_worker_settle_and_continue(
    workspace: AuthWorkspace,
) -> None:
    from cv_api.ai_assessments import SETTLED
    from test_ai_proposal_sql import claim, complete, create_job, proposal, proposal_count
    from test_applications import approved_position, checked, setup_recruitment
    from test_screening import apply

    r = setup_recruitment(workspace)
    other = approved_position(workspace, r.admin)
    company_a = str(r.position["company_id"])
    company = checked(workspace.client.get(f"{PREFIX}/{company_a}", headers=r.admin.headers()))
    app_a = r.create()
    app_b = apply(r, "Ứng viên Công ty B (hư cấu)", other["position_id"])

    job_a = create_job(r, app_a)["job"]
    assert claim(r, job_a["id"])["id"] == job_a["id"]
    job_b = create_job(r, app_b)["job"]

    deleted = checked(
        workspace.client.post(
            f"{PREFIX}/{company_a}/delete",
            headers=r.admin.headers(),
            json={"expected_revision": company["revision"], "positions": 1, "applications": 1},
        )
    )
    assert deleted == {"id": company_a, "replayed": False}

    assert "AI_JOB_NOT_FOUND" in SETTLED
    with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND") as missing:
        complete(r, job_a["id"], proposal(3))
    assert missing.value.sqlstate == "P1703"
    assert proposal_count(r) == 0

    assert claim(r, job_b["id"])["id"] == job_b["id"]
    stored = complete(r, job_b["id"], proposal(4))
    assert stored["job_id"] == job_b["id"]
    assert proposal_count(r) == 1
