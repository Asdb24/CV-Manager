"""Coordinator-owned purpose-free0040 SQL/HTTP/Vite browser and native fixtures."""

from __future__ import annotations

import argparse
import os
import socket
import subprocess
import sys
import threading
import time
from typing import Any
from uuid import UUID

import httpx
import pytest
import uvicorn
from cv_api.app import create_app
from cv_foundation.auth_contracts import StaffRecord
from cv_foundation.database import SCHEMA_REVISION
from cv_foundation.settings import DatabaseTestSettings, Settings
from cv_foundation.staff_access_contracts import StaffAccess

from scripts.verification.command_process import OwnedTree
from scripts.verification.core import (
    contained,
    encoded,
    executable,
    fail,
    no_links,
    policy,
    private_path,
    read_json,
    sha,
    utc,
)
from scripts.verification.processes import process_identity
from scripts.verification.storage import Child, publish_file


def allocate(host: str) -> int:
    with socket.socket() as probe:
        probe.bind((host, 0))
        return int(probe.getsockname()[1])


def assigned_database(child: Child) -> tuple[str, str]:
    """No fallback selector: the coordinator declares and pins this owned cluster."""
    run = read_json(child.folder / "run.json")
    declaration = read_json(contained(child.root, run["requirements_path"]))
    fail(
        "ROLE_UI_ASSIGNMENT_REQUIRED",
        isinstance(declaration.get("role_inputs"), str)
        and isinstance(declaration.get("database_owner"), str),
    )
    inputs = read_json(contained(child.root, declaration["role_inputs"]))
    owner = declaration["database_owner"]
    assignment = inputs["database_assignments"][owner]
    fail("ROLE_UI_DATABASE_OWNER_MISMATCH", run["owner"] == assignment["owner"])
    selected = assignment["config"]
    config = private_path(child.root, contained(child.root, selected))
    fail("ROLE_UI_DATABASE_CONFIG_CHANGED", sha(config.read_bytes()) == assignment["sha256"])
    settings = DatabaseTestSettings.model_validate_json(config.read_bytes())
    fail(
        "ROLE_UI_DATABASE_ASSIGNMENT_MISMATCH",
        all(
            getattr(settings, name) == assignment[name]
            for name in ("cluster_directory", "credential_file", "port", "database")
        ),
    )
    # The wrapper owns startup/shutdown; this child only consumes its declared
    # disposable test cluster, never an original development target.
    for value in (settings.cluster_directory, settings.credential_file):
        target = private_path(child.root, contained(child.root, value))
        fail(
            "ROLE_UI_DATABASE_NOT_DISPOSABLE", target.is_relative_to(child.root / ".local/phase03")
        )
    return selected, owner


def verified_access(workspace: Any, login: dict[str, Any]) -> StaffAccess:
    response = workspace.client.get(
        "/staff/v1/access", headers={"Authorization": "Bearer " + login["token"]}
    )
    fail("ROLE_UI_ACCESS_FAILED", response.status_code == 200)
    value = StaffAccess.model_validate(response.json())
    fail(
        "ROLE_UI_ACCESS_IDENTITY_MISMATCH",
        value.identity.model_dump(mode="json") == login["identity"],
    )
    return value


def recruiter_record(workspace: Any, admin: dict[str, Any], recruiter: str) -> StaffRecord:
    """Use the authenticated admin API, its actual page size and staff bound."""
    access = verified_access(workspace, admin)
    fail("ROLE_UI_ADMIN_PERMISSION_REQUIRED", "staff.manage" in access.permissions)
    after: str | None = None
    seen: set[str] = set()
    while True:
        response = workspace.client.get(
            "/staff/v1/users",
            headers={"Authorization": "Bearer " + admin["token"]},
            params={} if after is None else {"after": after},
        )
        fail("ROLE_UI_STAFF_READ_FAILED", response.status_code == 200)
        rows = [StaffRecord.model_validate(row) for row in response.json()]
        fail("ROLE_UI_STAFF_PAGE_INVALID", len(rows) <= access.constraints.page_size)
        for row in rows:
            identity = str(row.user_id)
            fail("ROLE_UI_STAFF_CURSOR_REPEATED", identity not in seen)
            seen.add(identity)
            fail("ROLE_UI_STAFF_LIMIT_EXCEEDED", len(seen) <= access.constraints.staff_limit)
            if identity == recruiter:
                return row
        fail(
            "ROLE_UI_RECRUITER_NOT_FOUND",
            len(rows) == access.constraints.page_size
            and bool(rows)
            and len(seen) < access.constraints.staff_limit,
        )
        after = str(rows[-1].user_id)


