"""Run the API against a persistent local development database.

    uv run python -m scripts.dev_stack

Starts (or reuses) the project PostgreSQL cluster, creates and migrates the
development database, configures the installation once, starts the API with
`infra/config/development.json` plus the stack settings in
`infra/config/development-stack.json`, and on first run creates the
administrator account. Credentials are written to `.local/dev/admin.json`,
never printed. Data persists between runs; only synthetic data belongs here.

Run the desktop in another terminal with
`npm run dev:desktop -- --config infra/config/development.json --profile development`.
Stop the API with Ctrl+C. `--reset` drops the development database and `.local/dev`
first, for a clean demo.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import psycopg
from alembic import command
from alembic.config import Config
from cv_api.authentication import Passwords
from cv_foundation.auth_contracts import AuthenticationPolicy
from cv_foundation.candidate_contracts import candidate_constraints
from cv_foundation.settings import Settings
from psycopg import sql
from psycopg.types.json import Jsonb
from sqlalchemy import URL, create_engine
from sqlalchemy.pool import NullPool

from scripts.test_postgres import CREDENTIALS, admin, start

ROOT = Path(__file__).resolve().parents[1]
BASE_CONFIG = ROOT / "infra/config/development.json"
STACK_CONFIG = ROOT / "infra/config/development-stack.json"
STATE = ROOT / ".local/dev"


def write_private(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def api_settings(stack: dict[str, Any]) -> tuple[Path, Settings]:
    raw = json.loads(BASE_CONFIG.read_text(encoding="utf-8"))
    documents = (STATE / "documents").resolve()
    documents.mkdir(parents=True, exist_ok=True)
    raw["dependencies"]["database_secret_env"] = stack["database_secret_env"]
    raw["dependencies"]["document_root"] = str(documents)
    raw["dependencies"]["document_storage"] = stack["document_storage"]
    # The written config lives in .local/dev, so the local AI roots must not stay relative.
    for root in ["model_root", "runtime_root"]:
        raw["dependencies"][root] = str((ROOT / raw["dependencies"][root]).resolve())
    for backend in raw["dependencies"].get("gpu_backends", {}).values():
        backend["runtime_root"] = str((ROOT / backend["runtime_root"]).resolve())
    settings = Settings.model_validate(raw)
    path = STATE / "api.json"
    write_private(path, raw)
    return path, settings


def reset(stack: dict[str, Any], passwords: dict[str, str]) -> None:
    with admin(stack["postgres_port"], passwords["cv_cluster_admin"]) as connection:
        connection.execute(
            sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(
                sql.Identifier(stack["database"])
            )
        )
    if STATE.is_dir():
        shutil.rmtree(STATE)
    print("DEVELOPMENT_RESET", flush=True)


def ensure_database(stack: dict[str, Any], passwords: dict[str, str]) -> None:
    port, name = stack["postgres_port"], stack["database"]
    with admin(port, passwords["cv_cluster_admin"]) as connection:
        exists = connection.execute(
            "SELECT 1 FROM pg_database WHERE datname=%s", (name,)
        ).fetchone()
        if not exists:
            identifier = sql.Identifier(name)
            connection.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(identifier))
            connection.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(identifier))
            connection.execute(
                sql.SQL("GRANT CONNECT ON DATABASE {} TO cv_migrator, cv_runtime").format(
                    identifier
                )
            )
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=passwords["cv_migrator"],
            host="127.0.0.1",
            port=port,
            database=name,
        ),
        poolclass=NullPool,
        hide_parameters=True,
    )
    try:
        with engine.begin() as connection:
            config = Config(str(ROOT / "apps/api/alembic.ini"))
            config.attributes.update(connection=connection, direction="upgrade")
            command.upgrade(config, "head")
    finally:
        engine.dispose()


def configure_installation(
    stack: dict[str, Any], passwords: dict[str, str], settings: Settings
) -> str | None:
    """Configure the installation once; return the startup proof for bootstrap."""
    marker = STATE / "installation.json"
    if marker.exists():
        # Keep the proof until the administrator exists, so a failed bootstrap can be retried.
        saved = json.loads(marker.read_text(encoding="utf-8"))
        return None if (STATE / "admin.json").exists() else saved.get("startup")
    policy = AuthenticationPolicy.model_validate_json(
        (ROOT / settings.dependencies.authentication_policy_file).read_text(encoding="utf-8")
    )
    startup = secrets.token_urlsafe(32)
    with psycopg.connect(
        host="127.0.0.1",
        port=stack["postgres_port"],
        dbname=stack["database"],
        user="cv_migrator",
        password=passwords["cv_migrator"],
    ) as connection:
        row = connection.execute(
            "SELECT cv.auth_configure(%s,%s,%s,%s,%s)",
            (
                settings.realm,
                settings.realm_key,
                Jsonb(policy.model_dump(mode="json")),
                hashlib.sha256(startup.encode()).hexdigest(),
                secrets.token_urlsafe(32),
            ),
        ).fetchone()
        if row is None:
            raise SystemExit("INSTALLATION_CONFIGURATION_FAILED")
        instance_id = str(row[0])
        connection.execute(
            "SELECT cv.candidate_configure_limits(%s,0,%s)",
            (instance_id, Jsonb(candidate_constraints(settings.resources).model_dump())),
        )
    write_private(marker, {"instance_id": instance_id, "startup": startup})
    return startup


def request(url: str, body: dict[str, Any] | None = None, **headers: str) -> tuple[int, Any]:
    data = json.dumps(body).encode() if body is not None else None
    call = urllib.request.Request(  # noqa: S310 - fixed loopback origin from validated settings
        url, data=data, method="POST" if data else "GET"
    )
    call.add_header("Content-Type", "application/json")
    for name, value in headers.items():
        call.add_header(name.replace("_", "-"), value)
    try:
        with urllib.request.urlopen(call, timeout=10) as response:  # noqa: S310
            return response.status, json.loads(response.read() or b"null")
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read() or b"null")


def wait_ready(origin: str, process: subprocess.Popen[bytes], timeout_seconds: int) -> None:
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise SystemExit(f"API_EXITED: {process.returncode}")
        try:
            status, _ = request(origin + "/ready")
            if status == 200:
                return
        except OSError:
            pass
        time.sleep(0.5)
    raise SystemExit("API_NOT_READY")


def align_policy(stack: dict[str, Any], passwords: dict[str, str], settings: Settings) -> None:
    """A workspace installed under an older development policy takes the configured one,
    so the API does not refuse to start with AUTH_POLICY_MISMATCH (see dev_auth_policy)."""
    if not (STATE / "admin.json").exists():
        return
    from scripts.demo_snapshot import api_running
    from scripts.dev_auth_policy import align

    # A running API compares the stored policy with the one it loaded on every login; a
    # change under it would refuse every sign-in until it restarts.
    if api_running(settings.network.api_origin):
        raise SystemExit(
            "API_ALREADY_RUNNING: another API serves the development database; stop it first"
        )

    policy = AuthenticationPolicy.model_validate_json(
        (ROOT / settings.dependencies.authentication_policy_file).read_text(encoding="utf-8")
    ).model_dump(mode="json")
    with admin(stack["postgres_port"], passwords["cv_cluster_admin"], stack["database"]) as db:
        _, changed = align(db, policy)
    if changed:
        print(
            f"AUTH_POLICY_UPDATED: sessions now last {policy['session_ttl_seconds']} s",
            flush=True,
        )


def bootstrap_admin(origin: str, startup: str, stack: dict[str, Any], settings: Settings) -> None:
    _, instance = request(origin + "/auth/v1/instance")
    policy = AuthenticationPolicy.model_validate_json(
        (ROOT / settings.dependencies.authentication_policy_file).read_text(encoding="utf-8")
    )
    password = secrets.token_urlsafe(max(24, policy.password_min_characters))
    Passwords(policy).validate(password)
    status, body = request(
        origin + "/auth/v1/bootstrap",
        {
            "instance_id": instance["instance_id"],
            "login_name": stack["admin_login"],
            "password": password,
            "agency_name": stack["agency_name"],
        },
        X_Bootstrap_Authority=startup,
    )
    if status != 200:
        raise SystemExit(f"BOOTSTRAP_FAILED: {status} {body}")
    write_private(
        STATE / "admin.json",
        {"login_name": stack["admin_login"], "password": password, "role": "admin"},
    )
    marker = STATE / "installation.json"
    saved = json.loads(marker.read_text(encoding="utf-8"))
    saved.pop("startup", None)
    write_private(marker, saved)
    print(f"ADMIN_CREATED: credentials in {(STATE / 'admin.json').as_posix()}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the API on the development database.")
    parser.add_argument("--reset", action="store_true", help="start from an empty database")
    arguments = parser.parse_args()
    stack = json.loads(STACK_CONFIG.read_text(encoding="utf-8"))
    start(stack["postgres_port"], "cv_phase03_synthetic", 200)
    passwords = json.loads(CREDENTIALS.read_text(encoding="utf-8"))
    if arguments.reset:
        reset(stack, passwords)
    ensure_database(stack, passwords)
    config_path, settings = api_settings(stack)
    startup = configure_installation(stack, passwords, settings)
    align_policy(stack, passwords, settings)
    environment = {
        **os.environ,
        stack["database_secret_env"]: json.dumps(
            {
                "host": "127.0.0.1",
                "port": stack["postgres_port"],
                "database": stack["database"],
                "user": "cv_runtime",
                "password": passwords["cv_runtime"],
                "sslmode": "disable",
                "sslrootcert": None,
                "connect_timeout_seconds": 10,
                "statement_timeout_ms": settings.network.request_timeout_ms,
                "lock_timeout_ms": settings.network.request_timeout_ms,
                "connection_limit": stack["connection_limit"],
            }
        ),
    }
    origin = settings.network.api_origin
    process = subprocess.Popen(  # noqa: S603 - this interpreter and module, no shell
        [
            sys.executable,
            "-m",
            "cv_api",
            "--config",
            str(config_path),
            "--profile",
            settings.profile.value,
        ],
        cwd=ROOT,
        env=environment,
    )
    try:
        wait_ready(origin, process, 60)
        if startup is not None:
            bootstrap_admin(origin, startup, stack, settings)
        print(f"API_READY {origin} (Ctrl+C to stop)", flush=True)
        process.wait()
    except KeyboardInterrupt:
        pass
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)


if __name__ == "__main__":
    main()
