"""Start a disposable PostgreSQL cluster for tests/auth and tests/database.

Used by CI and by developers. It needs only `initdb`, `pg_ctl` and `postgres`
on PATH (PostgreSQL 18), creates the project roles with random passwords and
writes the two files the test suites read:

    <dir>/database-test.json   pass to pytest as --database-config
    <dir>/credentials.json

`tests/database` needs a database migrated to its legacy revision; `prepare`
creates it. `stop` stops the cluster. No evidence context is required.

    python scripts/test_postgres.py start --port 48891

Use a port below 49152: Windows (Hyper-V, WSL) reserves blocks of the dynamic range
49152-65535 and can take a different block after each restart.
    python -m pytest tests/auth --database-config .local/phase03/database-test.json
    python scripts/test_postgres.py stop
"""

from __future__ import annotations

import argparse
import json
import secrets
import shutil
import socket
import subprocess
import sys
from pathlib import Path

import psycopg
from alembic import command
from alembic.config import Config
from psycopg import sql
from sqlalchemy import URL, create_engine
from sqlalchemy.pool import NullPool

# DatabaseTestSettings only accepts paths below .local/phase03.
OWNER = Path(".local/phase03")
CLUSTER = OWNER / "postgres"
CREDENTIALS = OWNER / "credentials.json"
SETTINGS = OWNER / "database-test.json"
LOGINS = ["cv_cluster_admin", "cv_migrator", "cv_runtime", "cv_public", "cv_probe"]
LEGACY_REVISION = "0017_used_definition_seals"


def tool(name: str) -> str:
    found = shutil.which(name)
    if found is None:
        raise SystemExit(f"POSTGRESQL_TOOL_MISSING: {name}")
    return found


def run(arguments: list[str]) -> None:
    # On Windows the long-lived server inherits pg_ctl's handles. Writing to a file
    # instead of the caller's pipe keeps a reader (a shell pipe, CI) from waiting
    # until the server exits.
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    log = OWNER / "control-command.log"
    with log.open("w", encoding="utf-8") as output:
        result = subprocess.run(  # noqa: S603 - resolved PostgreSQL binary, no shell
            arguments,
            check=False,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
            creationflags=flags,
        )
    if result.returncode != 0:
        raise SystemExit(
            f"POSTGRESQL_COMMAND_FAILED: {Path(arguments[0]).name}\n"
            + log.read_text(encoding="utf-8")
        )


def admin(port: int, password: str, database: str = "postgres") -> psycopg.Connection[object]:
    return psycopg.connect(
        host="127.0.0.1",
        port=port,
        dbname=database,
        user="cv_cluster_admin",
        password=password,
        autocommit=True,
    )


