"""Phase 07: HTTP and transaction assertions on disposable native PostgreSQL."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_api.authentication import Authentication
from cv_api.companies import Companies
from cv_foundation.company_contracts import CompanyCreate
from cv_foundation.database import configured_database
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from pydantic import ValidationError

PREFIX = "/staff/v1/companies"


@dataclass(repr=False)
class Authority:
    token: str = field(repr=False)
    purpose: str
    tenant: str
    user: str

    def headers(self, key: str | None = None) -> dict[str, str]:
        return {"Authorization": "Bearer " + self.token, "Idempotency-Key": key or str(uuid4())}


def grant(workspace: AuthWorkspace, token: str, user: str, purpose: str) -> None:
    response = workspace.client.post(
        "/staff/v1/purpose-grants",
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": str(uuid4())},
        json={"user_id": user, "purpose_id": purpose, "active": True, "expected_revision": 0},
    )
    assert response.status_code == 200, response.json().get("code")


def company_authority(workspace: AuthWorkspace) -> Authority:
    workspace.bootstrap()
    login = workspace.login()
    response = workspace.client.post(
        "/staff/v1/policies",
        headers={"Authorization": "Bearer " + login["token"], "Idempotency-Key": str(uuid4())},
        json={
            "kind": "purpose",
            "version": "synthetic-company-purpose-v1",
            "expires_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": "SYNTHETIC company tests",
            },
        },
    )
    assert response.status_code == 200, response.json().get("code")
    purpose = response.json()["policy_id"]
    identity = login["identity"]
    grant(workspace, login["token"], identity["user_id"], purpose)
    return Authority(login["token"], purpose, identity["tenant_id"], identity["user_id"])


@pytest.fixture
def authority(workspace: AuthWorkspace) -> Authority:
    return company_authority(workspace)


def create(workspace: AuthWorkspace, a: Authority, name: str, **fields: Any) -> dict[str, Any]:
    response = workspace.client.post(
        PREFIX, headers=a.headers(), json={"name": name, "purpose_id": a.purpose, **fields}
    )
    assert response.status_code == 201, response.json().get("code")
    return dict(response.json()["company"])


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_company_http_history_duplicates_revision_and_archive(
    workspace: AuthWorkspace,
    authority: Authority,
) -> None:
    a = authority
    key = str(uuid4())
    body = {
        "name": "  Công ty MẪU  ",
        "office_location": "Hà Nội",
        "purpose_id": a.purpose,
        "contact_email": "synthetic@company.example.invalid",
        "contact_phone": "+84 (00) 123",
    }
    first = workspace.client.post(PREFIX, headers=a.headers(key), json=body)
    assert first.status_code == 201, first.json().get("code")
    record = first.json()["company"]
    assert record["name"] == "Công ty MẪU"
    assert record["recruiter_owner_id"] == a.user
    retry = workspace.client.post(PREFIX, headers=a.headers(key), json=body)
    assert retry.status_code == 201 and retry.json()["replayed"] is True
    assert retry.json()["company"] == record
    conflict = workspace.client.post(PREFIX, headers=a.headers(key), json={**body, "name": "Other"})
    assert conflict.status_code == 409 and conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    duplicate = workspace.client.post(
        PREFIX, headers=a.headers(), json={**body, "name": "công ty mẫu"}
    )
    assert duplicate.status_code == 201
    assert duplicate.json()["company"]["id"] != record["id"]
    assert [item["id"] for item in duplicate.json()["duplicate_suggestions"]] == [record["id"]]
    path = PREFIX + "/" + record["id"]
    assert (
        workspace.client.get(path, headers=a.headers(), params={"purpose_id": a.purpose}).json()
        == record
    )
    change = {"name": "Tên mới", "purpose_id": a.purpose, "expected_revision": 1}
    edit_key = str(uuid4())
    edited = workspace.client.post(path, headers=a.headers(edit_key), json=change)
    assert edited.status_code == 200, edited.json().get("code")
    assert edited.json()["company"]["revision"] == 2
    assert edited.json()["company"]["contact_email"] is None
    stale = workspace.client.post(path, headers=a.headers(), json=change)
    assert stale.status_code == 409 and stale.json()["action"] == "reload_current_revision"
    archived = workspace.client.post(
        path + "/archive",
        headers=a.headers(),
        json={"purpose_id": a.purpose, "expected_revision": 2},
    )
    assert archived.status_code == 200 and archived.json()["company"]["archived_at"]
    assert (
        workspace.client.post(
            path, headers=a.headers(), json={**change, "expected_revision": 3}
        ).json()["code"]
        == "COMPANY_ARCHIVED"
    )
    replay = workspace.client.post(path, headers=a.headers(edit_key), json=change)
    assert replay.status_code == 200 and replay.json()["company"]["revision"] == 3
    assert replay.json()["replayed"] is True  # current authorized entity, no resurrection
    page = workspace.client.get(
        PREFIX, headers=a.headers(), params={"purpose_id": a.purpose}
    ).json()
    assert [item["id"] for item in page["items"]] == [duplicate.json()["company"]["id"]]
    all_page = workspace.client.get(
        PREFIX, headers=a.headers(), params={"purpose_id": a.purpose, "include_archived": True}
    ).json()
    assert len(all_page["items"]) == 2
    with workspace.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.company_change").fetchone() == (4,)
        assert connection.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action LIKE 'company.%'"
        ).fetchone() == (4,)
        assert connection.execute(
            "SELECT name_comparison FROM cv.company WHERE id=%s", (record["id"],)
        ).fetchone() == ("tên mới",)
        with pytest.raises(psycopg.errors.CheckViolation):
            connection.execute("DELETE FROM cv.company_change")


def test_company_search_literal_unicode_and_keyset(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    for name, location in [
        ("SYNTHETIC 100%_literal\\", "Đà Nẵng"),
        ("SYNTHETIC ordinary", "HÀ NỘI"),
        ("SYNTHETIC third", "Huế"),
    ]:
        create(workspace, a, name, office_location=location)
    pages: list[str] = []
    after = None
    while True:
        params: dict[str, Any] = {
            "purpose_id": a.purpose,
            "limit": 1,
            **({"after": after} if after else {}),
        }
        response = workspace.client.get(PREFIX, headers=a.headers(), params=params)
        assert response.status_code == 200
        page = response.json()
        pages.extend(item["id"] for item in page["items"])
        after = page["next_after"]
        if after is None:
            break
    assert len(pages) == len(set(pages)) == 3 and pages == sorted(pages)
    for query, expected in [
        ("%_literal\\", 1),
        ("hà nội", 1),
        ("đa", 0),
        ("' OR true --", 0),
        ("SYNTHETIC", 3),
    ]:
        response = workspace.client.get(
            PREFIX, headers=a.headers(), params={"purpose_id": a.purpose, "q": query}
        )
        assert response.status_code == 200 and len(response.json()["items"]) == expected


def test_company_validation_owner_and_no_tenant_input(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    invalid: list[dict[str, Any]] = [
        {"name": " "},
        {"name": "bad\n"},
        {"name": "bad\u200b"},
        {"name": 7},
        {"name": "n" * 201},
        {"office_location": ""},
        {"contact_email": "a..b@example.invalid"},
        {"contact_email": "a@bad..example.invalid"},
        {"contact_phone": "abc"},
        {"tenant_id": str(uuid4())},
        {"company_id": str(uuid4())},
        {"revision": 4},
        {"recruiter_owner_id": str(uuid4())},
    ]
    for bad in invalid:
        response = workspace.client.post(
            PREFIX, headers=a.headers(), json={"name": "SYNTHETIC", "purpose_id": a.purpose, **bad}
        )
        assert response.status_code == 422
        assert not any(value in response.text for value in [a.token, "SELECT ", "Traceback"])
    invalid_queries: list[dict[str, Any]] = [
        {"limit": 201},
        {"limit": 0},
        {"after": "invalid"},
        {"q": "x" * 121},
        {"tenant_id": a.tenant},
    ]
    for params in invalid_queries:
        assert (
            workspace.client.get(
                PREFIX, headers=a.headers(), params={"purpose_id": a.purpose, **params}
            ).status_code
            == 422
        )
    assert (
        workspace.client.get(
            PREFIX,
            headers={**a.headers(), "X-Tenant-ID": a.tenant},
            params={"purpose_id": a.purpose},
        ).status_code
        == 403
    )
    assert workspace.client.get(PREFIX, params={"purpose_id": a.purpose}).status_code == 401
    assert (
        workspace.client.post(
            PREFIX,
            headers={"Authorization": "Bearer " + a.token},
            json={"name": "SYNTHETIC", "purpose_id": a.purpose},
        ).status_code
        == 422
    )
    with workspace.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.company").fetchone() == (0,)


def test_company_foreign_tenant_purpose_and_membership_revocation(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    foreign_tenant, foreign_company, foreign_user = uuid4(), uuid4(), uuid4()
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC foreign')",
            (foreign_tenant, str(foreign_tenant)),
        )
        connection.execute(
            "INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active) "
            "VALUES(%s,%s,'synthetic-foreign','not-a-login-hash',true)",
            (foreign_tenant, foreign_user),
        )
        connection.execute(
            "INSERT INTO cv.membership VALUES(%s,%s,'recruiter',true,1)",
            (foreign_tenant, foreign_user),
        )
        connection.execute(
            "INSERT INTO cv.company(tenant_id,id,name,revision) "
            "VALUES(%s,%s,'SYNTHETIC foreign',1)",
            (foreign_tenant, foreign_company),
        )
    path = PREFIX + "/" + str(foreign_company)
    assert (
        workspace.client.get(
            path, headers=a.headers(), params={"purpose_id": a.purpose}
        ).status_code
        == 404
    )
    for suffix, body in [
        ("", {"name": "bad", "purpose_id": a.purpose, "expected_revision": 1}),
        ("/archive", {"purpose_id": a.purpose, "expected_revision": 1}),
    ]:
        assert (
            workspace.client.post(path + suffix, headers=a.headers(), json=body).status_code == 404
        )
    assert (
        workspace.client.post(
            PREFIX,
            headers=a.headers(),
            json={
                "name": "SYNTHETIC",
                "purpose_id": a.purpose,
                "recruiter_owner_id": str(foreign_user),
            },
        ).status_code
        == 422
    )
    assert (
        workspace.client.get(
            PREFIX, headers=a.headers(), params={"purpose_id": str(uuid4())}
        ).status_code
        == 403
    )
    assert (
        workspace.client.get(PREFIX, headers=a.headers(), params={"purpose_id": a.purpose}).json()[
            "items"
        ]
        == []
    )
    record = create(workspace, a, "SYNTHETIC owned")
    with workspace.connect() as connection:
        connection.execute(
            "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
            (a.tenant, a.user),
        )
    assert (
        workspace.client.get(
            PREFIX, headers=a.headers(), params={"purpose_id": a.purpose}
        ).status_code
        == 403
    )
    assert (
        workspace.client.post(
            PREFIX + "/" + record["id"],
            headers=a.headers(),
            json={"name": "denied", "purpose_id": a.purpose, "expected_revision": 1},
        ).status_code
        == 403
    )
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT name,revision FROM cv.company WHERE id=%s", (record["id"],)
        ).fetchone() == ("SYNTHETIC owned", 1)


def test_company_concurrent_create_and_revision(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    key = str(uuid4())
    body = {"name": "SYNTHETIC concurrent", "purpose_id": a.purpose}

    def submit(_: int) -> Any:
        return workspace.client.post(PREFIX, headers=a.headers(key), json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(submit, range(2)))
    assert [r.status_code for r in responses] == [201, 201]
    assert {r.json()["replayed"] for r in responses} == {True, False}
    ids = {r.json()["company"]["id"] for r in responses}
    assert len(ids) == 1
    path = PREFIX + "/" + ids.pop()

    def edit(number: int) -> Any:
        return workspace.client.post(
            path,
            headers=a.headers(),
            json={**body, "name": "SYNTHETIC edit " + str(number), "expected_revision": 1},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(edit, range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    with workspace.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.company_change").fetchone() == (2,)
        assert connection.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action LIKE 'company.%'"
        ).fetchone() == (2,)


def test_company_archive_positions_history_and_parent_guard(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    record = create(workspace, a, "SYNTHETIC parent")
    position = uuid4()
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.position VALUES(%s,%s,%s,'SYNTHETIC position',1,NULL)",
            (a.tenant, position, record["id"]),
        )
    path = PREFIX + "/" + record["id"] + "/archive"
    body = {"purpose_id": a.purpose, "expected_revision": 1}
    denied = workspace.client.post(path, headers=a.headers(), json=body)
    assert denied.status_code == 409 and denied.json()["code"] == "COMPANY_ACTIVE_POSITIONS"
    with workspace.connect() as connection:
        connection.execute(
            "UPDATE cv.position SET removed_at=clock_timestamp() WHERE id=%s", (position,)
        )
    assert workspace.client.post(path, headers=a.headers(), json=body).status_code == 200
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.position WHERE id=%s", (position,)
        ).fetchone() == (1,)
        with pytest.raises(psycopg.Error) as rejected:
            connection.execute("UPDATE cv.position SET removed_at=NULL WHERE id=%s", (position,))
        assert rejected.value.sqlstate == "P0710"


def test_company_two_configurations_and_required_missing_invalid(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    raw = json.loads(Path("infra/config/test.json").read_text(encoding="utf-8"))
    new_fields = [name for name in raw["resources"] if name.startswith("company_")]
    for name in new_fields:
        missing = json.loads(json.dumps(raw))
        del missing["resources"][name]
        with pytest.raises(ValidationError):
            Settings.model_validate(missing)
        invalid = json.loads(json.dumps(raw))
        invalid["resources"][name] = 0
        with pytest.raises(ValidationError):
            Settings.model_validate(invalid)
    invalid = json.loads(json.dumps(raw))
    invalid["resources"]["company_page_size"] = invalid["resources"]["company_max_page_size"] + 1
    with pytest.raises(ValidationError):
        Settings.model_validate(invalid)
    for name in ["SYNTHETIC a", "SYNTHETIC b", "SYNTHETIC c"]:
        create(workspace, a, name)
    baseline = workspace.client.get(
        PREFIX, headers=a.headers(), params={"purpose_id": a.purpose}
    ).json()
    assert baseline["limit"] == 20 and len(baseline["items"]) == 3
    resources = workspace.settings.resources.model_copy(
        update={
            "company_name_characters": 12,
            "company_page_size": 1,
            "company_max_page_size": 2,
            "company_location_characters": 15,
            "company_email_characters": 40,
            "company_phone_characters": 8,
            "company_search_characters": 10,
            "company_duplicate_limit": 1,
        }
    )
    alternate = Settings.model_validate(
        {**workspace.settings.model_dump(mode="json"), "resources": resources.model_dump()}
    )
    with TestClient(create_app(alternate), base_url=alternate.network.api_origin) as client:
        result = client.get(PREFIX, headers=a.headers(), params={"purpose_id": a.purpose})
        assert (
            result.status_code == 200
            and result.json()["limit"] == 1
            and len(result.json()["items"]) == 1
        )
        assert result.json()["constraints"]["name_characters"] == 12
        for field_name, value in [
            ("office_location", "x" * 16),
            ("contact_email", "synthetic-very-long-contact@company.example.invalid"),
            ("contact_phone", "+12345678"),
        ]:
            rejected = client.post(
                PREFIX,
                headers=a.headers(),
                json={"name": "SYNTHETIC ok", "purpose_id": a.purpose, field_name: value},
            )
            assert rejected.status_code == 422
            accepted = workspace.client.post(
                PREFIX,
                headers=a.headers(),
                json={"name": "SYNTHETIC ok", "purpose_id": a.purpose, field_name: value},
            )
            assert accepted.status_code == 201
        too_long_search = client.get(
            PREFIX, headers=a.headers(), params={"purpose_id": a.purpose, "q": "x" * 11}
        )
        assert too_long_search.status_code == 422
        duplicate = client.post(
            PREFIX, headers=a.headers(), json={"name": "SYNTHETIC ok", "purpose_id": a.purpose}
        )
        assert duplicate.status_code == 201
        assert len(duplicate.json()["duplicate_suggestions"]) == 1
        for _ in range(3):
            baseline_duplicate = workspace.client.post(
                PREFIX,
                headers=a.headers(),
                json={"name": "SYNTHETIC ok", "purpose_id": a.purpose},
            )
            assert baseline_duplicate.status_code == 201
        assert len(baseline_duplicate.json()["duplicate_suggestions"]) == 5
        max_page = client.get(
            PREFIX, headers=a.headers(), params={"purpose_id": a.purpose, "limit": 2}
        )
        assert max_page.status_code == 200 and len(max_page.json()["items"]) == 2
        assert (
            client.post(
                PREFIX, headers=a.headers(), json={"name": "x" * 13, "purpose_id": a.purpose}
            ).status_code
            == 422
        )
        assert (
            client.post(
                PREFIX, headers=a.headers(), json={"name": "SYNTHETIC ok", "purpose_id": a.purpose}
            ).status_code
            == 201
        )
        assert (
            client.get(
                PREFIX, headers=a.headers(), params={"purpose_id": a.purpose, "limit": 3}
            ).status_code
            == 422
        )


def test_company_interruption_rolls_back_all_related_rows(
    workspace: AuthWorkspace, authority: Authority
) -> None:
    a = authority
    service = Companies(
        Authentication(configured_database(workspace.settings), workspace.settings),
        workspace.settings.resources,
    )
    with pytest.raises(RuntimeError, match="SYNTHETIC_INTERRUPT"):
        with service.transaction(a.token, UUID(a.purpose)) as (tx, _):
            # Real mutation, then caller interruption before transaction-owner finalization.
            from psycopg.types.json import Jsonb

            tx.execute(
                "SELECT cv.company_write_v1(%s,%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    None,
                    None,
                    a.purpose,
                    uuid4(),
                    Jsonb({"name": "SYNTHETIC interrupted"}),
                    Jsonb(
                        workspace.settings.resources.model_dump(
                            include={
                                "company_name_characters",
                                "company_location_characters",
                                "company_email_characters",
                                "company_phone_characters",
                            }
                        )
                    ),
                ),
            )
            raise RuntimeError("SYNTHETIC_INTERRUPT")
    with workspace.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.company").fetchone() == (0,)
        assert connection.execute("SELECT count(*) FROM cv.company_change").fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action='company.create'"
        ).fetchone() == (0,)
    assert (
        service.command(
            "create",
            a.token,
            uuid4(),
            CompanyCreate(name="SYNTHETIC recovered", purpose_id=UUID(a.purpose)),
        ).company.revision
        == 1
    )