def port_closed(host: str, port: int, timeout: float) -> bool:
    with socket.socket() as probe:
        probe.settimeout(timeout)
        return probe.connect_ex((host, port)) != 0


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
    selected, database_owner = assigned_database(child)
    command_id = child.context["namespace"].split("/")[1]
    directory = private_path(
        child.root,
        child.root
        / ".local/role-access-ui"
        / child.folder.name
        / command_id
        / child.context["namespace"].split("/")[2],
    )
    directory.mkdir(parents=True, exist_ok=False)
    sys.path.insert(0, str(child.root / "tests/auth"))
    from conftest import make_workspace
    from role_business_fixture import bootstrap_business

    config = pytest.Config.fromdictargs({"database_config": selected}, [])
    with (
        pytest.MonkeyPatch.context() as patch,
        make_workspace(config, patch, "local", directory) as workspace,
    ):
        # Current head only: no predecessor patch, grant seed or purpose route.
        with workspace.connect() as db:
            revision = db.execute("SELECT version_num FROM public.alembic_version").fetchone()
        fail("ROLE_UI_SCHEMA_MISMATCH", revision == (SCHEMA_REVISION,))
        fixture = bootstrap_business(workspace)
        fixture.body["phone"] = None
        admin = verified_access(workspace, fixture.admin)
        employee = verified_access(workspace, fixture.recruiter)
        fail(
            "ROLE_UI_AUTHORITY_INVALID",
            admin.identity.role == "admin"
            and "staff.manage" in admin.permissions
            and employee.identity.role == "recruiter"
            and "staff.manage" not in employee.permissions
            and admin.identity.instance_id == employee.identity.instance_id
            and admin.identity.tenant_id == employee.identity.tenant_id
            and admin.identity.user_id != employee.identity.user_id,
        )
        recruiter = str(employee.identity.user_id)
        initial_staff = recruiter_record(workspace, fixture.admin, recruiter)
        fail(
            "ROLE_UI_RECRUITER_INVALID", initial_staff.active and initial_staff.role == "recruiter"
        )
        child.json(
            "fixture-authority.json",
            {
                "database_owner": database_owner,
                "schema_revision": SCHEMA_REVISION,
                "admin": admin.model_dump(mode="json"),
                "recruiter": employee.model_dump(mode="json"),
                "synthetic_only": True,
                "original_database_used": False,
            },
        )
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
                        "login": employee.identity.login_name,
                        "employee": employee.identity.login_name,
                        "admin_login": admin.identity.login_name,
                        "admin_identity": admin.identity.model_dump(mode="json"),
                        "recruiter_identity": employee.identity.model_dump(mode="json"),
                        "password": workspace.password,
                        "token": fixture.admin["token"],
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
                            set(command) == {"id", "action", "candidate_id"},
                        )
                        identity = str(UUID(command["id"]))
                        fail("CANDIDATE_OPERATOR_PATH", request.name == identity + ".command.json")
                        candidate_id = str(UUID(command["candidate_id"]))
                        result.update(id=identity, candidate_id=candidate_id)
                        action = command["action"]
                        if action == "candidate-readback":
                            with workspace.connect() as db:
                                row = db.execute(
                                    "SELECT x.revision,r.email,x.current_scope_id,"
                                    "s.privacy_epoch,x.archived_at "
                                    "FROM cv.candidate_profile_v2 x JOIN cv.privacy_scope s "
                                    "ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id) "
                                    "JOIN cv.candidate_assertion a ON "
                                    "(a.tenant_id,a.scope_id)=(x.tenant_id,x.current_scope_id) "
                                    "JOIN cv.contact_revision r ON "
                                    "(r.tenant_id,r.scope_id,r.id)="
                                    "(a.tenant_id,a.scope_id,a.contact_id) "
                                    "WHERE (x.tenant_id,x.candidate_id)=(%s,%s)",
                                    (str(admin.identity.tenant_id), candidate_id),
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
                        elif action in {"account-disable", "account-enable"}:
                            current = recruiter_record(workspace, fixture.admin, recruiter)
                            body = {
                                "expected_revision": current.revision,
                                "role": current.role,
                                "active": action == "account-enable",
                            }
                            response = workspace.client.post(
                                "/staff/v1/users/" + recruiter,
                                headers={
                                    "Authorization": "Bearer " + fixture.admin["token"],
                                    "Idempotency-Key": identity,
                                },
                                json=body,
                            )
                            fail("ROLE_UI_STAFF_UPDATE_FAILED", response.status_code == 200)
                            committed = StaffRecord.model_validate(response.json())
                            fail(
                                "ROLE_UI_STAFF_UPDATE_INVALID",
                                str(committed.user_id) == recruiter
                                and committed.role == current.role
                                and committed.active == body["active"],
                            )
                            readback = recruiter_record(workspace, fixture.admin, recruiter)
                            fail("ROLE_UI_STAFF_UPDATE_NOT_PERSISTED", readback == committed)
                            result.update(
                                user_id=recruiter,
                                revision=committed.revision,
                                active=committed.active,
                                expected_revision=current.revision,
                            )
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
                "STAFF_ACCOUNTS_FIXTURE": str(private),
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
                    from scripts.role_access_native import inspect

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
                browser_tree = OwnedTree()
                browser: subprocess.Popen[bytes] | None = None
                browser_result: dict[str, Any] = {"returned": False}
                try:
                    browser = subprocess.Popen(
                        [sys.executable, "-B", "-m", "scripts.verification.command_host"],
                        cwd=child.root,
                        env=environment,
                        stdin=subprocess.PIPE,
                        creationflags=subprocess.CREATE_NO_WINDOW
                        | subprocess.CREATE_NEW_PROCESS_GROUP
                        | 0x4,
                    )
                    browser_tree.bind(browser)
                    services.append(
                        {
                            "phase": "browser-bound-before-release",
                            "at": utc(),
                            "identity": process_identity(browser.pid),
                        }
                    )
                    if browser.stdin is None:
                        raise ValueError("ROLE_UI_BROWSER_RELEASE_PIPE_MISSING")
                    browser.stdin.write(
                        encoded(
                            [
                                executable("node"),
                                "node_modules/@playwright/test/cli.js",
                                "test",
                                "--config",
                                "tests/ui/playwright.role-access.config.ts",
                            ]
                        )
                    )
                    browser.stdin.close()
                    result = browser.wait(timeout=limits["command_timeout_seconds"])
                    browser_result.update(returned=True, returncode=result)
                except BaseException as error:
                    browser_result["failure_type"] = type(error).__name__
                    raise
                finally:
                    try:
                        if browser is not None:
                            browser_tree.stop(browser, limits["process_grace_seconds"])
                            browser_result.update(
                                active=browser_tree.active(), members=browser_tree.members()
                            )
                    finally:
                        browser_tree.close()
                        child.json("browser-process.json", browser_result)
                        report = child.scratch("role-access-browser-results.json")
                        if report.is_file():
                            child.publish("raw/playwright.json", report.read_bytes())
                fail("ROLE_UI_BROWSER_REPORT_MISSING", report.is_file())
                fail("CANDIDATE_UI_OPERATOR_FAILED", not operator_errors)
                return result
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
                if api_thread.ident is not None:
                    api_thread.join(settings.network.shutdown_timeout_ms / 1000)
                api_closed = port_closed(host, api_port, timeout)
                ui_closed = port_closed(host, ui_port, timeout)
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
                        "schema_revision": SCHEMA_REVISION,
                        "database_owner": database_owner,
                        "api_port_closed": api_closed,
                        "ui_port_closed": ui_closed,
                        "database_lifecycle_owner": "coordinator-wrapper",
                        "original_database_used": False,
                    },
                )
                fail(
                    "CANDIDATE_UI_API_SHUTDOWN_FAILED",
                    not api_thread.is_alive()
                    and not operator_thread.is_alive()
                    and api_closed
                    and ui_closed,
                )


if __name__ == "__main__":
    raise SystemExit(main())
