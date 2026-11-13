"""Current company browser caller; owns only synthetic fixture and UI processes."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from cv_foundation.settings import Settings

from scripts.verification.command_process import OwnedTree
from scripts.verification.completion import atomic_new
from scripts.verification.core import encoded, executable, fail, policy, private_path, read_json
from scripts.verification.storage import Child


def main() -> int:
    child = Child.from_environment()
    spec = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    selected = spec["database_config"]
    limits = policy(child.root)
    directory = private_path(
        child.root,
        child.root
        / ".local/role-company-ui"
        / child.folder.name
        / child.context["namespace"].split("/")[1],
    )
    directory.mkdir(parents=True, exist_ok=False)
    fixture_tree, vite_tree = OwnedTree(), OwnedTree()
    fixture: subprocess.Popen[bytes] | None = None
    vite: subprocess.Popen[bytes] | None = None
    settings: Settings | None = None
    cleanup: dict[str, Any] = {"synthetic_only": True, "fixture_stopped": False}
    try:
        with (
            child.scratch("fixture-stdout.log").open("xb") as out,
            child.scratch("fixture-stderr.log").open("xb") as err,
        ):
            fixture = subprocess.Popen(  # noqa: S603 - source-owned fixed child host
                [sys.executable, "-B", "-m", "scripts.verification.command_host"],
                cwd=child.root,
                env={
                    **os.environ,
                    "PYTHONPATH": os.pathsep.join(
                        [str(child.root), str(child.root / "tests/auth")]
                    ),
                },
                stdin=subprocess.PIPE,
                stdout=out,
                stderr=err,
                creationflags=subprocess.CREATE_NO_WINDOW
                | subprocess.CREATE_NEW_PROCESS_GROUP
                | 0x4,
            )
            fixture_tree.bind(fixture)
            if fixture.stdin is None:
                raise ValueError("ROLE_COMPANY_FIXTURE_PIPE_MISSING")
            fixture.stdin.write(
                encoded(
                    [
                        sys.executable,
                        "-B",
                        "tests/auth/company_ui_environment.py",
                        "--database-config",
                        selected,
                        "--directory",
                        str(directory),
                        "--cadence",
                        str(spec["company_recheck_ms"]),
                    ]
                )
            )
            fixture.stdin.close()
            deadline = time.monotonic() + limits["command_timeout_seconds"]
            while not (directory / "ready.json").is_file():
                fail(
                    "ROLE_COMPANY_FIXTURE_NOT_READY",
                    fixture.poll() is None and time.monotonic() < deadline,
                )
                time.sleep(limits["poll_seconds"])
            ready = read_json(directory / "ready.json")
            settings_file = directory / "settings.json"
            fail(
                "ROLE_COMPANY_CONFIGURATION_MISMATCH", ready["configuration"] == str(settings_file)
            )
            settings = Settings.model_validate_json(settings_file.read_bytes())
            child.json("company-fixture-ready.json", ready)
            environment = {
                **os.environ,
                "APP_CONFIG_FILE": str(settings_file),
                "APP_PROFILE": "test",
            }
            with (
                child.scratch("vite-stdout.log").open("xb") as vo,
                child.scratch("vite-stderr.log").open("xb") as ve,
            ):
                vite = subprocess.Popen(  # noqa: S603 - bound fixed child host
                    [sys.executable, "-B", "-m", "scripts.verification.command_host"],
                    cwd=child.root,
                    env=environment,
                    stdin=subprocess.PIPE,
                    stdout=vo,
                    stderr=ve,
                    creationflags=subprocess.CREATE_NO_WINDOW
                    | subprocess.CREATE_NEW_PROCESS_GROUP
                    | 0x4,
                )
                vite_tree.bind(vite)
                if vite.stdin is None:
                    raise ValueError("ROLE_COMPANY_VITE_PIPE_MISSING")
                vite.stdin.write(
                    encoded(
                        [
                            executable("node"),
                            "scripts/tasks.mjs",
                            "dev:desktop",
                            "--config",
                            str(settings_file),
                            "--profile",
                            "test",
                        ]
                    )
                )
                vite.stdin.close()
                timeout = settings.network.request_timeout_ms / 1000
                with httpx.Client(trust_env=False, timeout=timeout) as client:
                    while True:
                        try:
                            if client.get(settings.network.desktop_origin).status_code == 200:
                                break
                        except httpx.HTTPError:
                            pass
                        fail(
                            "ROLE_COMPANY_VITE_NOT_READY",
                            vite.poll() is None and time.monotonic() < deadline,
                        )
                        time.sleep(limits["poll_seconds"])
                fail("ROLE_COMPANY_BROWSER_BUDGET_EXHAUSTED", time.monotonic() < deadline)
                result = subprocess.run(  # noqa: S603 - fixed locked test runner/config
                    [
                        executable("node"),
                        "node_modules/@playwright/test/cli.js",
                        "test",
                        "--config",
                        "tests/ui/playwright.role-company.config.ts",
                    ],
                    cwd=child.root,
                    env=environment,
                    check=False,
                    timeout=deadline - time.monotonic(),
                )
                child.publish(
                    "raw/playwright.json",
                    child.scratch("role-company-browser-results.json").read_bytes(),
                )
                return result.returncode
    finally:
        try:
            if vite is not None:
                vite_tree.stop(vite, limits["process_grace_seconds"])
            if fixture is not None and fixture.poll() is None:
                identity = str(uuid4())
                atomic_new(
                    directory / f"{identity}.company-command.json",
                    encoded({"id": identity, "action": "stop"}),
                )
                try:
                    fixture.wait(timeout=limits["process_grace_seconds"])
                except subprocess.TimeoutExpired:
                    cleanup["fixture_grace_expired"] = True
                fixture_tree.stop(fixture, limits["process_grace_seconds"])
            cleanup.update(
                fixture_stopped=fixture is not None and fixture.poll() is not None,
                fixture_exit=None if fixture is None else fixture.returncode,
                fixture_tree_active=fixture_tree.active(),
                vite_tree_active=vite_tree.active(),
            )
            fail(
                "ROLE_COMPANY_FIXTURE_CLEANUP_FAILED",
                cleanup["fixture_exit"] == 0
                and not cleanup["fixture_tree_active"]
                and not cleanup["vite_tree_active"],
            )
            if (directory / "events.json").is_file():
                child.publish(
                    "company-operator-events.json", (directory / "events.json").read_bytes()
                )
            if settings is not None:
                ports = []
                for origin in [settings.network.api_origin, settings.network.desktop_origin]:
                    url = urlsplit(origin)
                    fail(
                        "ROLE_COMPANY_ORIGIN_INVALID",
                        url.hostname is not None and url.port is not None,
                    )
                    with socket.socket() as probe:
                        probe.settimeout(settings.network.request_timeout_ms / 1000)
                        ports.append(
                            {
                                "origin": origin,
                                "closed": probe.connect_ex((str(url.hostname), int(str(url.port))))
                                != 0,
                            }
                        )
                cleanup["ports"] = ports
                fail("ROLE_COMPANY_PORT_STILL_ACTIVE", all(item["closed"] for item in ports))
        finally:
            fixture_tree.close()
            vite_tree.close()
            child.json("company-ui-service-lifetime.json", cleanup)


if __name__ == "__main__":
    raise SystemExit(main())
