"""Actual in-process ASGI readiness metadata and authority-negative regressions."""

from collections.abc import Iterator
from pathlib import Path
from typing import Literal, cast

import pytest
from cv_api.app import create_app
from cv_foundation.contracts import Readiness
from cv_foundation.database import Database, configured_database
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
    assert state.capabilities["authentication"].code == "AUTH_RUNTIME_DATABASE_REQUIRED"
    assert state.capabilities["document"].code == "DOCUMENT_RUNTIME_DATABASE_REQUIRED"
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


@pytest.mark.parametrize(
    ("component", "available", "user", "storage", "auth_code", "document_code"),
    [
        (
            "api",
            False,
            "cv_runtime",
            False,
            "AUTH_RUNTIME_DATABASE_REQUIRED",
            "DOCUMENT_RUNTIME_DATABASE_REQUIRED",
        ),
        (
            "api",
            False,
            "cv_runtime",
            True,
            "AUTH_RUNTIME_DATABASE_REQUIRED",
            "DOCUMENT_RUNTIME_DATABASE_REQUIRED",
        ),
        (
            "api",
            True,
            "cv_probe",
            True,
            "AUTH_RUNTIME_DATABASE_REQUIRED",
            "DOCUMENT_RUNTIME_DATABASE_REQUIRED",
        ),
        (
            "api",
            True,
            "cv_runtime",
            False,
            "AUTH_REQUIRES_CURRENT_AUTHORITY",
            "DOCUMENT_STORAGE_CONFIGURATION_REQUIRED",
        ),
        (
            "api",
            True,
            "cv_runtime",
            True,
            "AUTH_REQUIRES_CURRENT_AUTHORITY",
            "DOCUMENT_REQUIRES_CURRENT_AUTHORITY",
        ),
        ("worker", True, "cv_runtime", True, "AUTH_API_REQUIRED", "DOCUMENT_API_REQUIRED"),
        ("worker", False, "cv_runtime", False, "AUTH_API_REQUIRED", "DOCUMENT_API_REQUIRED"),
    ],
)
def test_readiness_reasons_follow_runtime_dependencies(
    component: Literal["api", "worker"],
    available: bool,
    user: str,
    storage: bool,
    auth_code: str,
    document_code: str,
) -> None:
    from types import SimpleNamespace

    from cv_foundation.database import database_readiness

    database = SimpleNamespace(ready=lambda: available, settings=SimpleNamespace(user=user))
    state = database_readiness(
        component, cast(Database, database), document_storage_configured=storage
    )
    assert state.capabilities["authentication"].code == auth_code
    assert state.capabilities["document"].code == document_code
    assert state.capabilities["authentication"].state == "unavailable"
    assert state.capabilities["document"].state == "unavailable"
    assert state.capabilities["database"].state == ("ready" if available else "unavailable")
    assert state.ready is (available and component == "api" and user == "cv_runtime")
