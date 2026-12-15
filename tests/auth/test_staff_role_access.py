"""Real disposable auth/SQL cases; execution requires an assigned owned fixture."""

from __future__ import annotations

import hashlib
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from conftest import AuthWorkspace, make_workspace
from cv_api.authentication import Authentication
from cv_foundation.auth_contracts import AuthenticationPolicy, StaffCreate
from cv_foundation.database import PersistenceError, configured_database
from psycopg.types.json import Jsonb

BUSINESS = [
    "company.read",
    "company.write",
    "position.read",
    "position.write",
    "candidate.read",
    "candidate.write",
]
# 0061: every account's message box and the centre's announcements, after the business ones.
MESSAGES = ["support.read", "support.write", "announcement.read"]
ADMIN = ["staff.manage", *BUSINESS, *MESSAGES, "support.manage", "announcement.manage"]


@pytest.fixture(params=["local", "server"])
def role_workspace(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    request: pytest.FixtureRequest,
    tmp_path: Path,
) -> Iterator[AuthWorkspace]:
    # Pin this independently executable metadata revision. No shared fixture edit,
    # purpose policy/grant or future0040 implementation is needed by these cases.
    with make_workspace(
        pytestconfig,
        monkeypatch,
        str(request.param),
        tmp_path,
        migration_revision="0039_staff_role_access",
    ) as value:
        yield value


def headers(session: dict[str, Any]) -> dict[str, str]:
    return {"Authorization": "Bearer " + str(session["token"])}


def employee(
    workspace: AuthWorkspace, admin: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    name = "synthetic-role-" + uuid4().hex
    response = workspace.client.post(
        "/staff/v1/users",
        headers={**headers(admin), "Idempotency-Key": str(uuid4())},
        json={"login_name": name, "password": workspace.password, "role": "recruiter"},
    )
    assert response.status_code == 200, response.json().get("code")
    return response.json(), workspace.login(name)


def counts(workspace: AuthWorkspace) -> tuple[int, ...]:
    with workspace.connect() as connection:
        row = connection.execute(
            "SELECT (SELECT count(*) FROM cv.staff_user),"
            "(SELECT count(*) FROM cv.membership),"
            "(SELECT count(*) FROM cv.auth_command),"
            "(SELECT count(*) FROM cv.auth_audit WHERE action IN ('staff-create','staff-update'))"
        ).fetchone()
    assert row is not None
    return tuple(row)


def test_access_metadata_for_both_roles_without_purpose_grant(
    role_workspace: AuthWorkspace,
) -> None:
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    _, recruiter = employee(w, admin)
    policy = AuthenticationPolicy.model_validate_json(
        Path(w.settings.dependencies.authentication_policy_file).read_text(encoding="utf-8")
    )
    login = StaffCreate.model_json_schema()["properties"]["login_name"]
    for session, expected, choices in [
        (
            admin,
            ADMIN,
            [
                {"value": "admin", "label": "Quản trị"},
                {"value": "recruiter", "label": "Nhân viên tuyển dụng"},
            ],
        ),
        (recruiter, [*BUSINESS, *MESSAGES], []),
    ]:
        response = w.client.get("/staff/v1/access", headers=headers(session))
        assert response.status_code == 200, response.json().get("code")
        assert response.headers["cache-control"] == "no-store"
        result = response.json()
        assert set(result) == {"identity", "permissions", "assignable_roles", "constraints"}
        assert result["identity"] == session["identity"]
        assert result["permissions"] == expected
        assert result["assignable_roles"] == choices
        assert result["constraints"] == {
            "password_min_characters": policy.password_min_characters,
            "password_max_characters": policy.password_max_characters,
            "login_min_characters": login["minLength"],
            "login_max_characters": login["maxLength"],
            "login_pattern": login["pattern"],
            "page_size": policy.page_size,
            "staff_limit": policy.staff_limit,
        }
    with w.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.purpose_grant").fetchone() == (0,)
        assert connection.execute("SELECT count(*) FROM cv.policy_version").fetchone() == (0,)


def test_recruiter_cannot_forge_staff_create_or_role_update_api(
    role_workspace: AuthWorkspace,
) -> None:
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    record, recruiter = employee(w, admin)
    before = counts(w)
    requests = [
        (
            "/staff/v1/users",
            {"login_name": "synthetic-forged", "password": w.password, "role": "admin"},
        ),
        (
            "/staff/v1/users/" + record["user_id"],
            {"expected_revision": record["revision"], "role": "admin", "active": True},
        ),
        (
            "/staff/v1/users/" + admin["identity"]["user_id"],
            {"expected_revision": 1, "role": "recruiter", "active": False},
        ),
    ]
    for path, body in requests:
        response = w.client.post(
            path,
            headers={**headers(recruiter), "Idempotency-Key": str(uuid4())},
            json=body,
        )
        assert response.status_code == 403
        assert counts(w) == before
    assert w.client.get("/staff/v1/users", headers=headers(recruiter)).status_code == 403
    assert w.client.get("/staff/v1/access", headers=headers(recruiter)).status_code == 200


@pytest.mark.parametrize("operation", ["staff-create", "staff-update"])
def test_recruiter_cannot_forge_staff_write_direct_sql(
    role_workspace: AuthWorkspace, operation: str
) -> None:
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    record, recruiter = employee(w, admin)
    before = counts(w)
    body = {
        "user_id": record["user_id"],
        "expected_revision": record["revision"],
        "role": "admin",
        "active": True,
    }
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as connection:
            connection.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, recruiter["token"]))
            connection.execute(
                "SELECT cv.auth_staff_write(%s,%s,%s,%s)",
                (
                    operation,
                    uuid4(),
                    hashlib.sha256(b"synthetic-role-denial").hexdigest(),
                    Jsonb(body),
                ),
            )
    assert counts(w) == before


