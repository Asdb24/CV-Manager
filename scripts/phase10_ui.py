"""Real synthetic API/PostgreSQL/Vite fixture; all servers have bounded owned lifetime."""

from __future__ import annotations

import argparse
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
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["browser", "native"])
    parser.add_argument("--viewport", choices=["1280x800", "1024x768"])
    args = parser.parse_args()
    fail("NATIVE_VIEWPORT_REQUIRED", (args.mode == "native") == (args.viewport is not None))
    child = Child.from_environment()
    acceptance = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    selected = acceptance["database_config"]
    limits = policy(child.root)
    # Sibling fixture modules are current source-bound test inputs, never runtime imports.
    sys.path.insert(0, str(child.root / "tests/auth"))
    from conftest import make_workspace
    from test_companies import company_authority, create, grant

    command_id = child.context["namespace"].split("/")[1]
    directory = private_path(
        child.root, child.root / ".local/phase10-ui" / child.folder.name / command_id
    )
    directory.mkdir(parents=True, exist_ok=False)
    config = pytest.Config.fromdictargs({"database_config": selected}, [])
    with (
        pytest.MonkeyPatch.context() as patch,
        make_workspace(config, patch, "local", directory) as workspace,
    ):
        authority = company_authority(workspace)
        company = create(workspace, authority, "SYNTHETIC Phase10 authoring")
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
        grant(workspace, authority.token, recruiter, authority.purpose)
        raw = workspace.settings.model_dump(mode="json")
        with socket.socket() as allocation:
            allocation.bind((raw["network"]["api_binding"]["host"], 0))
            port = allocation.getsockname()[1]
        raw["network"]["api_binding"]["port"] = port
        raw["network"]["api_origin"] = (
            "http://" + raw["network"]["api_binding"]["host"] + ":" + str(port)
        )
        settings = Settings.model_validate(raw)
        config_path = directory / "settings.json"
        config_path.write_text(settings.model_dump_json(indent=2), encoding="utf-8")
        (directory / "private.json").write_bytes(
            encoded(
                {
                    "login": "synthetic-rubric-author",
                    "password": workspace.password,
                    "admin_token": authority.token,
                    "purpose": authority.purpose,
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
        api_paused = False

        def pause_api() -> None:
            nonlocal api_paused
            fail("UI_API_ALREADY_PAUSED", not api_paused)
            server.should_exit = True
            thread.join(settings.network.shutdown_timeout_ms / 1000)
            fail("UI_API_PAUSE_INCOMPLETE", not thread.is_alive())
            with socket.socket() as probe:
                probe.settimeout(settings.network.request_timeout_ms / 1000)
                fail(
                    "UI_API_STILL_LISTENING",
                    probe.connect_ex((settings.network.api_binding.host, port)) != 0,
                )
            api_paused = True
            api_observations.append({"at": utc(), "phase": "actual-http-service-stopped"})

        def resume_api() -> None:
            nonlocal api_paused, server, thread
            fail("UI_API_NOT_PAUSED", api_paused and not thread.is_alive())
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
            thread.start()
            timeout = settings.network.request_timeout_ms / 1000
            deadline = time.monotonic() + timeout
            with httpx.Client(trust_env=False, timeout=timeout) as client:
                while True:
                    try:
                        response = client.get(settings.network.api_origin + "/live")
                        if response.status_code == 200 and response.json() == {
                            "component": "api",
                            "alive": True,
                        }:
                            break
                    except httpx.HTTPError:
                        pass
                    fail("UI_API_RESUME_FAILED", thread.is_alive() and time.monotonic() < deadline)
                    time.sleep(limits["poll_seconds"])
            api_paused = False
            api_observations.append({"at": utc(), "phase": "actual-http-service-resumed"})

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
                if args.mode == "native":
                    from scripts.phase10_native import inspect

                    return inspect(
                        child,
                        directory,
                        config_path,
                        args.viewport,
                        workspace,
                        authority,
                        company,
                        recruiter,
                        pause_api,
                        resume_api,
                    )
                result = subprocess.run(  # noqa: S603 - fixed locked Playwright entrypoint and owned config
                    [
                        executable("node"),
                        "node_modules/@playwright/test/cli.js",
                        "test",
                        "--config",
                        "tests/ui/playwright.rubric.config.ts",
                    ],
                    cwd=child.root,
                    env=environment,
                    check=False,
                    timeout=limits["command_timeout_seconds"],
                )
                child.publish(
                    "raw/playwright.json",
                    child.scratch("phase10-browser-results.json").read_bytes(),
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
