"""Read-only metadata needed by the real recruiter company form."""

import secrets
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from pydantic import ValidationError
from test_companies import Authority, grant

pytest_plugins = ["test_companies"]


def test_metadata_authentication_tenant_and_closed_query(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    for route in ["/staff/v1/company-purposes", "/staff/v1/company-owners"]:
        assert workspace.client.get(route, params={"purpose_id": a.purpose}).status_code in {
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
        params={"purpose_id": a.purpose},
    )
    assert roster.status_code == 403
    roster = workspace.client.get(
        "/staff/v1/company-owners", headers=a.headers(), params={"purpose_id": a.purpose}
    )
    assert roster.status_code == 200
    assert {item["id"] for item in roster.json()["items"]} == {a.user}
    assert roster.json()["max_items"] == workspace.settings.resources.company_max_page_size
    assert (
        workspace.client.get(
            "/staff/v1/company-owners", headers=a.headers(), params={"purpose_id": str(uuid4())}
        ).status_code
        == 403
    )
    assert (
        workspace.client.get(
            "/staff/v1/company-purposes", headers=a.headers(), params={"after": "malformed"}
        ).status_code
        == 422
    )
    assert (
        workspace.client.get(
            "/staff/v1/company-purposes", headers=a.headers(), params={"tenant_id": str(foreign)}
        ).status_code
        == 422
    )


def test_own_purposes_recruiter_owners_and_revocation(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    before = workspace.client.get("/staff/v1/company-purposes", headers=a.headers())
    assert before.status_code == 200
    assert [item["id"] for item in before.json()["items"]] == [a.purpose]
    password = secrets.token_urlsafe(32)
    created = workspace.client.post(
        "/staff/v1/users",
        headers=a.headers(),
        json={"login_name": "synthetic-ui-recruiter", "role": "recruiter", "password": password},
    )
    assert created.status_code == 200
    user = created.json()["user_id"]
    logged = workspace.login("synthetic-ui-recruiter", password)
    r = Authority(logged["token"], a.purpose, a.tenant, user)
    assert (
        workspace.client.get("/staff/v1/company-purposes", headers=r.headers()).json()["items"]
        == []
    )
    denied = workspace.client.get(
        "/staff/v1/company-owners", headers=r.headers(), params={"purpose_id": a.purpose}
    )
    assert denied.status_code == 403
    grant(workspace, a.token, user, a.purpose)
    purposes = workspace.client.get("/staff/v1/company-purposes", headers=r.headers())
    assert purposes.status_code == 200 and len(purposes.json()["items"]) == 1
    owners = workspace.client.get(
        "/staff/v1/company-owners", headers=r.headers(), params={"purpose_id": a.purpose}
    )
    assert owners.status_code == 200
    assert {item["id"] for item in owners.json()["items"]} == {a.user, user}
    assert set(owners.json()["items"][0]) == {"id", "login_name", "role"}
    with workspace.connect() as connection:
        connection.execute(
            "UPDATE cv.purpose_grant SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
            (a.tenant, user),
        )
    assert (
        workspace.client.get("/staff/v1/company-purposes", headers=r.headers()).json()["items"]
        == []
    )
    denied = workspace.client.get(
        "/staff/v1/company-owners", headers=r.headers(), params={"purpose_id": a.purpose}
    )
    assert denied.status_code == 403


def test_metadata_bound_pagination_and_two_settings(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    for suffix in ["a", "b"]:
        activated = workspace.client.post(
            "/staff/v1/policies",
            headers=a.headers(),
            json={
                "kind": "purpose",
                "version": "synthetic-ui-" + suffix,
                "expires_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
                "definition": {
                    "synthetic_only": True,
                    "production_approval": False,
                    "clock": "database-utc",
                    "description": "SYNTHETIC UI metadata",
                },
            },
        )
        assert activated.status_code == 200
        grant(workspace, a.token, a.user, activated.json()["policy_id"])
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
        len(workspace.client.get("/staff/v1/company-purposes", headers=a.headers()).json()["items"])
        == 3
    )
    raw["resources"]["company_page_size"] = 1
    alternate = Settings.model_validate(raw)
    with TestClient(create_app(alternate), base_url=alternate.network.api_origin) as client:
        seen: list[str] = []
        after = None
        while True:
            response = client.get(
                "/staff/v1/company-purposes",
                headers=a.headers(),
                params={"after": after} if after else {},
            )
            assert response.status_code == 200 and response.json()["limit"] == 1
            seen.extend(item["id"] for item in response.json()["items"])
            after = response.json()["next_after"]
            if not after:
                break
        assert len(seen) == len(set(seen)) == 3
