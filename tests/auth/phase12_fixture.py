"""Real loopback transport and readbacks for the Phase 12 backend matrix."""

from __future__ import annotations

import json
import os
import shutil
import socket
import ssl
import subprocess
import threading
import time
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from typing import Any

import conftest
import httpx
import psycopg
import pytest
import uvicorn
from conftest import AuthWorkspace
from cv_api import candidates
from cv_api.app import create_app
from cv_foundation.settings import DatabaseTestSettings, Settings
from fastapi import FastAPI
from psycopg import sql
from pydantic import model_validator

from scripts.verification.storage import Child

PREDECESSOR = "0040_staff_role_business"
WORKER_B = Path.cwd().resolve() / ".local/phase03/phase12-worker-b"
WATCHED_TABLES = (
    "application",
    "stage_event",
    "company",
    "company_change",
    "position",
    "position_change",
    "candidate",
    "candidate_profile_v2",
    "candidate_change_v2",
    "privacy_scope",
    "command_result",
    "command_result_v2",
    "audit_event",
    "auth_audit",
    "auth_command",
    "evaluation",
    "intake",
    "intake_review",
    "erasure_request",
)


class Phase12DatabaseTestSettings(DatabaseTestSettings):
    @model_validator(mode="after")
    def owned_paths(self) -> Phase12DatabaseTestSettings:
        cluster = Path(self.cluster_directory).resolve()
        credential_file = Path(self.credential_file).resolve()
        if cluster.is_relative_to(WORKER_B):
            if self.port != 65228 or credential_file.parent != cluster.parent:
                raise ValueError("WORKER_B_CLUSTER_OWNERSHIP_MISMATCH")
            return self
        root = Path.cwd().resolve()
        permitted = (root / ".local/phase03", root / ".local/phase12")
        if not any(cluster.is_relative_to(path) for path in permitted):
            raise ValueError("DATABASE_TEST_PATH_OUTSIDE_OWNED_DIRECTORY")
        if credential_file.parent != cluster.parent or self.port in {5451, 65228}:
            raise ValueError("PHASE12_REQUIRES_OWNED_DISPOSABLE_DATABASE")
        return self


def pytest_sessionstart(session: pytest.Session) -> None:
    """The standalone runner adapts legacy auth fixtures to its verified private cluster."""
    config = Path(session.config.getoption("database_config"))
    Phase12DatabaseTestSettings.model_validate_json(config.read_bytes())
    patch = pytest.MonkeyPatch()
    patch.setattr(conftest, "DatabaseTestSettings", Phase12DatabaseTestSettings)
    session.config.add_cleanup(patch.undo)


