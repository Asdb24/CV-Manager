"""Real restricted PostgreSQL and staff HTTP candidate acceptance on owned fixtures."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from candidate_fixture import CandidateFixture, candidate_fixture
from conftest import AuthWorkspace
from cv_api.authentication import Authentication
from cv_api.candidates import CandidateError, Candidates
from cv_foundation.candidate_contracts import CandidateCreate, CandidateEdit
from cv_foundation.database import configured_database
from psycopg.types.json import Jsonb
from role_business_fixture import definitions, headers, policy_body

PREFIX = "/staff/v1/candidates"


@pytest.fixture
def candidates_fixture(workspace: AuthWorkspace) -> CandidateFixture:
    return candidate_fixture(workspace)


def create(w: AuthWorkspace, f: CandidateFixture, **changes: Any) -> dict[str, Any]:
    response = w.client.post(PREFIX, headers=f.authority.headers(), json={**f.body, **changes})
    assert response.status_code == 201, response.json().get("code")
    return dict(response.json()["candidate"])


def service(w: AuthWorkspace) -> Candidates:
    return Candidates(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )


def state(w: AuthWorkspace) -> tuple[Any, ...]:
    with w.connect() as db:
        row = db.execute(
            "SELECT (SELECT count(*) FROM cv.candidate),"
            "(SELECT count(*) FROM cv.candidate_change_v2),"
            "(SELECT count(*) FROM cv.command_result_v2),"
            "(SELECT count(*) FROM cv.privacy_scope),"
            "(SELECT count(*) FROM cv.contact_revision)"
        ).fetchone()
        assert row is not None
        return tuple(row)


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_candidate_persisted_history_contact_collisions_and_no_merge(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    first = create(w, f)
    second = create(
        w, f, display_name="Người MẪU khác", email="synthetic@example.invalid", phone="+8400123456"
    )
    assert first["id"] != second["id"] and first["score"] is None
    path = PREFIX + "/" + first["id"]
    duplicates = w.client.get(path + "/duplicates", headers=a.headers())
    assert duplicates.status_code == 200
    assert duplicates.json()["items"] == [
        {"id": second["id"], "display_name": "Người MẪU khác", "matched_fields": ["email", "phone"]}
    ]
    assert duplicates.json()["automatic_merge"] is False
    with w.connect() as db:
        old = db.execute(
            "SELECT to_jsonb(s) FROM cv.privacy_scope s WHERE id=%s", (first["scope_id"],)
        ).fetchone()
        contact = db.execute(
            "SELECT to_jsonb(c) FROM cv.contact_revision c WHERE scope_id=%s", (first["scope_id"],)
        ).fetchone()
    changed = w.client.post(
        path,
        headers=a.headers(),
        json={
            **f.body,
            "expected_revision": 1,
            "correction_reason": "Nhân viên sửa nguồn mẫu",
            "source_kind": "candidate_provided",
            "display_name": "Tên đã sửa",
        },
    )
    assert changed.status_code == 200, changed.json().get("code")
    record = changed.json()["candidate"]
    assert record["revision"] == 2 and record["privacy_epoch"] != first["privacy_epoch"]
    assert record["scope_id"] != first["scope_id"]
    with w.connect() as db:
        row = db.execute(
            "SELECT to_jsonb(s)-'revoked_at',revoked_at FROM cv.privacy_scope s WHERE id=%s",
            (first["scope_id"],),
        ).fetchone()
        assert old is not None and row is not None and row[1] is not None
        assert row[0] == {k: v for k, v in old[0].items() if k != "revoked_at"}
        assert (
            db.execute(
                "SELECT to_jsonb(c) FROM cv.contact_revision c WHERE scope_id=%s",
                (first["scope_id"],),
            ).fetchone()
            == contact
        )
        assert db.execute("SELECT count(*) FROM cv.application").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.evaluation").fetchone() == (0,)
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute("UPDATE cv.candidate_change_v2 SET reason='overwrite'")
        db.rollback()
    history = w.client.get(path + "/history", headers=a.headers())
    assert history.status_code == 200
    entries = history.json()["items"]
    assert [item["revision"] for item in entries] == [1, 2]
    assert entries[0]["record"] == first and entries[1]["actor_id"] == a.user
    assert all(item["assertion_status"] == "staff_assertion" for item in entries)


def test_idempotency_stale_revision_archive_restore_withdraw(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a, key = f.authority, str(uuid4())
    first = w.client.post(PREFIX, headers=a.headers(key), json=f.body)
    assert first.status_code == 201
    c = first.json()["candidate"]
    path = PREFIX + "/" + c["id"]
    before = state(w)
    replay = w.client.post(PREFIX, headers=a.headers(key), json=f.body)
    assert replay.status_code == 201 and replay.json()["replayed"]
    assert state(w) == before
    conflict = w.client.post(
        PREFIX, headers=a.headers(key), json={**f.body, "display_name": "Changed"}
    )
    assert conflict.status_code == 409 and conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    for op, revision in [("archive", 1), ("restore", 2), ("withdraw", 3)]:
        operation_key = str(uuid4())
        body = {"expected_revision": revision, "reason": "Yêu cầu mẫu"}
        result = w.client.post(path + "/" + op, headers=a.headers(operation_key), json=body)
        assert result.status_code == 200, result.json().get("code")
        assert result.json()["candidate"]["revision"] == revision + 1
        again = w.client.post(path + "/" + op, headers=a.headers(operation_key), json=body)
        assert again.status_code == 200 and again.json()["replayed"]
    shell = w.client.get(path, headers=a.headers())
    assert shell.status_code == 200
    assert shell.json()["consent_status"] == "withdrawn" and shell.json()["display_name"] is None
    assert shell.json()["eligibility"]["can_restore"] is False
    assert shell.json()["eligibility"]["actual_erasure"] == "later_owner_required"
    assert w.client.get(path + "/history", headers=a.headers()).status_code == 403
    assert w.client.get(path + "/duplicates", headers=a.headers()).status_code == 403
    assert state(w)[0:3] == (1, 4, 4)


@pytest.mark.parametrize(
    "changes",
    [
        {"consent_confirmed": 1},
        {"consent_confirmed": False},
        {"display_name": "\u200b"},
        {"source_description": "\u00a0"},
        {"phone": None, "email": None},
        {"email": 123},
        {"tenant_id": "PRIVATE_SYNTHETIC_EXTRA"},
        {"consent_expires_at": 1790000000},
        {"source_kind": "external_verified"},
        {"consent_policy_id": str(uuid4())},
    ],
)
def test_input_rejection_is_atomic_and_safe(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
    changes: dict[str, Any],
) -> None:
    w, f = workspace, candidates_fixture
    before = state(w)
    response = w.client.post(PREFIX, headers=f.authority.headers(), json={**f.body, **changes})
    assert response.status_code == 422
    assert "PRIVATE_SYNTHETIC_EXTRA" not in response.text
    assert "input" not in response.json() and "ctx" not in response.json()
    assert state(w) == before


def test_scope_count_search_detail_and_public_denials(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    c = create(w, f)
    for suffix in ["", "/" + c["id"], "/" + c["id"] + "/history", "/" + c["id"] + "/duplicates"]:
        assert w.client.get(PREFIX + suffix).status_code == 401
        retired = w.client.get(
            PREFIX + suffix, headers=a.headers(), params={"purpose_id": str(uuid4())}
        )
        assert retired.status_code == 422
    with w.connect("cv_runtime") as db:
        assert db.execute("SELECT count(*) FROM cv.candidate").fetchone() == (0,)
        db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, a.token))
        assert db.execute("SELECT count(*) FROM cv.candidate").fetchone() == (1,)
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    with w.connect("cv_public") as db:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("SELECT cv.candidate_get_v2(%s)", (c["id"],))
    for role in ["cv_runtime", "cv_public"]:
        with w.connect(role) as db:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute("INSERT INTO cv.candidate VALUES(%s,%s,1,NULL)", (a.tenant, uuid4()))
    public = w.client.get("/public/jobs")
    assert all(
        name not in public.text
        for name in (f.body["email"], "consent_expires_at", "source_policy_id")
    )


def test_concurrent_idempotency_and_revision(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a, key = f.authority, uuid4()
    body = CandidateCreate.model_validate(f.body)
    api = service(w)

    def submit(_: int) -> Any:
        return api.command("create", a.token, key, body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, [1, 2]))
    assert len({item.candidate.id for item in results}) == 1
    assert sum(item.replayed for item in results) == 1
    target = results[0].candidate.id
    edited = CandidateEdit.model_validate(
        {**f.body, "expected_revision": 1, "correction_reason": "Mẫu"}
    )

    def edit(_: int) -> int:
        try:
            api.command("edit", a.token, uuid4(), edited, target)
            return 200
        except CandidateError as error:
            return error.status

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(edit, [1, 2]))
    assert sorted(statuses) == [200, 409]
    assert state(w) == (1, 2, 2, 2, 2)


def test_final_authority_and_rollback_after_early_constraints(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    api = service(w)
    with pytest.raises(CandidateError):
        with api.transaction(a.token) as tx:
            tx.execute(
                "SELECT cv.candidate_write_v2(%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    None,
                    None,
                    uuid4(),
                    Jsonb(f.body),
                    Jsonb(api.constraints.model_dump()),
                ),
            )
            tx.validate_constraints()
            with w.connect() as db:
                db.execute(
                    "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
                    (a.tenant, a.user),
                )
    assert state(w) == (0, 0, 0, 0, 0)


def test_metadata_search_literal_and_history_pages(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    metadata = w.client.get(PREFIX + "/metadata", headers=a.headers())
    assert metadata.status_code == 200, metadata.json().get("code")
    assert len(metadata.json()["policies"]) == 5
    assert {p["owner_user_id"] for p in metadata.json()["policies"]} == {a.user}
    c = create(w, f, display_name="MẪU 100%_literal\\")
    for term, size in [("mẫu", 1), ("%_", 1), ("' OR 1=1 --", 0)]:
        page = w.client.get(PREFIX, headers=a.headers(), params={"q": term})
        assert page.status_code == 200 and len(page.json()["items"]) == size
    with w.connect() as db:
        db.execute(
            "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
            (a.tenant, a.user),
        )
    # An inactive membership ends the session: 401 signs the desktop out.
    assert w.client.get(PREFIX + "/" + c["id"], headers=a.headers()).status_code == 401


def test_expired_consent_is_redacted_not_restorable(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    # Explicit test-owned DB deadline; no old scope bytes or policy triggers are changed.
    with w.connect() as db:
        deadline = db.execute("SELECT clock_timestamp()+make_interval(secs=>%s)", (2,)).fetchone()
        assert deadline is not None
    c = create(w, f, consent_expires_at=deadline[0].isoformat())
    assert c["consent_status"] == "active"
    with w.connect() as db:
        db.execute(
            "SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM (%s::timestamptz-clock_timestamp()))))",
            (deadline[0],),
        )
        assert db.execute("SELECT clock_timestamp()>=%s", (deadline[0],)).fetchone() == (True,)
    before = state(w)
    shell = w.client.get(PREFIX + "/" + c["id"], headers=a.headers())
    assert shell.status_code == 200 and shell.json()["consent_status"] == "expired"
    assert shell.json()["email"] is None and not shell.json()["eligibility"]["can_edit"]
    assert not shell.json()["eligibility"]["can_restore"]
    restore = w.client.post(
        PREFIX + "/" + c["id"] + "/restore",
        headers=a.headers(),
        json={"expected_revision": 1, "reason": "Expired consent"},
    )
    assert restore.status_code == 403
    assert state(w) == before
    assert (
        w.client.get(
            PREFIX + "/" + c["id"] + "/duplicates",
            headers=a.headers(),
        ).status_code
        == 403
    )


@pytest.mark.parametrize("phone", ["-", "( ) . -"])
def test_a_phone_needs_a_digit_and_an_older_one_without_is_nobodys_duplicate(
    workspace: AuthWorkspace, candidates_fixture: CandidateFixture, phone: str
) -> None:
    w, f = workspace, candidates_fixture
    refused = w.client.post(PREFIX, headers=f.authority.headers(), json={**f.body, "phone": phone})
    assert (refused.status_code, refused.json()["code"]) == (422, "CANDIDATE_INPUT_INVALID")
    assert [error["field"] for error in refused.json()["errors"]] == ["phone"]
    first, second = (
        create(w, f, email=f"{name}@example.invalid", phone=f"+84 0{name}")
        for name in ("111", "222")
    )
    # As 0.1.1 stored a dash and "chưa có".
    for stored in ("", "chưacó"):
        with w.connect() as db:
            db.execute("SET session_replication_role=replica")
            db.execute("UPDATE cv.candidate_normalization SET phone_key=%s", (stored,))
        for person in (first, second):
            found = w.client.get(
                f"{PREFIX}/{person['id']}/duplicates", headers=f.authority.headers()
            )
            assert found.status_code == 200 and found.json()["items"] == []


def test_interrupted_transaction_has_no_contact_history_or_receipt_effects(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a, api, key = f.authority, service(w), uuid4()
    with pytest.raises(RuntimeError, match="SYNTHETIC_INTERRUPTION"):
        with api.transaction(a.token) as tx:
            tx.execute(
                "SELECT cv.candidate_write_v2(%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    None,
                    None,
                    key,
                    Jsonb(f.body),
                    Jsonb(api.constraints.model_dump()),
                ),
            )
            raise RuntimeError("SYNTHETIC_INTERRUPTION")
    assert state(w) == (0, 0, 0, 0, 0)
    retry = api.command("create", a.token, key, CandidateCreate.model_validate(f.body))
    assert not retry.replayed and state(w) == (1, 1, 1, 1, 1)


def test_source_revocation_and_erasure_scoped_cache_boundary(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    c = create(w, f)
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.policy_revocation VALUES(%s,%s,clock_timestamp(),%s,%s)",
            (a.tenant, f.body["source_policy_id"], a.user, "SYNTHETIC source revoked"),
        )
    before = state(w)
    path = PREFIX + "/" + c["id"]
    edited = w.client.post(
        path,
        headers=a.headers(),
        json={
            **f.body,
            "expected_revision": 1,
            "correction_reason": "Denied after source revocation",
        },
    )
    assert edited.status_code == 403 and state(w) == before
    page = w.client.get(PREFIX, headers=a.headers())
    assert page.status_code == 200 and page.json()["items"] == []
    assert w.client.get(path, headers=a.headers()).status_code == 403
    assert w.client.get(path + "/duplicates", headers=a.headers()).status_code == 403
    # This exercises the existing database-only erasure boundary in a disposable
    # synthetic fixture, never claims file/model/outbox erasure qualification.
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, a.token))
        db.execute("SELECT cv.erase_scope(%s,%s)", (c["scope_id"], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    with w.connect() as db:
        for relation in [
            "candidate_normalization",
            "command_result_v2",
            "candidate_change_v2",
            "candidate_assertion",
            "contact_revision",
        ]:
            from psycopg import sql

            assert db.execute(
                sql.SQL("SELECT count(*) FROM cv.{} WHERE scope_id=%s").format(
                    sql.Identifier(relation)
                ),
                (c["scope_id"],),
            ).fetchone() == (0,)


def test_read_consent_expiry_after_early_constraint_check_is_denied(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a, api = f.authority, service(w)
    # The expiry is a test-supplied instant; product code has no default duration.
    c = create(w, f, consent_expires_at=(datetime.now(UTC) + timedelta(seconds=2)).isoformat())
    with pytest.raises(CandidateError) as caught:
        with api.transaction(a.token) as tx:
            tx.execute("SELECT cv.candidate_get_v2(%s)", (c["id"],))
            tx.validate_constraints()
            tx.execute("SELECT pg_sleep(2)")
    assert caught.value.status == 403
    assert state(w) == (1, 1, 1, 1, 1)


def _create_source_policy(w: AuthWorkspace, f: CandidateFixture) -> str:
    response = w.client.post(
        "/staff/v1/policies",
        headers=f.authority.headers(),
        json={
            "kind": "source",
            "version": "synthetic-concurrent-source-" + uuid4().hex,
            "expires_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": "SYNTHETIC concurrent policy revocation",
                "candidate_policy_format": "candidate-role-v2",
                "candidate_source_kinds": ["staff_entry", "candidate_provided", "referral"],
            },
        },
    )
    assert response.status_code == 200, response.json().get("code")
    return str(response.json()["policy_id"])


def _wait_for_runtime_lock(w: AuthWorkspace) -> None:
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        with w.connect() as probe:
            waiting = probe.execute(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE datname=current_database() AND usename='cv_runtime' "
                "AND wait_event_type='Lock'"
            ).fetchone()
        if waiting is not None and waiting[0] > 0:
            return
        time.sleep(0.01)
    raise AssertionError("candidate page request did not block on privacy_scope")


def test_candidate_page_skips_candidate_whose_policy_is_revoked_concurrently(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    kept = create(
        w,
        f,
        display_name="Ứng viên còn chính sách",
        email="kept-policy@example.invalid",
        phone="0961111111",
    )
    extra_policy = _create_source_policy(w, f)
    revoked = create(
        w,
        f,
        display_name="Ứng viên bị thu hồi chính sách",
        email="revoked-policy@example.invalid",
        phone="0962222222",
        source_policy_id=extra_policy,
    )

    blocker = w.connect()
    try:
        blocker.execute(
            "SELECT 1 FROM cv.privacy_scope WHERE id=%s FOR UPDATE", (revoked["scope_id"],)
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(w.client.get, PREFIX, headers=a.headers(), params={"limit": 10})
            _wait_for_runtime_lock(w)
            blocker.execute(
                "INSERT INTO cv.policy_revocation VALUES(%s,%s,clock_timestamp(),%s,%s)",
                (a.tenant, extra_policy, a.user, "SYNTHETIC concurrent page revocation"),
            )
            blocker.commit()
            response = pending.result(timeout=30)
    finally:
        blocker.rollback()
        blocker.close()

    assert response.status_code == 200, response.text
    assert [item["id"] for item in response.json()["items"]] == [kept["id"]]

    # A row withdrawn and policy-revoked concurrently during search must not leak an obligation.
    search_policy = _create_source_policy(w, f)
    withdrawn = create(
        w,
        f,
        display_name="Ứng viên rút đồng ý đồng thời",
        email="withdrawn-policy@example.invalid",
        phone="0963333333",
        source_policy_id=search_policy,
    )
    blocker = w.connect()
    try:
        blocker.execute(
            "SELECT 1 FROM cv.privacy_scope WHERE id=%s FOR UPDATE", (withdrawn["scope_id"],)
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(
                w.client.get,
                PREFIX,
                headers=a.headers(),
                params={"q": "Ứng viên", "limit": 10},
            )
            _wait_for_runtime_lock(w)
            blocker.execute(
                "UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE id=%s",
                (withdrawn["scope_id"],),
            )
            blocker.execute(
                "INSERT INTO cv.policy_revocation VALUES(%s,%s,clock_timestamp(),%s,%s)",
                (a.tenant, search_policy, a.user, "SYNTHETIC concurrent search revocation"),
            )
            blocker.commit()
            search_response = pending.result(timeout=30)
    finally:
        blocker.rollback()
        blocker.close()

    assert search_response.status_code == 200, search_response.text
    assert [item["id"] for item in search_response.json()["items"]] == [kept["id"]]


def _wait_blocked(w: AuthWorkspace, holder_pid: int, future: Any) -> bool:
    deadline = time.monotonic() + w.configuration.lock_timeout_ms / 1000
    waited = False
    while not waited and not future.done() and time.monotonic() < deadline:
        with w.connect() as observer:
            waited = observer.execute(
                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE %s=ANY(pg_blocking_pids(pid)))",
                (holder_pid,),
            ).fetchone() == (True,)
        if not waited:
            time.sleep(0.01)
    return waited


def test_session_expiry_in_final_validation_returns_401(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    c = create(w, f)
    path = PREFIX + "/" + c["id"]
    policy_id = f.body["source_policy_id"]
    wait_seconds = min(1.5, max(0.4, w.configuration.lock_timeout_ms / 4000))
    timeout = w.settings.network.request_timeout_ms / 1000

    # 1. Session expires while candidate_validate_final waits on policy_version FOR SHARE.
    with w.connect() as db:
        db.execute("SET LOCAL session_replication_role=replica")
        row = db.execute(
            "UPDATE cv.staff_session "
            "SET expires_at=clock_timestamp()+make_interval(secs=>%s) "
            "WHERE tenant_id=%s AND user_id=%s AND revoked_at IS NULL "
            "RETURNING expires_at",
            (wait_seconds, a.tenant, a.user),
        ).fetchone()
    assert row is not None
    session_deadline = row[0]

    with w.connect() as holder:
        holder.execute(
            "SELECT 1 FROM cv.policy_version WHERE tenant_id=%s AND id=%s FOR UPDATE",
            (a.tenant, policy_id),
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(w.client.get, path, headers=a.headers())
            waited = _wait_blocked(w, holder.info.backend_pid, future)
            with w.connect() as observer:
                observer.execute(
                    "SELECT pg_sleep(GREATEST(0,"
                    "EXTRACT(EPOCH FROM (%s::timestamptz-clock_timestamp()))+0.05))",
                    (session_deadline,),
                )
            holder.rollback()
            expired_response = future.result(timeout=timeout)
    assert waited
    assert expired_response.status_code == 401
    assert expired_response.json()["code"] == "AUTH_DENIED"

    # 2. With a valid session, revoking the policy during the same wait still returns 403.
    fresh_headers = {"Authorization": "Bearer " + str(w.login()["token"])}
    with w.connect() as holder:
        holder.execute(
            "SELECT 1 FROM cv.policy_version WHERE tenant_id=%s AND id=%s FOR UPDATE",
            (a.tenant, policy_id),
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(w.client.get, path, headers=fresh_headers)
            waited = _wait_blocked(w, holder.info.backend_pid, future)
            holder.execute(
                "INSERT INTO cv.policy_revocation VALUES(%s,%s,clock_timestamp(),%s,%s)",
                (a.tenant, policy_id, a.user, "SYNTHETIC revoked during commit wait"),
            )
            holder.commit()
            policy_response = future.result(timeout=timeout)
    assert waited
    assert policy_response.status_code == 403
    assert policy_response.json()["code"] == "CANDIDATE_ACCESS_DENIED"


def test_effective_constraints_follow_live_resource_policies(
    workspace: AuthWorkspace,
    candidates_fixture: CandidateFixture,
) -> None:
    w, f = workspace, candidates_fixture
    a = f.authority
    first = create(w, f)
    first_id = str(first["id"])
    create(
        w,
        f,
        display_name="Người MẪU trùng",
        email="synthetic@example.invalid",
        phone="+8400999888",
    )
    edited = w.client.post(
        f"{PREFIX}/{first_id}",
        headers=a.headers(),
        json={
            **f.body,
            "expected_revision": 1,
            "correction_reason": "Tạo thêm bản ghi lịch sử mẫu",
            "display_name": "Ứng viên MẪU v2",
        },
    )
    assert edited.status_code == 200, edited.json().get("code")

    recruiter_login = "synthetic-recruiter-" + uuid4().hex
    created_recruiter = w.client.post(
        "/staff/v1/users",
        headers=a.headers(),
        json={"login_name": recruiter_login, "password": w.password, "role": "recruiter"},
    )
    assert created_recruiter.status_code == 200, created_recruiter.json().get("code")
    recruiter = w.login(recruiter_login)

    def activate_resource(**overrides: int) -> str:
        response = w.client.post(
            "/staff/v1/policies",
            headers=a.headers(),
            json=policy_body("resource", {**definitions(w)["resource"], **overrides}),
        )
        assert response.status_code == 200, response.json().get("code")
        return str(response.json()["policy_id"])

    def revoke_policy(policy_id: str) -> None:
        response = w.client.post(
            f"/staff/v1/policies/{policy_id}/revoke",
            headers=a.headers(),
            json={"reason": "SYNTHETIC revoke resource policy"},
        )
        assert response.status_code == 200, response.json().get("code")

    def check_constraints(
        request_headers: dict[str, str],
        *,
        page_size: int,
        max_page_size: int,
        duplicate_limit: int,
        search_characters: int,
    ) -> None:
        page_response = w.client.get(PREFIX, headers=request_headers)
        assert page_response.status_code == 200, page_response.json().get("code")
        page_body = page_response.json()
        assert page_body["limit"] == page_size
        metadata_response = w.client.get(PREFIX + "/metadata", headers=request_headers)
        assert metadata_response.status_code == 200, metadata_response.json().get("code")
        for payload in (page_body, metadata_response.json()):
            constraints = payload["constraints"]
            assert constraints["page_size"] == page_size
            assert constraints["max_page_size"] == max_page_size
            assert constraints["duplicate_limit"] == duplicate_limit
            assert constraints["search_characters"] == search_characters

    # 1. Tighter live resource policy (max_page_size=50 < installed 200) lowers reported limits
    # for both admin and recruiter, and requests at the reported max succeed while higher ones 422.
    tight_id = activate_resource(
        candidate_max_page_size=50,
        candidate_duplicate_limit=3,
        candidate_search_characters=40,
    )
    check_constraints(
        a.headers(),
        page_size=20,
        max_page_size=50,
        duplicate_limit=3,
        search_characters=40,
    )
    check_constraints(
        headers(recruiter),
        page_size=20,
        max_page_size=50,
        duplicate_limit=3,
        search_characters=40,
    )
    assert w.client.get(PREFIX, headers=a.headers(), params={"limit": 50}).status_code == 200
    too_large = w.client.get(PREFIX, headers=a.headers(), params={"limit": 51})
    assert too_large.status_code == 422 and too_large.json()["code"] == "CANDIDATE_INPUT_INVALID"
    installed_max = w.client.get(
        PREFIX,
        headers=a.headers(),
        params={"limit": w.settings.resources.candidate_max_page_size},
    )
    assert (
        installed_max.status_code == 422
        and installed_max.json()["code"] == "CANDIDATE_INPUT_INVALID"
    )
    duplicates = w.client.get(f"{PREFIX}/{first_id}/duplicates", headers=a.headers())
    assert duplicates.status_code == 200 and duplicates.json()["limit"] == 3

    # 2. Even tighter resource policy below installed default page_size (10 < 20) clamps
    # page_size and default query/history limits so default requests succeed without 422.
    stricter_id = activate_resource(
        candidate_max_page_size=10,
        candidate_duplicate_limit=2,
        candidate_search_characters=30,
    )
    check_constraints(
        a.headers(),
        page_size=10,
        max_page_size=10,
        duplicate_limit=2,
        search_characters=30,
    )
    assert w.client.get(PREFIX, headers=a.headers(), params={"limit": 10}).status_code == 200
    over_strict = w.client.get(PREFIX, headers=a.headers(), params={"limit": 11})
    assert (
        over_strict.status_code == 422 and over_strict.json()["code"] == "CANDIDATE_INPUT_INVALID"
    )
    assert w.client.get(PREFIX, headers=a.headers(), params={"q": "a" * 30}).status_code == 200
    over_search = w.client.get(PREFIX, headers=a.headers(), params={"q": "a" * 31})
    assert (
        over_search.status_code == 422 and over_search.json()["code"] == "CANDIDATE_INPUT_INVALID"
    )
    history = w.client.get(f"{PREFIX}/{first_id}/history", headers=a.headers())
    assert history.status_code == 200 and history.json()["limit"] == 10
    strict_duplicates = w.client.get(f"{PREFIX}/{first_id}/duplicates", headers=a.headers())
    assert strict_duplicates.status_code == 200 and strict_duplicates.json()["limit"] == 2

    # 3. Revoking tighter policies restores effective limits to remaining live policies/defaults.
    revoke_policy(stricter_id)
    check_constraints(
        a.headers(),
        page_size=20,
        max_page_size=50,
        duplicate_limit=3,
        search_characters=40,
    )
    revoke_policy(tight_id)
    resources = w.settings.resources
    check_constraints(
        a.headers(),
        page_size=resources.candidate_page_size,
        max_page_size=resources.candidate_max_page_size,
        duplicate_limit=resources.candidate_duplicate_limit,
        search_characters=resources.candidate_search_characters,
    )
    restored = w.client.get(
        PREFIX,
        headers=a.headers(),
        params={"limit": resources.candidate_max_page_size},
    )
    assert restored.status_code == 200

    # 4. With no live resource policy, effective limits return null: metadata keeps configured
    # limits while candidate reads still report CANDIDATE_CONFIGURATION_INVALID (503).
    revoke_policy(str(f.body["resource_policy_id"]))
    metadata_without_policy = w.client.get(PREFIX + "/metadata", headers=a.headers())
    assert metadata_without_policy.status_code == 200, metadata_without_policy.json().get("code")
    fallback = metadata_without_policy.json()["constraints"]
    assert fallback["page_size"] == resources.candidate_page_size
    assert fallback["max_page_size"] == resources.candidate_max_page_size
    assert fallback["duplicate_limit"] == resources.candidate_duplicate_limit
    assert fallback["search_characters"] == resources.candidate_search_characters
    no_policy_page = w.client.get(PREFIX, headers=a.headers())
    assert (
        no_policy_page.status_code == 503
        and no_policy_page.json()["code"] == "CANDIDATE_CONFIGURATION_INVALID"
    )