@pytest.mark.parametrize("state", ["revoked", "disabled"])
def test_revoked_or_disabled_session_has_no_access_metadata(
    role_workspace: AuthWorkspace, state: str
) -> None:
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    record, recruiter = employee(w, admin)
    if state == "revoked":
        response = w.client.post(
            "/auth/v1/revoke",
            headers=headers(admin),
            json={"session_id": recruiter["identity"]["session_id"]},
        )
    else:
        response = w.client.post(
            "/staff/v1/users/" + record["user_id"],
            headers={**headers(admin), "Idempotency-Key": str(uuid4())},
            json={"expected_revision": record["revision"], "role": "recruiter", "active": False},
        )
    assert response.status_code == 200, response.json().get("code")
    assert w.client.get("/staff/v1/access", headers=headers(recruiter)).status_code == 401
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as connection:
            connection.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, recruiter["token"]))
            connection.execute("SELECT cv.staff_access()")


def test_access_uses_current_role_and_revokes_prior_session_on_role_change(
    role_workspace: AuthWorkspace,
) -> None:
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    record, recruiter = employee(w, admin)
    response = w.client.post(
        "/staff/v1/users/" + record["user_id"],
        headers={**headers(admin), "Idempotency-Key": str(uuid4())},
        json={"expected_revision": record["revision"], "role": "admin", "active": True},
    )
    assert response.status_code == 200, response.json().get("code")
    assert w.client.get("/staff/v1/access", headers=headers(recruiter)).status_code == 401
    fresh = w.login(record["login_name"])
    access = w.client.get("/staff/v1/access", headers=headers(fresh))
    assert access.status_code == 200
    assert access.json()["identity"]["role"] == "admin"
    assert access.json()["permissions"] == ADMIN


