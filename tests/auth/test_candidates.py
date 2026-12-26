"""Real restricted PostgreSQL and staff HTTP candidate acceptance on owned fixtures."""

from __future__ import annotations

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
