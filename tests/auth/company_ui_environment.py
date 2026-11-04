"""Owned synthetic PostgreSQL/HTTP fixture for Phase08 browser and native checks.

No test endpoint is added to the application. Operator commands are an ignored,
local acceptance harness and use the real API (or labelled DB fault setup).
"""

import argparse
import json
import socket
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import uvicorn
from conftest import make_workspace
from cv_api.app import create_app
from cv_foundation.database import SCHEMA_REVISION
from cv_foundation.settings import Settings
from test_companies import create, role_authority, set_staff_active

from scripts.verification.core import private_path
from scripts.verification.storage import Child


def main() -> None:
    evidence_child = Child.from_environment()
    parser = argparse.ArgumentParser()
    parser.add_argument("--database-config", type=Path, required=True)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--cadence", type=int, required=True)
    args = parser.parse_args()
    directory = private_path(evidence_child.root, args.directory)
    directory.mkdir(parents=True, exist_ok=True)
    config = pytest.Config.fromdictargs({"database_config": str(args.database_config)}, [])
    events: list[dict[str, Any]] = []
    with pytest.MonkeyPatch.context() as patch:
        with make_workspace(config, patch, "local", directory) as workspace:
            a = role_authority(workspace)
            password = workspace.password
            user = workspace.client.post(
                "/staff/v1/users",
                headers=a.headers(),
                json={
                    "login_name": "synthetic-ui-recruiter",
                    "role": "recruiter",
                    "password": password,
                },
            )
            assert user.status_code == 200
            recruiter = user.json()["user_id"]
            records = [
                create(workspace, a, name, contact_email="team@synthetic.example.invalid")
                for name in ["SYNTHETIC An Bình", "SYNTHETIC Bắc Nam", "SYNTHETIC Châu Á"]
            ]
            raw = workspace.settings.model_dump(mode="json")
            host = workspace.settings.network.api_binding.host
            family = socket.AF_INET6 if host == "::1" else socket.AF_INET
            origin_host = f"[{host}]" if ":" in host else host
            # Keep both allocations bound until distinct ports are selected.
            # These runtime-only sockets reserve ports briefly; neither listens.
            with socket.socket(family) as bound, socket.socket(family) as desktop_bound:
                bound.bind((host, 0))
                port = bound.getsockname()[1]
                desktop_bound.bind((host, 0))
                desktop_port = desktop_bound.getsockname()[1]
                if desktop_port == port:
                    raise RuntimeError("OWNED_SERVICE_PORT_COLLISION")
            old_desktop_origin = workspace.settings.network.desktop_origin
            desktop_origin = f"http://{origin_host}:{desktop_port}"
            raw["network"]["api_origin"] = f"http://{origin_host}:{port}"
            raw["network"]["api_binding"]["port"] = port
            raw["network"]["desktop_origin"] = desktop_origin
            raw["network"]["cors_origins"] = [
                desktop_origin if origin == old_desktop_origin else origin
                for origin in workspace.settings.network.cors_origins
            ]
            raw["company_ui"]["session_recheck_ms"] = args.cadence
            raw["resources"]["company_page_size"] = 2
            settings = Settings.model_validate(raw)
            configuration = directory / "settings.json"
            configuration.write_text(settings.model_dump_json(indent=2), encoding="utf-8")
            # Password and token stay in ignored private fixture state, never evidence.
            access = workspace.client.get("/staff/v1/access", headers=a.headers())
            assert access.status_code == 200 and access.json()["identity"]["user_id"] == a.user
            private = {
                "admin_login": access.json()["identity"]["login_name"],
                "recruiter_login": user.json()["login_name"],
                "login": user.json()["login_name"],
                "password": password,
                "token": a.token,
                "admin_token": a.token,
                "tenant": a.tenant,
                "user": a.user,
                "recruiter": recruiter,
                "records": records,
                "company": records[0],
                "api_origin": settings.network.api_origin,
                "desktop_origin": settings.network.desktop_origin,
            }
            (directory / "private.json").write_text(json.dumps(private), encoding="utf-8")
            server: uvicorn.Server | None = None
            thread: threading.Thread | None = None

            def start() -> None:
                nonlocal server, thread
                if thread is not None and thread.is_alive():
                    return
                server = uvicorn.Server(
                    uvicorn.Config(
                        create_app(settings),
                        host=settings.network.api_binding.host,
                        port=settings.network.api_binding.port,
                        log_level="warning",
                        access_log=False,
                        timeout_keep_alive=settings.network.keep_alive_seconds,
                        timeout_graceful_shutdown=(settings.network.shutdown_timeout_ms + 999)
                        // 1000,
                    )
                )
                thread = threading.Thread(target=server.run, daemon=True)
                thread.start()

            def stop() -> None:
                if server is not None:
                    server.should_exit = True
                if thread is not None:
                    thread.join(
                        settings.network.shutdown_timeout_ms / 1000
                        + settings.network.keep_alive_seconds
                    )
                    assert not thread.is_alive(), "OWNED_API_STOP_TIMEOUT"

            start()
            while server is not None and not server.started:
                assert thread is not None and thread.is_alive()
                time.sleep(0.05)
            print("OWNED_SYNTHETIC_UI_ENVIRONMENT_READY", flush=True)
            (directory / "ready.json").write_text(
                json.dumps(
                    {
                        "database": workspace.configuration.database,
                        "configuration": str(configuration),
                        "api_origin": settings.network.api_origin,
                        "desktop_origin": settings.network.desktop_origin,
                        "head": SCHEMA_REVISION,
                        "cadence_ms": args.cadence,
                        "synthetic_only": True,
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            handled = ""
            try:
                while True:
                    command_path = directory / "command.json"
                    if command_path.exists():
                        command = json.loads(command_path.read_text(encoding="utf-8-sig"))
                        if command["id"] != handled:
                            handled = command["id"]
                            action = command["action"]
                            result: dict[str, Any] = {"id": handled, "action": action}
                            if action == "stop":
                                break
                            if action == "api-stop":
                                stop()
                            elif action == "api-start":
                                start()
                            elif action == "edit-contact":
                                company_id = command["company_id"]
                                current = workspace.client.get(
                                    "/staff/v1/companies/" + company_id,
                                    headers=a.headers(),
                                ).json()
                                response = workspace.client.post(
                                    "/staff/v1/companies/" + company_id,
                                    headers=a.headers(),
                                    json={
                                        **{
                                            key: current[key]
                                            for key in [
                                                "name",
                                                "office_location",
                                                "contact_phone",
                                                "recruiter_owner_id",
                                            ]
                                        },
                                        "expected_revision": current["revision"],
                                        "contact_email": command["email"],
                                    },
                                )
                                result.update(status=response.status_code, body=response.json())
                            elif action == "position-lock":
                                response = workspace.client.post(
                                    "/staff/v1/companies/" + command["company_id"] + "/positions",
                                    headers=a.headers(),
                                    json={"title": "SYNTHETIC archive guard"},
                                )
                                assert response.status_code == 201
                                result.update(status=response.status_code, body=response.json())
                            elif action in {"account-disable", "account-enable"}:
                                set_staff_active(
                                    workspace,
                                    a,
                                    command.get("user_id", recruiter),
                                    action == "account-enable",
                                )
                            elif action == "expire":
                                with workspace.connect() as connection:
                                    connection.execute(
                                        "UPDATE cv.staff_session SET expires_at=clock_timestamp() "
                                        "WHERE tenant_id=%s AND user_id=%s",
                                        (a.tenant, command.get("user_id", recruiter)),
                                    )
                            elif action == "close-recruiter-sessions":
                                with workspace.connect() as connection:
                                    connection.execute(
                                        "UPDATE cv.staff_session SET revoked_at=clock_timestamp() "
                                        "WHERE tenant_id=%s AND user_id=%s AND revoked_at IS NULL",
                                        (a.tenant, recruiter),
                                    )
                            elif action == "read-back":
                                response = workspace.client.get(
                                    "/staff/v1/companies/" + command["company_id"],
                                    headers=a.headers(),
                                )
                                result.update(status=response.status_code, body=response.json())
                            elif action == "audit-count":
                                with workspace.connect() as connection:
                                    row = connection.execute(
                                        "SELECT count(*) FROM cv.company_change "
                                        "WHERE tenant_id=%s AND company_id=%s",
                                        (a.tenant, command["company_id"]),
                                    ).fetchone()
                                result["count"] = row[0] if row else None
                            else:
                                raise ValueError("UNKNOWN_ACCEPTANCE_OPERATION")
                            events.append({**result, "at": datetime.now(UTC).isoformat()})
                            (directory / "result.json").write_text(
                                json.dumps(result), encoding="utf-8"
                            )
                            (directory / "events.json").write_text(
                                json.dumps(events, indent=2), encoding="utf-8"
                            )
                    time.sleep(0.05)
            finally:
                stop()
    print("OWNED_UI_DATABASE_REMOVED", flush=True)


if __name__ == "__main__":
    main()
