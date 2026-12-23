"""Mandatory password change after admin reset and self-service password change (0064)
on a real PostgreSQL database and loopback API client."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_api.authentication import Passwords
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient

USERS = "/staff/v1/users"
CHANGE_ROUTE = "/auth/v1/password"
FAKE_HASH = "$argon2id$v=19$m=65536,t=3,p=4$c3ludGhldGlj$c3ludGhldGlj"

NEW_FUNCTIONS = (
    "auth_bind_restricted_v1(uuid,text)",
    "staff_password_change_begin_v1(uuid,cv.digest)",
    "staff_password_change_v1(uuid,cv.digest,text,text)",
)
REPLACED_FUNCTIONS = (
    "current_authority()",
    "auth_bind(uuid,text)",
    "auth_current()",
    "auth_login_finish_v2(uuid,uuid,text,cv.digest,boolean)",
    "auth_revoke(uuid)",
    "candidate_installed_limits()",
    "staff_password_reset_v1(uuid,uuid,cv.digest,integer,text)",
)


@dataclass(repr=False)
class Who:
    token: str = field(repr=False)
    user: str
    session: str
    identity: dict[str, Any]
    login_result: dict[str, Any] = field(repr=False)

    def headers(self, key: str | None = None) -> dict[str, str]:
        return {"Authorization": "Bearer " + self.token, "Idempotency-Key": key or str(uuid4())}


def checked(response: Any, status: int = 200) -> Any:
    assert response.status_code == status, (response.status_code, response.text)
    return response.json()


def refusal(response: Any, status: int, code: str) -> dict[str, Any]:
    body: dict[str, Any] = checked(response, status)
    assert body["code"] == code, body
    return body


def new_password(tag: str = "pw") -> str:
    return f"SYNTHETIC {tag} password " + uuid4().hex


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def sign_in(w: AuthWorkspace, login: str = "synthetic-admin", password: str | None = None) -> Who:
    body = checked(
        w.client.post(
            "/auth/v1/login",
            json={
                "instance_id": w.instance_id,
                "login_name": login,
                "password": password or w.password,
            },
        )
    )
    identity = body["identity"]
    return Who(body["token"], identity["user_id"], identity["session_id"], identity, body)


def start(w: AuthWorkspace) -> Who:
    w.bootstrap()
    return sign_in(w)


def create_staff(
    w: AuthWorkspace, admin: Who, login: str, role: str = "recruiter"
) -> dict[str, Any]:
    record: dict[str, Any] = checked(
        w.client.post(
            USERS,
            headers=admin.headers(),
            json={"login_name": login, "password": w.password, "role": role},
        )
    )
    return record


def create_company(w: AuthWorkspace, admin: Who, name: str = "SYNTHETIC agency client") -> str:
    created = checked(
        w.client.post(
            "/staff/v1/companies",
            headers=admin.headers(),
            json={"name": name},
        ),
        201,
    )
    return str(created["company"]["id"])


def create_position(
    w: AuthWorkspace, admin: Who, company_id: str, title: str = "SYNTHETIC position"
) -> str:
    created = checked(
        w.client.post(
            f"/staff/v1/companies/{company_id}/positions",
            headers=admin.headers(),
            json={"title": title},
        ),
        201,
    )
    return str(created["position"]["id"])


def reset_password(
    w: AuthWorkspace, admin: Who, user: str, password: str, revision: int
) -> dict[str, Any]:
    result: dict[str, Any] = checked(
        w.client.post(
            f"{USERS}/{user}/password",
            headers=admin.headers(),
            json={"password": password, "expected_revision": revision},
        )
    )
    return result


def change_password(
    w: AuthWorkspace,
    who: Who,
    current_password: str,
    next_password: str,
    key: str | None = None,
) -> Any:
    return w.client.post(
        CHANGE_ROUTE,
        headers=who.headers(key),
        json={"current_password": current_password, "new_password": next_password},
    )


def end_reasons(w: AuthWorkspace, *sessions: Who) -> list[str | None]:
    with w.connect() as db:
        rows = db.execute(
            "SELECT id, end_reason FROM cv.staff_session WHERE id = ANY(%s)",
            ([UUID(s.session) for s in sessions],),
        ).fetchall()
    by_id = {str(row[0]): row[1] for row in rows}
    return [by_id[s.session] for s in sessions]


def audit_rows(w: AuthWorkspace, action: str) -> list[tuple[str, str]]:
    with w.connect() as db:
        rows = db.execute(
            "SELECT actor_id, record_id FROM cv.auth_audit WHERE action=%s ORDER BY created_at",
            (action,),
        ).fetchall()
    return [(str(a), str(b)) for a, b in rows]


def stored_user_state(w: AuthWorkspace, user_id: str) -> tuple[str, bool]:
    with w.connect() as db:
        row = db.execute(
            "SELECT credential_hash, password_change_required FROM cv.staff_user WHERE id=%s",
            (user_id,),
        ).fetchone()
    assert row is not None
    return str(row[0]), bool(row[1])


def state_snapshot(w: AuthWorkspace) -> tuple[Any, ...]:
    with w.connect() as db:
        return (
            db.execute(
                "SELECT id, credential_hash, password_change_required, active "
                "FROM cv.staff_user ORDER BY id"
            ).fetchall(),
            db.execute(
                "SELECT id, revoked_at, end_reason FROM cv.staff_session ORDER BY id"
            ).fetchall(),
            db.execute("SELECT count(*) FROM cv.auth_command").fetchone(),
            db.execute("SELECT count(*) FROM cv.auth_audit").fetchone(),
            db.execute(
                "SELECT login_digest, window_started, attempts "
                "FROM cv.auth_attempt ORDER BY login_digest"
            ).fetchall(),
            db.execute(
                "SELECT window_started, attempts FROM cv.auth_installation WHERE singleton"
            ).fetchall(),
        )


def test_case1_admin_reset_blocks_staff_routes_but_allows_session_and_logout(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    company_id = create_company(w, admin)
    position_id = create_position(w, admin, company_id)
    recruiter_rec = create_staff(w, admin, "synthetic-reset-rec", role="recruiter")
    admin2_rec = create_staff(w, admin, "synthetic-reset-adm", role="admin")

    temp_rec = new_password("temp-rec")
    temp_adm = new_password("temp-adm")
    reset_password(w, admin, recruiter_rec["user_id"], temp_rec, recruiter_rec["revision"])
    reset_password(w, admin, admin2_rec["user_id"], temp_adm, admin2_rec["revision"])

    assert stored_user_state(w, recruiter_rec["user_id"])[1] is True
    assert stored_user_state(w, admin2_rec["user_id"])[1] is True

    rec = sign_in(w, "synthetic-reset-rec", temp_rec)
    assert rec.login_result["password_change_required"] is True
    assert rec.identity["password_change_required"] is True

    adm2 = sign_in(w, "synthetic-reset-adm", temp_adm)
    assert adm2.login_result["password_change_required"] is True
    assert adm2.identity["password_change_required"] is True

    blocked_routes = (
        f"/staff/v1/companies/{company_id}/positions",
        "/staff/v1/reports/summary",
        f"/staff/v1/screening-runs?position_id={position_id}",
        "/staff/v1/access",
        "/staff/v1/users",
        "/staff/v1/support/unread",
    )
    for who in (rec, adm2):
        for route in blocked_routes:
            refusal(w.client.get(route, headers=who.headers()), 403, "PASSWORD_CHANGE_REQUIRED")

    # /auth/v1/session and /auth/v1/logout still work while password_change_required is true.
    session_body = checked(w.client.get("/auth/v1/session", headers=rec.headers()))
    assert session_body["password_change_required"] is True
    assert session_body["user_id"] == rec.user

    checked(w.client.post("/auth/v1/logout", headers=rec.headers()))
    assert end_reasons(w, rec) == ["logout"]
    refusal(w.client.get("/auth/v1/session", headers=rec.headers()), 401, "AUTH_DENIED")


def test_case2_correct_change_unlocks_routes_ends_other_sessions_and_rotates_login(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    company_id = create_company(w, admin)
    position_id = create_position(w, admin, company_id)
    record = create_staff(w, admin, "synthetic-unlock", role="admin")
    temp_pw = new_password("temp")
    reset_password(w, admin, record["user_id"], temp_pw, record["revision"])

    current = sign_in(w, "synthetic-unlock", temp_pw)
    other = sign_in(w, "synthetic-unlock", temp_pw)
    assert current.identity["password_change_required"] is True

    chosen_pw = new_password("chosen")
    updated = checked(change_password(w, current, temp_pw, chosen_pw))
    assert updated["user_id"] == record["user_id"]
    assert updated["session_id"] == current.session
    assert updated["password_change_required"] is False
    assert stored_user_state(w, record["user_id"])[1] is False

    # All staff routes unlock immediately on the current session.
    for route in (
        "/auth/v1/session",
        "/staff/capabilities",
        "/staff/v1/access",
        f"/staff/v1/companies/{company_id}/positions",
        "/staff/v1/reports/summary",
        f"/staff/v1/screening-runs?position_id={position_id}",
        "/staff/v1/users",
    ):
        checked(w.client.get(route, headers=current.headers()))

    # Current session stays alive; other live sessions end with end_reason='password_change'.
    assert end_reasons(w, current, other) == [None, "password_change"]
    refusal(w.client.get("/auth/v1/session", headers=other.headers()), 401, "AUTH_DENIED")

    # Old password is rejected; new password logs in with password_change_required=False.
    refusal(
        w.client.post(
            "/auth/v1/login",
            json={
                "instance_id": w.instance_id,
                "login_name": "synthetic-unlock",
                "password": temp_pw,
            },
        ),
        401,
        "AUTH_DENIED",
    )
    fresh = sign_in(w, "synthetic-unlock", chosen_pw)
    assert fresh.login_result["password_change_required"] is False
    assert fresh.identity["password_change_required"] is False


def test_case3_wrong_current_password_keeps_session_counts_attempts_and_throttles(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    create_staff(w, admin, "synthetic-throttle")
    who = sign_in(w, "synthetic-throttle")
    login_digest = digest("synthetic-throttle")
    next_pw = new_password("next")

    with w.connect() as db:
        initial = db.execute(
            "SELECT attempts FROM cv.auth_attempt WHERE login_digest=%s", (login_digest,)
        ).fetchone()
    assert initial is None  # A successful sign_in clears the per-account attempt row.

    for expected_attempts in range(1, 6):
        refusal(
            change_password(w, who, new_password(f"wrong-{expected_attempts}"), next_pw),
            403,
            "CURRENT_PASSWORD_INVALID",
        )
        # Session stays alive across wrong current password attempts.
        checked(w.client.get("/auth/v1/session", headers=who.headers()))
        checked(w.client.get("/staff/v1/access", headers=who.headers()))
        with w.connect() as db:
            row = db.execute(
                "SELECT attempts FROM cv.auth_attempt WHERE login_digest=%s", (login_digest,)
            ).fetchone()
        assert row == (expected_attempts,)

    # At account_attempt_limit (5), even the correct current password is throttled.
    refusal(change_password(w, who, w.password, next_pw), 403, "PASSWORD_CHANGE_THROTTLED")
    checked(w.client.get("/auth/v1/session", headers=who.headers()))
    checked(w.client.get("/staff/v1/access", headers=who.headers()))


def test_case4_policy_violation_and_unchanged_password_leave_db_untouched(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    create_staff(w, admin, "synthetic-policy-chg")
    who = sign_in(w, "synthetic-policy-chg")
    before = state_snapshot(w)

    for bad_password in ("short", "x" * 129, "SYNTHETIC bad password\x07 bell"):
        refusal(change_password(w, who, w.password, bad_password), 422, "PASSWORD_POLICY")

    refusal(change_password(w, who, w.password, w.password), 422, "PASSWORD_UNCHANGED")

    assert state_snapshot(w) == before
    checked(w.client.get("/staff/v1/access", headers=who.headers()))


def test_case5_idempotency_replay_and_conflict(workspace: AuthWorkspace) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-idem")
    who = sign_in(w, "synthetic-idem")
    sibling = sign_in(w, "synthetic-idem")
    key = str(uuid4())
    next_pw = new_password("idem-1")

    first = checked(change_password(w, who, w.password, next_pw, key=key))
    assert end_reasons(w, who, sibling) == [None, "password_change"]
    hash_after_first = stored_user_state(w, record["user_id"])[0]
    later_session = sign_in(w, "synthetic-idem", next_pw)

    # Replay with the same Idempotency-Key and same payload returns the same result,
    # does not re-hash or close sessions opened after the first call, and writes 1 audit row.
    replayed = checked(change_password(w, who, w.password, next_pw, key=key))
    assert replayed == first
    assert stored_user_state(w, record["user_id"])[0] == hash_after_first
    assert end_reasons(w, later_session) == [None]
    checked(w.client.get("/staff/v1/access", headers=later_session.headers()))
    assert audit_rows(w, "staff-password-change") == [(record["user_id"], record["user_id"])]

    # Same Idempotency-Key with a different payload returns 409 IDEMPOTENCY_CONFLICT.
    refusal(
        change_password(w, who, w.password, new_password("idem-2"), key=key),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    assert end_reasons(w, later_session) == [None]
    assert audit_rows(w, "staff-password-change") == [(record["user_id"], record["user_id"])]


def test_case6_no_passwords_or_argon2_in_response_audit_or_commands(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-redact")
    old_pw = new_password("old-secret-marker")
    reset_password(w, admin, record["user_id"], old_pw, record["revision"])
    who = sign_in(w, "synthetic-redact", old_pw)
    next_pw = new_password("new-secret-marker")

    response = change_password(w, who, old_pw, next_pw)
    checked(response)
    for forbidden in (old_pw, next_pw, "argon2"):
        assert forbidden not in response.text

    with w.connect() as db:
        rows = db.execute(
            "SELECT to_jsonb(a)::text FROM cv.auth_audit a "
            "UNION ALL SELECT to_jsonb(c)::text FROM cv.auth_command c"
        ).fetchall()
    assert rows
    for (text,) in rows:
        for forbidden in (old_pw, next_pw, "argon2"):
            assert forbidden not in text


def test_case7_extra_user_id_rejected_sql_changes_self_only_and_acls_verified(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    user_a = create_staff(w, admin, "synthetic-user-a")
    user_b = create_staff(w, admin, "synthetic-user-b")
    who_b = sign_in(w, "synthetic-user-b")

    # Extra user_id field is rejected by the closed request model (422).
    bad = w.client.post(
        CHANGE_ROUTE,
        headers=who_b.headers(),
        json={
            "current_password": w.password,
            "new_password": new_password("extra"),
            "user_id": user_a["user_id"],
        },
    )
    assert bad.status_code == 422

    # Direct SQL call under user B only changes B, never A.
    a_before = stored_user_state(w, user_a["user_id"])
    b_before = stored_user_state(w, user_b["user_id"])
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, who_b.token))
        row = db.execute(
            "SELECT cv.staff_password_change_v1(%s, %s, %s, %s)",
            (uuid4(), digest("direct-b"), b_before[0], FAKE_HASH),
        ).fetchone()
        assert row is not None and row[0]["user_id"] == user_b["user_id"]
        db.commit()
    assert stored_user_state(w, user_a["user_id"]) == a_before
    assert stored_user_state(w, user_b["user_id"]) == (FAKE_HASH, False)
    assert stored_user_state(w, user_b["user_id"]) != b_before

    # Verify ACLs and security properties of new and replaced functions.
    with w.connect() as db:
        procs = db.execute(
            "SELECT p.oid::regprocedure::text, pg_get_userbyid(p.proowner), p.prosecdef, "
            "p.proconfig, "
            "has_function_privilege('cv_runtime', p.oid, 'EXECUTE'), "
            "has_function_privilege('public', p.oid, 'EXECUTE'), "
            "has_function_privilege('cv_public', p.oid, 'EXECUTE'), "
            "has_function_privilege('cv_probe', p.oid, 'EXECUTE') "
            "FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace "
            "AND p.oid::regprocedure::text = ANY(%s) ORDER BY 1",
            (["cv." + sig for sig in (*NEW_FUNCTIONS, *REPLACED_FUNCTIONS)],),
        ).fetchall()
        create_priv = db.execute(
            "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
        ).fetchone()
    assert create_priv == (False,)
    assert len(procs) == len(NEW_FUNCTIONS) + len(REPLACED_FUNCTIONS)
    for name, owner, secdef, settings, runtime, public, web, probe in procs:
        assert owner == "cv_guard" and secdef is True, name
        assert settings and "search_path=pg_catalog, cv" in settings, name
        assert (runtime, public, web, probe) == (True, False, False, False), name


def test_case8_direct_sql_bypass_blocked_when_password_change_required(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    create_company(w, admin, "SYNTHETIC hidden company")
    record = create_staff(w, admin, "synthetic-bypass", role="admin")
    temp_pw = new_password("bypass-temp")
    reset_password(w, admin, record["user_id"], temp_pw, record["revision"])

    s1 = sign_in(w, "synthetic-bypass", temp_pw)
    s2 = sign_in(w, "synthetic-bypass", temp_pw)

    # cv.auth_bind refuses with SQLSTATE P1984 (PASSWORD_CHANGE_REQUIRED).
    with pytest.raises(psycopg.Error) as refused_bind:
        with w.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s, %s)", (w.instance_id, s1.token))
    assert refused_bind.value.sqlstate == "P1984"

    # Binding via cv.auth_bind_restricted_v1 still blocks business functions, revoke, and RLS reads.
    for stmt in (
        "SELECT cv.staff_access()",
        "SELECT cv.staff_require_v2('company.read')",
        "SELECT cv.candidate_installed_limits()",
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with w.connect("cv_runtime") as db:
                db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, s1.token))
                db.execute(stmt)

    with pytest.raises(psycopg.Error) as refused_revoke:
        with w.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, s1.token))
            db.execute("SELECT cv.auth_revoke(%s)", (s2.session,))
    assert refused_revoke.value.sqlstate == "P1984"

    # RLS prevents reading cv.company under restricted bind, while auth_current succeeds.
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, s1.token))
        assert db.execute("SELECT * FROM cv.company").fetchall() == []
        current = db.execute("SELECT cv.auth_current()").fetchone()
        assert current is not None and current[0]["password_change_required"] is True

    # s2 was not revoked by the blocked auth_revoke call; logout still works under restricted bind.
    assert end_reasons(w, s2) == [None]
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, s2.token))
        db.execute("SELECT cv.auth_logout()")
        db.commit()
    assert end_reasons(w, s2) == ["logout"]

    # staff_password_change_v1 succeeds under restricted bind and lifts the block.
    s1_hash = stored_user_state(w, record["user_id"])[0]
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, s1.token))
        changed = db.execute(
            "SELECT cv.staff_password_change_v1(%s, %s, %s, %s)",
            (uuid4(), digest("bypass-change"), s1_hash, FAKE_HASH),
        ).fetchone()
        assert changed is not None and changed[0]["password_change_required"] is False
        db.commit()

    # Now normal auth_bind and RLS reads succeed.
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s, %s)", (w.instance_id, s1.token))
        assert len(db.execute("SELECT id FROM cv.company").fetchall()) == 1


def _login_raw(w: AuthWorkspace, login: str, password: str) -> Any:
    return w.client.post(
        "/auth/v1/login",
        json={"instance_id": w.instance_id, "login_name": login, "password": password},
    )


def _membership_revision(w: AuthWorkspace, user_id: str) -> int:
    with w.connect() as db:
        row = db.execute(
            "SELECT revision FROM cv.membership WHERE user_id=%s", (user_id,)
        ).fetchone()
    assert row is not None
    return int(row[0])


def _attempt_count(w: AuthWorkspace, login: str) -> int:
    with w.connect() as db:
        row = db.execute(
            "SELECT attempts FROM cv.auth_attempt WHERE login_digest=%s", (digest(login),)
        ).fetchone()
    return 0 if row is None else int(row[0])


def test_super_hard_all_staff_route_families_blocked(
    workspace: AuthWorkspace, tmp_path: Path
) -> None:
    w = workspace
    admin = start(w)
    company_id = create_company(w, admin)
    position_id = create_position(w, admin, company_id)
    # Use a second administrator so every admin-only and business route would otherwise return 200.
    adm2_rec = create_staff(w, admin, "synthetic-matrix-adm", role="admin")
    temp_pw = new_password("matrix-temp")
    reset_password(w, admin, adm2_rec["user_id"], temp_pw, adm2_rec["revision"])

    s1 = sign_in(w, "synthetic-matrix-adm", temp_pw)
    s2 = sign_in(w, "synthetic-matrix-adm", temp_pw)
    assert s1.identity["password_change_required"] is True

    get_routes = (
        "/staff/capabilities",
        "/staff/v1/companies",
        f"/staff/v1/companies/{company_id}/positions",
        "/staff/v1/candidates",
        "/staff/v1/applications",
        "/staff/v1/reports/summary",
        f"/staff/v1/screening-runs?position_id={position_id}",
        "/staff/v1/support/threads",
        "/staff/v1/support/unread",
        "/staff/v1/announcements",
        "/staff/v1/policies",
        "/staff/v1/users",
        f"/staff/v1/users/{s1.user}/sessions",
        "/staff/v1/access",
    )
    for route in get_routes:
        refusal(w.client.get(route, headers=s1.headers()), 403, "PASSWORD_CHANGE_REQUIRED")

    # POST /auth/v1/revoke on a second valid session must also return 403 PASSWORD_CHANGE_REQUIRED.
    refusal(
        w.client.post("/auth/v1/revoke", headers=s1.headers(), json={"session_id": s2.session}),
        403,
        "PASSWORD_CHANGE_REQUIRED",
    )
    assert end_reasons(w, s2) == [None]

    # Configure document storage on a TestClient sharing the same DB and verify PDF routes return
    # 403 PASSWORD_CHANGE_REQUIRED (never STORAGE_DENIED, 401, or 500).
    doc_root = tmp_path / "documents"
    doc_root.mkdir()
    raw = w.settings.model_dump(mode="json")
    if w.settings.realm == "local":
        release_file = tmp_path / "phase13-release.json"
        release_file.write_text(
            json.dumps(
                {
                    "manifest_version": "phase13-synthetic",
                    "release_kind": "portable",
                    "owner": "native-release",
                }
            ),
            encoding="utf-8",
        )
        raw["profile"] = "standalone"
        raw["release_manifest"] = str(release_file)
    raw["dependencies"]["document_root"] = str(doc_root)
    raw["dependencies"]["document_storage"] = {
        "staging_capacity_bytes": w.settings.resources.max_pdf_bytes,
        "free_reserve_bytes": 0,
        "intent_ttl_seconds": 60,
        "cleanup_batch_size": 5,
        "scanner_required": False,
    }
    doc_settings = Settings.model_validate(raw)
    candidate_id = str(uuid4())
    with TestClient(create_app(doc_settings), base_url=str(w.client.base_url)) as doc_client:
        for pdf_route in (
            f"/staff/v1/candidates/{candidate_id}/pdfs?revision=1",
            f"/staff/v1/candidates/{candidate_id}/pdfs/limits?revision=1",
        ):
            refusal(
                doc_client.get(pdf_route, headers=s1.headers()), 403, "PASSWORD_CHANGE_REQUIRED"
            )


def test_super_hard_admin_reset_during_change_password_verify_wins(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-race-reset")
    temp_pw_1 = new_password("temp-1")
    temp_pw_2 = new_password("temp-2")
    new_pw = new_password("user-new")

    reset1 = reset_password(w, admin, record["user_id"], temp_pw_1, record["revision"])
    who = sign_in(w, "synthetic-race-reset", temp_pw_1)

    orig_verify = Passwords.verify
    triggered = False

    def racing_verify(self: Passwords, encoded: str | None, value: str) -> bool:
        nonlocal triggered
        ok = orig_verify(self, encoded, value)
        if not triggered and value == temp_pw_1:
            triggered = True
            # Runs between Tx 1 and Tx 2 of change_password while no DB lock is held.
            reset_password(w, admin, record["user_id"], temp_pw_2, reset1["revision"])
        return ok

    monkeypatch.setattr(Passwords, "verify", racing_verify)

    refusal(change_password(w, who, temp_pw_1, new_pw), 401, "AUTH_DENIED")
    assert triggered is True
    assert end_reasons(w, who) == ["password_reset"]
    assert stored_user_state(w, record["user_id"])[1] is True

    refusal(_login_raw(w, "synthetic-race-reset", new_pw), 401, "AUTH_DENIED")
    refusal(_login_raw(w, "synthetic-race-reset", temp_pw_1), 401, "AUTH_DENIED")
    relogged = sign_in(w, "synthetic-race-reset", temp_pw_2)
    assert relogged.login_result["password_change_required"] is True
    assert relogged.identity["password_change_required"] is True


def test_super_hard_two_sessions_racing_change_password(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-two-race")
    temp_pw = new_password("race-temp")
    pw_1 = new_password("race-pw-1")
    pw_2 = new_password("race-pw-2")
    reset_password(w, admin, record["user_id"], temp_pw, record["revision"])

    s1 = sign_in(w, "synthetic-two-race", temp_pw)
    s2 = sign_in(w, "synthetic-two-race", temp_pw)

    barrier = threading.Barrier(2, timeout=30)
    orig_verify = Passwords.verify
    armed = True

    def synced_verify(self: Passwords, encoded: str | None, value: str) -> bool:
        if armed and value == temp_pw:
            # Rendezvous outside Argon2 slots so both requests pass Tx 1 before racing into Tx 2.
            barrier.wait()
        return orig_verify(self, encoded, value)

    monkeypatch.setattr(Passwords, "verify", synced_verify)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(change_password, w, s1, temp_pw, pw_1)
            f2 = pool.submit(change_password, w, s2, temp_pw, pw_2)
            r1 = f1.result(timeout=30)
            r2 = f2.result(timeout=30)
    finally:
        armed = False

    outcomes = [(s1, pw_1, r1), (s2, pw_2, r2)]
    winners = [item for item in outcomes if item[2].status_code == 200]
    losers = [item for item in outcomes if item[2].status_code != 200]
    assert len(winners) == 1 and len(losers) == 1, [
        (r1.status_code, r1.text),
        (r2.status_code, r2.text),
    ]

    winner, winner_pw, win_resp = winners[0]
    loser, loser_pw, lose_resp = losers[0]
    assert checked(win_resp)["password_change_required"] is False
    refusal(lose_resp, 401, "AUTH_DENIED")

    assert end_reasons(w, winner, loser) == [None, "password_change"]
    assert stored_user_state(w, record["user_id"])[1] is False
    checked(w.client.get("/staff/v1/access", headers=winner.headers()))
    refusal(w.client.get("/auth/v1/session", headers=loser.headers()), 401, "AUTH_DENIED")

    refusal(_login_raw(w, "synthetic-two-race", loser_pw), 401, "AUTH_DENIED")
    refusal(_login_raw(w, "synthetic-two-race", temp_pw), 401, "AUTH_DENIED")
    fresh = sign_in(w, "synthetic-two-race", winner_pw)
    assert fresh.login_result["password_change_required"] is False


def test_super_hard_same_session_two_keys_racing_change_password(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-same-sess-race")
    temp_pw = new_password("same-race-temp")
    pw_1 = new_password("same-race-pw-1")
    pw_2 = new_password("same-race-pw-2")
    reset_password(w, admin, record["user_id"], temp_pw, record["revision"])

    session = sign_in(w, "synthetic-same-sess-race", temp_pw)
    rev_before = _membership_revision(w, record["user_id"])
    key_1 = str(uuid4())
    key_2 = str(uuid4())
    assert key_1 != key_2

    barrier = threading.Barrier(2, timeout=30)
    orig_verify = Passwords.verify
    armed = True

    def synced_verify(self: Passwords, encoded: str | None, value: str) -> bool:
        if armed and value == temp_pw:
            # Rendezvous outside Argon2 slots so both requests pass Tx 1 before racing into Tx 2.
            barrier.wait()
        return orig_verify(self, encoded, value)

    monkeypatch.setattr(Passwords, "verify", synced_verify)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(change_password, w, session, temp_pw, pw_1, key_1)
            f2 = pool.submit(change_password, w, session, temp_pw, pw_2, key_2)
            r1 = f1.result(timeout=30)
            r2 = f2.result(timeout=30)
    finally:
        armed = False

    outcomes = [(key_1, pw_1, r1), (key_2, pw_2, r2)]
    winners = [item for item in outcomes if item[2].status_code == 200]
    losers = [item for item in outcomes if item[2].status_code != 200]
    assert len(winners) == 1 and len(losers) == 1, [
        (r1.status_code, r1.text),
        (r2.status_code, r2.text),
    ]

    winner_key, winner_pw, win_resp = winners[0]
    loser_key, loser_pw, lose_resp = losers[0]
    assert checked(win_resp)["password_change_required"] is False
    refusal(lose_resp, 403, "CURRENT_PASSWORD_INVALID")

    assert end_reasons(w, session) == [None]
    assert stored_user_state(w, record["user_id"])[1] is False
    assert _membership_revision(w, record["user_id"]) == rev_before + 1
    checked(w.client.get("/staff/v1/access", headers=session.headers()))
    assert audit_rows(w, "staff-password-change") == [(record["user_id"], record["user_id"])]
    with w.connect() as db:
        command_keys = [
            str(row[0])
            for row in db.execute(
                "SELECT operation_key FROM cv.auth_command "
                "WHERE actor_id=%s AND operation='staff-password-change'",
                (record["user_id"],),
            ).fetchall()
        ]
    assert command_keys == [winner_key]
    assert loser_key not in command_keys

    refusal(_login_raw(w, "synthetic-same-sess-race", loser_pw), 401, "AUTH_DENIED")
    refusal(_login_raw(w, "synthetic-same-sess-race", temp_pw), 401, "AUTH_DENIED")
    fresh = sign_in(w, "synthetic-same-sess-race", winner_pw)
    assert fresh.login_result["password_change_required"] is False


def test_super_hard_same_session_same_key_concurrent_replay(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-same-key-race")
    temp_pw = new_password("same-key-temp")
    next_pw = new_password("same-key-next")
    reset_password(w, admin, record["user_id"], temp_pw, record["revision"])

    session = sign_in(w, "synthetic-same-key-race", temp_pw)
    rev_before = _membership_revision(w, record["user_id"])
    shared_key = str(uuid4())

    barrier = threading.Barrier(2, timeout=30)
    orig_verify = Passwords.verify
    armed = True

    def synced_verify(self: Passwords, encoded: str | None, value: str) -> bool:
        if armed and value == temp_pw:
            # Both requests pass Tx 1 before either commits Tx 2, then race on the same key.
            barrier.wait()
        return orig_verify(self, encoded, value)

    monkeypatch.setattr(Passwords, "verify", synced_verify)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(change_password, w, session, temp_pw, next_pw, shared_key)
            f2 = pool.submit(change_password, w, session, temp_pw, next_pw, shared_key)
            r1 = f1.result(timeout=30)
            r2 = f2.result(timeout=30)
    finally:
        armed = False

    body_1 = checked(r1)
    body_2 = checked(r2)
    assert body_1 == body_2
    assert body_1["password_change_required"] is False
    assert _membership_revision(w, record["user_id"]) == rev_before + 1
    assert audit_rows(w, "staff-password-change") == [(record["user_id"], record["user_id"])]
    with w.connect() as db:
        command_keys = [
            str(row[0])
            for row in db.execute(
                "SELECT operation_key FROM cv.auth_command "
                "WHERE actor_id=%s AND operation='staff-password-change'",
                (record["user_id"],),
            ).fetchall()
        ]
    assert command_keys == [shared_key]
    checked(w.client.get("/staff/v1/access", headers=session.headers()))
    fresh = sign_in(w, "synthetic-same-key-race", next_pw)
    assert fresh.login_result["password_change_required"] is False


def test_super_hard_sql_password_change_observed_hash_and_replay_order(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-sql-obs")
    user_id = record["user_id"]
    who = sign_in(w, "synthetic-sql-obs")
    initial_hash = stored_user_state(w, user_id)[0]
    assert initial_hash != FAKE_HASH

    # 1) observed_hash = NULL raises STAFF_INPUT_INVALID (SQLSTATE P1981).
    with pytest.raises(psycopg.Error) as null_obs:
        with w.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, who.token))
            db.execute(
                "SELECT cv.staff_password_change_v1(%s, %s, %s, %s)",
                (uuid4(), digest("null-obs"), None, FAKE_HASH),
            )
    assert null_obs.value.sqlstate == "P1981"

    # 2) Stale observed_hash with a fresh key returns NULL and leaves all DB state untouched.
    before_stale = state_snapshot(w)
    rev_before = _membership_revision(w, user_id)
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, who.token))
        stale_row = db.execute(
            "SELECT cv.staff_password_change_v1(%s, %s, %s, %s)",
            (uuid4(), digest("stale-obs"), FAKE_HASH, FAKE_HASH),
        ).fetchone()
        assert stale_row == (None,)
        db.commit()
    assert state_snapshot(w) == before_stale
    assert _membership_revision(w, user_id) == rev_before

    # 3) Idempotent replay of an already-committed key returns prior.result even when called
    # with a stale observed_hash (proves cv.auth_command replay runs before observed_hash check).
    committed_key = uuid4()
    committed_digest = digest("replay-before-obs")
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, who.token))
        first_row = db.execute(
            "SELECT cv.staff_password_change_v1(%s, %s, %s, %s)",
            (committed_key, committed_digest, initial_hash, FAKE_HASH),
        ).fetchone()
        assert first_row is not None and isinstance(first_row[0], dict)
        first_result = first_row[0]
        db.commit()
    assert stored_user_state(w, user_id)[0] == FAKE_HASH
    after_commit = state_snapshot(w)
    rev_after = _membership_revision(w, user_id)

    for stale_hash in (initial_hash, "$argon2id$v=19$m=65536,t=3,p=4$c3RhbGU=$c3RhbGU="):
        with w.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, who.token))
            replay_row = db.execute(
                "SELECT cv.staff_password_change_v1(%s, %s, %s, %s)",
                (committed_key, committed_digest, stale_hash, FAKE_HASH),
            ).fetchone()
            assert replay_row is not None and replay_row[0] == first_result
            db.commit()
    assert state_snapshot(w) == after_commit
    assert _membership_revision(w, user_id) == rev_after


def test_super_hard_state_snapshot_detects_attempt_counter_increments(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    create_staff(w, admin, "synthetic-snap-check")
    who = sign_in(w, "synthetic-snap-check")
    login_digest = digest("synthetic-snap-check")
    assert _attempt_count(w, "synthetic-snap-check") == 0

    # Seed one failed login so cv.auth_attempt holds a row to increment in place.
    refusal(_login_raw(w, "synthetic-snap-check", new_password("seed-snap")), 401, "AUTH_DENIED")
    assert _attempt_count(w, "synthetic-snap-check") == 1

    with w.connect() as db:
        attempt_rows_before = db.execute("SELECT count(*) FROM cv.auth_attempt").fetchone()
        inst_rows_before = db.execute("SELECT count(*) FROM cv.auth_installation").fetchone()

    # (a) Increment cv.auth_attempt.attempts in place while keeping row count identical.
    snap_0 = state_snapshot(w)
    with w.connect() as db:
        db.execute(
            "UPDATE cv.auth_attempt SET attempts = attempts + 1 WHERE login_digest = %s",
            (login_digest,),
        )
        attempt_rows_after = db.execute("SELECT count(*) FROM cv.auth_attempt").fetchone()
    assert attempt_rows_after == attempt_rows_before
    snap_1 = state_snapshot(w)
    assert snap_1 != snap_0
    assert snap_1[4] != snap_0[4]

    # (b) Increment cv.auth_installation.attempts in place while keeping row count identical.
    with w.connect() as db:
        db.execute("UPDATE cv.auth_installation SET attempts = attempts + 1 WHERE singleton")
        inst_rows_after = db.execute("SELECT count(*) FROM cv.auth_installation").fetchone()
    assert inst_rows_after == inst_rows_before
    snap_2 = state_snapshot(w)
    assert snap_2 != snap_1
    assert snap_2[5] != snap_1[5]

    # (c) Real rejected change_password increments existing attempt counters without adding rows.
    refusal(
        change_password(w, who, new_password("wrong-snap"), new_password("next-snap")),
        403,
        "CURRENT_PASSWORD_INVALID",
    )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.auth_attempt").fetchone() == attempt_rows_before
    assert state_snapshot(w) != snap_2


def test_super_hard_change_password_waits_for_inflight_reader_without_deadlock(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    create_staff(w, admin, "synthetic-inflight")
    s1 = sign_in(w, "synthetic-inflight")
    s2 = sign_in(w, "synthetic-inflight")
    next_pw = new_password("after-inflight")

    running = w.connect("cv_runtime")
    try:
        running.execute("SELECT cv.auth_bind(%s, %s)", (w.instance_id, s2.token))
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(change_password, w, s1, w.password, next_pw)
            deadline = time.monotonic() + w.configuration.lock_timeout_ms / 1000
            waited = False
            while time.monotonic() < deadline and not waited:
                with w.connect() as observer:
                    row = observer.execute(
                        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
                        "AND usename='cv_runtime' AND wait_event_type='Lock'"
                    ).fetchone()
                waited = bool(row and row[0] > 0)
                if not waited:
                    time.sleep(0.01)
            assert waited and not future.done()
            running.execute("SELECT cv.auth_validate_transaction()")
            running.commit()
            response = future.result(timeout=w.settings.network.request_timeout_ms / 1000)
    finally:
        running.close()

    assert checked(response)["password_change_required"] is False
    assert end_reasons(w, s1, s2) == [None, "password_change"]
    checked(w.client.get("/staff/v1/access", headers=s1.headers()))
    refusal(w.client.get("/auth/v1/session", headers=s2.headers()), 401, "AUTH_DENIED")


def test_super_hard_voluntary_change_double_reset_and_disabled_account(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)

    # 1) Voluntary password change with 3 live sessions.
    rec1 = create_staff(w, admin, "synthetic-voluntary")
    s1 = sign_in(w, "synthetic-voluntary")
    s2 = sign_in(w, "synthetic-voluntary")
    s3 = sign_in(w, "synthetic-voluntary")
    assert stored_user_state(w, rec1["user_id"])[1] is False
    rev0 = _membership_revision(w, rec1["user_id"])
    assert _attempt_count(w, "synthetic-voluntary") == 0
    for i in range(2):
        refusal(
            _login_raw(w, "synthetic-voluntary", new_password(f"vol-bad-{i}")),
            401,
            "AUTH_DENIED",
        )
    assert _attempt_count(w, "synthetic-voluntary") == 2

    pw1 = new_password("vol-1")
    changed = checked(change_password(w, s1, w.password, pw1))
    assert changed["password_change_required"] is False
    assert end_reasons(w, s1, s2, s3) == [None, "password_change", "password_change"]
    assert _membership_revision(w, rec1["user_id"]) == rev0 + 1
    assert _attempt_count(w, "synthetic-voluntary") == 0
    checked(w.client.get("/staff/v1/access", headers=s1.headers()))
    for dead in (s2, s3):
        refusal(w.client.get("/auth/v1/session", headers=dead.headers()), 401, "AUTH_DENIED")

    # 2) Double reset cycle: reset 1 -> change 1 -> reset 2 -> change 2.
    reset_pw_1 = new_password("dbl-reset-1")
    r1_rec = reset_password(w, admin, rec1["user_id"], reset_pw_1, rev0 + 1)
    assert stored_user_state(w, rec1["user_id"])[1] is True
    r1_session = sign_in(w, "synthetic-voluntary", reset_pw_1)
    assert r1_session.identity["password_change_required"] is True
    refusal(
        w.client.get("/staff/v1/access", headers=r1_session.headers()),
        403,
        "PASSWORD_CHANGE_REQUIRED",
    )
    chosen_1 = new_password("dbl-chosen-1")
    assert (
        checked(change_password(w, r1_session, reset_pw_1, chosen_1))["password_change_required"]
        is False
    )
    checked(w.client.get("/staff/v1/access", headers=r1_session.headers()))

    rev_after_c1 = _membership_revision(w, rec1["user_id"])
    assert rev_after_c1 == r1_rec["revision"] + 1
    reset_pw_2 = new_password("dbl-reset-2")
    reset_password(w, admin, rec1["user_id"], reset_pw_2, rev_after_c1)
    assert stored_user_state(w, rec1["user_id"])[1] is True
    assert end_reasons(w, r1_session) == ["password_reset"]
    r2_session = sign_in(w, "synthetic-voluntary", reset_pw_2)
    assert r2_session.identity["password_change_required"] is True
    refusal(
        w.client.get("/staff/v1/access", headers=r2_session.headers()),
        403,
        "PASSWORD_CHANGE_REQUIRED",
    )
    chosen_2 = new_password("dbl-chosen-2")
    assert (
        checked(change_password(w, r2_session, reset_pw_2, chosen_2))["password_change_required"]
        is False
    )
    checked(w.client.get("/staff/v1/access", headers=r2_session.headers()))

    # 3) Disabled account reset -> re-enable -> login still requires password change.
    rec2 = create_staff(w, admin, "synthetic-disabled-rst")
    disabled = checked(
        w.client.post(
            f"{USERS}/{rec2['user_id']}",
            headers=admin.headers(),
            json={"expected_revision": rec2["revision"], "role": "recruiter", "active": False},
        )
    )
    disabled_temp = new_password("disabled-temp")
    reset_disabled = reset_password(w, admin, rec2["user_id"], disabled_temp, disabled["revision"])
    assert stored_user_state(w, rec2["user_id"])[1] is True
    refusal(_login_raw(w, "synthetic-disabled-rst", disabled_temp), 401, "AUTH_DENIED")

    checked(
        w.client.post(
            f"{USERS}/{rec2['user_id']}",
            headers=admin.headers(),
            json={
                "expected_revision": reset_disabled["revision"],
                "role": "recruiter",
                "active": True,
            },
        )
    )
    reenabled = sign_in(w, "synthetic-disabled-rst", disabled_temp)
    assert reenabled.login_result["password_change_required"] is True
    assert reenabled.identity["password_change_required"] is True
    for route in ("/staff/v1/access", "/staff/v1/companies"):
        refusal(w.client.get(route, headers=reenabled.headers()), 403, "PASSWORD_CHANGE_REQUIRED")
    final_pw = new_password("disabled-final")
    assert (
        checked(change_password(w, reenabled, disabled_temp, final_pw))["password_change_required"]
        is False
    )
    for route in ("/staff/v1/access", "/staff/v1/companies"):
        checked(w.client.get(route, headers=reenabled.headers()))


def test_super_hard_dead_session_never_leaks_password_change_required(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-dead-leak")
    temp_pw = new_password("dead-temp")
    reset_password(w, admin, record["user_id"], temp_pw, record["revision"])
    assert stored_user_state(w, record["user_id"])[1] is True

    # (a1) Admin-revoked session while password_change_required=true.
    s_revoked = sign_in(w, "synthetic-dead-leak", temp_pw)
    checked(w.client.post(f"{USERS}/{record['user_id']}/sessions/revoke", headers=admin.headers()))
    assert end_reasons(w, s_revoked) == ["revoked"]

    # (a2) Logged-out session and (b) expired session while password_change_required=true.
    s_logged_out = sign_in(w, "synthetic-dead-leak", temp_pw)
    s_expired = sign_in(w, "synthetic-dead-leak", temp_pw)
    checked(w.client.post("/auth/v1/logout", headers=s_logged_out.headers()))
    assert end_reasons(w, s_logged_out) == ["logout"]

    with w.connect() as db:
        db.execute(
            "UPDATE cv.staff_session "
            "SET created_at = clock_timestamp() - interval '2 minutes', "
            "expires_at = clock_timestamp() - interval '1 minute' "
            "WHERE id = %s",
            (s_expired.session,),
        )

    for dead in (s_logged_out, s_revoked, s_expired):
        refusal(w.client.get("/staff/capabilities", headers=dead.headers()), 401, "AUTH_DENIED")
        refusal(w.client.get("/staff/v1/access", headers=dead.headers()), 401, "AUTH_DENIED")
        refusal(w.client.get("/staff/v1/companies", headers=dead.headers()), 401, "AUTH_DENIED")
        refusal(w.client.get("/auth/v1/session", headers=dead.headers()), 401, "AUTH_DENIED")
        refusal(change_password(w, dead, temp_pw, new_password("dead-try")), 401, "AUTH_DENIED")


def test_super_hard_sql_bind_session_savepoint_and_role_denial(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    create_company(w, admin, "SYNTHETIC bind-session hidden")
    record = create_staff(w, admin, "synthetic-sql-hard", role="admin")
    temp_pw = new_password("sql-hard-temp")
    reset_password(w, admin, record["user_id"], temp_pw, record["revision"])

    s1 = sign_in(w, "synthetic-sql-hard", temp_pw)
    s2 = sign_in(w, "synthetic-sql-hard", temp_pw)

    # 1) Direct cv.bind_session(token) bypass still exposes zero authority and zero RLS rows.
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.bind_session(%s)", (s1.token,))
        assert db.execute("SELECT * FROM cv.current_authority()").fetchall() == []
        assert db.execute("SELECT * FROM cv.company").fetchall() == []

    for stmt in (
        "SELECT cv.staff_access()",
        "SELECT cv.staff_require_v2('company.read')",
        "SELECT cv.candidate_installed_limits()",
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with w.connect("cv_runtime") as db:
                db.execute("SELECT cv.bind_session(%s)", (s1.token,))
                db.execute(stmt)

    with pytest.raises(psycopg.Error) as refused_revoke:
        with w.connect("cv_runtime") as db:
            db.execute("SELECT cv.bind_session(%s)", (s1.token,))
            db.execute("SELECT cv.auth_revoke(%s)", (s2.session,))
    assert refused_revoke.value.sqlstate == "P1984"
    assert end_reasons(w, s2) == [None]

    # 2) SAVEPOINT around cv.auth_bind -> P1984 -> ROLLBACK TO SAVEPOINT leaves no context row.
    with w.connect("cv_runtime") as db:
        ids = db.execute("SELECT pg_backend_pid(), pg_current_xact_id()").fetchone()
        assert ids is not None
        pid, xid = ids
        db.execute("SAVEPOINT sp_bind")
        with pytest.raises(psycopg.Error) as refused_bind:
            db.execute("SELECT cv.auth_bind(%s, %s)", (w.instance_id, s1.token))
        assert refused_bind.value.sqlstate == "P1984"
        db.execute("ROLLBACK TO SAVEPOINT sp_bind")
        assert db.execute("SELECT * FROM cv.current_authority()").fetchall() == []
        db.execute("SAVEPOINT sp_check")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("SELECT cv.auth_current()")
        db.execute("ROLLBACK TO SAVEPOINT sp_check")
        db.commit()
    with w.connect() as admin_db:
        row = admin_db.execute(
            "SELECT count(*) FROM cv.transaction_context "
            "WHERE backend_pid = %s AND transaction_id = %s",
            (pid, xid),
        ).fetchone()
        assert row == (0,)

    # 3) cv_public and cv_probe cannot execute any of the 3 new SQL functions.
    calls: tuple[tuple[str, tuple[Any, ...]], ...] = (
        ("SELECT cv.auth_bind_restricted_v1(%s, %s)", (w.instance_id, s1.token)),
        ("SELECT cv.staff_password_change_begin_v1(%s, %s)", (uuid4(), digest("denied"))),
        (
            "SELECT cv.staff_password_change_v1(%s, %s, %s, %s)",
            (uuid4(), digest("denied"), FAKE_HASH, FAKE_HASH),
        ),
    )
    for role in ("cv_public", "cv_probe"):
        for statement, params in calls:
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                with w.connect(role) as db:
                    db.execute(statement, params)


def test_super_hard_shared_login_change_throttle_and_boundaries(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)

    # 1) Shared login + change_password throttle (2 failed logins + 3 failed changes = limit 5).
    create_staff(w, admin, "synthetic-shared-thr")
    who = sign_in(w, "synthetic-shared-thr")
    with w.connect() as db:
        db.execute(
            "DELETE FROM cv.auth_attempt WHERE login_digest = %s",
            (digest("synthetic-shared-thr"),),
        )
    assert _attempt_count(w, "synthetic-shared-thr") == 0

    for i in range(2):
        refusal(
            _login_raw(w, "synthetic-shared-thr", new_password(f"bad-login-{i}")),
            401,
            "AUTH_DENIED",
        )
    assert _attempt_count(w, "synthetic-shared-thr") == 2

    target_pw = new_password("thr-target")
    for i in range(3):
        refusal(
            change_password(w, who, new_password(f"bad-curr-{i}"), target_pw),
            403,
            "CURRENT_PASSWORD_INVALID",
        )
    assert _attempt_count(w, "synthetic-shared-thr") == 5

    # Next attempt is throttled for BOTH change_password and login, even with the correct password.
    refusal(change_password(w, who, w.password, target_pw), 403, "PASSWORD_CHANGE_THROTTLED")
    refusal(_login_raw(w, "synthetic-shared-thr", w.password), 401, "AUTH_DENIED")
    checked(w.client.get("/auth/v1/session", headers=who.headers()))
    checked(w.client.get("/staff/v1/access", headers=who.headers()))

    # 2) Exact length and control-character boundaries.
    create_staff(w, admin, "synthetic-bounds")
    bound_who = sign_in(w, "synthetic-bounds")
    current_pw = w.password

    # 14 chars -> rejected (422 PASSWORD_POLICY)
    refusal(change_password(w, bound_who, current_pw, "a" * 14), 422, "PASSWORD_POLICY")

    # 15 chars ASCII -> accepted (200)
    pw_15_ascii = "A" * 15
    assert len(pw_15_ascii) == 15
    checked(change_password(w, bound_who, current_pw, pw_15_ascii))
    current_pw = pw_15_ascii
    sign_in(w, "synthetic-bounds", current_pw)
    # Re-bind bound_who is still alive; sign_in added a sibling session, next change cleans it.

    # 15 emoji / Vietnamese characters (single codepoint each) -> accepted (200)
    pw_15_unicode = "ĐổiMậtKhẩu🔑🔐🎯🚀✨"
    assert len(pw_15_unicode) == 15
    checked(change_password(w, bound_who, current_pw, pw_15_unicode))
    current_pw = pw_15_unicode
    sign_in(w, "synthetic-bounds", current_pw)

    # 128 chars -> accepted (200)
    pw_128 = "B" * 128
    assert len(pw_128) == 128
    checked(change_password(w, bound_who, current_pw, pw_128))
    current_pw = pw_128
    sign_in(w, "synthetic-bounds", current_pw)

    # 129 chars -> rejected (422 PASSWORD_POLICY)
    refusal(change_password(w, bound_who, current_pw, "C" * 129), 422, "PASSWORD_POLICY")

    # NUL, DEL, CR, LF -> every one rejected (422 PASSWORD_POLICY)
    for bad_char in ("\x00", "\x7f", "\r", "\n"):
        bad_pw = f"SYNTHETIC-ctrl-{bad_char}-password"
        assert 15 <= len(bad_pw) <= 128
        refusal(change_password(w, bound_who, current_pw, bad_pw), 422, "PASSWORD_POLICY")


def test_super_hard_idempotency_mismatch_preserves_counters_and_replay_bypasses_throttle(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    create_staff(w, admin, "synthetic-idem-thr")
    who = sign_in(w, "synthetic-idem-thr")
    key = str(uuid4())
    pw_1 = new_password("idem-thr-1")
    pw_other = new_password("idem-thr-2")

    first = checked(change_password(w, who, w.password, pw_1, key=key))

    # Mismatched payload with same Idempotency-Key -> 409 and ZERO DB / counter mutation.
    before_conflict = state_snapshot(w)
    refusal(change_password(w, who, w.password, pw_other, key=key), 409, "IDEMPOTENCY_CONFLICT")
    assert state_snapshot(w) == before_conflict

    # Exhaust account throttle limit (5 failed logins) then verify exact replay STILL returns 200
    # without invoking Argon2id (proves cv.auth_command runs before cv.auth_login_begin).
    for i in range(5):
        refusal(
            _login_raw(w, "synthetic-idem-thr", new_password(f"exhaust-{i}")),
            401,
            "AUTH_DENIED",
        )
    assert _attempt_count(w, "synthetic-idem-thr") == 5

    verify_calls = 0
    orig_verify = Passwords.verify

    def counted_verify(self: Passwords, encoded: str | None, value: str) -> bool:
        nonlocal verify_calls
        verify_calls += 1
        return orig_verify(self, encoded, value)

    monkeypatch.setattr(Passwords, "verify", counted_verify)
    replayed_under_acct_throttle = checked(change_password(w, who, w.password, pw_1, key=key))
    assert replayed_under_acct_throttle == first
    assert verify_calls == 0

    # Even when global installation attempt ceiling is reached, exact replay STILL returns 200.
    with w.connect() as db:
        db.execute(
            "UPDATE cv.auth_installation SET window_started = clock_timestamp(), "
            "attempts = (policy->>'global_attempt_limit')::integer WHERE singleton"
        )
    replayed_under_global_throttle = checked(change_password(w, who, w.password, pw_1, key=key))
    assert replayed_under_global_throttle == first
    assert verify_calls == 0


def test_super_hard_reset_change_reset_again_replay_old_key_keeps_block(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-replay-reset")
    user_id = record["user_id"]

    # Reset 1 -> Change (key K1).
    temp_1 = new_password("rr-temp-1")
    chosen_1 = new_password("rr-chosen-1")
    r1 = reset_password(w, admin, user_id, temp_1, record["revision"])
    s1 = sign_in(w, "synthetic-replay-reset", temp_1)
    k1 = str(uuid4())
    first_receipt = checked(change_password(w, s1, temp_1, chosen_1, key=k1))
    assert first_receipt["password_change_required"] is False

    # Admin Reset 2 sets password_change_required=true and installs a new hash.
    temp_2 = new_password("rr-temp-2")
    reset_password(w, admin, user_id, temp_2, _membership_revision(w, user_id))
    hash_after_reset2, required_after_reset2 = stored_user_state(w, user_id)
    assert required_after_reset2 is True
    assert r1["revision"] < _membership_revision(w, user_id)

    s2 = sign_in(w, "synthetic-replay-reset", temp_2)
    assert s2.identity["password_change_required"] is True

    # Replaying old key K1 with original payload must NOT clear password_change_required or
    # overwrite admin's new reset hash, and /staff/* must stay blocked with 403.
    replayed = checked(change_password(w, s2, temp_1, chosen_1, key=k1))
    assert replayed == first_receipt
    assert stored_user_state(w, user_id) == (hash_after_reset2, True)
    assert (
        checked(w.client.get("/auth/v1/session", headers=s2.headers()))["password_change_required"]
        is True
    )
    for route in ("/staff/v1/access", "/staff/v1/companies", "/staff/capabilities"):
        refusal(w.client.get(route, headers=s2.headers()), 403, "PASSWORD_CHANGE_REQUIRED")


def test_super_hard_concurrent_login_old_password_racing_change_password(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    record = create_staff(w, admin, "synthetic-login-race")
    user_id = record["user_id"]

    # Run 1: Barrier(2) true concurrent race between login(old_pw) and change_password.
    old_pw_1 = w.password
    new_pw_1 = new_password("login-race-1")
    session = sign_in(w, "synthetic-login-race", old_pw_1)

    barrier = threading.Barrier(2, timeout=30)
    orig_verify = Passwords.verify
    armed = True

    def synced_verify(self: Passwords, encoded: str | None, value: str) -> bool:
        ok = orig_verify(self, encoded, value)
        if armed and value == old_pw_1:
            barrier.wait()
        return ok

    monkeypatch.setattr(Passwords, "verify", synced_verify)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_login = pool.submit(_login_raw, w, "synthetic-login-race", old_pw_1)
            f_change = pool.submit(change_password, w, session, old_pw_1, new_pw_1)
            r_login = f_login.result(timeout=30)
            r_change = f_change.result(timeout=30)
    finally:
        armed = False

    assert checked(r_change)["password_change_required"] is False
    if r_login.status_code == 200:
        raced_token = r_login.json()["token"]
        raced_sid = r_login.json()["identity"]["session_id"]
        with w.connect() as db:
            row = db.execute(
                "SELECT end_reason FROM cv.staff_session WHERE id=%s", (raced_sid,)
            ).fetchone()
        assert row == ("password_change",)
        refusal(
            w.client.get("/auth/v1/session", headers={"Authorization": "Bearer " + raced_token}),
            401,
            "AUTH_DENIED",
        )
    else:
        refusal(r_login, 401, "AUTH_DENIED")

    # Only `session` may remain live for this user.
    with w.connect() as db:
        live_ids = [
            str(row[0])
            for row in db.execute(
                "SELECT id FROM cv.staff_session WHERE user_id=%s AND revoked_at IS NULL",
                (user_id,),
            ).fetchall()
        ]
    assert live_ids == [session.session]

    # Run 2: Deterministic order where login(old_pw) commits Tx 2 right between Tx 1 and Tx 2
    # of change_password — its freshly created session MUST be revoked as 'password_change'.
    old_pw_2 = new_pw_1
    new_pw_2 = new_password("login-race-2")
    raced_session: list[Who] = []
    triggered = False

    def login_mid_change(self: Passwords, encoded: str | None, value: str) -> bool:
        nonlocal triggered
        ok = orig_verify(self, encoded, value)
        if not triggered and value == old_pw_2:
            triggered = True
            raced_session.append(sign_in(w, "synthetic-login-race", old_pw_2))
        return ok

    monkeypatch.setattr(Passwords, "verify", login_mid_change)
    checked(change_password(w, session, old_pw_2, new_pw_2))
    assert len(raced_session) == 1
    assert end_reasons(w, session, raced_session[0]) == [None, "password_change"]
    refusal(
        w.client.get("/auth/v1/session", headers=raced_session[0].headers()), 401, "AUTH_DENIED"
    )


def test_super_hard_admin_deactivate_and_role_change_racing_change_password(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    orig_verify = Passwords.verify

    # (a) Admin deactivates user between Tx 1 and Tx 2 of change_password -> 401 AUTH_DENIED.
    rec_a = create_staff(w, admin, "synthetic-race-deact")
    temp_a = new_password("race-deact-temp")
    next_a = new_password("race-deact-next")
    reset_a = reset_password(w, admin, rec_a["user_id"], temp_a, rec_a["revision"])
    who_a = sign_in(w, "synthetic-race-deact", temp_a)
    hash_before_a, req_before_a = stored_user_state(w, rec_a["user_id"])
    assert req_before_a is True

    deactivated = False

    def racing_deactivate(self: Passwords, encoded: str | None, value: str) -> bool:
        nonlocal deactivated
        ok = orig_verify(self, encoded, value)
        if not deactivated and value == temp_a:
            deactivated = True
            checked(
                w.client.post(
                    f"{USERS}/{rec_a['user_id']}",
                    headers=admin.headers(),
                    json={
                        "expected_revision": reset_a["revision"],
                        "role": "recruiter",
                        "active": False,
                    },
                )
            )
        return ok

    monkeypatch.setattr(Passwords, "verify", racing_deactivate)
    refusal(change_password(w, who_a, temp_a, next_a), 401, "AUTH_DENIED")
    assert deactivated is True
    assert stored_user_state(w, rec_a["user_id"]) == (hash_before_a, True)
    assert end_reasons(w, who_a) == ["account_changed"]
    refusal(_login_raw(w, "synthetic-race-deact", next_a), 401, "AUTH_DENIED")

    # (b) Admin changes role between Tx 1 and Tx 2 of change_password -> 401 AUTH_DENIED.
    rec_b = create_staff(w, admin, "synthetic-race-role", role="recruiter")
    temp_b = new_password("race-role-temp")
    next_b = new_password("race-role-next")
    reset_b = reset_password(w, admin, rec_b["user_id"], temp_b, rec_b["revision"])
    who_b = sign_in(w, "synthetic-race-role", temp_b)
    hash_before_b, req_before_b = stored_user_state(w, rec_b["user_id"])
    assert req_before_b is True

    role_changed = False

    def racing_role_change(self: Passwords, encoded: str | None, value: str) -> bool:
        nonlocal role_changed
        ok = orig_verify(self, encoded, value)
        if not role_changed and value == temp_b:
            role_changed = True
            checked(
                w.client.post(
                    f"{USERS}/{rec_b['user_id']}",
                    headers=admin.headers(),
                    json={
                        "expected_revision": reset_b["revision"],
                        "role": "admin",
                        "active": True,
                    },
                )
            )
        return ok

    monkeypatch.setattr(Passwords, "verify", racing_role_change)
    refusal(change_password(w, who_b, temp_b, next_b), 401, "AUTH_DENIED")
    assert role_changed is True
    assert stored_user_state(w, rec_b["user_id"]) == (hash_before_b, True)
    assert end_reasons(w, who_b) == ["account_changed"]
    refusal(_login_raw(w, "synthetic-race-role", next_b), 401, "AUTH_DENIED")
    relogged_b = sign_in(w, "synthetic-race-role", temp_b)
    assert relogged_b.identity["role"] == "admin"
    assert relogged_b.identity["password_change_required"] is True


def test_super_hard_global_throttle_skips_argon2_and_keeps_session(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    w = workspace
    admin = start(w)
    create_staff(w, admin, "synthetic-global-thr")
    who = sign_in(w, "synthetic-global-thr")

    with w.connect() as db:
        db.execute(
            "UPDATE cv.auth_installation SET window_started = clock_timestamp(), "
            "attempts = (policy->>'global_attempt_limit')::integer WHERE singleton"
        )

    verify_calls = 0
    orig_verify = Passwords.verify

    def counted_verify(self: Passwords, encoded: str | None, value: str) -> bool:
        nonlocal verify_calls
        verify_calls += 1
        return orig_verify(self, encoded, value)

    monkeypatch.setattr(Passwords, "verify", counted_verify)
    refusal(
        change_password(w, who, w.password, new_password("global-thr-next")),
        403,
        "PASSWORD_CHANGE_THROTTLED",
    )
    assert verify_calls == 0
    checked(w.client.get("/auth/v1/session", headers=who.headers()))
    checked(w.client.get("/staff/v1/access", headers=who.headers()))