@contextmanager
def network_workspace(
    config: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    *,
    realm: str = "local",
    resource_overrides: Mapping[str, int] | None = None,
    revision: str = "head",
) -> Iterator[AuthWorkspace]:
    database_path = Path(config.getoption("database_config"))
    database = Phase12DatabaseTestSettings.model_validate_json(database_path.read_bytes())
    credentials = json.loads(Path(database.credential_file).read_bytes())
    # Authenticate and verify the physical data directory before make_workspace
    # issues its first CREATE DATABASE. This also protects main's explicit fixture.
    with psycopg.connect(
        host=database.host,
        port=database.port,
        dbname="postgres",
        user="cv_cluster_admin",
        password=credentials["cv_cluster_admin"],
        connect_timeout=database.connect_timeout_seconds,
    ) as db:
        actual = db.execute("SHOW data_directory").fetchone()
        assert actual is not None
        assert Path(actual[0]).resolve() == Path(database.cluster_directory).resolve()

    with socket.socket() as listener, monkeypatch.context() as patch:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        listener.bind((database.host, 0))
        port = listener.getsockname()[1]
        origin = f"{'https' if realm == 'server' else 'http'}://{database.host}:{port}"
        tls: dict[str, Any] = {}
        verify: ssl.SSLContext | bool = True
        if realm == "server":
            git = shutil.which("git")
            openssl = shutil.which("openssl")
            if openssl is None and git is not None:
                installed = Path(git).resolve().parents[1] / "usr/bin/openssl.exe"
                if installed.is_file():
                    openssl = str(installed)
            if openssl is None:
                raise RuntimeError("INSTALLED_OPENSSL_REQUIRED_FOR_OWNED_SERVER_TLS_FIXTURE")
            key, certificate = tmp_path / "loopback.key", tmp_path / "loopback.crt"
            with (tmp_path / "tls-creation.log").open("x", encoding="utf-8") as log:
                subprocess.run(  # noqa: S603
                    [
                        openssl,
                        "req",
                        "-x509",
                        "-newkey",
                        "rsa:2048",
                        "-sha256",
                        "-noenc",
                        "-keyout",
                        str(key),
                        "-out",
                        str(certificate),
                        "-days",
                        "1",
                        "-subj",
                        "/CN=127.0.0.1",
                        "-addext",
                        "subjectAltName=IP:127.0.0.1",
                    ],
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                    check=True,
                    timeout=database.startup_timeout_seconds,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            tls = {"ssl_keyfile": str(key), "ssl_certfile": str(certificate)}
            verify = ssl.create_default_context(cafile=str(certificate))
        actual_settings: Settings | None = None

        def isolated_app(settings: Settings) -> FastAPI:
            nonlocal actual_settings
            raw = settings.model_dump(mode="json")
            raw["dependencies"]["model_manifest"] = str(tmp_path / "absent-model-manifest.json")
            raw["dependencies"]["temporary_root"] = str(tmp_path / "temporary")
            raw["network"]["api_binding"] = {"host": database.host, "port": port}
            if realm == "local":
                raw["network"]["api_origin"] = origin
            raw["resources"].update(resource_overrides or {})
            actual_settings = Settings.model_validate(raw)
            return create_app(actual_settings)

        @contextmanager
        def real_client(app: FastAPI, *, base_url: str) -> Iterator[httpx.Client]:
            assert actual_settings is not None
            assert base_url
            server = uvicorn.Server(
                uvicorn.Config(
                    app,
                    log_level="warning",
                    access_log=False,
                    lifespan="on",
                    timeout_keep_alive=actual_settings.network.keep_alive_seconds,
                    timeout_graceful_shutdown=actual_settings.network.shutdown_timeout_ms // 1000,
                    **tls,
                )
            )
            thread = threading.Thread(
                target=server.run, kwargs={"sockets": [listener]}, daemon=True
            )
            thread.start()
            try:
                deadline = time.monotonic() + database.startup_timeout_seconds
                while not server.started and thread.is_alive() and time.monotonic() < deadline:
                    time.sleep(0.01)
                assert server.started and thread.is_alive(), "Loopback Uvicorn failed to start"
                print(f"Worker B live HTTP {origin} ({realm})")
                with httpx.Client(
                    base_url=origin,
                    timeout=actual_settings.network.request_timeout_ms / 1000,
                    trust_env=False,
                    verify=verify,
                ) as client:
                    assert client.get("/live").status_code == 200
                    yield client
            finally:
                server.should_exit = True
                thread.join(database.startup_timeout_seconds)
                assert not thread.is_alive(), "Loopback Uvicorn did not stop"

        # Scope the adapters to this fixture. Existing auth suites still use their
        # original fixture, and all Phase 12 requests use the bound TCP listener.
        patch.setattr(conftest, "DatabaseTestSettings", Phase12DatabaseTestSettings)
        patch.setattr(conftest, "create_app", isolated_app)
        patch.setattr(conftest, "TestClient", real_client)
        if revision != "head":
            patch.setattr(candidates, "SCHEMA_REVISION", revision)
        with conftest.make_workspace(
            config, patch, realm, tmp_path, migration_revision=revision
        ) as workspace:
            assert actual_settings is not None
            yield replace(workspace, settings=actual_settings)


def rows(workspace: AuthWorkspace, table: str, **identity: str) -> list[dict[str, Any]]:
    filters = sql.SQL(" AND ").join(
        sql.SQL("t.{}=%s").format(sql.Identifier(column)) for column in identity
    )
    statement = sql.SQL("SELECT to_jsonb(t) AS row FROM cv.{} t").format(sql.Identifier(table))
    if identity:
        statement += sql.SQL(" WHERE ") + filters
    statement += sql.SQL(" ORDER BY to_jsonb(t)::text")
    with workspace.connect() as db:
        return [row for (row,) in db.execute(statement, tuple(identity.values()))]


def snapshot(workspace: AuthWorkspace) -> dict[str, list[dict[str, Any]]]:
    """Compare full row content so rejected writes cannot hide behind equal counts."""
    with workspace.connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        return {
            table: [
                row
                for (row,) in db.execute(
                    sql.SQL("SELECT to_jsonb(t) FROM cv.{} t ORDER BY to_jsonb(t)::text").format(
                        sql.Identifier(table)
                    )
                )
            ]
            for table in WATCHED_TABLES
        }


def evidence(name: str, **readback: object) -> None:
    """Publish only explicitly selected synthetic counters and status fields."""
    print(json.dumps({"phase12_readback": name, **readback}, ensure_ascii=False, sort_keys=True))
    if os.environ.get("CV_EVIDENCE_CONTEXT"):
        Child.from_environment().json(f"phase12-readback/{name}.json", readback)
