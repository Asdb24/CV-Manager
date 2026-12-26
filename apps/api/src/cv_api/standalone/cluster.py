"""The private PostgreSQL cluster of this installation.

The same steps as scripts/test_postgres.py, which serves disposable test data, with what real
data needs: PostgreSQL's own durability settings stay on, the programs come from the payload
and never from PATH, the cluster appears under its final name only once `initdb` has finished,
and the passwords are read from the sealed files instead of a plain JSON.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

import psycopg
from psycopg import sql

from cv_api.standalone.ansi import ansi_safe
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout

SUPERUSER = "cv_cluster_admin"
DATABASE = "cv_manager"
# Roles the migrations name. Only two of them ever connect in this installation.
LOGIN_ROLES = ("cv_migrator", "cv_runtime")
GROUP_ROLES = ("cv_guard", "cv_public", "cv_probe")
MAJOR = "18"
# Given to the server at every start, so the installed version owns them and a later version
# can change them; postgresql.conf stays as initdb wrote it. No value may contain a space.
SERVER_SETTINGS = {
    "listen_addresses": "127.0.0.1",
    "timezone": "UTC",
    # The API's pool, the standalone commands and a margin; nothing else may connect.
    "max_connections": "40",
    "password_encryption": "scram-sha-256",
    # Windows' default (open_datasync) leaves the drive's write cache in play; fsync flushes
    # it, so a committed transaction survives a power cut on an ordinary PC.
    "wal_sync_method": "fsync",
    # The server log is a file the user may be asked to send. It must not hold a failed
    # statement (CREATE ROLE ... PASSWORD) or the key values PostgreSQL puts in DETAIL lines.
    "log_statement": "none",
    "log_min_error_statement": "panic",
    "log_error_verbosity": "terse",
}
START_SECONDS, STOP_SECONDS = 120, 60
# How long a client waits for the server to take its connection.
CONNECT_SECONDS = 10
# How long a server still replaying its log after an unclean stop is waited for when a start
# must tell recovery apart from damage (recover-secrets, restore).
RECOVERY_SECONDS = 3600
LOG_BYTES = 5 * 1024 * 1024
# pg_ctl status: 0 running, 3 not running, 4 no usable data directory.
RUNNING = 0


def _environment(command: list[str]) -> dict[str, str]:
    """The environment in which `command` means what it says. These tools start `postgres`
    through cmd.exe, which replaces %NAME% in a path by the variable of that name, quoted or
    not, and leaves a name it does not know: so the names the paths spell are left out."""
    line = " ".join(command).upper()
    return {k: v for k, v in os.environ.items() if f"%{k.upper()}%" not in line}


def _run(layout: Layout, tool: str, arguments: list[str], failure: str) -> None:
    # The long-lived server inherits pg_ctl's handles, so output goes to a file: a pipe would
    # keep its reader waiting until the server exits.
    command = [ansi_safe(layout.tool(tool)), *arguments]
    try:
        output = (layout.logs / f"{tool}.log").open("w", encoding="utf-8")
    except OSError:
        raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
    try:
        result = subprocess.run(  # noqa: S603 - a program of this installation, no shell
            command,
            check=False,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
            env=_environment(command),
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except OSError:
        raise StandaloneError(failure) from None
    finally:
        output.close()
    if result.returncode != 0:
        raise StandaloneError(failure)


def forget_client_settings() -> None:
    """Drop the PG* variables of the Windows account from this process, and so from every
    program it starts. libpq (psycopg, pg_dump, pg_restore) takes from them each setting a
    caller does not give, and what the account set for another PostgreSQL (PGSSLMODE,
    PGSERVICE, PGOPTIONS, PGCLIENTENCODING...) is wrong for this one."""
    for name in [name for name in os.environ if name.upper().startswith("PG")]:
        del os.environ[name]


def initialized(layout: Layout) -> bool:
    return (layout.cluster / "PG_VERSION").is_file()


def require_supported(layout: Layout) -> None:
    """A cluster made by another major version cannot be opened by these programs, and
    starting them on it would only fail later with a worse message."""
    try:
        version = (layout.cluster / "PG_VERSION").read_text(encoding="ascii").strip()
    except (OSError, ValueError):
        raise StandaloneError("CLUSTER_DAMAGED") from None
    if version != MAJOR:
        raise StandaloneError("CLUSTER_VERSION_UNSUPPORTED")


def discard_leftovers(layout: Layout) -> None:
    """What a first run killed half-way left behind; neither ever held data."""
    (layout.secrets / "initdb.pw").unlink(missing_ok=True)
    if not initialized(layout):
        shutil.rmtree(layout.data / "pg.new", ignore_errors=True)


def initialize(layout: Layout, password: str) -> None:
    """Create the cluster. An interrupted run leaves only `pg.new`, which held no data."""
    if layout.cluster.exists():
        # A folder under the final name without PG_VERSION is not something this code made.
        raise StandaloneError("CLUSTER_DAMAGED")
    pending = layout.data / "pg.new"
    secret = layout.secrets / "initdb.pw"
    try:
        shutil.rmtree(pending, ignore_errors=True)
        secret.write_text(password, encoding="utf-8")
        _run(
            layout,
            "initdb",
            [
                "-D",
                ansi_safe(pending),
                "-U",
                SUPERUSER,
                "--pwfile",
                ansi_safe(secret),
                "--auth=scram-sha-256",
                "--encoding=UTF8",
                "--locale-provider=builtin",
                "--locale=C",
            ],
            "CLUSTER_INITIALIZATION_FAILED",
        )
        os.replace(pending, layout.cluster)
    except OSError:
        raise StandaloneError("CLUSTER_INITIALIZATION_FAILED") from None
    finally:
        secret.unlink(missing_ok=True)


def _pid_lines(layout: Layout) -> list[str]:
    """postmaster.pid by lines: the data folder in the ANSI code page, all else ASCII."""
    return (layout.cluster / "postmaster.pid").read_text(encoding="mbcs").splitlines()


def running_port(layout: Layout) -> int | None:
    """The port of this cluster's server when one is running, from its own pid file."""
    status = subprocess.run(  # noqa: S603
        [ansi_safe(layout.tool("pg_ctl")), "status", "-D", ansi_safe(layout.cluster)],
        check=False,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    if status.returncode != RUNNING:
        return None
    try:
        lines = _pid_lines(layout)
        return int(lines[3])
    except (OSError, ValueError, IndexError):
        raise StandaloneError("CLUSTER_STATE_UNREADABLE") from None


def rotate(log: Path) -> None:
    """Past LOG_BYTES, the log becomes <name>.1 (replacing the one before) and a new one starts."""
    try:
        if log.is_file() and log.stat().st_size > LOG_BYTES:
            os.replace(log, log.with_name(log.name + ".1"))
    except OSError:
        pass


def start(layout: Layout, port: int) -> None:
    log = layout.logs / "postgresql.log"
    rotate(log)
    _run(
        layout,
        "pg_ctl",
        [
            "start",
            "-D",
            ansi_safe(layout.cluster),
            # The port is chosen at each start, so a cluster can leave a port another program
            # has taken since.
            "-o",
            " ".join([f"-p {port}", *(f"-c {k}={v}" for k, v in SERVER_SETTINGS.items())]),
            "-l",
            ansi_safe(log),
            "-w",
            "-t",
            str(START_SECONDS),
        ],
        "CLUSTER_START_FAILED",
    )


def _ready(layout: Layout) -> bool:
    """Whether the running server accepts connections: the status line of postmaster.pid
    says "ready" (it says "starting" while the log is replayed)."""
    try:
        lines = _pid_lines(layout)
    except OSError:
        return False
    return len(lines) > 7 and lines[7].strip() == "ready"


def wait_ready(layout: Layout, seconds: float) -> int:
    """Wait until the running server accepts connections (`ready` in postmaster.pid) and
    return its port. CLUSTER_START_FAILED if it exits or does not become ready in time."""
    deadline = time.monotonic() + seconds
    while True:
        port = running_port(layout)
        if port is None:
            raise StandaloneError("CLUSTER_START_FAILED")
        if _ready(layout):
            return port
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise StandaloneError("CLUSTER_START_FAILED")
        time.sleep(min(2.0, remaining))


def start_patiently(layout: Layout, port: int) -> None:
    """Start the server, and when `pg_ctl` gives up waiting while the server is still alive
    (a long replay after an unclean stop), keep waiting for it. CLUSTER_START_FAILED only once
    the server has exited: that cluster is damaged, not slow."""
    try:
        start(layout, port)
        return
    except StandaloneError as error:
        if error.code != "CLUSTER_START_FAILED":
            raise
    wait_ready(layout, RECOVERY_SECONDS)


def ensure_ready(
    layout: Layout,
    choose_port: Callable[[], int],
    *,
    patient: bool = False,
) -> tuple[int, bool]:
    """Ensure this cluster's server is running and ready to accept connections.

    Returns `(port, started)`. If the server is already running (including one still replaying
    WAL after an earlier timeout), waits until it is ready and returns `(port, False)`.
    Otherwise starts it on a chosen port and returns `(port, True)`."""
    if running_port(layout) is not None:
        return wait_ready(layout, RECOVERY_SECONDS if patient else START_SECONDS), False
    port = choose_port()
    if patient:
        start_patiently(layout, port)
    else:
        start(layout, port)
    return port, True


def stop(layout: Layout) -> bool:
    """Stop this cluster's server if it runs. True when it had to be stopped."""
    if not initialized(layout) or running_port(layout) is None:
        return False
    _run(
        layout,
        "pg_ctl",
        ["stop", "-D", ansi_safe(layout.cluster), "-m", "fast", "-w", "-t", str(STOP_SECONDS)],
        "CLUSTER_STOP_FAILED",
    )
    return True


@contextmanager
def connect(
    port: int, user: str, password: str, database: str = DATABASE
) -> Iterator[psycopg.Connection[tuple[object, ...]]]:
    try:
        connection = psycopg.connect(
            host="127.0.0.1",
            port=port,
            dbname=database,
            user=user,
            password=password,
            connect_timeout=CONNECT_SECONDS,
            # Never answer a server on this port that asks for the password in clear.
            require_auth="scram-sha-256",
            autocommit=True,
        )
    except psycopg.OperationalError as error:
        if login_refused(error):
            # The sealed password is readable but no longer the role's: recover-secrets.
            raise StandaloneError("SECRETS_REJECTED") from None
        raise StandaloneError("CLUSTER_CONNECTION_FAILED") from None
    try:
        yield connection
    finally:
        connection.close()


def login_refused(error: psycopg.Error) -> bool:
    """Whether the server refused the password. psycopg may give no SQLSTATE for a failure
    while connecting; the server's own sentence is stable, its messages being in the C
    locale (`initialize`). A role that does not exist is refused the same way."""
    return error.sqlstate == "28P01" or "password authentication failed" in str(error)


def verify_logins(port: int, passwords: dict[str, str]) -> None:
    """Sign in once as each role: a crash between changing a password and sealing it, or
    between the two secret files, leaves a readable password the server refuses."""
    for user, password in passwords.items():
        with connect(port, user, password, "postgres"):
            pass


def ensure_roles(port: int, admin_password: str, passwords: dict[str, str]) -> None:
    """Create the roles and the database once; a later run finds them and changes nothing."""
    with connect(port, SUPERUSER, admin_password, "postgres") as connection:
        for name in (*LOGIN_ROLES, *GROUP_ROLES):
            if connection.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (name,)).fetchone():
                continue
            login = "LOGIN PASSWORD {}" if name in LOGIN_ROLES else "NOLOGIN"
            statement = sql.SQL(
                "CREATE ROLE {} "
                + login
                + " NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS"
            )
            values: list[sql.Composable] = [sql.Identifier(name)]
            if name in LOGIN_ROLES:
                # The SCRAM verifier, computed here: the password itself never reaches the
                # server in a statement.
                verifier = connection.pgconn.encrypt_password(
                    passwords[name].encode("utf-8"), name.encode("utf-8"), b"scram-sha-256"
                )
                values.append(sql.Literal(verifier.decode("ascii")))
            connection.execute(statement.format(*values))
        connection.execute("GRANT cv_guard TO cv_migrator WITH INHERIT TRUE, SET TRUE")
        database = sql.Identifier(DATABASE)
        if not connection.execute(
            "SELECT 1 FROM pg_database WHERE datname=%s", (DATABASE,)
        ).fetchone():
            connection.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(database))
        # Repeated on every run: a first run stopped right after CREATE DATABASE is completed.
        connection.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(database))
        connection.execute(
            sql.SQL("GRANT CONNECT ON DATABASE {} TO cv_migrator, cv_runtime").format(database)
        )
