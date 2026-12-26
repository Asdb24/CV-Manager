import asyncio
import json
from pathlib import Path
from typing import Any

import pytest
from cv_api.app import create_app
from cv_api.auth_boundary import GUARDED_HEADERS, AuthenticationBoundary
from cv_foundation.settings import (
    Component,
    Profile,
    Settings,
    client_projection,
    load_settings,
    origin_parts,
)
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.types import Message, Receive, Scope, Send

ROOT = Path(__file__).resolve().parents[2]


def raw_config() -> dict[str, Any]:
    raw: dict[str, Any] = json.loads((ROOT / "infra/config/test.json").read_text(encoding="utf-8"))
    return raw


@pytest.mark.parametrize("profile", [Profile.DEVELOPMENT, Profile.TEST])
@pytest.mark.parametrize("component", list(Component))
def test_explicit_valid_configuration(profile: Profile, component: Component) -> None:
    config = load_settings(ROOT / f"infra/config/{profile}.json", profile, component)
    assert config.profile == profile
    assert config.local_ai.peak_working_set_bytes == 5368709120
    assert config.local_ai.enabled is (profile == Profile.DEVELOPMENT)


@pytest.mark.parametrize(
    "field", ["profile", "realm", "execution_mode", "resources", "network", "privacy"]
)
def test_missing_required(field: str) -> None:
    raw = raw_config()
    del raw[field]
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)


@pytest.mark.parametrize(
    "case",
    [
        "profile",
        "mode",
        "origin",
        "cors",
        "tls",
        "redirect",
        "memory",
        "page_size",
        "real_data",
        "port",
        "path",
    ],
)
def test_invalid_configurations(case: str) -> None:
    raw = raw_config()
    if case == "profile":
        raw["profile"] = "unknown"
    elif case == "mode":
        raw["execution_mode"] = "connected"
    elif case == "origin":
        raw["network"]["api_origin"] = "http://0.0.0.0:8237"
    elif case == "cors":
        raw["network"]["cors_origins"] = ["*"]
    elif case == "tls":
        raw["network"]["tls_verify"] = False
    elif case == "redirect":
        raw["network"]["redirect_policy"] = "follow"
    elif case == "memory":
        raw["local_ai"]["peak_working_set_bytes"] += 1
    elif case == "page_size":
        raw["resources"]["public_page_size"] = 0
    elif case == "real_data":
        raw["privacy"]["real_onboarding_approved"] = True
    elif case == "port":
        raw["network"]["api_binding"]["port"] += 1
    elif case == "path":
        raw["network"]["api_origin"] += "/private"
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)


def server_realm_config(profile: Profile) -> dict[str, Any]:
    raw = raw_config()
    raw["profile"] = profile
    raw["realm"] = "server"
    raw["execution_mode"] = "connected"
    raw["network"]["api_origin"] = "https://synthetic-api.example.invalid"
    raw["network"]["approved_server_origin"] = raw["network"]["api_origin"]
    raw["network"]["web_origin"] = "https://synthetic-jobs.example.invalid"
    raw["network"]["cors_origins"] = [
        raw["network"]["desktop_origin"],
        raw["network"]["native_desktop_origin"],
        raw["network"]["web_origin"],
    ]
    # Environment-variable name only; this fixture contains no credential.
    raw["dependencies"]["database_secret_env"] = "SYNTHETIC_DATABASE_URL"  # noqa: S105
    raw["dependencies"]["document_root"] = "C:/synthetic-documents"
    raw["release_manifest"] = None if profile == Profile.SERVER else "synthetic-release.json"
    return raw


@pytest.mark.parametrize("profile", [Profile.SERVER, Profile.CONNECTED])
def test_server_realm_rejects_local_ai(profile: Profile) -> None:
    raw = server_realm_config(profile)
    raw["local_ai"]["enabled"] = False
    assert Settings.model_validate(raw).realm == "server"
    raw["local_ai"]["enabled"] = True
    with pytest.raises(ValidationError, match="SERVER_LOCAL_AI_FORBIDDEN"):
        Settings.model_validate(raw)


