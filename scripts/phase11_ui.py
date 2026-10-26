"""Run-owned real synthetic candidate SQL/HTTP/Vite fixture and bounded browser checks."""

from __future__ import annotations

import argparse
import os
import socket
import subprocess
import sys
import threading
import time
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
import uvicorn
from cv_api.app import create_app
from cv_foundation.settings import Settings

from scripts.verification.command_process import OwnedTree
from scripts.verification.core import (
    encoded,
    executable,
    fail,
    no_links,
    policy,
    private_path,
    read_json,
    utc,
)
from scripts.verification.processes import process_identity
from scripts.verification.storage import Child, publish_file


def allocate(host: str) -> int:
    with socket.socket() as probe:
        probe.bind((host, 0))
        return int(probe.getsockname()[1])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["browser", "native"], nargs="?", default="browser")
    parser.add_argument("--viewport", choices=["1280x800", "1024x768"])
    args = parser.parse_args()
    fail(
        "CANDIDATE_NATIVE_VIEWPORT_REQUIRED", (args.mode == "native") == (args.viewport is not None)
    )
    child = Child.from_environment()
    limits = policy(child.root)
    declaration = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    inputs = read_json(child.root / declaration["phase11_inputs"])
    selected = inputs["database_assignments"][declaration["database_owner"]]["config"]
    command_id = child.context["namespace"].split("/")[1]
    directory = private_path(
        child.root, child.root / ".local/phase11-ui" / child.folder.name / command_id
    )
    directory.mkdir(parents=True, exist_ok=False)
    sys.path.insert(0, str(child.root / "tests/auth"))
    from candidate_fixture import candidate_fixture
    from conftest import make_workspace
    from test_companies import grant

    config = pytest.Config.fromdictargs({"database_config": selected}, [])
    with (
        pytest.MonkeyPatch.context() as patch,
        make_workspace(config, patch, "local", directory) as workspace,
    ):
        fixture = candidate_fixture(workspace)
        # Each browser-created record has its own email. Phone collisions are
        # admitted explicitly in SQL cases, not accidentally shared by every row.
        fixture.body["phone"] = None
        authority = fixture.authority
        user = workspace.client.post(
            "/staff/v1/users",
            headers=authority.headers(),
            json={
                "login_name": "synthetic-candidate-recruiter",
                "role": "recruiter",
                "password": workspace.password,
            },
        )
        fail("CANDIDATE_UI_RECRUITER_CREATE_FAILED", user.status_code == 200)
        recruiter = user.json()["user_id"]
        grant(workspace, authority.token, recruiter, authority.purpose)
        raw = workspace.settings.model_dump(mode="json")
        host = raw["network"]["api_binding"]["host"]
        api_port = allocate(host)
        ui_port = allocate(host)
        fail("CANDIDATE_UI_PORT_COLLISION", api_port != ui_port)
        api_origin = f"http://{host}:{api_port}"
        ui_origin = f"http://{host}:{ui_port}"
        old_desktop = raw["network"]["desktop_origin"]
        raw["network"]["api_binding"]["port"] = api_port
        raw["network"]["api_origin"] = api_origin
        raw["network"]["desktop_origin"] = ui_origin
        raw["network"]["cors_origins"] = [
            ui_origin if item == old_desktop else item for item in raw["network"]["cors_origins"]
        ]
        settings = Settings.model_validate(raw)
        configuration = directory / "settings.json"
        with configuration.open("x", encoding="utf-8") as configuration_stream:
            configuration_stream.write(settings.model_dump_json(indent=2))
        operator_directory = directory / "operator"
        operator_directory.mkdir(exist_ok=False)
        private = directory / "fixture.json"
        with private.open("xb") as stream:
            stream.write(
                encoded(
                    {
                        "api_origin": api_origin,
                        "ui_origin": ui_origin,
                        "request_timeout_ms": settings.network.request_timeout_ms,
                        "login": "synthetic-candidate-recruiter",
                        "password": workspace.password,
                        "token": authority.token,
                        "purpose": authority.purpose,
                        "create": fixture.body,
                        "operator_directory": str(operator_directory),
                        "recruiter": recruiter,
                    }
                )
            )
        stopped = threading.Event()
        observed: list[dict[str, Any]] = []
        operator_errors: list[str] = []

        def operate_commands() -> None:
            handled: set[str] = set()
            while not stopped.is_set():
                for request in sorted(operator_directory.glob("*.command.json")):
                    if request.name in handled:
                        continue
                    handled.add(request.name)
                    no_links(request)
                    fail(
                        "CANDIDATE_OPERATOR_OVERSIZE",
                        request.stat().st_size <= limits["max_artifact_bytes"],
                    )
                    result: dict[str, Any] = {"executed": False}
                    try:
                        command = read_json(request)
                        fail(
                            "CANDIDATE_OPERATOR_KEYS",
                            set(command) == {"id", "action", "candidate_id", "purpose_id"},
                        )
                        identity = str(UUID(command["id"]))
                        fail("CANDIDATE_OPERATOR_PATH", request.name == identity + ".command.json")
                        candidate_id = str(UUID(command["candidate_id"]))
                        fail(
                            "CANDIDATE_OPERATOR_PURPOSE", command["purpose_id"] == authority.purpose
                        )
                        result.update(id=identity, candidate_id=candidate_id)
                        action = command["action"]
                        if action == "candidate-readback":
                            with workspace.connect() as db:
                                row = db.execute(
                                    "SELECT x.revision,r.email,x.scope_id,"
                                    "s.privacy_epoch,x.archived_at "
                                    "FROM cv.candidate_context x JOIN cv.privacy_scope s "
                                    "ON (s.tenant_id,s.id)=(x.tenant_id,x.scope_id) "
                                    "JOIN cv.candidate_assertion a ON "
                                    "(a.tenant_id,a.scope_id)=(x.tenant_id,x.scope_id) "
                                    "JOIN cv.contact_revision r ON "
                                    "(r.tenant_id,r.scope_id,r.id)="
                                    "(a.tenant_id,a.scope_id,a.contact_id) "
                                    "WHERE (x.tenant_id,x.candidate_id,x.purpose_id)=(%s,%s,%s)",
                                    (authority.tenant, candidate_id, authority.purpose),
                                ).fetchone()
                                if row is None:
                                    raise ValueError("CANDIDATE_OPERATOR_READBACK_MISSING")
                                result.update(
                                    revision=row[0],
                                    email=row[1],
                                    scope_id=str(row[2]),
                                    privacy_epoch=str(row[3]),
                                    archived_at=row[4].isoformat() if row[4] is not None else None,
                                )
                        elif action in {"purpose-revoke", "purpose-grant"}:
                            with workspace.connect() as db:
                                row = db.execute(
                                    "SELECT revision FROM cv.auth_grant_revision WHERE "
                                    "(tenant_id,user_id,purpose_id)=(%s,%s,%s)",
                                    (authority.tenant, recruiter, authority.purpose),
                                ).fetchone()
                            if row is None:
                                raise ValueError("CANDIDATE_OPERATOR_GRANT_MISSING")
                            response = workspace.client.post(
                                "/staff/v1/purpose-grants",
                                headers={**authority.headers(), "Idempotency-Key": str(uuid4())},
                                json={
                                    "user_id": recruiter,
                                    "purpose_id": authority.purpose,
                                    "active": action == "purpose-grant",
                                    "expected_revision": row[0],
                                },
                            )
                            fail("CANDIDATE_OPERATOR_GRANT_FAILED", response.status_code == 200)
                            result.update(revision=response.json()["revision"])
                        else:
                            raise ValueError("CANDIDATE_OPERATOR_UNKNOWN_ACTION")
                        result["executed"] = True
                        observed.append(
                            {"id": identity, "action": action, "at": utc(), "executed": True}
                        )
                    except Exception as error:
                        result["failure_type"] = type(error).__name__
                        operator_errors.append(type(error).__name__)
                    publish_file(
                        operator_directory,
                        request.name.replace(".command.json", ".result.json"),
                        encoded(result),
                        limit=limits["max_artifact_bytes"],
                    )
                stopped.wait(limits["poll_seconds"])

        def operate() -> None:
            try:
                operate_commands()
            except BaseException as error:
                operator_errors.append(type(error).__name__)
                stopped.set()

        server = uvicorn.Server(
            uvicorn.Config(
                create_app(settings),
                host=host,
                port=api_port,
                log_level="warning",
                access_log=False,
                timeout_keep_alive=settings.network.keep_alive_seconds,
                timeout_graceful_shutdown=(settings.network.shutdown_timeout_ms + 999) // 1000,
            )
        )
        api_thread = threading.Thread(target=server.run, daemon=True)
        operator_thread = threading.Thread(target=operate, daemon=True)
        tree = OwnedTree()
        process = None
        services: list[dict[str, Any]] = []
        started = time.monotonic()
        api_events: list[dict[str, Any]] = []

        def pause_api() -> None:
            fail("CANDIDATE_NATIVE_API_NOT_RUNNING", api_thread.is_alive())
            server.should_exit = True
            api_thread.join(settings.network.shutdown_timeout_ms / 1000)
            fail("CANDIDATE_NATIVE_API_PAUSE_FAILED", not api_thread.is_alive())
            with socket.socket() as probe:
                probe.settimeout(settings.network.request_timeout_ms / 1000)
                fail(
                    "CANDIDATE_NATIVE_API_STILL_LISTENING", probe.connect_ex((host, api_port)) != 0
                )
            api_events.append({"at": utc(), "event": "actual-api-stopped"})

        def resume_api() -> None:
            nonlocal server, api_thread
            fail("CANDIDATE_NATIVE_API_ALREADY_RUNNING", not api_thread.is_alive())
            server = uvicorn.Server(
                uvicorn.Config(
                    create_app(settings),
                    host=host,
                    port=api_port,
                    log_level="warning",
                    access_log=False,
                    timeout_keep_alive=settings.network.keep_alive_seconds,
                    timeout_graceful_shutdown=(settings.network.shutdown_timeout_ms + 999) // 1000,
                )
            )
            api_thread = threading.Thread(target=server.run, daemon=True)
            api_thread.start()
            timeout = settings.network.request_timeout_ms / 1000
            with httpx.Client(trust_env=False, timeout=timeout) as http:
                deadline = time.monotonic() + timeout
                while True:
                    try:
                        response = http.get(api_origin + "/live")
                        if response.status_code == 200 and response.json() == {
                            "component": "api",
                            "alive": True,
                        }:
                            break
                    except httpx.HTTPError:
                        pass
                    fail(
                        "CANDIDATE_NATIVE_API_RESUME_FAILED",
                        api_thread.is_alive() and time.monotonic() < deadline,
                    )
                    time.sleep(limits["poll_seconds"])
            api_events.append({"at": utc(), "event": "actual-api-resumed"})

        try:
            api_thread.start()
            timeout = settings.network.request_timeout_ms / 1000
            with httpx.Client(trust_env=False, timeout=timeout) as http:
                deadline = time.monotonic() + timeout
                while True:
                    try:
                        response = http.get(api_origin + "/live")
                        if response.status_code == 200 and response.json() == {
                            "component": "api",
                            "alive": True,
                        }:
                            break
                    except httpx.HTTPError:
                        pass
                    fail(
                        "CANDIDATE_UI_API_START_TIMEOUT",
                        api_thread.is_alive() and time.monotonic() < deadline,
                    )
                    time.sleep(limits["poll_seconds"])
            environment = {
                **os.environ,
                "APP_CONFIG_FILE": str(configuration),
                "APP_PROFILE": "test",
                "CANDIDATE_UI_FIXTURE": str(private),
            }
            with (
                child.scratch("vite-stdout.log").open("xb") as stdout,
                child.scratch("vite-stderr.log").open("xb") as stderr,
            ):
                process = subprocess.Popen(
                    [sys.executable, "-B", "-m", "scripts.verification.command_host"],
                    cwd=child.root,
                    env=environment,
                    stdin=subprocess.PIPE,
                    stdout=stdout,
                    stderr=stderr,
                    creationflags=subprocess.CREATE_NO_WINDOW
                    | subprocess.CREATE_NEW_PROCESS_GROUP
                    | 0x4,
                )
                tree.bind(process)
                services.append(
                    {
                        "phase": "bound-before-release",
                        "at": utc(),
                        "identity": process_identity(process.pid),
                    }
                )
                if process.stdin is None:
                    raise ValueError("CANDIDATE_UI_RELEASE_PIPE_MISSING")
                process.stdin.write(
                    encoded(
                        [
                            executable("node"),
                            "scripts/tasks.mjs",
                            "dev:desktop",
                            "--config",
                            str(configuration),
                            "--profile",
                            "test",
                        ]
                    )
                )
                process.stdin.close()
                with httpx.Client(trust_env=False, timeout=timeout) as http:
                    deadline = time.monotonic() + timeout * 6
                    while True:
                        try:
                            if http.get(ui_origin).status_code == 200:
                                break
                        except httpx.HTTPError:
                            pass
                        fail(
                            "CANDIDATE_UI_VITE_START_TIMEOUT",
                            process.poll() is None and time.monotonic() < deadline,
                        )
                        time.sleep(limits["poll_seconds"])
                operator_thread.start()
                services.append(
                    {"phase": "real-http-ready", "at": utc(), "members": tree.members()}
                )
                if args.mode == "native":
                    from scripts.phase11_native import inspect

                    return inspect(
                        child,
                        directory,
                        configuration,
                        args.viewport,
                        workspace,
                        fixture,
                        recruiter,
                        pause_api,
                        resume_api,
                    )
                result = subprocess.run(  # noqa: S603 - locked Playwright entrypoint and owned config
                    [
                        executable("node"),
                        "node_modules/@playwright/test/cli.js",
                        "test",
                        "--config",
                        "tests/ui/playwright.candidate.config.ts",
                    ],
                    cwd=child.root,
                    env=environment,
                    timeout=limits["command_timeout_seconds"],
                    check=False,
                )
                child.publish(
                    "raw/playwright.json",
                    child.scratch("phase11-browser-results.json").read_bytes(),
                )
                fail("CANDIDATE_UI_OPERATOR_FAILED", not operator_errors)
                return result.returncode
        finally:
            try:
                stopped.set()
                if operator_thread.is_alive():
                    operator_thread.join(settings.network.shutdown_timeout_ms / 1000)
                if process is not None:
                    tree.stop(process, limits["process_grace_seconds"])
                    services.append(
                        {
                            "phase": "stopped",
                            "at": utc(),
                            "members": tree.members(),
                            "active": tree.active(),
                        }
                    )
            finally:
                tree.close()
                server.should_exit = True
                api_thread.join(settings.network.shutdown_timeout_ms / 1000)
                child.json(
                    "ui-service-lifetime.json",
                    {
                        "observations": services,
                        "operator": observed,
                        "operator_error_types": operator_errors,
                        "api_events": api_events,
                        "api_thread_stopped": not api_thread.is_alive(),
                        "operator_thread_stopped": not operator_thread.is_alive(),
                        "seconds": time.monotonic() - started,
                        "synthetic_only": True,
                        "original_database_used": False,
                    },
                )
                fail(
                    "CANDIDATE_UI_API_SHUTDOWN_FAILED",
                    not api_thread.is_alive() and not operator_thread.is_alive(),
                )


if __name__ == "__main__":
    raise SystemExit(main())