def test_foreign_agency_target_and_tenant_assertion_are_denied(
    role_workspace: AuthWorkspace,
) -> None:
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    tenant, user = uuid4(), uuid4()
    with w.connect() as connection:
        encoded = connection.execute("SELECT credential_hash FROM cv.staff_user").fetchone()
        assert encoded is not None
        connection.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,%s)",
            (tenant, "synthetic-role-" + uuid4().hex, "SYNTHETIC foreign role test"),
        )
        connection.execute(
            "INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active) "
            "VALUES(%s,%s,%s,%s,true)",
            (tenant, user, "synthetic-foreign", encoded[0]),
        )
        connection.execute("INSERT INTO cv.membership VALUES(%s,%s,'admin',true,1)", (tenant, user))
    before = counts(w)
    assert (
        w.client.get(
            "/staff/v1/access", headers={**headers(admin), "X-Tenant-Id": str(tenant)}
        ).status_code
        == 403
    )
    denied = w.client.post(
        "/staff/v1/users/" + str(user),
        headers={**headers(admin), "Idempotency-Key": str(uuid4())},
        json={"expected_revision": 1, "role": "recruiter", "active": False},
    )
    assert denied.status_code == 403
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as connection:
            connection.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, admin["token"]))
            connection.execute("SELECT cv.auth_staff_record(%s)", (user,))
    assert counts(w) == before
    access = w.client.get("/staff/v1/access", headers=headers(admin))
    assert access.status_code == 200
    assert access.json()["identity"]["tenant_id"] == admin["identity"]["tenant_id"]


def test_access_sql_acl_and_unbound_call_fail_closed(role_workspace: AuthWorkspace) -> None:
    w = role_workspace
    with w.connect() as connection:
        row = connection.execute(
            "SELECT p.prosecdef,pg_get_userbyid(p.proowner),p.proconfig,"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
            "EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) "
            "a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') "
            "FROM pg_proc p WHERE p.oid='cv.staff_access()'::regprocedure"
        ).fetchone()
    assert row is not None
    assert row[0:2] == (True, "cv_guard")
    assert "search_path=pg_catalog, cv" in row[2]
    assert row[3:] == (True, False, False, False)
    for role in ["cv_runtime", "cv_public", "cv_probe"]:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with w.connect(role) as connection:
                connection.execute("SELECT cv.staff_access()")


def test_access_result_cannot_escape_final_session_expiry(role_workspace: AuthWorkspace) -> None:
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    auth = Authentication(configured_database(w.settings), w.settings)
    with w.connect() as connection:
        connection.execute(
            "UPDATE cv.staff_session SET expires_at=clock_timestamp()+interval '1 second' "
            "WHERE id=%s",
            (admin["identity"]["session_id"],),
        )
    with pytest.raises(PersistenceError, match="ACCESS_DENIED"):
        with auth.staff(admin["token"]) as tx:
            row = tx.execute("SELECT cv.staff_access()").fetchone()
            assert row is not None and "staff.manage" in row[0]["permissions"]
            tx.validate_constraints()
            tx.execute("SELECT pg_sleep(1.1)")
    assert w.client.get("/staff/v1/access", headers=headers(admin)).status_code == 401


def test_forbidden_staff_administration_keeps_the_recruiter_session(
    role_workspace: AuthWorkspace,
) -> None:
    """403, not 401: the desktop ends a session on 401 and would sign the user out."""
    w = role_workspace
    w.bootstrap()
    admin = w.login()
    record, recruiter = employee(w, admin)
    listed = w.client.get("/staff/v1/users", headers=headers(recruiter))
    assert listed.status_code == 403
    assert listed.json()["code"] == "ACCESS_DENIED"
    created = w.client.post(
        "/staff/v1/users",
        headers={**headers(recruiter), "Idempotency-Key": str(uuid4())},
        json={"login_name": "synthetic-forbidden", "password": w.password, "role": "recruiter"},
    )
    assert created.status_code == 403
    session = w.client.get("/auth/v1/session", headers=headers(recruiter))
    assert session.status_code == 200
    assert session.json()["session_id"] == recruiter["identity"]["session_id"]
    duplicate = w.client.post(
        "/staff/v1/users",
        headers={**headers(admin), "Idempotency-Key": str(uuid4())},
        json={"login_name": record["login_name"], "password": w.password, "role": "recruiter"},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == "CONFLICT"
