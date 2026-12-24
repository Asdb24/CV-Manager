"""Exclusive real PostgreSQL/API fixture and allowlisted Phase 12 UI operator."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import httpx
import psycopg
import pytest
import uvicorn
from cv_api.app import create_app
from cv_foundation.settings import DatabaseTestSettings, Settings
from cv_foundation.windows_privacy import protect_directory
from psycopg import sql

from scripts.verification.core import no_links
from scripts.verification.processes import process_identity, writer_is_running
from scripts.verification.storage import Child

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / ".local/phase03/phase12-worker-b-ui"
MAIN_PRIVATE = ROOT / ".local/phase03/phase12-main-native"
ASSIGNMENTS = {"browser": (PRIVATE, 65228), "main-native": (MAIN_PRIVATE, 65229)}
HOST = "127.0.0.1"


def write_json(path: Path, value: Any) -> None:
    with path.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, default=str)


def publish(directory: Path, name: str, value: Any) -> None:
    write_json(directory / name, value)
    if os.environ.get("CV_EVIDENCE_CONTEXT"):
        Child.from_environment().json(name, value)


def allocate() -> int:
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        probe.bind((HOST, 0))
        return int(probe.getsockname()[1])


def assignment_for(directory: Path, port: int | None = None) -> str:
    no_links(directory)
    target = directory.resolve()
    for assignment, (root, expected_port) in ASSIGNMENTS.items():
        if target.parent == root and target.name != "cargo-cache":
            if port is not None and port != expected_port:
                raise ValueError("PHASE12_UI_ASSIGNMENT_PORT_MISMATCH")
            return assignment
    raise ValueError("EXPLICIT_PHASE12_UI_FIXTURE_OWNERSHIP_REQUIRED")


def new_directory(assignment: str = "browser") -> Path:
    if assignment not in ASSIGNMENTS:
        raise ValueError("PHASE12_UI_ASSIGNMENT_INVALID")
    root, _ = ASSIGNMENTS[assignment]
    no_links(root)
    root.mkdir(parents=True, exist_ok=True)
    protect_directory(root)
    directory = root / (datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ") + "-" + secrets.token_hex(5))
    directory.mkdir()
    protect_directory(directory)
    return directory


@contextmanager
def source_binding(directory: Path) -> Iterator[None]:
    def inventory() -> dict[str, str]:
        files = {ROOT / "package-lock.json", ROOT / "pyproject.toml", ROOT / "uv.lock"}
        for folder in (
            "apps/desktop/src",
            "apps/api/src",
            "apps/api/migrations",
            "apps/web/app",
            "packages/ui",
            "packages/api-client",
            "packages/foundation/src",
            "tests/auth",
            "tests/ui",
            "infra/config",
        ):
            files.update(
                p
                for p in (ROOT / folder).rglob("*")
                if p.is_file()
                and p.suffix in {".py", ".ts", ".tsx", ".js", ".mjs", ".json", ".css", ".sql"}
            )
        files.update((ROOT / "scripts").glob("phase12_*.py"))
        return {
            p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(files)
        }

    before = inventory()
    write_json(directory / "source-before.json", before)
    try:
        yield
    finally:
        after = inventory()
        write_json(directory / "source-after.json", after)
        changed = sorted(
            key for key in before.keys() | after.keys() if before.get(key) != after.get(key)
        )
        publish(
            directory,
            "phase12-ui-source.json",
            {
                "changed": changed,
                "stable": not changed,
                "source_file_count": len(before),
                "before_sha256": hashlib.sha256(
                    json.dumps(before, sort_keys=True).encode()
                ).hexdigest(),
                "after_sha256": hashlib.sha256(
                    json.dumps(after, sort_keys=True).encode()
                ).hexdigest(),
            },
        )
        if changed:
            raise RuntimeError("UI_SOURCE_CHANGED_DURING_RUN")


@contextmanager
def cluster(directory: Path, port: int) -> Iterator[Path]:
    assignment = assignment_for(directory, port)
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        probe.bind((HOST, port))
    tools = {name: shutil.which(name) for name in ("initdb", "pg_ctl")}
    if any(value is None for value in tools.values()):
        raise RuntimeError("INSTALLED_POSTGRESQL_TOOLS_REQUIRED")
    data = directory / "postgres"
    credentials = directory / "credentials.json"
    passwords = {
        role: secrets.token_urlsafe(32)
        for role in (
            "cv_cluster_admin",
            "cv_migrator",
            "cv_runtime",
            "cv_public",
            "cv_probe",
        )
    }
    write_json(credentials, passwords)
    raw = json.loads((ROOT / "infra/config/database-test.json").read_bytes())
    raw.update(
        cluster_directory=str(data),
        credential_file=str(credentials),
        host=HOST,
        port=port,
        database="cv_phase03_phase_twelve_ui",
    )
    config = directory / "database.json"
    write_json(config, DatabaseTestSettings.model_validate(raw).model_dump())
    password_file = directory / "init-password"
    password_file.write_text(passwords["cv_cluster_admin"], encoding="utf-8")

    def pg(name: str, *arguments: str) -> None:
        binary = tools[name]
        assert binary is not None  # noqa: S101
        with (directory / f"{name}-{uuid4().hex}.log").open("x", encoding="utf-8") as stream:
            subprocess.run(  # noqa: S603
                [binary, *arguments],
                cwd=ROOT,
                stdout=stream,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW,
                check=True,
                timeout=raw["startup_timeout_seconds"],
            )

    try:
        pg(
            "initdb",
            "-D",
            str(data),
            "-U",
            "cv_cluster_admin",
            "--pwfile",
            str(password_file),
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--locale-provider=builtin",
            "--locale=C",
        )
    finally:
        password_file.unlink(missing_ok=True)
    with (data / "postgresql.conf").open("a", encoding="utf-8") as stream:
        stream.write(
            f"\nlisten_addresses='{HOST}'\nport={port}\ntimezone='UTC'\n"
            "log_statement='none'\nlog_min_error_statement='panic'\n"
        )
    started = False
    postgres_identity: dict[str, Any] | None = None
    try:
        pg("pg_ctl", "start", "-D", str(data), "-l", str(directory / "postgres.log"), "-w")
        started = True
        postgres_pid = int((data / "postmaster.pid").read_text(encoding="utf-8").splitlines()[0])
        postgres_identity = process_identity(postgres_pid)
        if postgres_identity is None:
            raise RuntimeError("OWNED_POSTGRESQL_PROCESS_IDENTITY_MISSING")
        with psycopg.connect(
            host=HOST,
            port=port,
            dbname="postgres",
            user="cv_cluster_admin",
            password=passwords["cv_cluster_admin"],
            connect_timeout=5,
        ) as db:
            actual = db.execute("SHOW data_directory").fetchone()
            if actual is None or Path(actual[0]).resolve() != data.resolve():
                raise RuntimeError("PHASE12_POSTGRESQL_DATA_DIRECTORY_MISMATCH")
            for role in tuple(passwords)[1:]:
                db.execute(
                    sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} NOINHERIT").format(
                        sql.Identifier(role), sql.Literal(passwords[role])
                    )
                )
            db.execute("CREATE ROLE cv_guard NOLOGIN NOINHERIT")
            db.execute("GRANT cv_guard TO cv_migrator WITH INHERIT TRUE,SET TRUE")
            version = db.execute("SELECT version()").fetchone()
        publish(
            directory,
            "phase12-ui-postgresql.json",
            {
                "port": port,
                "version": version[0] if version else None,
                "physical_data_directory_verified": True,
                "synthetic_only": True,
                "assignment": assignment,
                "process": postgres_identity,
            },
        )
        yield config
    finally:
        if started:
            pg("pg_ctl", "stop", "-D", str(data), "-m", "fast", "-w")
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            probe.bind((HOST, port))
        running = bool(postgres_identity and writer_is_running(postgres_identity))
        publish(
            directory,
            "phase12-ui-postgresql-cleanup.json",
            {
                "port": port,
                "released": True,
                "process": postgres_identity,
                "process_still_running": running,
            },
        )
        if running:
            raise RuntimeError("OWNED_POSTGRESQL_PROCESS_NOT_RELEASED")


class ApiServer:
    def __init__(self, app: Any, settings: Settings) -> None:
        self.app = app
        self.settings = settings
        self.events: list[dict[str, Any]] = []
        self.thread: threading.Thread | None = None
        self.server: uvicorn.Server | None = None

    def start(self) -> None:
        if self.thread is not None and self.thread.is_alive():
            raise RuntimeError("OWNED_API_ALREADY_RUNNING")
        self.server = uvicorn.Server(
            uvicorn.Config(
                self.app,
                host=HOST,
                port=self.settings.network.api_binding.port,
                log_level="warning",
                access_log=False,
                timeout_keep_alive=self.settings.network.keep_alive_seconds,
                timeout_graceful_shutdown=self.settings.network.shutdown_timeout_ms // 1000,
            )
        )
        self.thread = threading.Thread(target=self.server.run, daemon=True)
        self.thread.start()
        deadline = time.monotonic() + self.settings.network.request_timeout_ms / 1000
        while not self.server.started:
            if not self.thread.is_alive() or time.monotonic() >= deadline:
                raise RuntimeError("OWNED_UI_API_START_FAILED")
            time.sleep(0.02)
        self.events.append({"event": "api-started", "at": datetime.now(UTC).isoformat()})

    def stop(self) -> None:
        if self.server is not None and self.thread is not None and self.thread.is_alive():
            self.server.should_exit = True
            # The server closes what is still open only once its own shutdown time is over.
            network = self.settings.network
            self.thread.join((network.shutdown_timeout_ms + network.request_timeout_ms) / 1000)
            if self.thread.is_alive():
                raise RuntimeError("OWNED_UI_API_STOP_FAILED")
            self.events.append({"event": "api-stopped", "at": datetime.now(UTC).isoformat()})


@contextmanager
def ui_fixture(directory: Path, database_config: Path) -> Iterator[dict[str, Any]]:
    sys.path.insert(0, str(ROOT / "tests/auth"))
    from conftest import make_workspace
    from role_business_fixture import BusinessFixture, create_candidate, definitions, policy_body
    from test_applications import approved_position, checked, setup_recruitment

    api_port, desktop_port, web_port = allocate(), allocate(), allocate()
    if len({api_port, desktop_port, web_port}) != 3:
        raise RuntimeError("OWNED_UI_PORT_COLLISION")
    origins = {
        "api": f"http://{HOST}:{api_port}",
        "ui": f"http://{HOST}:{desktop_port}",
        "web": f"http://{HOST}:{web_port}",
    }
    current: Settings | None = None
    runtime: ApiServer | None = None

    def configured_app(settings: Settings) -> Any:
        nonlocal current
        raw = settings.model_dump(mode="json")
        raw["network"].update(
            api_origin=origins["api"],
            desktop_origin=origins["ui"],
            web_origin=origins["web"],
            api_binding={"host": HOST, "port": api_port},
            cors_origins=[origins["ui"], origins["web"], "http://tauri.localhost"],
        )
        raw["dependencies"].update(
            model_manifest=str(directory / "models-absent.json"),
            temporary_root=str(directory / "temporary"),
        )
        current = Settings.model_validate(raw)
        return create_app(current)

    @contextmanager
    def real_client(app: Any, *, base_url: str) -> Iterator[httpx.Client]:
        nonlocal runtime
        if current is None or not base_url:
            raise RuntimeError("OWNED_UI_SETTINGS_REQUIRED")
        runtime = ApiServer(app, current)
        runtime.start()
        try:
            with httpx.Client(
                base_url=origins["api"],
                trust_env=False,
                timeout=current.network.request_timeout_ms / 1000,
            ) as client:
                yield client
        finally:
            runtime.stop()

    config = pytest.Config.fromdictargs({"database_config": str(database_config)}, [])
    with pytest.MonkeyPatch.context() as patch:
        import conftest

        patch.setattr(conftest, "create_app", configured_app)
        patch.setattr(conftest, "TestClient", real_client)
        with make_workspace(config, patch, "local", directory) as value:
            if current is None or runtime is None:
                raise RuntimeError("OWNED_UI_WORKSPACE_NOT_READY")
            workspace = replace(value, settings=current)
            r = setup_recruitment(workspace)
            consent_window = datetime.fromisoformat(
                r.business.body["consent_expires_at"]
            ) - datetime.now(UTC)
            if consent_window.total_seconds() <= 0:
                raise RuntimeError("UI_FIXTURE_CONSENT_WINDOW_EXPIRED")
            second = approved_position(workspace, r.admin)
            for label, position in (("A", r.position), ("B", second)):
                position["title"] = "SYNTHETIC Phase12 vị trí " + label
                position["company_name"] = "SYNTHETIC Phase12 công ty " + label
                base = f"/staff/v1/companies/{position['company_id']}"
                checked(
                    workspace.client.post(
                        base,
                        headers=r.admin.headers(),
                        json={
                            "expected_revision": 1,
                            "name": position["company_name"],
                        },
                    )
                )
                updated = checked(
                    workspace.client.post(
                        f"{base}/positions/{position['position_id']}",
                        headers=r.admin.headers(),
                        json={
                            "expected_revision": position["position_revision"],
                            "title": position["title"],
                        },
                    )
                )["position"]
                position["position_revision"] = updated["revision"]
            unbound = checked(
                workspace.client.post(
                    f"/staff/v1/companies/{r.position['company_id']}/positions",
                    headers=r.admin.headers(),
                    json={"title": "SYNTHETIC chưa có bộ tiêu chí"},
                ),
                201,
            )["position"]
            alternate = create_candidate(workspace, r.business, display_name="SYNTHETIC người khác")
            archived_candidate = create_candidate(
                workspace, r.business, display_name="SYNTHETIC ứng viên lưu trữ"
            )
            archived_candidate = checked(
                workspace.client.post(
                    f"/staff/v1/candidates/{archived_candidate['id']}/archive",
                    headers=r.admin.headers(),
                    json={"expected_revision": 1, "reason": "SYNTHETIC setup"},
                )
            )["candidate"]
            archived_position = approved_position(workspace, r.admin)
            position_path = (
                f"/staff/v1/companies/{archived_position['company_id']}/positions/"
                f"{archived_position['position_id']}"
            )
            archived_position_record = checked(
                workspace.client.post(
                    position_path + "/archive",
                    headers=r.admin.headers(),
                    json={"expected_revision": archived_position["position_revision"]},
                )
            )["position"]
            company = checked(
                workspace.client.get(
                    f"/staff/v1/companies/{archived_position['company_id']}",
                    headers=r.admin.headers(),
                )
            )
            archived_company = checked(
                workspace.client.post(
                    f"/staff/v1/companies/{company['id']}/archive",
                    headers=r.admin.headers(),
                    json={"expected_revision": company["revision"]},
                )
            )["company"]
            users = checked(workspace.client.get("/staff/v1/access", headers=r.recruiter.headers()))
            login = users["identity"]["login_name"]
            controls = directory / "operator"
            controls.mkdir()
            fixture = {
                "assignment": assignment_for(directory),
                "database_port": workspace.configuration.port,
                "api_origin": origins["api"],
                "ui_origin": origins["ui"],
                "web_origin": origins["web"],
                "request_timeout_ms": current.network.request_timeout_ms,
                "login": login,
                "password": workspace.password,
                "candidate_create": r.business.body,
                "admin_token": r.admin.token,
                "recruiter_token": r.recruiter.token,
                "recruiter_user_id": r.recruiter.user,
                "tenant_id": r.admin.tenant,
                "candidate": r.candidate,
                "alternate_candidate": alternate,
                "positions": [r.position, second],
                "unbound_position": {
                    "position_id": unbound["id"],
                    "title": unbound["title"],
                    "company_id": r.position["company_id"],
                    "company_name": r.position["company_name"],
                },
                "archived_company": archived_company,
                "archived_position": archived_position_record,
                "archived_candidate": archived_candidate,
                "operator_directory": str(controls),
                "settings": str(directory / "settings.json"),
            }
            write_json(directory / "settings.json", current.model_dump(mode="json"))
            write_json(directory / "fixture.json", fixture)
            stopped = threading.Event()
            operator_log: list[dict[str, Any]] = []
            browser_users = {UUID(r.recruiter.user)}

            def operate() -> None:
                handled: set[Path] = set()
                while not stopped.is_set():
                    for path in sorted(controls.glob("*.request.json")):
                        if path in handled:
                            continue
                        handled.add(path)
                        try:
                            identity = str(UUID(path.name.removesuffix(".request.json")))
                        except ValueError:
                            operator_log.append({"action": "invalid", "ok": False})
                            continue
                        action = "invalid"
                        state: dict[str, Any]
                        try:
                            if (
                                path.name != identity + ".request.json"
                                or path.stat().st_size > 16384
                            ):
                                raise ValueError("UI_OPERATOR_COMMAND_INVALID")
                            command = json.loads(path.read_bytes())
                            if command["id"] != identity:
                                raise ValueError("UI_OPERATOR_ID_MISMATCH")
                            action = command["action"]
                            if action == "readback":
                                with workspace.connect() as db:
                                    applications = db.execute(
                                        "SELECT to_jsonb(a) FROM cv.application a "
                                        "WHERE tenant_id=%s ORDER BY id",
                                        (r.admin.tenant,),
                                    ).fetchall()
                                    events = db.execute(
                                        "SELECT to_jsonb(e) FROM cv.stage_event e "
                                        "WHERE tenant_id=%s "
                                        "ORDER BY application_id,revision",
                                        (r.admin.tenant,),
                                    ).fetchall()
                                    receipts = db.execute(
                                        "SELECT operation,operation_key,result_id "
                                        "FROM cv.command_result_v2 "
                                        "WHERE tenant_id=%s AND operation LIKE 'application.%%'",
                                        (r.admin.tenant,),
                                    ).fetchall()
                                    lifecycle = {}
                                    for kind, columns in (
                                        ("company", "id,revision,removed_at"),
                                        ("position", "id,company_id,revision,removed_at"),
                                        (
                                            "candidate_profile_v2",
                                            "candidate_id,revision,archived_at",
                                        ),
                                    ):
                                        lifecycle[kind] = db.execute(
                                            sql.SQL(
                                                "SELECT {} FROM cv.{} WHERE tenant_id=%s"
                                            ).format(sql.SQL(columns), sql.Identifier(kind)),
                                            (r.admin.tenant,),
                                        ).fetchall()
                                    audits = db.execute(
                                        "SELECT actor_id,action,record_id,scope_id "
                                        "FROM cv.audit_event "
                                        "WHERE tenant_id=%s ORDER BY created_at",
                                        (r.admin.tenant,),
                                    ).fetchall()
                                    candidate_changes = db.execute(
                                        "SELECT candidate_id,revision,action,actor_id "
                                        "FROM cv.candidate_change_v2 WHERE tenant_id=%s "
                                        "ORDER BY candidate_id,revision",
                                        (r.admin.tenant,),
                                    ).fetchall()
                                    state = {
                                        "applications": [x[0] for x in applications],
                                        "events": [x[0] for x in events],
                                        "receipts": receipts,
                                        "lifecycle": lifecycle,
                                        "audits": audits,
                                        "candidate_changes": candidate_changes,
                                    }
                            elif action == "browser-user":
                                login_name = "synthetic-browser-" + uuid4().hex
                                user = checked(
                                    workspace.client.post(
                                        "/staff/v1/users",
                                        headers=r.admin.headers(),
                                        json={
                                            "login_name": login_name,
                                            "password": workspace.password,
                                            "role": "recruiter",
                                        },
                                    )
                                )
                                browser_users.add(UUID(user["user_id"]))
                                state = {"login": login_name, "user_id": user["user_id"]}
                            elif action == "native-seed":
                                if assignment_for(directory) != "main-native":
                                    raise ValueError("NATIVE_SEED_REQUIRES_MAIN_ASSIGNMENT")
                                if command.get("built_window_observed") is not True:
                                    raise ValueError(
                                        "NATIVE_SEED_REQUIRES_OPERATOR_BUILD_OBSERVATION"
                                    )
                                # Run after the operator observes the built native window.
                                # New authenticated records retain the original fixture policies
                                # and consent duration; existing records are never extended.
                                refreshed = []
                                for session in (r.business.admin, r.business.recruiter):
                                    verified = workspace.client.get(
                                        "/auth/v1/session",
                                        headers={"Authorization": "Bearer " + session["token"]},
                                    )
                                    if verified.status_code == 401:
                                        session = workspace.login(session["identity"]["login_name"])
                                    else:
                                        checked(verified)
                                    refreshed.append(session)
                                admin, recruiter = refreshed
                                pins = {}
                                for kind, extra in definitions(workspace).items():
                                    policy = checked(
                                        workspace.client.post(
                                            "/staff/v1/policies",
                                            headers={
                                                "Authorization": "Bearer " + admin["token"],
                                                "Idempotency-Key": str(uuid4()),
                                            },
                                            json=policy_body(kind, extra),
                                        )
                                    )
                                    pins[kind + "_policy_id"] = str(policy["policy_id"])
                                with workspace.connect() as db:
                                    now = db.execute("SELECT clock_timestamp()").fetchone()
                                if now is None:
                                    raise RuntimeError("NATIVE_SEED_CLOCK_UNAVAILABLE")
                                body = {
                                    **r.business.body,
                                    **pins,
                                    "consent_expires_at": (now[0] + consent_window).isoformat(),
                                }
                                r.business = BusinessFixture(admin, recruiter, body)
                                candidate = create_candidate(
                                    workspace,
                                    r.business,
                                    display_name="SYNTHETIC ứng viên native " + uuid4().hex,
                                    email=uuid4().hex + "@synthetic.example.invalid",
                                )
                                alternate = create_candidate(
                                    workspace,
                                    r.business,
                                    display_name="SYNTHETIC ứng viên native khác " + uuid4().hex,
                                    email=uuid4().hex + "@synthetic.example.invalid",
                                )
                                archived = create_candidate(
                                    workspace,
                                    r.business,
                                    display_name="SYNTHETIC ứng viên native lưu trữ " + uuid4().hex,
                                    email=uuid4().hex + "@synthetic.example.invalid",
                                )
                                archived = checked(
                                    workspace.client.post(
                                        f"/staff/v1/candidates/{archived['id']}/archive",
                                        headers=r.recruiter.headers(),
                                        json={"expected_revision": 1, "reason": "SYNTHETIC setup"},
                                    )
                                )["candidate"]
                                positions = []
                                for label in ("A", "B", "restore"):
                                    position = approved_position(workspace, r.admin)
                                    title = "SYNTHETIC native vị trí " + label + " " + uuid4().hex
                                    company_name = (
                                        "SYNTHETIC native công ty " + label + " " + uuid4().hex
                                    )
                                    base = f"/staff/v1/companies/{position['company_id']}"
                                    checked(
                                        workspace.client.post(
                                            base,
                                            headers=r.admin.headers(),
                                            json={"expected_revision": 1, "name": company_name},
                                        )
                                    )
                                    record = checked(
                                        workspace.client.post(
                                            f"{base}/positions/{position['position_id']}",
                                            headers=r.admin.headers(),
                                            json={
                                                "expected_revision": position["position_revision"],
                                                "title": title,
                                            },
                                        )
                                    )["position"]
                                    position.update(
                                        title=title,
                                        company_name=company_name,
                                        position_revision=record["revision"],
                                    )
                                    positions.append(position)
                                restore = positions.pop()
                                base = f"/staff/v1/companies/{restore['company_id']}"
                                position = checked(
                                    workspace.client.post(
                                        f"{base}/positions/{restore['position_id']}/archive",
                                        headers=r.admin.headers(),
                                        json={"expected_revision": restore["position_revision"]},
                                    )
                                )["position"]
                                company = checked(
                                    workspace.client.get(base, headers=r.admin.headers())
                                )
                                company = checked(
                                    workspace.client.post(
                                        base + "/archive",
                                        headers=r.admin.headers(),
                                        json={"expected_revision": company["revision"]},
                                    )
                                )["company"]
                                fixture.update(
                                    candidate=candidate,
                                    alternate_candidate=alternate,
                                    archived_candidate=archived,
                                    positions=positions,
                                    archived_position=position,
                                    archived_company=company,
                                    candidate_create=body,
                                    admin_token=r.admin.token,
                                    recruiter_token=r.recruiter.token,
                                )
                                private = directory / ("native-seed-" + identity + ".json")
                                write_json(private, fixture)
                                state = {
                                    "fixture": str(private),
                                    "candidate_id": candidate["id"],
                                    "archived_candidate_id": archived["id"],
                                    "position_ids": [p["position_id"] for p in positions],
                                    "consent_expires_at": body["consent_expires_at"],
                                    "consent_window_seconds": consent_window.total_seconds(),
                                    "new_policy_versions": True,
                                    "policy_permissions_unchanged": True,
                                    "operator_declared_build_observed": True,
                                }
                                publish(
                                    directory, "phase12-native-seed-" + identity + ".json", state
                                )
                            elif action == "stage":
                                target = str(UUID(command["application_id"]))
                                state = checked(
                                    workspace.client.post(
                                        f"/staff/v1/applications/{target}/stage",
                                        headers=r.admin.headers(),
                                        json={
                                            "expected_revision": command["expected_revision"],
                                            "target_stage": command["target_stage"],
                                            "reason": command.get("reason"),
                                        },
                                    )
                                )
                            elif action == "revoke":
                                session_id = str(UUID(command["session_id"]))
                                with workspace.connect() as db:
                                    owner = db.execute(
                                        "SELECT user_id FROM cv.staff_session "
                                        "WHERE (tenant_id,id)=(%s,%s)",
                                        (r.admin.tenant, session_id),
                                    ).fetchone()
                                if owner is None or owner[0] not in browser_users:
                                    raise ValueError("UI_OPERATOR_SESSION_OUTSIDE_FIXTURE")
                                checked(
                                    workspace.client.post(
                                        "/auth/v1/revoke",
                                        headers=r.admin.headers(),
                                        json={"session_id": session_id},
                                    )
                                )
                                state = {"session_revoked": True}
                            elif action == "pause-api":
                                runtime.stop()
                                state = {"api_running": False}
                            elif action == "resume-api":
                                runtime.start()
                                state = {"api_running": True}
                            elif action == "finish":
                                stopped.set()
                                state = {"finished": True}
                            else:
                                raise ValueError("UI_OPERATOR_ACTION_NOT_ALLOWED")
                            result = {"id": identity, "action": action, "ok": True, "result": state}
                            operator_log.append({"id": identity, "action": action, "ok": True})
                        except Exception as error:
                            result = {
                                "id": identity,
                                "action": action,
                                "ok": False,
                                "error": type(error).__name__,
                            }
                            operator_log.append(
                                {
                                    "id": identity,
                                    "action": action,
                                    "ok": False,
                                    "error": type(error).__name__,
                                }
                            )
                        pending = controls / (identity + ".response.pending.json")
                        write_json(pending, result)
                        pending.rename(controls / (identity + ".response.json"))
                    stopped.wait(0.05)

            thread = threading.Thread(target=operate, daemon=True)
            thread.start()
            publish(
                directory,
                "phase12-ui-seed.json",
                {
                    "schema": "0042_guard_legacy_intake",
                    "synthetic_only": True,
                    "candidate_id": r.candidate["id"],
                    "position_ids": [r.position["position_id"], second["position_id"]],
                    "archived_company_id": archived_company["id"],
                    "archived_position_id": archived_position_record["id"],
                    "archived_candidate_id": archived_candidate["id"],
                    "seed_transport": "real authenticated HTTP",
                    "scores": None,
                },
            )
            try:
                yield {
                    "fixture": fixture,
                    "configuration": directory / "settings.json",
                    "directory": directory,
                    "api": runtime,
                    "stop": stopped,
                }
            finally:
                stopped.set()
                thread.join(current.network.shutdown_timeout_ms / 1000)
                runtime.stop()
                publish(
                    directory,
                    "phase12-ui-api-lifetime.json",
                    {
                        "owner": process_identity(os.getpid()),
                        "events": runtime.events,
                        "operator": operator_log,
                        "operator_stopped": not thread.is_alive(),
                        "api_stopped": runtime.thread is None or not runtime.thread.is_alive(),
                    },
                )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path)
    parser.add_argument("--assignment", choices=tuple(ASSIGNMENTS), default="browser")
    parser.add_argument("--db-port", type=int, choices=(65228, 65229))
    parser.add_argument("--seconds", type=int, default=1800)
    args = parser.parse_args()
    if not 1 <= args.seconds <= 7200:
        parser.error("seconds must be between 1 and 7200")
    port = ASSIGNMENTS[args.assignment][1] if args.db_port is None else args.db_port
    if port != ASSIGNMENTS[args.assignment][1]:
        parser.error("database port does not match the explicit assignment")
    directory = args.directory.resolve() if args.directory else new_directory(args.assignment)
    if args.directory:
        if assignment_for(directory, port) != args.assignment:
            parser.error("directory does not match the explicit assignment")
        root, _ = ASSIGNMENTS[args.assignment]
        root.mkdir(parents=True, exist_ok=True)
        protect_directory(root)
        directory.mkdir()
        protect_directory(directory)
    with (
        source_binding(directory),
        cluster(directory, port) as config,
        ui_fixture(directory, config) as context,
    ):
        write_json(
            directory / "ready.json",
            {
                "fixture": str(directory / "fixture.json"),
                "settings": str(context["configuration"]),
                "api_origin": context["fixture"]["api_origin"],
            },
        )
        print(f"PHASE12_UI_FIXTURE_READY {directory}", flush=True)
        context["stop"].wait(args.seconds)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