def test_local_realm_may_enable_local_ai() -> None:
    raw = raw_config()
    raw["local_ai"]["enabled"] = True
    assert Settings.model_validate(raw).local_ai.enabled is True


def test_explicit_profile_not_inferred() -> None:
    with pytest.raises(ValueError, match="EXPLICIT_PROFILE_MISMATCH"):
        load_settings(ROOT / "infra/config/test.json", Profile.DEVELOPMENT, Component.API)


@pytest.mark.parametrize("profile", [Profile.STANDALONE, Profile.SERVER, Profile.CONNECTED])
@pytest.mark.parametrize("component", list(Component))
def test_release_component_matrix_and_manifest(
    tmp_path: Path, profile: Profile, component: Component
) -> None:
    raw = raw_config()
    raw["profile"] = profile
    if profile != Profile.STANDALONE:
        raw["realm"] = "server"
        raw["execution_mode"] = "connected"
        raw["network"]["api_origin"] = "https://synthetic-api.example.invalid"
        raw["network"]["approved_server_origin"] = raw["network"]["api_origin"]
        raw["network"]["web_origin"] = "https://synthetic-jobs.example.invalid"
        raw["network"]["cors_origins"] = [
            raw["network"]["desktop_origin"],
            raw["network"]["native_desktop_origin"],
            raw["network"]["web_origin"],
        ]
        # Environment-variable name only; this fixture contains no credential.
        raw["dependencies"]["database_secret_env"] = "SYNTHETIC_DATABASE_URL"  # noqa: S105
        raw["dependencies"]["document_root"] = str(tmp_path / "synthetic-documents")
    manifest = tmp_path / "release.json"
    if profile != Profile.SERVER:
        manifest.write_text(
            json.dumps(
                {
                    "manifest_version": "synthetic-v1",
                    "release_kind": "portable",
                    "owner": "native-release",
                }
            ),
            encoding="utf-8",
        )
        raw["release_manifest"] = str(manifest)
    config = tmp_path / "config.json"
    config.write_text(json.dumps(raw), encoding="utf-8")
    allowed = (
        (profile == Profile.STANDALONE and component != Component.WEB)
        or (
            profile == Profile.SERVER
            and component in {Component.WEB, Component.API, Component.WORKER}
        )
        or (profile == Profile.CONNECTED and component in {Component.DESKTOP, Component.LOCAL_AI})
    )
    if not allowed:
        with pytest.raises(ValueError, match="COMPONENT_PROFILE_INCOMPATIBLE"):
            load_settings(config, profile, component)
        return
    settings = load_settings(config, profile, component)
    assert client_projection(settings).release_kind == (
        None if profile == Profile.SERVER else "portable"
    )
    if profile != Profile.SERVER:
        manifest.write_text(
            json.dumps(
                {
                    "manifest_version": "synthetic-v1",
                    "release_kind": "installed",
                    "owner": "native-release",
                }
            ),
            encoding="utf-8",
        )
        assert (
            client_projection(load_settings(config, profile, component)).release_kind == "installed"
        )
        manifest.write_text(
            '{"manifest_version":"synthetic-v1","release_kind":"standalone","owner":"native-release"}',
            encoding="utf-8",
        )
        with pytest.raises(ValidationError):
            load_settings(config, profile, component)


@pytest.mark.parametrize(
    "case",
    [
        "zero-origin-port",
        "origin-whitespace",
        "empty-temp-path",
        "invalid-secret-name",
        "shutdown-units",
    ],
)
def test_operational_boundary_validation(case: str) -> None:
    raw = raw_config()
    if case == "zero-origin-port":
        raw["network"]["api_origin"] = "http://127.0.0.1:0"
    elif case == "origin-whitespace":
        raw["network"]["api_origin"] = " " + raw["network"]["api_origin"]
    elif case == "empty-temp-path":
        raw["dependencies"]["temporary_root"] = ""
    elif case == "invalid-secret-name":
        # Deliberately invalid environment-variable name, never an operational secret.
        raw["dependencies"]["database_secret_env"] = "ENV-NAME-INVALID"  # noqa: S105
    else:
        raw["network"]["shutdown_timeout_ms"] = 1
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)