def require_free_port(port: int) -> None:
    """Fail with the reason, not pg_ctl's generic error, when the port cannot be bound."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        probe.bind(("127.0.0.1", port))
    except OSError as error:
        raise SystemExit(
            f"POSTGRESQL_PORT_UNAVAILABLE: 127.0.0.1:{port} cannot be bound ({error.strerror}). "
            "It is in use or reserved by Windows; see "
            "`netsh interface ipv4 show excludedportrange protocol=tcp` "
            "and pass --port below 49152."
        ) from None
    finally:
        probe.close()


def start(port: int, database: str, max_connections: int) -> None:
    OWNER.mkdir(parents=True, exist_ok=True)
    if not CREDENTIALS.exists():
        CREDENTIALS.write_text(json.dumps({name: secrets.token_urlsafe(32) for name in LOGINS}))
    passwords = json.loads(CREDENTIALS.read_text())
    if not CLUSTER.exists():
        secret = OWNER / "init-password"
        secret.write_text(passwords["cv_cluster_admin"])
        try:
            run(
                [
                    tool("initdb"),
                    "-D",
                    str(CLUSTER),
                    "-U",
                    "cv_cluster_admin",
                    "--pwfile",
                    str(secret),
                    "--auth=scram-sha-256",
                    "--encoding=UTF8",
                    "--locale-provider=builtin",
                    "--locale=C",
                ]
            )
        finally:
            secret.unlink(missing_ok=True)
        with (CLUSTER / "postgresql.conf").open("a", encoding="utf-8") as conf:
            # Disposable test data: durability settings are relaxed for speed.
            conf.write(
                f"\nlisten_addresses = '127.0.0.1'\nport = {port}\ntimezone = 'UTC'\n"
                f"max_connections = {max_connections}\nfsync = off\n"
                "synchronous_commit = off\nfull_page_writes = off\n"
            )
    status = subprocess.run(  # noqa: S603
        [tool("pg_ctl"), "status", "-D", str(CLUSTER)], capture_output=True, check=False
    )
    if status.returncode != 0:
        require_free_port(port)
        run(
            [
                tool("pg_ctl"),
                "start",
                "-D",
                str(CLUSTER),
                # The requested port wins over the one written at initdb, so an
                # existing cluster can move off a port Windows has since reserved.
                "-o",
                f"-p {port}",
                "-l",
                str(OWNER / "server.log"),
                "-w",
                "-t",
                "120",
            ]
        )
    with admin(port, passwords["cv_cluster_admin"]) as connection:
        for name in ["cv_migrator", "cv_runtime", "cv_public", "cv_probe", "cv_guard"]:
            if connection.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (name,)).fetchone():
                continue
            login = "NOLOGIN" if name == "cv_guard" else "LOGIN PASSWORD {}"
            statement = sql.SQL(
                "CREATE ROLE {} "
                + login
                + " NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS"
            )
            values: list[sql.Composable] = [sql.Identifier(name)]
            if name != "cv_guard":
                values.append(sql.Literal(passwords[name]))
            connection.execute(statement.format(*values))
        connection.execute("GRANT cv_guard TO cv_migrator WITH INHERIT TRUE, SET TRUE")
    SETTINGS.write_text(
        json.dumps(
            {
                "profile": "test",
                "cluster_directory": CLUSTER.as_posix(),
                "credential_file": CREDENTIALS.as_posix(),
                "host": "127.0.0.1",
                "port": port,
                "database": database,
                "connect_timeout_seconds": 10,
                "statement_timeout_ms": 30000,
                "lock_timeout_ms": 10000,
                "startup_timeout_seconds": 120,
                "seed_validity_seconds": 86400,
                "synthetic_company_count": 2000,
                "synthetic_person_count": 3000,
                "query_page_size": 50,
            },
            indent=2,
        )
        + "\n"
    )
    print(f"POSTGRESQL_READY port={port} settings={SETTINGS.as_posix()}")


def prepare_legacy() -> None:
    settings = json.loads(SETTINGS.read_text())
    passwords = json.loads(CREDENTIALS.read_text())
    port, database = settings["port"], settings["database"]
    with admin(port, passwords["cv_cluster_admin"]) as connection:
        name = sql.Identifier(database)
        connection.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(name))
        connection.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(name))
        connection.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(name))
        connection.execute(
            sql.SQL(
                "GRANT CONNECT ON DATABASE {} TO cv_migrator, cv_runtime, cv_public, cv_probe"
            ).format(name)
        )
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=passwords["cv_migrator"],
            host="127.0.0.1",
            port=port,
            database=database,
        ),
        poolclass=NullPool,
    )
    with engine.begin() as connection:
        config = Config("apps/api/alembic.ini")
        config.attributes.update(connection=connection, direction="upgrade")
        command.upgrade(config, LEGACY_REVISION)
    print(f"LEGACY_DATABASE_READY {database} at {LEGACY_REVISION}")


def stop() -> None:
    if CLUSTER.exists():
        run([tool("pg_ctl"), "stop", "-D", str(CLUSTER), "-m", "fast", "-w"])
    print("POSTGRESQL_STOPPED")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["start", "prepare", "stop"])
    parser.add_argument("--port", type=int, default=48891)
    parser.add_argument("--database", default="cv_phase03_synthetic")
    parser.add_argument("--max-connections", type=int, default=200)
    args = parser.parse_args()
    if args.action == "start":
        start(args.port, args.database, args.max_connections)
    elif args.action == "prepare":
        prepare_legacy()
    else:
        stop()


if __name__ == "__main__":
    main()
