"""Phase 07: HTTP and transaction assertions on disposable native PostgreSQL."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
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
from cv_api.companies import Companies, CompanyError
from cv_api.time_limits import LARGE_OPERATION_TIMEOUT_MS
from cv_foundation.company_contracts import (
    CompanyCreate,
    CompanyDelete,
    CompanyDeletePreviewRequest,
)
from cv_foundation.database import Database, Transaction, configured_database
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb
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


@dataclass(repr=False)
class RoleAuthority:
    token: str = field(repr=False)
    tenant: str
    user: str

    def headers(self, key: str | None = None) -> dict[str, str]:
        return {"Authorization": "Bearer " + self.token, "Idempotency-Key": key or str(uuid4())}


def require_legacy(workspace: AuthWorkspace) -> str:
    with workspace.connect() as db:
        row = db.execute("SELECT version_num FROM public.alembic_version").fetchone()
    assert row is not None and int(str(row[0])[:4]) < 40, "EXPLICIT_PRE0040_FIXTURE_REQUIRED"
    return str(row[0])


@contextmanager
def historical_transaction(
    workspace: AuthWorkspace, a: Authority
) -> Iterator[psycopg.Connection[Any]]:
    require_legacy(workspace)
    with workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, a.token))
        assert db.execute("SELECT current_user").fetchone() == ("cv_runtime",)
        db.execute("SELECT cv.company_authorize(%s)", (a.purpose,))
        yield db
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")


def legacy_policy_command(
    workspace: AuthWorkspace, token: str, operation: str, body: dict[str, Any]
) -> dict[str, Any]:
    """Actual frozen predecessor writer, never a current HTTP request adapter."""
    require_legacy(workspace)
    digest = hashlib.sha256(
        json.dumps(body, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    with workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, token))
        row = db.execute(
            "SELECT cv.auth_policy_write(%s,%s,%s,%s)", (operation, uuid4(), digest, Jsonb(body))
        ).fetchone()
        assert row is not None
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    return dict(row[0])


def grant(workspace: AuthWorkspace, token: str, user: str, purpose: str) -> None:
    """Historical fixtures only: retain actual purpose/grant provenance."""
    result = legacy_policy_command(
        workspace,
        token,
        "purpose-grant",
        {"user_id": user, "purpose_id": purpose, "active": True, "expected_revision": 0},
    )
    assert result["active"] is True and result["revision"] == 1


def company_authority(workspace: AuthWorkspace) -> Authority:
    """Explicit old-schema authority for historical SQL fixtures only."""
    require_legacy(workspace)
    workspace.bootstrap()
    login = workspace.login()
    policy = legacy_policy_command(
        workspace,
        login["token"],
        "policy-activate",
        {
            "kind": "purpose",
            "version": "synthetic-company-purpose-v1",
            "expires_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": "SYNTHETIC historical company tests",
            },
        },
    )
    identity = login["identity"]
    purpose = str(policy["policy_id"])
    grant(workspace, login["token"], identity["user_id"], purpose)
    return Authority(login["token"], purpose, identity["tenant_id"], identity["user_id"])


def role_authority(workspace: AuthWorkspace) -> RoleAuthority:
    workspace.bootstrap()
    login = workspace.login()
    response = workspace.client.get(
        "/staff/v1/access", headers={"Authorization": "Bearer " + login["token"]}
    )
    assert response.status_code == 200
    assert response.json()["identity"] == login["identity"]
    assert "company.write" in response.json()["permissions"]
    identity = login["identity"]
    return RoleAuthority(login["token"], identity["tenant_id"], identity["user_id"])


def disable_staff(workspace: AuthWorkspace, admin: RoleAuthority, user: str) -> None:
    set_staff_active(workspace, admin, user, False)


def set_staff_active(
    workspace: AuthWorkspace, admin: RoleAuthority, user: str, active: bool
) -> None:
    """Server-authorized account update with actual paginated record/revision."""
    access = workspace.client.get("/staff/v1/access", headers=admin.headers())
    assert access.status_code == 200 and "staff.manage" in access.json()["permissions"]
    bounds = access.json()["constraints"]
    after = None
    seen: set[str] = set()
    while True:
        page = workspace.client.get(
            "/staff/v1/users",
            headers=admin.headers(),
            params={} if after is None else {"after": after},
        )
        assert page.status_code == 200
        records = page.json()
        assert len(records) <= bounds["page_size"]
        for record in records:
            assert record["user_id"] not in seen
            seen.add(record["user_id"])
            if record["user_id"] == user:
                response = workspace.client.post(
                    "/staff/v1/users/" + user,
                    headers=admin.headers(),
                    json={
                        "expected_revision": record["revision"],
                        "role": record["role"],
                        "active": active,
                    },
                )
                assert response.status_code == 200 and response.json()["active"] is active
                assert response.json()["revision"] == record["revision"] + 1
                return
        assert len(records) == bounds["page_size"] and records and len(seen) < bounds["staff_limit"]
        after = records[-1]["user_id"]


@pytest.fixture
def authority(workspace: AuthWorkspace) -> RoleAuthority:
    return role_authority(workspace)


def create(workspace: AuthWorkspace, a: RoleAuthority, name: str, **fields: Any) -> dict[str, Any]:
    response = workspace.client.post(PREFIX, headers=a.headers(), json={"name": name, **fields})
    assert response.status_code == 201, response.json().get("code")
    return dict(response.json()["company"])


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_company_http_history_duplicates_revision_and_archive(
    workspace: AuthWorkspace,
    authority: RoleAuthority,
) -> None:
    a = authority
    key = str(uuid4())
    body = {
        "name": "  Công ty MẪU  ",
        "office_location": "Hà Nội",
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
    assert workspace.client.get(path, headers=a.headers(), params={}).json() == record
    change = {"name": "Tên mới", "expected_revision": 1}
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
        json={"expected_revision": 2},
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
    page = workspace.client.get(PREFIX, headers=a.headers(), params={}).json()
    assert [item["id"] for item in page["items"]] == [duplicate.json()["company"]["id"]]
    all_page = workspace.client.get(
        PREFIX, headers=a.headers(), params={"include_archived": True}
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
    workspace: AuthWorkspace, authority: RoleAuthority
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
        response = workspace.client.get(PREFIX, headers=a.headers(), params={"q": query})
        assert response.status_code == 200 and len(response.json()["items"]) == expected


def test_company_validation_owner_and_no_tenant_input(
    workspace: AuthWorkspace, authority: RoleAuthority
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
            PREFIX, headers=a.headers(), json={"name": "SYNTHETIC", **bad}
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
            workspace.client.get(PREFIX, headers=a.headers(), params={**params}).status_code == 422
        )
    assert (
        workspace.client.get(
            PREFIX,
            headers={**a.headers(), "X-Tenant-ID": a.tenant},
            params={},
        ).status_code
        == 403
    )
    assert workspace.client.get(PREFIX, params={}).status_code == 401
    assert (
        workspace.client.post(
            PREFIX,
            headers={"Authorization": "Bearer " + a.token},
            json={"name": "SYNTHETIC"},
        ).status_code
        == 422
    )
    with workspace.connect() as connection:
        assert connection.execute("SELECT count(*) FROM cv.company").fetchone() == (0,)


def test_company_foreign_tenant_retired_input_and_membership_revocation(
    workspace: AuthWorkspace, authority: RoleAuthority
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
    assert workspace.client.get(path, headers=a.headers(), params={}).status_code == 404
    for suffix, body in [
        ("", {"name": "bad", "expected_revision": 1}),
        ("/archive", {"expected_revision": 1}),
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
                "recruiter_owner_id": str(foreign_user),
            },
        ).status_code
        == 422
    )
    assert (
        workspace.client.get(
            PREFIX, headers=a.headers(), params={"purpose_id": str(uuid4())}
        ).status_code
        == 422
    )
    assert workspace.client.get(PREFIX, headers=a.headers(), params={}).json()["items"] == []
    record = create(workspace, a, "SYNTHETIC owned")
    with workspace.connect() as connection:
        connection.execute(
            "UPDATE cv.membership SET active=false WHERE (tenant_id,user_id)=(%s,%s)",
            (a.tenant, a.user),
        )
    # An inactive membership ends the session: 401 makes the desktop sign out.
    assert workspace.client.get(PREFIX, headers=a.headers(), params={}).status_code == 401
    assert (
        workspace.client.post(
            PREFIX + "/" + record["id"],
            headers=a.headers(),
            json={"name": "denied", "expected_revision": 1},
        ).status_code
        == 401
    )
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT name,revision FROM cv.company WHERE id=%s", (record["id"],)
        ).fetchone() == ("SYNTHETIC owned", 1)


def test_company_concurrent_create_and_revision(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    key = str(uuid4())
    body = {"name": "SYNTHETIC concurrent"}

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
    workspace: AuthWorkspace, authority: RoleAuthority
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
    body = {"expected_revision": 1}
    denied = workspace.client.post(path, headers=a.headers(), json=body)
    assert denied.status_code == 409 and denied.json()["code"] == "COMPANY_ACTIVE_POSITIONS"
    assert (
        denied.json()["message"] == "Công ty còn vị trí đang hoạt động. "
        "Lưu trữ từng vị trí của công ty trước, rồi lưu trữ công ty."
    )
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
    workspace: AuthWorkspace, authority: RoleAuthority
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
    baseline = workspace.client.get(PREFIX, headers=a.headers(), params={}).json()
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
        result = client.get(PREFIX, headers=a.headers(), params={})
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
                json={"name": "SYNTHETIC ok", field_name: value},
            )
            assert rejected.status_code == 422
            accepted = workspace.client.post(
                PREFIX,
                headers=a.headers(),
                json={"name": "SYNTHETIC ok", field_name: value},
            )
            assert accepted.status_code == 201
        too_long_search = client.get(PREFIX, headers=a.headers(), params={"q": "x" * 11})
        assert too_long_search.status_code == 422
        duplicate = client.post(PREFIX, headers=a.headers(), json={"name": "SYNTHETIC ok"})
        assert duplicate.status_code == 201
        assert len(duplicate.json()["duplicate_suggestions"]) == 1
        for _ in range(3):
            baseline_duplicate = workspace.client.post(
                PREFIX,
                headers=a.headers(),
                json={"name": "SYNTHETIC ok"},
            )
            assert baseline_duplicate.status_code == 201
        assert len(baseline_duplicate.json()["duplicate_suggestions"]) == 5
        max_page = client.get(PREFIX, headers=a.headers(), params={"limit": 2})
        assert max_page.status_code == 200 and len(max_page.json()["items"]) == 2
        assert client.post(PREFIX, headers=a.headers(), json={"name": "x" * 13}).status_code == 422
        assert (
            client.post(PREFIX, headers=a.headers(), json={"name": "SYNTHETIC ok"}).status_code
            == 201
        )
        assert client.get(PREFIX, headers=a.headers(), params={"limit": 3}).status_code == 422


def test_company_interruption_rolls_back_all_related_rows(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    service = Companies(
        Authentication(configured_database(workspace.settings), workspace.settings),
        workspace.settings.resources,
    )
    with pytest.raises(RuntimeError, match="SYNTHETIC_INTERRUPT"):
        with service.transaction(a.token) as (tx, _):
            # Real mutation, then caller interruption before transaction-owner finalization.

            tx.execute(
                "SELECT cv.company_write_v2(%s,%s,%s,%s,%s,%s)",
                (
                    "create",
                    None,
                    None,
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
            CompanyCreate(name="SYNTHETIC recovered"),
        ).company.revision
        == 1
    )


def test_closed_session_is_401_on_every_domain_route(workspace: AuthWorkspace) -> None:
    """A dead session must sign the desktop out; 403 would leave it stuck."""
    a = role_authority(workspace)
    record = create(workspace, a, "SYNTHETIC session close")
    closed = workspace.client.post("/auth/v1/logout", headers=a.headers())
    assert closed.status_code == 200
    routes = [
        PREFIX,
        PREFIX + "/" + record["id"],
        PREFIX + "/" + record["id"] + "/positions",
        "/staff/v1/candidates",
        "/staff/v1/applications",
    ]
    for path in routes:
        response = workspace.client.get(path, headers=a.headers())
        assert response.status_code == 401, (path, response.json().get("code"))
        assert response.json()["code"] == "AUTH_DENIED"


def test_company_permanent_delete_rules_replay_and_history(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    a = authority
    kept = create(workspace, a, "SYNTHETIC untouched")
    create_key = str(uuid4())
    create_body = {
        "name": "SYNTHETIC delete active",
        "office_location": "Hà Nội",
        "contact_email": "delete-me@company.example.invalid",
        "contact_phone": "+84 24 0000 1111",
    }
    created = workspace.client.post(PREFIX, headers=a.headers(create_key), json=create_body)
    assert created.status_code == 201, created.json().get("code")
    active = created.json()["company"]
    active_path = PREFIX + "/" + active["id"]
    edited = workspace.client.post(
        active_path,
        headers=a.headers(),
        json={"name": "SYNTHETIC delete active edited", "expected_revision": 1},
    )
    assert edited.status_code == 200 and edited.json()["company"]["revision"] == 2

    stale = workspace.client.post(
        active_path + "/delete",
        headers=a.headers(),
        json={"expected_revision": 1, "positions": 0, "applications": 0},
    )
    assert stale.status_code == 409 and stale.json()["code"] == "COMPANY_REVISION_CONFLICT"

    delete_key = str(uuid4())
    deleted = workspace.client.post(
        active_path + "/delete",
        headers=a.headers(delete_key),
        json={"expected_revision": 2, "positions": 0, "applications": 0},
    )
    assert deleted.status_code == 200, deleted.json().get("code")
    assert deleted.json() == {"id": active["id"], "replayed": False}
    assert workspace.client.get(active_path, headers=a.headers()).status_code == 404

    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (active["id"],)
        ).fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.company_change WHERE company_id=%s", (active["id"],)
        ).fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.audit_event "
            "WHERE action='company.delete' AND record_id=%s AND scope_id IS NULL",
            (active["id"],),
        ).fetchone() == (1,)
        assert connection.execute(
            "SELECT count(*) FROM cv.company_change WHERE company_id=%s", (kept["id"],)
        ).fetchone() == (1,)
        connection.execute("SAVEPOINT sp_immutable_delete")
        with pytest.raises(psycopg.errors.CheckViolation):
            connection.execute("DELETE FROM cv.company_change")
        connection.execute("ROLLBACK TO SAVEPOINT sp_immutable_delete")
        connection.execute("SAVEPOINT sp_immutable_update")
        with pytest.raises(psycopg.errors.CheckViolation):
            connection.execute(
                "UPDATE cv.company_change SET action='update' WHERE company_id=%s",
                (kept["id"],),
            )
        connection.execute("ROLLBACK TO SAVEPOINT sp_immutable_update")

    replay = workspace.client.post(
        active_path + "/delete",
        headers=a.headers(delete_key),
        json={"expected_revision": 2, "positions": 0, "applications": 0},
    )
    assert replay.status_code == 200
    assert replay.json() == {"id": active["id"], "replayed": True}

    conflict_revision = workspace.client.post(
        active_path + "/delete",
        headers=a.headers(delete_key),
        json={"expected_revision": 1, "positions": 0, "applications": 0},
    )
    assert (
        conflict_revision.status_code == 409
        and conflict_revision.json()["code"] == "IDEMPOTENCY_CONFLICT"
    )

    conflict_other = workspace.client.post(
        PREFIX + "/" + kept["id"] + "/delete",
        headers=a.headers(delete_key),
        json={"expected_revision": 2, "positions": 0, "applications": 0},
    )
    assert (
        conflict_other.status_code == 409
        and conflict_other.json()["code"] == "IDEMPOTENCY_CONFLICT"
    )

    gone = workspace.client.post(
        active_path + "/delete",
        headers=a.headers(),
        json={"expected_revision": 2, "positions": 0, "applications": 0},
    )
    assert gone.status_code == 404 and gone.json()["code"] == "COMPANY_NOT_FOUND"

    old_create = workspace.client.post(PREFIX, headers=a.headers(create_key), json=create_body)
    assert old_create.status_code == 404 and old_create.json()["code"] == "COMPANY_NOT_FOUND"
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (active["id"],)
        ).fetchone() == (0,)

    archived_company = create(workspace, a, "SYNTHETIC delete archived")
    archived_path = PREFIX + "/" + archived_company["id"]
    archived_res = workspace.client.post(
        archived_path + "/archive",
        headers=a.headers(),
        json={"expected_revision": 1},
    )
    assert archived_res.status_code == 200
    deleted_archived = workspace.client.post(
        archived_path + "/delete",
        headers=a.headers(),
        json={"expected_revision": 2, "positions": 0, "applications": 0},
    )
    assert deleted_archived.status_code == 200
    assert deleted_archived.json() == {"id": archived_company["id"], "replayed": False}
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (archived_company["id"],)
        ).fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.company_change WHERE company_id=%s",
            (archived_company["id"],),
        ).fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.audit_event "
            "WHERE action='company.delete' AND record_id=%s AND scope_id IS NULL",
            (archived_company["id"],),
        ).fetchone() == (1,)

    expected_changed_message = (
        "Công ty vừa có thêm vị trí hoặc hồ sơ ứng tuyển. Xem lại số liệu rồi xác nhận lại."
    )
    with_position = create(workspace, a, "SYNTHETIC has active position")
    position_id = uuid4()
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
            "VALUES(%s,%s,%s,'SYNTHETIC position',1)",
            (a.tenant, position_id, with_position["id"]),
        )
    refused_active = workspace.client.post(
        PREFIX + "/" + with_position["id"] + "/delete",
        headers=a.headers(),
        json={"expected_revision": 1, "positions": 0, "applications": 0},
    )
    assert refused_active.status_code == 409
    assert refused_active.json()["code"] == "COMPANY_CONTENTS_CHANGED"
    assert refused_active.json()["message"] == expected_changed_message
    assert refused_active.json()["action"] == "reload_current_revision"

    deleted_active_pos = workspace.client.post(
        PREFIX + "/" + with_position["id"] + "/delete",
        headers=a.headers(),
        json={"expected_revision": 1, "positions": 1, "applications": 0},
    )
    assert deleted_active_pos.status_code == 200
    assert deleted_active_pos.json() == {"id": with_position["id"], "replayed": False}
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (with_position["id"],)
        ).fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.position WHERE id=%s", (position_id,)
        ).fetchone() == (0,)

    with_archived_pos = create(workspace, a, "SYNTHETIC has archived position")
    archived_pos_id = uuid4()
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision,removed_at) "
            "VALUES(%s,%s,%s,'SYNTHETIC archived position',1,clock_timestamp())",
            (a.tenant, archived_pos_id, with_archived_pos["id"]),
        )
    archived_with_pos = workspace.client.post(
        PREFIX + "/" + with_archived_pos["id"] + "/archive",
        headers=a.headers(),
        json={"expected_revision": 1},
    )
    assert archived_with_pos.status_code == 200
    refused_archived = workspace.client.post(
        PREFIX + "/" + with_archived_pos["id"] + "/delete",
        headers=a.headers(),
        json={"expected_revision": 2, "positions": 0, "applications": 0},
    )
    assert refused_archived.status_code == 409
    assert refused_archived.json()["code"] == "COMPANY_CONTENTS_CHANGED"
    assert refused_archived.json()["message"] == expected_changed_message
    assert refused_archived.json()["action"] == "reload_current_revision"

    deleted_archived_pos = workspace.client.post(
        PREFIX + "/" + with_archived_pos["id"] + "/delete",
        headers=a.headers(),
        json={"expected_revision": 2, "positions": 1, "applications": 0},
    )
    assert deleted_archived_pos.status_code == 200
    assert deleted_archived_pos.json() == {"id": with_archived_pos["id"], "replayed": False}
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (with_archived_pos["id"],)
        ).fetchone() == (0,)
        assert connection.execute(
            "SELECT count(*) FROM cv.position WHERE id=%s", (archived_pos_id,)
        ).fetchone() == (0,)

    foreign_tenant, foreign_company = uuid4(), uuid4()
    with workspace.connect() as connection:
        connection.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,'SYNTHETIC foreign delete')",
            (foreign_tenant, str(foreign_tenant)),
        )
        connection.execute(
            "INSERT INTO cv.company(tenant_id,id,name,revision) "
            "VALUES(%s,%s,'SYNTHETIC foreign',1)",
            (foreign_tenant, foreign_company),
        )
    foreign_delete = workspace.client.post(
        PREFIX + "/" + str(foreign_company) + "/delete",
        headers=a.headers(),
        json={"expected_revision": 1, "positions": 0, "applications": 0},
    )
    assert (
        foreign_delete.status_code == 404 and foreign_delete.json()["code"] == "COMPANY_NOT_FOUND"
    )
    with workspace.connect() as connection:
        assert connection.execute(
            "SELECT count(*) FROM cv.company WHERE id=%s", (foreign_company,)
        ).fetchone() == (1,)


def test_delete_preview_counts_assessments_proposals_and_matches_deleted_rows(
    workspace: AuthWorkspace,
) -> None:
    from test_ai_proposal_sql import completed_proposal
    from test_applications import checked, setup_recruitment
    from test_assessments import write
    from test_screening import add, app_id, open_run
    from test_staff_chat import sent

    r = setup_recruitment(workspace)
    company_id = str(r.position["company_id"])
    company = checked(workspace.client.get(f"{PREFIX}/{company_id}", headers=r.admin.headers()))
    application = r.create()
    run = checked(open_run(r), 201)["run"]["id"]
    checked(add(r, run, application))

    completed_proposal(r, application, level=3)
    completed_proposal(r, application, level=4)
    checked(write(r, application, 3, expected=0), 201)
    checked(write(r, application, 4, expected=1, reason="Cập nhật lần 2 (hư cấu)"), 201)
    checked(write(r, application, 5, expected=2, reason="Cập nhật lần 3 (hư cấu)"), 201)
    sent(
        r,
        r.recruiter,
        r.recruiter.user,
        "Trao đổi hồ sơ trước khi xóa (hư cấu)",
        application=app_id(application),
    )

    preview = checked(
        workspace.client.post(
            PREFIX + "/delete-preview",
            headers={"Authorization": "Bearer " + r.admin.token},
            json={"company_ids": [company_id]},
        )
    )
    assert preview["companies"] == [
        {
            "id": company_id,
            "name": company["name"],
            "revision": company["revision"],
            "positions": 1,
            "applications": 1,
            "unsupported": False,
        }
    ]
    assert preview["totals"] == {
        "positions": 1,
        "applications": 1,
        "screening_runs": 1,
        "assessments": 1,
        "ai_proposals": 2,
        "messages": 1,
        "people": 1,
    }
    assert preview["leaving"] == [
        {"id": r.candidate["id"], "revision": r.candidate["revision"]},
    ]

    def counts() -> dict[str, int]:
        with workspace.connect() as db:
            db.execute("SET LOCAL ROLE cv_guard")
            row = db.execute(
                "SELECT (SELECT count(*) FROM cv.position),"
                "(SELECT count(*) FROM cv.application),"
                "(SELECT count(*) FROM cv.screening_run),"
                "(SELECT count(DISTINCT application_id) FROM cv.assessment),"
                "(SELECT count(*) FROM cv.assessment),"
                "(SELECT count(*) FROM cv.ai_assessment_proposal),"
                "(SELECT count(*) FROM cv.support_message)"
            ).fetchone()
        assert row is not None
        return dict(
            zip(
                (
                    "positions",
                    "applications",
                    "screening_runs",
                    "assessments",
                    "assessment_rows",
                    "ai_proposals",
                    "messages",
                ),
                (int(value) for value in row),
                strict=True,
            )
        )

    before = counts()
    assert before["assessment_rows"] == 3 and before["ai_proposals"] == 2
    deleted = checked(
        workspace.client.post(
            f"{PREFIX}/{company_id}/delete",
            headers=r.admin.headers(),
            json={"expected_revision": company["revision"], "positions": 1, "applications": 1},
        )
    )
    assert deleted == {"id": company_id, "replayed": False}
    after = counts()
    for key in (
        "positions",
        "applications",
        "screening_runs",
        "assessments",
        "ai_proposals",
        "messages",
    ):
        assert before[key] - after[key] == preview["totals"][key], key
    assert after["assessment_rows"] == 0


def test_company_delete_statement_timeout_is_scoped_to_delete_transaction(
    workspace: AuthWorkspace, authority: RoleAuthority, monkeypatch: pytest.MonkeyPatch
) -> None:
    a = authority
    first = create(workspace, a, "SYNTHETIC delete timeout commit")
    second = create(workspace, a, "SYNTHETIC delete timeout rollback")
    base_db = configured_database(workspace.settings)
    assert base_db is not None
    limited = Database(
        base_db.settings.model_copy(
            update={
                "connection_limit": 1,
                "statement_timeout_ms": 5000,
                "lock_timeout_ms": 4000,
            }
        )
    )
    api = Companies(Authentication(limited, workspace.settings), workspace.settings.resources)
    observed: list[tuple[int, str, str]] = []
    original_execute = Transaction.execute

    def spy_execute(tx: Transaction, statement: str, parameters: Any = None) -> Any:
        if "company_delete_v2" in statement:
            row = original_execute(
                tx,
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')",
            ).fetchone()
            assert row is not None
            observed.append((int(row[0]), str(row[1]), str(row[2])))
        return original_execute(tx, statement, parameters)

    monkeypatch.setattr(Transaction, "execute", spy_execute)
    try:
        result = api.delete(
            a.token,
            uuid4(),
            UUID(first["id"]),
            CompanyDelete(expected_revision=1, positions=0, applications=0),
        )
        assert str(result.id) == first["id"] and result.replayed is False
        assert len(observed) == 1
        delete_pid, inside_stmt, inside_lock = observed[0]
        assert inside_stmt == str(LARGE_OPERATION_TIMEOUT_MS)
        assert inside_lock == "4000"

        with api.transaction(a.token) as (tx, _):
            after_commit = tx.execute(
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')"
            ).fetchone()
        assert after_commit == (delete_pid, "5000", "4000")

        with pytest.raises(CompanyError) as conflict:
            api.delete(
                a.token,
                uuid4(),
                UUID(second["id"]),
                CompanyDelete(expected_revision=99, positions=0, applications=0),
            )
        assert conflict.value.record.code == "COMPANY_REVISION_CONFLICT"

        with api.transaction(a.token) as (tx, _):
            after_rollback = tx.execute(
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')"
            ).fetchone()
        assert after_rollback == (delete_pid, "5000", "4000")
    finally:
        limited.close()


def test_company_delete_preview_statement_timeout_is_scoped_to_preview_transaction(
    workspace: AuthWorkspace, authority: RoleAuthority, monkeypatch: pytest.MonkeyPatch
) -> None:
    a = authority
    first = create(workspace, a, "SYNTHETIC preview timeout commit")
    base_db = configured_database(workspace.settings)
    assert base_db is not None
    limited = Database(
        base_db.settings.model_copy(
            update={
                "connection_limit": 1,
                "statement_timeout_ms": 5000,
                "lock_timeout_ms": 4000,
            }
        )
    )
    api = Companies(Authentication(limited, workspace.settings), workspace.settings.resources)
    observed: list[tuple[int, str, str]] = []
    original_execute = Transaction.execute

    def spy_execute(tx: Transaction, statement: str, parameters: Any = None) -> Any:
        if "company_delete_preview_v1" in statement:
            row = original_execute(
                tx,
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')",
            ).fetchone()
            assert row is not None
            observed.append((int(row[0]), str(row[1]), str(row[2])))
        return original_execute(tx, statement, parameters)

    monkeypatch.setattr(Transaction, "execute", spy_execute)
    try:
        preview = api.delete_preview(
            a.token,
            CompanyDeletePreviewRequest(company_ids=[UUID(first["id"])]),
        )
        assert [str(item.id) for item in preview.companies] == [first["id"]]
        assert len(observed) == 1
        preview_pid, inside_stmt, inside_lock = observed[0]
        assert inside_stmt == str(LARGE_OPERATION_TIMEOUT_MS)
        assert inside_lock == "4000"

        with api.transaction(a.token) as (tx, _):
            after_commit = tx.execute(
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')"
            ).fetchone()
        assert after_commit == (preview_pid, "5000", "4000")

        with pytest.raises(CompanyError) as invalid:
            api.delete_preview(
                a.token,
                CompanyDeletePreviewRequest.model_construct(company_ids=[]),
            )
        assert invalid.value.record.code == "COMPANY_INPUT_INVALID"

        with api.transaction(a.token) as (tx, _):
            after_rollback = tx.execute(
                "SELECT pg_backend_pid(),"
                " (SELECT setting FROM pg_settings WHERE name='statement_timeout'),"
                " (SELECT setting FROM pg_settings WHERE name='lock_timeout')"
            ).fetchone()
        assert after_rollback == (preview_pid, "5000", "4000")
    finally:
        limited.close()
