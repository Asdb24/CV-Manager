"""Execute the storage acceptance suite against a newly owned PostgreSQL cluster."""

from __future__ import annotations

import argparse
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

import psycopg
from cv_foundation.settings import DatabaseTestSettings
from cv_foundation.windows_privacy import protect_directory
from psycopg import sql

from scripts.verification.storage import Child

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
CLUSTER_ADMIN = "cv_cluster_admin"
LOGIN_ROLES = (CLUSTER_ADMIN, "cv_migrator", "cv_runtime", "cv_public", "cv_probe")


def port_is_free(port: int) -> None:
    with socket.socket() as probe:
        if sys.platform == "win32":
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        probe.bind((HOST, port))


def tool(name: str) -> str:
    executable = shutil.which(name)
    if executable is None:
        raise RuntimeError("POSTGRESQL_TEST_TOOL_MISSING")
    return executable


def execute(
    argv: list[str], output: Path, *, timeout: int, environment: dict[str, str] | None = None
) -> int:
    with output.open("xb") as stream:
        return subprocess.run(  # noqa: S603 - fixed binaries and bounded test-only arguments
            argv,
            cwd=ROOT,
            env=environment,
            stdin=subprocess.DEVNULL,
            stdout=stream,
            stderr=subprocess.STDOUT,
            timeout=timeout,
            check=False,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        ).returncode


def require_zero(result: int, code: str) -> None:
    if result != 0:
        raise RuntimeError(code)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--owner", choices=("main", "reviewer"), required=True)
    parser.add_argument("--timeout-seconds", type=int, required=True)
    parser.add_argument("--database-statement-timeout-ms", type=int)
    parser.add_argument("--database-lock-timeout-ms", type=int)
    parser.add_argument("nodeids", nargs="*")
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535 or not 1 <= args.timeout_seconds <= 7200:
        parser.error("Invalid test port or timeout")
    initdb = tool("initdb")
    pg_ctl = tool("pg_ctl")
    child = Child.from_environment() if os.environ.get("CV_EVIDENCE_CONTEXT") else None
    port_is_free(args.port)
    # The existing DatabaseTestSettings only admits the synthetic cluster area.
    private = ROOT / ".local/phase03" / f"phase13-{args.owner}"
    private.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="acceptance-", dir=private))
    if sys.platform == "win32":
        protect_directory(run)
    cluster = run / "cluster"
    credentials = run / "credentials.json"
    password_file = run / "init-password"
    config = run / "database.json"
    passwords = {role: secrets.token_urlsafe(32) for role in LOGIN_ROLES}
    sample = DatabaseTestSettings.model_validate_json(
        (ROOT / "infra/config/database-test.json").read_bytes()
    )
    settings = {
        **sample.model_dump(mode="json"),
        "cluster_directory": str(cluster),
        "credential_file": str(credentials),
        "port": args.port,
    }
    for field, value in (
        ("statement_timeout_ms", args.database_statement_timeout_ms),
        ("lock_timeout_ms", args.database_lock_timeout_ms),
    ):
        if value is not None:
            settings[field] = value
    owned_settings = DatabaseTestSettings.model_validate(settings)
    credentials.write_text(json.dumps(passwords), encoding="utf-8")
    config.write_text(owned_settings.model_dump_json(), encoding="utf-8")
    password_file.write_text(passwords[CLUSTER_ADMIN], encoding="ascii")
    print(f"Phase 13 acceptance artifacts: {run.relative_to(ROOT).as_posix()}", flush=True)
    try:
        require_zero(
            execute(
                [
                    initdb,
                    "-D",
                    str(cluster),
                    "-U",
                    CLUSTER_ADMIN,
                    "--pwfile",
                    str(password_file),
                    "--auth=scram-sha-256",
                    "--encoding=UTF8",
                    "--locale-provider=builtin",
                    "--locale=C",
                ],
                run / "initdb.log",
                timeout=sample.startup_timeout_seconds,
            ),
            "POSTGRESQL_INITIALIZATION_FAILED",
        )
    finally:
        password_file.unlink()
    with (cluster / "postgresql.conf").open("a", encoding="ascii") as stream:
        stream.write(
            f"\nlisten_addresses = '{HOST}'\nport = {args.port}\ntimezone = 'UTC'\n"
            "log_statement = 'none'\nlog_min_error_statement = 'panic'\n"
        )
    pg = [pg_ctl, "-D", str(cluster), "-t", str(sample.startup_timeout_seconds)]
    try:
        require_zero(
            execute(
                [*pg, "start", "-l", str(run / "server.log"), "-w"],
                run / "start.log",
                timeout=sample.startup_timeout_seconds + 10,
            ),
            "POSTGRESQL_START_FAILED",
        )
        with psycopg.connect(
            host=HOST,
            port=args.port,
            dbname="postgres",
            user=CLUSTER_ADMIN,
            password=passwords[CLUSTER_ADMIN],
            connect_timeout=sample.connect_timeout_seconds,
        ) as db:
            identity = db.execute("SELECT version(), current_setting('data_directory')").fetchone()
            if identity is None or Path(identity[1]).resolve() != cluster.resolve():
                raise RuntimeError("POSTGRESQL_TEST_OWNERSHIP_MISMATCH")
            for role in LOGIN_ROLES[1:]:
                db.execute(
                    sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} NOINHERIT").format(
                        sql.Identifier(role), sql.Literal(passwords[role])
                    )
                )
            db.execute("CREATE ROLE cv_guard NOLOGIN NOINHERIT")
            db.execute("GRANT cv_guard TO cv_migrator WITH INHERIT TRUE, SET TRUE")
        (run / "postgresql-version.txt").write_text(identity[0], encoding="utf-8")
        environment = os.environ.copy()
        environment.update(
            PYTHONDONTWRITEBYTECODE="1",
            GIT_OPTIONAL_LOCKS="0",
            PYTHONPATH=os.pathsep.join(
                str(ROOT / path)
                for path in (".", "apps/api/src", "packages/foundation/src", "apps/worker/src")
            ),
            CV_PHASE13_READBACK=str(run / "readback"),
        )
        nodes = args.nodeids or [
            "tests/auth/test_phase13_storage_sql.py",
            "tests/auth/test_phase13_storage_integration.py",
        ]
        result = execute(
            [
                sys.executable,
                "-X",
                "utf8",
                "-m",
                "pytest",
                "-p",
                "no:cacheprovider",
                "--database-config",
                str(config),
                "--basetemp",
                str(run / "pytest-temp"),
                "--junitxml",
                str(run / "pytest.xml"),
                "-vv",
                "--tb=short",
                *(["-p", "scripts.evidence_pytest"] if child is not None else []),
                *nodes,
            ],
            run / "pytest.log",
            timeout=args.timeout_seconds,
            environment=environment,
        )
        if child is not None:
            readback = run / "readback"
            for item in sorted(readback.glob("*.json")):
                child.publish("storage-readback/" + item.name, item.read_bytes())
        print(f"Pytest exit {result}. Details in pytest.log and pytest.xml.", flush=True)
        return result
    finally:
        timeout = sample.startup_timeout_seconds + 10
        if execute([*pg, "status"], run / "status.log", timeout=timeout) == 0:
            require_zero(
                execute([*pg, "stop", "-m", "fast", "-w"], run / "stop.log", timeout=timeout),
                "POSTGRESQL_STOP_FAILED",
            )
        port_is_free(args.port)
        print("Owned PostgreSQL stopped and port released.", flush=True)


if __name__ == "__main__":
    raise SystemExit(main())
