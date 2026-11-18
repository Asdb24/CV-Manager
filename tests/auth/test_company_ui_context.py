"""Read-only metadata needed by the real recruiter company form."""

import secrets
from uuid import uuid4

import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from pydantic import ValidationError
from test_companies import RoleAuthority, disable_staff

pytest_plugins = ["test_companies"]


def test_metadata_authentication_tenant_and_closed_query(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    for route in ["/staff/v1/access", "/staff/v1/company-owners"]:
        assert workspace.client.get(route).status_code in {
            401,
            403,
        }
    foreign, user = uuid4(), uuid4()
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC other')",
            (foreign, str(foreign)),
        )
        connection.execute(
            "INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active) "
            "VALUES(%s,%s,'synthetic-foreign-ui','not-a-login-hash',true)",
            (foreign, user),
        )
        connection.execute(
            "INSERT INTO cv.membership VALUES(%s,%s,'recruiter',true,1)", (foreign, user)
        )
    roster = workspace.client.get(
        "/staff/v1/company-owners",
        headers={**a.headers(), "X-Tenant-ID": str(foreign)},
    )
    assert roster.status_code == 403
    roster = workspace.client.get("/staff/v1/company-owners", headers=a.headers())
    assert roster.status_code == 200
    assert {item["id"] for item in roster.json()["items"]} == {a.user}
    assert roster.json()["max_items"] == workspace.settings.resources.company_max_page_size
    assert (
        workspace.client.get(
            "/staff/v1/company-owners", headers=a.headers(), params={"purpose_id": str(uuid4())}
        ).status_code
        == 422
    )
    assert (
        workspace.client.get(
            "/staff/v1/company-owners", headers=a.headers(), params={"after": "malformed"}
        ).status_code
        == 422
    )
    assert (
        workspace.client.get(
            "/staff/v1/company-owners", headers=a.headers(), params={"tenant_id": str(foreign)}
        ).status_code
        == 422
    )


def test_role_access_recruiter_owners_and_account_revocation(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    before = workspace.client.get("/staff/v1/access", headers=a.headers())
    assert before.status_code == 200
    assert before.json()["identity"]["user_id"] == a.user
    assert "staff.manage" in before.json()["permissions"]
    password = secrets.token_urlsafe(32)
    created = workspace.client.post(
        "/staff/v1/users",
        headers=a.headers(),
        json={"login_name": "synthetic-ui-recruiter", "role": "recruiter", "password": password},
    )
    assert created.status_code == 200
    user = created.json()["user_id"]
    logged = workspace.login("synthetic-ui-recruiter", password)
    r = RoleAuthority(logged["token"], a.tenant, user)
    access = workspace.client.get("/staff/v1/access", headers=r.headers())
    assert access.status_code == 200 and access.json()["identity"] == logged["identity"]
    assert "company.read" in access.json()["permissions"]
    assert "staff.manage" not in access.json()["permissions"]
    forbidden = workspace.client.get("/staff/v1/users", headers=r.headers())
    assert forbidden.status_code == 403 and forbidden.json()["code"] == "ACCESS_DENIED"
    assert set(forbidden.json()) == {"code", "message"}
    assert {part.strip().lower() for part in forbidden.headers["cache-control"].split(",")} == {
        "no-store"
    }
    assert r.token not in forbidden.text
    # Authorization denial must leave the valid employee session usable.
    session = workspace.client.get("/auth/v1/session", headers=r.headers())
    assert session.status_code == 200 and session.json() == logged["identity"]
    current_access = workspace.client.get("/staff/v1/access", headers=r.headers())
    assert current_access.status_code == 200
    assert current_access.json()["identity"] == logged["identity"]
    owners = workspace.client.get("/staff/v1/company-owners", headers=r.headers())
    assert owners.status_code == 200
    assert {item["id"] for item in owners.json()["items"]} == {a.user, user}
    assert set(owners.json()["items"][0]) == {"id", "login_name", "role"}
    # Employee access needs no old purpose policy or per-user grant.
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.policy_version WHERE kind='purpose'"
        ).fetchone() == (0,)
        assert connection.execute("SELECT count(*) FROM cv.purpose_grant").fetchone() == (0,)
    disable_staff(workspace, a, user)
    for route in ["/auth/v1/session", "/staff/v1/access", "/staff/v1/users"]:
        disabled = workspace.client.get(route, headers=r.headers())
        assert disabled.status_code == 401 and disabled.json()["code"] == "AUTH_DENIED"
        assert set(disabled.json()) == {"code", "message"}
        assert {part.strip().lower() for part in disabled.headers["cache-control"].split(",")} == {
            "no-store"
        }
        assert r.token not in disabled.text
    denied_owners = workspace.client.get("/staff/v1/company-owners", headers=r.headers())
    # The disabled account has no live session: every staff route answers 401.
    assert denied_owners.status_code == 401
    assert denied_owners.json()["code"] == "AUTH_DENIED"
    remaining = workspace.client.get("/staff/v1/company-owners", headers=a.headers())
    assert remaining.status_code == 200 and {item["id"] for item in remaining.json()["items"]} == {
        a.user
    }


def test_metadata_bound_pagination_and_two_settings(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    expected = {a.user}
    for suffix in ["a", "b"]:
        created = workspace.client.post(
            "/staff/v1/users",
            headers=a.headers(),
            json={
                "login_name": "synthetic-ui-page-" + suffix,
                "role": "recruiter",
                "password": secrets.token_urlsafe(32),
            },
        )
        assert created.status_code == 200
        expected.add(created.json()["user_id"])
    raw = workspace.settings.model_dump(mode="json")
    for interval in [1000, 2000]:
        variant = {**raw, "company_ui": {**raw["company_ui"], "session_recheck_ms": interval}}
        assert Settings.model_validate(variant).company_ui.session_recheck_ms == interval
    for invalid in [0, -1, 120001, True, "1000"]:
        bad = {**raw, "company_ui": {**raw["company_ui"], "session_recheck_ms": invalid}}
        with pytest.raises(ValidationError):
            Settings.model_validate(bad)
    missing = {key: value for key, value in raw.items() if key != "company_ui"}
    with pytest.raises(ValidationError):
        Settings.model_validate(missing)
    assert (
        len(workspace.client.get("/staff/v1/company-owners", headers=a.headers()).json()["items"])
        == 3
    )
    raw["resources"]["company_page_size"] = 1
    alternate = Settings.model_validate(raw)
    with TestClient(create_app(alternate), base_url=alternate.network.api_origin) as client:
        seen: list[str] = []
        after = None
        while True:
            response = client.get(
                "/staff/v1/company-owners",
                headers=a.headers(),
                params={"after": after} if after else {},
            )
            assert response.status_code == 200 and response.json()["limit"] == 1
            seen.extend(item["id"] for item in response.json()["items"])
            after = response.json()["next_after"]
            if not after:
                break
        assert len(seen) == len(set(seen)) == 3
        assert set(seen) == expected and seen == sorted(seen)
