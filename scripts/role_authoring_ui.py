"""Current purpose-free role/JD/rubric browser fixture on owned synthetic PostgreSQL."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import threading
import time
from typing import Any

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
    policy,
    private_path,
    read_json,
    utc,
)
from scripts.verification.processes import process_identity
from scripts.verification.storage import Child


def main() -> int:
    child = Child.from_environment()
    acceptance = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    selected = acceptance["database_config"]
    limits = policy(child.root)
    # Sibling fixture modules are current source-bound test inputs, never runtime imports.
    sys.path.insert(0, str(child.root / "tests/auth"))
    from conftest import make_workspace
    from test_companies import create, role_authority

    command_id = child.context["namespace"].split("/")[1]
    directory = private_path(
        child.root, child.root / ".local/role-authoring-ui" / child.folder.name / command_id
    )
    directory.mkdir(parents=True, exist_ok=False)
    config = pytest.Config.fromdictargs({"database_config": selected}, [])
    with (
        pytest.MonkeyPatch.context() as patch,
        make_workspace(config, patch, "local", directory) as workspace,
    ):
        authority = role_authority(workspace)
        company = create(workspace, authority, "SYNTHETIC current role authoring")
        user = workspace.client.post(
            "/staff/v1/users",
            headers=authority.headers(),
            json={
                "login_name": "synthetic-rubric-author",
                "role": "recruiter",
                "password": workspace.password,
            },
        )
        fail("UI_RECRUITER_CREATE_FAILED", user.status_code == 200)
        recruiter = user.json()["user_id"]
        raw = workspace.settings.model_dump(mode="json")
        host = raw["network"]["api_binding"]["host"]
        family = socket.AF_INET6 if ":" in host else socket.AF_INET
        with socket.socket(family) as api_allocation, socket.socket(family) as ui_allocation:
            api_allocation.bind((host, 0))
            ui_allocation.bind((host, 0))
            port = api_allocation.getsockname()[1]
            ui_port = ui_allocation.getsockname()[1]
            fail("ROLE_AUTHORING_PORT_COLLISION", ui_port != port)
        uri_host = f"[{host}]" if family == socket.AF_INET6 else host
        raw["network"]["api_binding"]["port"] = port
        raw["network"]["api_origin"] = f"http://{uri_host}:{port}"
        previous_origin = raw["network"]["desktop_origin"]
        raw["network"]["desktop_origin"] = f"http://{uri_host}:{ui_port}"
        raw["network"]["cors_origins"] = [
            raw["network"]["desktop_origin"] if item == previous_origin else item
            for item in raw["network"]["cors_origins"]
        ]
        settings = Settings.model_validate(raw)
        config_path = directory / "settings.json"
        config_path.write_text(settings.model_dump_json(indent=2), encoding="utf-8")
        (directory / "private.json").write_bytes(
            encoded(
                {
                    "login": "synthetic-rubric-author",
                    "password": workspace.password,
                    "admin_token": authority.token,
                    "company": company,
                    "recruiter": recruiter,
                    "api_origin": settings.network.api_origin,
                }
            )
        )
        # Only ignored private fixture state contains synthetic credentials.
        server = uvicorn.Server(
            uvicorn.Config(
                create_app(settings),
                host=settings.network.api_binding.host,
                port=port,
                log_level="warning",
                access_log=False,
                timeout_keep_alive=settings.network.keep_alive_seconds,
                timeout_graceful_shutdown=(settings.network.shutdown_timeout_ms + 999) // 1000,
            )
        )
        thread = threading.Thread(target=server.run, daemon=True)
        tree = OwnedTree()
        process: subprocess.Popen[bytes] | None = None
        service_observations: list[dict[str, Any]] = []
        api_observations: list[dict[str, Any]] = []
        try:
            thread.start()
            timeout = settings.network.request_timeout_ms / 1000
            with httpx.Client(trust_env=False, timeout=timeout) as client:
                deadline = time.monotonic() + timeout
                while True:
                    try:
                        if client.get(settings.network.api_origin + "/live").json() == {
                            "component": "api",
                            "alive": True,
                        }:
                            break
                    except httpx.HTTPError:
                        pass
                    fail("UI_API_START_TIMEOUT", time.monotonic() < deadline)
                    time.sleep(limits["poll_seconds"])
                try:
                    client.get(settings.network.desktop_origin)
                except httpx.HTTPError:
                    pass
                else:
                    raise RuntimeError("UI_DESKTOP_ORIGIN_ALREADY_LISTENING")
            environment = {**os.environ, "APP_CONFIG_FILE": str(config_path), "APP_PROFILE": "test"}
            with (
                child.scratch("vite-stdout.log").open("xb") as stdout,
                child.scratch("vite-stderr.log").open("xb") as stderr,
            ):
                process = subprocess.Popen(  # noqa: S603 - fixed trusted host, release after owned job binding
                    [sys.executable, "-B", "-m", "scripts.verification.command_host"],
                    cwd=child.root,
                    env=environment,
                    stdin=subprocess.PIPE,
                    stdout=stdout,
                    stderr=stderr,
                    creationflags=(
                        subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP | 0x4
                    )
                    if os.name == "nt"
                    else 0,
                    start_new_session=os.name != "nt",
                )
                tree.bind(process)
                service_observations.append(
                    {
                        "phase": "bound-before-release",
                        "at": utc(),
                        "identity": process_identity(process.pid),
                        "members": tree.members(),
                    }
                )
                if process.stdin is None:
                    raise RuntimeError("UI_SERVICE_RELEASE_PIPE_MISSING")
                process.stdin.write(
                    encoded(
                        [
                            executable("node"),
                            "scripts/tasks.mjs",
                            "dev:desktop",
                            "--config",
                            str(config_path),
                            "--profile",
                            "test",
                        ]
                    )
                )
                process.stdin.close()
                with httpx.Client(trust_env=False, timeout=timeout) as client:
                    deadline = time.monotonic() + timeout * 6
                    while True:
                        try:
                            response = client.get(settings.network.desktop_origin)
                            if response.status_code == 200:
                                break
                        except httpx.HTTPError:
                            pass
                        fail(
                            "UI_DESKTOP_START_FAILED",
                            process.poll() is None and time.monotonic() < deadline,
                        )
                        time.sleep(limits["poll_seconds"])
                service_observations.append(
                    {"phase": "actual-http-ready", "at": utc(), "members": tree.members()}
                )
                result = subprocess.run(  # noqa: S603 - fixed locked Playwright entrypoint and owned config
                    [
                        executable("node"),
                        "node_modules/@playwright/test/cli.js",
                        "test",
                        "--config",
                        "tests/ui/playwright.role-authoring.config.ts",
                    ],
                    cwd=child.root,
                    env=environment,
                    check=False,
                    timeout=limits["command_timeout_seconds"],
                )
                child.publish(
                    "raw/playwright.json",
                    child.scratch("role-authoring-browser-results.json").read_bytes(),
                )
                return result.returncode
        finally:
            try:
                if process is not None:
                    service_observations.append(
                        {
                            "phase": "controlled-service-stop",
                            "at": utc(),
                            "members": tree.members(),
                            "root_exit_before_stop": process.poll(),
                        }
                    )
                    tree.stop(process, limits["process_grace_seconds"])
                    service_observations.append(
                        {
                            "phase": "stopped",
                            "at": utc(),
                            "root_exit": process.poll(),
                            "members": tree.members(),
                            "active": tree.active(),
                        }
                    )
            finally:
                try:
                    tree.close()
                finally:
                    server.should_exit = True
                    thread.join(settings.network.shutdown_timeout_ms / 1000)
                    child.json(
                        "ui-service-lifetime.json",
                        {
                            "observations": service_observations,
                            "api_events": api_observations,
                            "api_thread_stopped": not thread.is_alive(),
                            "synthetic_only": True,
                        },
                    )
                    fail("UI_API_SHUTDOWN_INCOMPLETE", not thread.is_alive())


if __name__ == "__main__":
    raise SystemExit(main())