def test_projection_has_no_secret_or_private_runtime_value() -> None:
    value = client_projection(
        load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.DESKTOP)
    ).model_dump()
    assert (
        not {
            "dependencies",
            "resources",
            "database_secret_env",
            "temporary_root",
            "startup_authority",
            "privacy",
        }
        & value.keys()
    )
    assert value["release_kind"] is None


def test_public_staff_authority_and_safe_errors() -> None:
    config = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    with TestClient(create_app(config)) as client:
        assert client.get("/live").json() == {"component": "api", "alive": True}
        unavailable = client.get("/ready")
        assert unavailable.status_code == 503
        assert unavailable.json()["ready"] is False
        assert unavailable.json()["capabilities"]["document"]["state"] == "unavailable"
        assert unavailable.json()["implemented_dependencies"] == ["database"]
        assert unavailable.json()["capabilities"]["database"]["state"] == "unavailable"
        # The test profile turns local AI off; readiness says so without touching any model.
        assert unavailable.json()["capabilities"]["local_ai"]["state"] == "unavailable"
        assert unavailable.json()["capabilities"]["local_ai"]["code"] == "AI_DISABLED"
        for token in [None, "synthetic-untrusted-token"]:
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            assert client.get("/staff/capabilities", headers=headers).status_code == 401
        assert client.get("/public/capabilities").json() == {
            "jobs": "unavailable",
            "applications": "unavailable",
            "code": "PUBLIC_FEATURES_NOT_IMPLEMENTED",
        }
        assert (
            client.get("/public/jobs", headers={"X-Tenant": "synthetic-agency-b"}).status_code
            == 503
        )
        bad = client.post("/public/applications", json={"cv_text": "SYNTHETIC_SECRET_TEXT"})
        assert bad.status_code == 422
        assert "SYNTHETIC_SECRET_TEXT" not in bad.text
        assert "input" not in bad.json()


def test_exact_native_origin_and_foreign_origin_denied() -> None:
    config = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    with TestClient(create_app(config)) as client:
        allowed = client.get("/live", headers={"Origin": config.network.native_desktop_origin})
        assert (
            allowed.headers["access-control-allow-origin"] == config.network.native_desktop_origin
        )
        denied = client.get(
            "/live", headers={"Origin": "https://synthetic-foreign.example.invalid"}
        )
        assert "access-control-allow-origin" not in denied.headers


def test_unconfigured_local_tls_and_port_collision_rejected() -> None:
    raw = raw_config()
    raw["network"]["ai_origin"] = raw["network"]["ai_origin"].replace("http:", "https:")
    with pytest.raises(ValidationError, match="OWNED_LOOPBACK_REQUIRED"):
        Settings.model_validate(raw)


def test_canonical_and_ipv6_endpoint_projection() -> None:
    assert origin_parts("http://127.0.0.1") == ("http", "127.0.0.1", 80)
    assert origin_parts("http://[::1]:8127") == ("http", "::1", 8127)
    for invalid in [
        "HTTP://127.0.0.1:8127",
        "http://127.0.0.1:08127",
        "https://SYNTHETIC.example.invalid",
    ]:
        with pytest.raises(ValueError, match="CANONICAL_ORIGIN_REQUIRED"):
            origin_parts(invalid)
    raw = raw_config()
    raw["network"]["ai_origin"] = raw["network"]["worker_origin"]
    with pytest.raises(ValidationError, match="OWNED_SERVICE_PORT_COLLISION"):
        Settings.model_validate(raw)


