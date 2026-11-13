"""Run Phase 12 backend tests in an exclusive Worker B PostgreSQL cluster."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
from contextlib import chdir
from datetime import UTC, datetime
from pathlib import Path

import psycopg
import pytest
from cv_foundation.settings import DatabaseTestSettings
from cv_foundation.windows_privacy import protect_directory
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / ".local/phase03/phase12-worker-b"
HOST = "127.0.0.1"
PORT = 65228
ROLES = ("cv_cluster_admin", "cv_migrator", "cv_runtime", "cv_public", "cv_probe")


def source_files() -> dict[str, str]:
    inputs = {
        ROOT / "pyproject.toml",
        ROOT / "uv.lock",
        ROOT / "scripts/phase12_backend_tests.py",
        ROOT / "scripts/evidence_pytest.py",
        ROOT / "tests/python/test_rubric_definitions.py",
    }
    for folder in (
        "apps/api/src",
        "apps/api/migrations",
        "packages/foundation/src",
        "tests/auth",
        "infra/config",
        "scripts/verification",
        "contracts",
    ):
        inputs.update(
            path
            for path in (ROOT / folder).rglob("*")
            if path.is_file() and path.suffix in {".py", ".sql", ".json", ".ini"}
        )
    return {
        path.relative_to(ROOT).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(inputs)
    }


class PytestSelection:
    includes_full_auth: bool | None = None

    @pytest.hookimpl(tryfirst=True)
    def pytest_cmdline_main(self, config: pytest.Config) -> pytest.ExitCode:
        # Pytest has resolved its configuration and CLI, but no session has started.
        auth = ROOT / "tests/auth"
        selectors = [argument.partition("::")[0] for argument in config.args]
        directories = [(ROOT / selector).resolve() for selector in selectors]
        self.includes_full_auth = any(path == auth or path in auth.parents for path in directories)
        if config.getoption("pyargs"):
            self.includes_full_auth |= any(
                selector in {"tests", "tests.auth"} for selector in selectors
            )
        return pytest.ExitCode.OK


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", choices=("phase12", "auth"), default="phase12")
    parser.add_argument("--test-path", action="append", type=Path, default=[])
    parser.add_argument("--timeout-seconds", type=int, default=1800)
    parser.add_argument("pytest_args", nargs=argparse.REMAINDER)
    options = parser.parse_args()
    if not 1 <= options.timeout_seconds <= 7200:
        parser.error("timeout-seconds must be between 1 and 7200")
    args = options.pytest_args
    if args[:1] == ["--"]:
        args = args[1:]
    selected_paths = list(options.test_path)
    forwarded: list[str] = []
    for argument in args:
        path = (ROOT / argument).resolve()
        if path.exists() and path.is_relative_to(ROOT / "tests/auth"):
            selected_paths.append(path)
        else:
            forwarded.append(argument)
    args = forwarded
    if selected_paths:
        cases = []
        selected_roots: list[Path] = []
        for selected in sorted(set(selected_paths), key=lambda path: len(path.parts)):
            candidate = (ROOT / selected).resolve(strict=True)
            if not candidate.is_relative_to(ROOT / "tests/auth"):
                raise RuntimeError("AUTH_REGRESSION_PATH_OUTSIDE_TEST_SCOPE")
            if any(candidate.is_relative_to(parent) for parent in selected_roots):
                continue
            selected_roots.append(candidate)
            cases.append(candidate.relative_to(ROOT).as_posix())
    elif options.suite == "auth":
        cases = ["tests/auth"]
    else:
        cases = sorted(
            path.relative_to(ROOT).as_posix()
            for path in (ROOT / "tests/auth").glob("test_phase12_*.py")
        )
    template = ROOT / "infra/config/database-test.json"
    selection = PytestSelection()
    try:
        with chdir(ROOT):
            parsed = pytest.main(
                ["--database-config", str(template), "-p", "no:cacheprovider", *cases, *args],
                plugins=[selection],
            )
    except ValueError as error:
        parser.error(f"invalid pytest options ({error})")
    if parsed != pytest.ExitCode.OK or selection.includes_full_auth is None:
        parser.error("unable to resolve pytest selection")
    if selection.includes_full_auth:
        from scripts.verification.core import EvidenceError
        from scripts.verification.storage import Child

        try:
            Child.from_environment()
        except EvidenceError as error:
            parser.error(f"full auth suite requires a registered evidence command ({error})")
    sample = DatabaseTestSettings.model_validate_json(template.read_bytes())
    binaries = {name: shutil.which(name) for name in ("initdb", "pg_ctl")}
    if any(path is None for path in binaries.values()):
        raise RuntimeError("Worker B requires the installed PostgreSQL initdb and pg_ctl")
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        probe.bind((HOST, PORT))
    PRIVATE.mkdir(parents=True, exist_ok=True)
    if not PRIVATE.resolve().is_relative_to(ROOT):
        raise RuntimeError("Worker B private path is outside the checkout")
    run = Path(tempfile.mkdtemp(prefix="run-", dir=PRIVATE))
    protect_directory(run)
    print(f"Worker B private run: {run}", flush=True)
    before_source = source_files()
    (run / "source-before.json").write_text(json.dumps(before_source, indent=2), encoding="utf-8")
    (run / "start.json").write_text(
        json.dumps(
            {
                "at": datetime.now(UTC).isoformat(),
                "python": sys.version,
                "platform": platform.platform(),
                "pytest_arguments": args,
                "postgresql_binaries": {
                    name: {
                        "path": path,
                        "sha256": hashlib.sha256(Path(path).read_bytes()).hexdigest(),
                    }
                    for name, path in binaries.items()
                    if path is not None
                },
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    cluster = run / "cluster"
    credentials = run / "credentials.json"
    passwords = {role: secrets.token_urlsafe(32) for role in ROLES}
    credentials.write_text(json.dumps(passwords), encoding="utf-8")
    config = run / "database.json"
    config.write_text(
        json.dumps(
            {
                "profile": "test",
                "host": HOST,
                "port": PORT,
                "database": "cv_phase03_worker_b",
                "cluster_directory": str(cluster),
                "credential_file": str(credentials),
                "connect_timeout_seconds": 5,
                "statement_timeout_ms": 20000,
                "lock_timeout_ms": 12000,
                "startup_timeout_seconds": 30,
                "seed_validity_seconds": 600,
                "synthetic_company_count": sample.synthetic_company_count,
                "synthetic_person_count": sample.synthetic_person_count,
                "query_page_size": sample.query_page_size,
            }
        ),
        encoding="utf-8",
    )

    def pg(tool: str, log: str, *flags: str, check: bool = True) -> int:
        binary = binaries[tool]
        assert binary is not None  # noqa: S101
        with (run / log).open("x", encoding="utf-8") as output:
            return subprocess.run(  # noqa: S603
                [binary, *flags],
                cwd=ROOT,
                stdin=subprocess.DEVNULL,
                stdout=output,
                stderr=subprocess.STDOUT,
                timeout=60,
                check=check,
                creationflags=subprocess.CREATE_NO_WINDOW,
            ).returncode

    password_file = run / "init-password"
    password_file.write_text(passwords[ROLES[0]], encoding="utf-8")
    try:
        pg(
            "initdb",
            "initdb.log",
            "-D",
            str(cluster),
            "-U",
            ROLES[0],
            "--pwfile",
            str(password_file),
            "--auth=scram-sha-256",
            "--encoding=UTF8",
            "--locale-provider=builtin",
            "--locale=C",
        )
    finally:
        password_file.unlink(missing_ok=True)
    with (cluster / "postgresql.conf").open("a", encoding="utf-8") as stream:
        stream.write(
            f"\nlisten_addresses = '{HOST}'\nport = {PORT}\ntimezone = 'UTC'\n"
            "log_statement = 'none'\nlog_min_error_statement = 'panic'\n"
        )
    try:
        pg(
            "pg_ctl",
            "start.log",
            "start",
            "-D",
            str(cluster),
            "-l",
            str(run / "server.log"),
            "-w",
            "-t",
            "30",
        )
        with psycopg.connect(
            host=HOST,
            port=PORT,
            dbname="postgres",
            user=ROLES[0],
            password=passwords[ROLES[0]],
            connect_timeout=5,
        ) as db:
            identity = db.execute("SELECT version(), current_setting('data_directory')").fetchone()
            if identity is None or Path(identity[1]).resolve() != cluster.resolve():
                raise RuntimeError("Worker B PostgreSQL ownership mismatch")
            print(identity[0], flush=True)
            for role in ROLES[1:]:
                db.execute(
                    sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} NOINHERIT").format(
                        sql.Identifier(role), sql.Literal(passwords[role])
                    )
                )
            db.execute("CREATE ROLE cv_guard NOLOGIN NOINHERIT")
            db.execute("GRANT cv_guard TO cv_migrator WITH INHERIT TRUE, SET TRUE")
        environment = os.environ.copy()
        environment["GIT_OPTIONAL_LOCKS"] = "0"
        environment["PYTHONPATH"] = os.pathsep.join(
            (str(ROOT / "tests/auth"), str(ROOT), environment.get("PYTHONPATH", ""))
        )
        command = [
            sys.executable,
            "-X",
            "utf8",
            "-m",
            "pytest",
            "--database-config",
            str(config),
            "--basetemp",
            str(run / "pytest-temp"),
            "-p",
            "no:cacheprovider",
            "-p",
            "phase12_fixture",
            "-vv",
            "--tb=short",
            "--junitxml",
            str(run / "pytest.xml"),
            *cases,
            *args,
        ]
        print(subprocess.list2cmdline(command), flush=True)
        with (run / "pytest.log").open("x", encoding="utf-8") as output:
            result = subprocess.run(  # noqa: S603
                command,
                cwd=ROOT,
                stdout=output,
                stderr=subprocess.STDOUT,
                check=False,
                env=environment,
                timeout=options.timeout_seconds,
            )
        after_source = source_files()
        changed = sorted(
            name
            for name in before_source.keys() | after_source.keys()
            if before_source.get(name) != after_source.get(name)
        )
        (run / "source-after.json").write_text(json.dumps(after_source, indent=2), encoding="utf-8")
        (run / "result.json").write_text(
            json.dumps(
                {
                    "at": datetime.now(UTC).isoformat(),
                    "exit_code": result.returncode,
                    "source_changed_during_run": changed,
                    "pytest_log_sha256": hashlib.sha256(
                        (run / "pytest.log").read_bytes()
                    ).hexdigest(),
                    "junit_exists": (run / "pytest.xml").is_file(),
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        log = (run / "pytest.log").read_text(encoding="utf-8")
        print("\n".join(log.splitlines()[-100:]))
        if changed:
            print("Source changed during this attempt: " + ", ".join(changed), flush=True)
        return result.returncode
    finally:
        if pg("pg_ctl", "status.log", "status", "-D", str(cluster), check=False) == 0:
            pg("pg_ctl", "stop.log", "stop", "-D", str(cluster), "-m", "fast", "-w")
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            probe.bind((HOST, PORT))
        print("Worker B PostgreSQL stopped and reserved port released.", flush=True)


if __name__ == "__main__":
    if not __package__:
        sys.path.insert(0, str(ROOT))
    raise SystemExit(main())
