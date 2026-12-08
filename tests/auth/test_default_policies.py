"""POST /staff/v1/policies/defaults: the five policies an installed workspace needs before it
can record a candidate, asked for once by its first administrator."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from conftest import AuthWorkspace
from role_business_fixture import headers

DEFAULTS = "/staff/v1/policies/defaults"
KINDS = ["source", "consent", "retention", "erasure", "resource"]


def admin_of(workspace: AuthWorkspace) -> dict[str, Any]:
    workspace.bootstrap()
    return workspace.login()


def test_an_admin_gets_all_five_once(workspace: AuthWorkspace) -> None:
    admin = admin_of(workspace)
    first = workspace.client.post(DEFAULTS, headers=headers(admin))
    assert first.status_code == 200, first.json()
    body = first.json()
    assert sorted(body["created"]) == sorted(KINDS)
    again = workspace.client.post(DEFAULTS, headers=headers(admin)).json()
    assert again["created"] == [] and {k: again[k] for k in KINDS} == {k: body[k] for k in KINDS}
    listed = workspace.client.get("/staff/v1/policies", headers=headers(admin)).json()
    live = {p["policy_id"]: p for p in listed}
    for kind in KINDS:
        record = live[body[kind]]
        assert record["kind"] == kind and not record["revoked"]
        assert datetime.fromisoformat(record["expires_at"]) > datetime.now(UTC) + timedelta(
            days=300
        )
        assert record["definition"]["synthetic_only"] is True


def test_a_candidate_can_be_recorded_with_them(workspace: AuthWorkspace) -> None:
    admin = admin_of(workspace)
    pins = workspace.client.post(DEFAULTS, headers=headers(admin)).json()
    created = workspace.client.post(
        "/staff/v1/candidates",
        headers=headers(admin),
        json={
            "display_name": "Ứng viên SYNTHETIC mặc định",
            "email": "synthetic-default@example.invalid",
            "phone": "+84 (00) 123-456",
            "source_kind": "staff_entry",
            "source_description": "SYNTHETIC attributed source assertion",
            **{f"{kind}_policy_id": pins[kind] for kind in KINDS},
            "consent_confirmed": True,
            "synthetic": True,
            "consent_expires_at": (datetime.now(UTC) + timedelta(days=5)).isoformat(),
        },
    )
    assert created.status_code == 201, created.json()


def test_a_recruiter_cannot_activate_them(workspace: AuthWorkspace) -> None:
    admin = admin_of(workspace)
    login = "synthetic-recruiter-" + uuid4().hex
    made = workspace.client.post(
        "/staff/v1/users",
        headers=headers(admin),
        json={"login_name": login, "password": workspace.password, "role": "recruiter"},
    )
    assert made.status_code == 200, made.json()
    recruiter = workspace.login(login)
    refused = workspace.client.post(DEFAULTS, headers=headers(recruiter))
    assert refused.status_code == 403, refused.json()
    listed = workspace.client.get("/staff/v1/policies", headers=headers(admin)).json()
    assert listed == []