def test_auth_boundary_early_refusals_set_guarded_headers_once() -> None:
    config = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    fast_config = config.model_copy(
        update={"network": config.network.model_copy(update={"request_timeout_ms": 20})}
    )

    async def inner(_scope: Scope, _receive: Receive, send: Send) -> None:
        await send(
            {
                "type": "http.response.start",
                "status": 200,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"cache-control", b"public"),
                    (b"x-content-type-options", b"nosniff"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": b"{}", "more_body": False})

    def make_scope(
        method: str, path: str, headers: list[tuple[bytes, bytes]] | None = None
    ) -> Scope:
        return {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method,
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": headers or [],
        }

    async def call(
        boundary: AuthenticationBoundary,
        scope: Scope,
        receive: Receive,
    ) -> tuple[int, list[tuple[bytes, bytes]], dict[str, Any]]:
        status = 0
        raw_headers: list[tuple[bytes, bytes]] = []
        body = bytearray()

        async def send(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
                raw_headers.extend(message.get("headers", []))
            elif message["type"] == "http.response.body":
                body.extend(message.get("body", b""))

        await boundary(scope, receive, send)
        data: dict[str, Any] = json.loads(body.decode("utf-8"))
        return status, raw_headers, data

    async def empty_receive() -> Message:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def big_receive() -> Message:
        return {"type": "http.request", "body": b"x" * 32, "more_body": False}

    async def slow_receive() -> Message:
        await asyncio.sleep(1.0)
        return {"type": "http.request", "body": b"", "more_body": False}

    def assert_guarded_once(raw_headers: list[tuple[bytes, bytes]]) -> None:
        for name, expected in GUARDED_HEADERS.items():
            values = [value for key, value in raw_headers if key.lower() == name]
            assert values == [expected], (name, raw_headers)

    async def scenario() -> None:
        boundary = AuthenticationBoundary(
            inner, config, max_bytes=16, pdf_requests=asyncio.Semaphore(1)
        )
        for path, headers, expected_code in [
            (
                "/staff/v1/companies",
                [(b"origin", b"https://synthetic-foreign.example.invalid")],
                "ORIGIN_DENIED",
            ),
            ("/staff/v1/companies", [(b"cookie", b"session=1")], "COOKIE_AUTH_FORBIDDEN"),
            (
                "/public/jobs",
                [(b"authorization", b"Bearer synthetic-token")],
                "PUBLIC_AUTHORITY_ISOLATED",
            ),
            ("/staff/v1/companies", [(b"x-tenant-id", b"synthetic")], "CLIENT_SCOPE_FORBIDDEN"),
        ]:
            status, raw_headers, payload = await call(
                boundary, make_scope("GET", path, headers), empty_receive
            )
            assert status == 403 and payload["code"] == expected_code
            assert_guarded_once(raw_headers)

        busy_sem = asyncio.Semaphore(1)
        await busy_sem.acquire()
        busy_boundary = AuthenticationBoundary(inner, config, max_bytes=16, pdf_requests=busy_sem)
        busy_boundary.pdf_queue_size = 0
        status, raw_headers, payload = await call(
            busy_boundary,
            make_scope("GET", "/staff/v1/candidates/c1/pdfs/d1/content"),
            empty_receive,
        )
        assert status == 503 and payload["code"] == "PDF_UPLOAD_BUSY"
        assert_guarded_once(raw_headers)

        timeout_boundary = AuthenticationBoundary(
            inner, fast_config, max_bytes=16, pdf_requests=asyncio.Semaphore(1)
        )
        status, raw_headers, payload = await call(
            timeout_boundary, make_scope("POST", "/staff/v1/companies"), slow_receive
        )
        assert status == 408 and payload["code"] == "REQUEST_TIMEOUT"
        assert_guarded_once(raw_headers)

        status, raw_headers, payload = await call(
            boundary, make_scope("POST", "/staff/v1/companies"), big_receive
        )
        assert status == 413 and payload["code"] == "REQUEST_LIMIT"
        assert_guarded_once(raw_headers)

        status, raw_headers, _ = await call(
            boundary, make_scope("GET", "/staff/v1/companies"), empty_receive
        )
        assert status == 200
        assert_guarded_once(raw_headers)

    asyncio.run(scenario())
