import json
from pathlib import Path
from typing import Any

import pytest
from cv_api.app import create_app
from cv_foundation.auth_contracts import AuthenticationPolicy, PolicyActivate
from cv_foundation.settings import Settings
from fastapi.testclient import TestClient
from pydantic import ValidationError


@pytest.mark.parametrize(
    "field,value",
    [
        ("session_limit", 0),
        ("session_ttl_seconds", 0),
        ("account_attempt_limit", 0),
        ("global_attempt_limit", 0),
        ("startup_ttl_seconds", 901),
        ("argon_memory_kib", 100),
        ("argon_time_cost", 1),
        ("password_min_characters", 1),
        ("hash_concurrency", 0),
        ("request_max_bytes", 0),
        ("owner", "anyone"),
    ],
)
def test_authentication_policy_rejects_unsafe_values(field: str, value: object) -> None:
    raw = json.loads(Path("infra/config/authentication-test.json").read_text(encoding="utf-8"))
    with pytest.raises(ValidationError):
        AuthenticationPolicy.model_validate({**raw, field: value})
    del raw[field]
    with pytest.raises(ValidationError):
        AuthenticationPolicy.model_validate(raw)


def test_public_schema_has_no_authentication_graph() -> None:
    public = json.loads(Path("contracts/generated/public.openapi.json").read_text(encoding="utf-8"))
    serialized = json.dumps(public)
    assert all(path.startswith("/public/") for path in public["paths"])
    assert not any(
        word in serialized
        for word in [
            "LoginResult",
            "credential_hash",
            "StaffIdentity",
            "BootstrapCreate",
            "auth/v1",
            "StaffRecord",
        ]
    )


def test_request_limits_and_validation_never_echo_secrets() -> None:
    settings = Settings.model_validate_json(
        Path("infra/config/test.json").read_text(encoding="utf-8")
    )
    policy = AuthenticationPolicy.model_validate_json(
        Path(settings.dependencies.authentication_policy_file).read_text(encoding="utf-8")
    )
    with TestClient(create_app(settings)) as client:
        response = client.post("/auth/v1/login", content=b"x" * (policy.request_max_bytes + 1))
        assert response.status_code == 413
        response = client.post(
            "/auth/v1/login",
            json={"password": "SYNTHETIC secret input", "unexpected": "private payload"},
        )
        assert response.status_code == 422
        assert "SYNTHETIC" not in response.text and "private payload" not in response.text
        assert (
            client.get("/auth/v1/session", headers={"Cookie": "session=synthetic"}).status_code
            == 403
        )


def test_personal_policy_and_missing_retention_rejected() -> None:
    raw: dict[str, Any] = {
        "kind": "retention",
        "version": "synthetic-v1",
        "expires_at": "2099-01-01T00:00:00Z",
        "definition": {
            "synthetic_only": True,
            "production_approval": False,
            "clock": "database-utc",
            "description": "Synthetic fixture",
        },
    }
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(raw)
    raw["definition"]["synthetic_only"] = False
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(raw)


def test_duplicate_origin_headers_cannot_bypass_auth_boundary() -> None:
    import asyncio
    from collections.abc import MutableMapping

    from cv_api.auth_boundary import AuthenticationBoundary, pdf_slots

    settings = Settings.model_validate_json(
        Path("infra/config/test.json").read_text(encoding="utf-8")
    )
    policy = AuthenticationPolicy.model_validate_json(
        Path(settings.dependencies.authentication_policy_file).read_text(encoding="utf-8")
    )
    allowed = settings.network.desktop_origin.encode("ascii")

    async def inner(_scope: Any, _receive: Any, send: Any) -> None:
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"{}"})

    boundary = AuthenticationBoundary(
        inner,
        settings=settings,
        max_bytes=policy.request_max_bytes,
        pdf_requests=pdf_slots(settings.resources),
    )

    async def call(headers: list[tuple[bytes, bytes]]) -> tuple[int, dict[str, Any]]:
        status = 0
        body = bytearray()

        async def receive() -> MutableMapping[str, Any]:
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message: MutableMapping[str, Any]) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
            elif message["type"] == "http.response.body":
                body.extend(message.get("body", b""))

        scope: MutableMapping[str, Any] = {
            "type": "http",
            "method": "GET",
            "path": "/staff/v1/access",
            "scheme": "http",
            "headers": headers,
        }
        await boundary(scope, receive, send)
        return status, json.loads(body.decode("utf-8"))

    # Duplicate Origin headers (evil + empty, evil + allowed, or duplicate allowed) must fail.
    for bad_headers in (
        [(b"origin", b"https://evil.example"), (b"origin", b"")],
        [(b"origin", b"https://evil.example"), (b"origin", allowed)],
        [(b"origin", allowed), (b"origin", allowed)],
    ):
        status, payload = asyncio.run(call(bad_headers))
        assert (status, payload.get("code")) == (403, "ORIGIN_DENIED")

    # Single allowed Origin or no Origin continues to pass.
    assert asyncio.run(call([(b"origin", allowed)]))[0] == 200
    assert asyncio.run(call([]))[0] == 200


def test_pdf_byte_range_rejects_empty_payload_suffix_range() -> None:
    from cv_api.pdf_routes import byte_range, pdf_content

    assert byte_range("bytes=-10", 0) is None
    response = pdf_content(b"", "bytes=-10", False)
    assert response.status_code == 416
    assert response.headers["content-range"] == "bytes */0"
