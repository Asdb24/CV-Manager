"""Actual in-process ASGI readiness metadata and authority-negative regressions."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from cv_api.app import create_app
from cv_foundation.contracts import Readiness
from cv_foundation.database import configured_database
from cv_foundation.settings import Component, Profile, load_settings
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def client() -> Iterator[TestClient]:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    assert settings.dependencies.database_secret_env is None
    assert configured_database(settings) is None
    with TestClient(create_app(settings)) as instance:
        yield instance


def test_anonymous_readiness_requires_current_account_role_without_claiming_availability(
    client: TestClient,
) -> None:
    response = client.get("/ready")
    assert response.status_code == 503
    state = Readiness.model_validate(response.json())
    assert state.component == "api"
    assert state.ready is False
    assert state.implemented_dependencies == ["database"]
    assert state.capabilities["company"].model_dump() == {
        "state": "unavailable",
        "required_dependencies": ["database", "staff_authentication", "current_account_role"],
        "code": "COMPANY_DATABASE_OR_API_REQUIRED",
        "owner_phase": "07",
    }
    assert state.capabilities["database"].state == "unavailable"
    assert state.capabilities["database"].code == "DATABASE_UNAVAILABLE"
    assert state.capabilities["authentication"].state == "unavailable"
    assert state.capabilities["shell"].state == "ready"
    assert "purpose" not in state.model_dump_json()
    assert "set-cookie" not in response.headers


@pytest.mark.parametrize(
    "path",
    ["/staff/capabilities", "/auth/v1/session", "/staff/v1/access", "/staff/v1/companies"],
    ids=["staff-capabilities", "session", "role-access", "companies"],
)
@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Bearer synthetic-untrusted-readiness"}, {"X-Role": "admin"}],
    ids=["anonymous", "untrusted-bearer", "client-role-claim"],
)
def test_readiness_does_not_grant_staff_authority(
    client: TestClient, path: str, headers: dict[str, str]
) -> None:
    before = client.get("/ready", headers=headers)
    assert before.status_code == 503
    assert before.json()["ready"] is False
    assert before.json()["capabilities"]["company"]["state"] == "unavailable"

    denied = client.get(path, headers=headers)
    assert denied.status_code == 401
    assert denied.json()["code"] == "AUTH_DENIED"
    assert set(denied.json()) == {"code", "message"}
    assert "no-store" in denied.headers["cache-control"]
    assert "set-cookie" not in denied.headers
    assert not client.cookies

    after = client.get("/ready", headers=headers)
    assert after.status_code == 503
    assert after.json() == before.json()
