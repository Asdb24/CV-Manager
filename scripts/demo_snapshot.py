"""Save and restore the demo state: the development database, its PDFs and .local/dev.

    uv run python -m scripts.demo_snapshot save
    uv run python -m scripts.demo_snapshot list
    uv run python -m scripts.demo_snapshot restore latest --yes
    uv run python -m scripts.demo_snapshot restore 20261205-090000 --yes

`save` writes `.local/demo/snapshots/<timestamp>/`: `database.dump` (pg_dump -Fc of the
development database, as the cluster administrator), a copy of `.local/dev/documents`
(the stored PDFs) and of the state files in `.local/dev` that must match the database
(`demo.json`, `seed.json`, `installation.json`, `admin.json`, `api.json`,
`demo-accounts.json` and the refresh-consent progress files). The API may keep running
while saving: the state files are copied before the dump and the PDFs after it, and a
seed that writes the state files meanwhile discards the snapshot. A documents folder
that is, or holds, a link or junction is refused.

`restore` needs --yes and a stopped API. It first finds pg_restore and has it read the
archive, then renames the current development database aside and recreates it from the
dump (pg_restore --create, so owners, grants and SECURITY DEFINER functions come back as
they were). If pg_restore fails, the partial database is dropped and the old one renamed
back, so nothing is lost. Then it stages the saved state files, moves the current ones
aside to `.local/dev/before-restore-<timestamp>/` and moves the staged ones in; if that
fails or is interrupted, the files and the database are both put back. Only then is the
old database dropped. Consent keeps its saved end date: a snapshot older than the consent
window restores candidates that can no longer be opened.

The stored PDFs are never moved or copied back. The API binds its storage folder to that
folder's file-system identity and protection, and the database records the binding, so
it refuses any copy. A restore instead checks, before touching the database, that the
live folder still holds every PDF of the snapshot byte for byte (uploads made after the
snapshot may stay); the saved copy is there for that check and for inspection.

Both commands start the PostgreSQL cluster when it is stopped (scripts/demo_launch.ps1
stops it when the app closes), the way `scripts.dev_stack` does, and stop it again
afterwards. pg_dump and pg_restore are found on PATH like the other PostgreSQL tools.
Passwords travel in PGPASSWORD, never on the command line.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NoReturn

import psycopg
from psycopg import sql

from scripts.demo_paths import ROOT, guard

SNAPSHOTS = ROOT / ".local/demo/snapshots"
DEV = ROOT / ".local/dev"
DOCUMENTS = "documents"
# demo-accounts.json holds the passwords of the demo logins this database contains.
STATE_FILES = (
    "demo.json",
    "seed.json",
    "installation.json",
    "admin.json",
    "api.json",
    "demo-accounts.json",
)
STACK = ROOT / "infra/config/development-stack.json"
CREDENTIALS = ROOT / ".local/phase03/credentials.json"
ADMIN = "cv_cluster_admin"
# The name scripts.dev_stack passes when it starts the cluster (it only fills the test
# settings file); passing the same keeps that file as dev_stack leaves it.
CLUSTER_SETTINGS_DATABASE = "cv_phase03_synthetic"
ASIDE_SUFFIX = "_before_restore"
CONNECT_TIMEOUT_SECONDS = 10


def tool(name: str) -> str:
    """The PostgreSQL client tool on PATH, as scripts/test_postgres.py finds its binaries."""
    from scripts.test_postgres import tool as find

    return find(name)


def dump_command(pg_dump: str, port: int, database: str, target: Path) -> list[str]:
    return [
        pg_dump,
        "--host=127.0.0.1",
        f"--port={port}",
        f"--username={ADMIN}",
        "--no-password",
        "--format=custom",
        f"--file={target}",
        database,
    ]


def list_command(pg_restore: str, source: Path) -> list[str]:
    """Reads the archive's table of contents without touching any database, so a dump
    this pg_restore cannot read is refused before anything is renamed or dropped."""
    return [pg_restore, "--list", str(source)]


def restore_command(pg_restore: str, port: int, source: Path) -> list[str]:
    # --create recreates the database from the archive with its owner and grants;
    # it connects to the maintenance database first.
    return [
        pg_restore,
        "--host=127.0.0.1",
        f"--port={port}",
        f"--username={ADMIN}",
        "--no-password",
        "--create",
        "--exit-on-error",
        "--dbname=postgres",
        str(source),
    ]


def checked_name(database: str) -> str:
    if not database.replace("_", "").isalnum() or len(database) > 63:
        raise SystemExit("DEMO_DATABASE_NAME_INVALID")
    return database


def drop_statement(database: str) -> sql.Composed:
    return sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(
        sql.Identifier(checked_name(database))
    )


def rename_statement(database: str, target: str) -> sql.Composed:
    return sql.SQL("ALTER DATABASE {} RENAME TO {}").format(
        sql.Identifier(checked_name(database)), sql.Identifier(checked_name(target))
    )


def aside_name(database: str) -> str:
    return checked_name(database + ASIDE_SUFFIX)


def password_environment(password: str) -> dict[str, str]:
    timeout = str(CONNECT_TIMEOUT_SECONDS)
    return {**os.environ, "PGPASSWORD": password, "PGCONNECT_TIMEOUT": timeout}


def snapshot_name(now: datetime) -> str:
    return now.strftime("%Y%m%d-%H%M%S")


def resolve_snapshot(name: str, root: Path = SNAPSHOTS) -> Path:
    if name == "latest":
        found = sorted(path for path in root.glob("*") if (path / "snapshot.json").exists())
        if not found:
            raise SystemExit("DEMO_SNAPSHOT_MISSING: run `save` first")
        return guard(found[-1])
    if not name.replace("-", "").isdigit():
        raise SystemExit("DEMO_SNAPSHOT_NAME_INVALID: use a timestamp folder name or 'latest'")
    path = guard(root / name)
    if not (path / "snapshot.json").exists():
        raise SystemExit(f"DEMO_SNAPSHOT_MISSING: {name}")
    return path


def api_running(origin: str) -> bool:
    try:
        with urllib.request.urlopen(origin + "/live", timeout=2):  # noqa: S310 - loopback
            return True
    except (urllib.error.URLError, OSError):
        return False


def cluster_running(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1):
            return True
    except OSError:
        return False


@contextmanager
def cluster(port: int) -> Iterator[None]:
    """Use the cluster as found; when it is stopped, start it the way scripts.dev_stack
    does (demo_launch.ps1 stops it when the app closes) and stop it again afterwards."""
    if cluster_running(port):
        yield
        return
    from scripts.test_postgres import start, stop

    print("DEMO_CLUSTER_STARTING: the PostgreSQL cluster was stopped; starting it", flush=True)
    start(port, CLUSTER_SETTINGS_DATABASE, 200)
    try:
        yield
    finally:
        stop()


def connect_admin(port: int, password: str) -> psycopg.Connection[Any]:
    try:
        return psycopg.connect(
            host="127.0.0.1",
            port=port,
            dbname="postgres",
            user=ADMIN,
            password=password,
            autocommit=True,
            connect_timeout=CONNECT_TIMEOUT_SECONDS,
        )
    except psycopg.OperationalError as error:
        raise SystemExit(
            f"DEMO_CLUSTER_UNREACHABLE: 127.0.0.1:{port} ({str(error).strip()}); "
            "start it with `uv run python scripts/test_postgres.py start` and retry"
        ) from None


def database_exists(connection: psycopg.Connection[Any], name: str) -> bool:
    found = connection.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,))
    return found.fetchone() is not None


def replace_database(port: int, database: str, password: str, command: list[str]) -> bool:
    """Rename the current database aside and restore. A failed restore drops the partial
    database and renames the old one back. Returns whether an old database was renamed
    aside; the caller drops it with drop_aside() once nothing else can fail."""
    aside = aside_name(database)
    with connect_admin(port, password) as connection:
        if database_exists(connection, aside):
            raise SystemExit(
                f"DEMO_RESTORE_LEFTOVER: database {aside} is left from a restore that did not "
                f"finish. If {database} is missing or broken, rename {aside} back to it; "
                f"otherwise drop {aside}. Then restore again."
            )
        moved = database_exists(connection, database)
        if moved:
            # The API is stopped; this ends any other session (a worker, psql) as
            # DROP ... WITH (FORCE) would, since a database in use cannot be renamed.
            connection.execute(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                "WHERE datname = %s AND pid <> pg_backend_pid()",
                (database,),
            )
            connection.execute(rename_statement(database, aside))
    try:
        run(command, password)
    except (SystemExit, KeyboardInterrupt) as failure:
        # Ctrl+C during pg_restore rolls back too: never leave the old data renamed aside.
        roll_back_database(port, database, password, moved, failure)
    return moved


def drop_aside(port: int, database: str, password: str) -> None:
    aside = aside_name(database)
    try:
        with connect_admin(port, password) as connection:
            connection.execute(drop_statement(aside))
    except (psycopg.Error, SystemExit) as error:
        print(f"DEMO_RESTORE_ASIDE_KEPT: drop database {aside} by hand ({error})")


def stack_settings() -> tuple[int, str, str]:
    stack = json.loads(STACK.read_text(encoding="utf-8"))
    if not CREDENTIALS.exists():
        raise SystemExit("DEMO_CLUSTER_CREDENTIALS_MISSING: start scripts.dev_stack once first")
    password = json.loads(CREDENTIALS.read_text(encoding="utf-8"))[ADMIN]
    return int(stack["postgres_port"]), str(stack["database"]), str(password)


def run(command: list[str], password: str) -> None:
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    result = subprocess.run(  # noqa: S603 - PostgreSQL client from PATH, no shell
        command,
        check=False,
        env=password_environment(password),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        creationflags=flags,
    )
    if result.returncode != 0:
        raise SystemExit(
            f"DEMO_POSTGRESQL_FAILED: {Path(command[0]).name}\n{result.stderr.strip()}"
        )


def state_names(folder: Path) -> list[str]:
    """The state files saved with a snapshot: the fixed ones plus every refresh-consent
    progress file (refresh.<label>.json), which records revisions of this database."""
    refresh = sorted(path.name for path in folder.glob("refresh.*.json")) if folder.is_dir() else []
    return [*STATE_FILES, *refresh]


def digest(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            hasher.update(block)
    return hasher.hexdigest()


def linked(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


def documents_source(documents: Path) -> Path | None:
    """The stored PDFs to snapshot, or None when there are none. A link or junction, at the
    folder or anywhere below it, could lead into the labelling set, so it is refused."""
    if not documents.exists() and not linked(documents):
        return None
    if linked(documents):
        raise SystemExit(f"DEMO_DOCUMENTS_LINKED: {documents} is a link; snapshot refused")
    source = guard(documents)
    for folder, folders, files in os.walk(source):
        for name in (*folders, *files):
            path = Path(folder) / name
            if linked(path):
                raise SystemExit(f"DEMO_DOCUMENTS_LINKED: {path} is a link; snapshot refused")
            guard(path)
    return source


def state_digests(folder: Path) -> dict[str, str]:
    return {name: digest(folder / name) for name in state_names(folder) if (folder / name).exists()}


def save(now: datetime) -> Path:
    """State files first, then the dump, then the PDFs. Every id in the copied state files
    was committed before the dump began, and the API stores a PDF before its row commits,
    so every row in the dump finds its PDF. A seed that changes the state files while
    saving would break that order: the snapshot is then discarded."""
    port, database, password = stack_settings()
    pg_dump = tool("pg_dump")
    documents = documents_source(DEV / DOCUMENTS)
    target = guard(SNAPSHOTS / snapshot_name(now))
    target.mkdir(parents=True, exist_ok=False)
    try:
        (target / "state").mkdir()
        for name in state_names(DEV):
            if (DEV / name).exists():
                shutil.copy2(DEV / name, target / "state" / name)
        saved = state_digests(target / "state")
        dump = target / "database.dump"
        with cluster(port):
            run(dump_command(pg_dump, port, database, dump), password)
        if documents is not None:
            shutil.copytree(documents, target / DOCUMENTS)
        if state_digests(DEV) != saved:
            raise SystemExit(
                "DEMO_SNAPSHOT_CHANGED_DURING_SAVE: a seed or refresh wrote .local/dev while "
                "saving; nothing was kept. Run `save` again once it has finished."
            )
        label = None
        if (DEV / "demo.json").exists():
            label = json.loads((DEV / "demo.json").read_text(encoding="utf-8")).get("label")
        record: dict[str, Any] = {
            "created_at": now.isoformat(),
            "database": database,
            "port": port,
            "dump_sha256": digest(dump),
            "documents": documents is not None,
            "state_files": sorted(saved),
            "demo_label": label,
            "synthetic_only": True,
        }
        (target / "snapshot.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    except BaseException:
        # A partial folder without snapshot.json is never listed, but would block the name.
        shutil.rmtree(target, ignore_errors=True)
        raise
    return target


def stored_documents(folder: Path) -> dict[str, str]:
    """Digest of each stored PDF and of each namespace's root binding, by relative path.
    The lock file and the staging area hold nothing a restored database refers to."""
    found: dict[str, str] = {}
    if not folder.is_dir():
        return found
    for namespace in sorted(path for path in folder.iterdir() if path.is_dir()):
        for path in sorted((namespace / "objects").glob("*")) + [namespace / ".root-binding"]:
            if path.is_file():
                found[path.relative_to(folder).as_posix()] = digest(path)
    return found


def check_documents(source: Path) -> None:
    """The document store is bound to its folder's file-system identity and protection, and
    the database records that binding: a copy of the folder, however exact, is refused by
    the API. So a restore keeps the live folder and only checks that it still holds every
    PDF the snapshot's database refers to, byte for byte. Later uploads may stay."""
    saved = stored_documents(source / DOCUMENTS)
    live = stored_documents(DEV / DOCUMENTS)
    missing = sorted(name for name, value in saved.items() if live.get(name) != value)
    if missing:
        raise SystemExit(
            f"DEMO_SNAPSHOT_DOCUMENTS_DIVERGED: {len(missing)} stored file(s) of the snapshot "
            f"differ from .local/dev/documents (first: {missing[0]}). The API only accepts its "
            "own storage folder, so this snapshot cannot be restored here; nothing was changed."
        )


def swap_files(source: Path, now: datetime) -> Path:
    """Put the snapshot's state files in place of the current ones.

    They are copied into a staging folder first, so a failed copy changes nothing. Then
    renames move each current file aside and each staged one in; on any failure, Ctrl+C
    included, the renames done so far are undone in reverse. Returns the folder holding
    the replaced files. The documents folder is never moved (see check_documents)."""
    stamp = snapshot_name(now)
    aside = guard(DEV / f"before-restore-{stamp}")
    staging = guard(DEV / f"restore-staging-{stamp}")
    names = sorted(set(state_names(DEV)) | set(state_names(source / "state")))
    staging.mkdir(parents=True)
    try:
        for name in names:
            if (source / "state" / name).exists():
                shutil.copy2(source / "state" / name, staging / name)
        aside.mkdir(parents=True)
        done: list[tuple[Path, Path]] = []
        try:
            for name in names:
                for origin, target in ((DEV / name, aside / name), (staging / name, DEV / name)):
                    if origin.exists():
                        origin.rename(target)
                        done.append((origin, target))
        except BaseException:
            for origin, target in reversed(done):
                target.rename(origin)
            aside.rmdir()
            raise
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    return aside


def roll_back_database(
    port: int, database: str, password: str, moved: bool, failure: BaseException
) -> NoReturn:
    """Drop the restored database and rename the previous one back, then fail."""
    aside = aside_name(database)
    try:
        with connect_admin(port, password) as connection:
            connection.execute(drop_statement(database))
            if moved:
                connection.execute(rename_statement(aside, database))
    except (psycopg.Error, SystemExit) as error:
        raise SystemExit(
            f"{failure}\nDEMO_RESTORE_ROLLBACK_FAILED: {error}. The previous data is in "
            f"database {aside}; rename it back to {database} before starting the API."
        ) from None
    raise SystemExit(
        f"{failure}\nDEMO_RESTORE_ROLLED_BACK: the development database and files are unchanged."
    ) from None


def restore(source: Path, now: datetime, origin: str) -> Path:
    record = json.loads((source / "snapshot.json").read_text(encoding="utf-8"))
    dump = source / "database.dump"
    if digest(dump) != record["dump_sha256"]:
        raise SystemExit("DEMO_SNAPSHOT_CORRUPT: database.dump does not match snapshot.json")
    if api_running(origin):
        raise SystemExit("DEMO_API_RUNNING: close the demo (scripts.dev_stack) before restoring")
    port, database, password = stack_settings()
    if record["database"] != database:
        raise SystemExit(f"DEMO_SNAPSHOT_OTHER_DATABASE: {record['database']}")
    # Whatever can fail without touching the database is checked before anything moves.
    if record.get("documents") and not (source / DOCUMENTS).is_dir():
        raise SystemExit(
            "DEMO_SNAPSHOT_DOCUMENTS_MISSING: snapshot.json records saved documents but the "
            "documents folder is gone; the database was not touched"
        )
    check_documents(source)
    pg_restore = tool("pg_restore")
    run(list_command(pg_restore, dump), password)
    with cluster(port):
        moved = replace_database(port, database, password, restore_command(pg_restore, port, dump))
        # The previous database stays renamed aside until the files are in place too, so a
        # failed or interrupted file swap can still put both back.
        try:
            # Refresh-consent progress and the demo logins belong to the database they were
            # written against: the current ones move aside, the snapshot's own come back.
            aside = swap_files(source, now)
        except BaseException as failure:
            roll_back_database(port, database, password, moved, failure)
        if moved:
            drop_aside(port, database, password)
    return aside


def describe(path: Path) -> str:
    record = json.loads((path / "snapshot.json").read_text(encoding="utf-8"))
    return f"{path.name}  nhãn demo: {record.get('demo_label') or '-'}  lúc {record['created_at']}"


def parse_arguments(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Save or restore the demo database and PDFs.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("save", help="snapshot the development database and .local/dev")
    commands.add_parser("list", help="list snapshots")
    restore_parser = commands.add_parser("restore", help="replace the development data")
    restore_parser.add_argument(
        "snapshot", help="folder name under .local/demo/snapshots or 'latest'"
    )
    restore_parser.add_argument("--yes", action="store_true", help="confirm the replacement")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    # Snapshot labels are Vietnamese; a cp1252 console cannot encode every letter.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    arguments = parse_arguments(argv)
    # The cluster files and credentials are relative to the repository root.
    os.chdir(ROOT)
    now = datetime.now(UTC)
    if arguments.command == "save":
        print(f"DEMO_SNAPSHOT_SAVED {save(now)}")
    elif arguments.command == "list":
        found = sorted(p for p in SNAPSHOTS.glob("*") if (p / "snapshot.json").exists())
        print("\n".join(describe(path) for path in found) or "Chưa có bản lưu nào.")
    else:
        source = resolve_snapshot(arguments.snapshot)
        if not arguments.yes:
            print(
                f"Sẽ xóa cơ sở dữ liệu phát triển và thay bằng bản lưu {describe(source)}.\n"
                "Tài liệu và tệp trạng thái hiện tại được chuyển sang "
                ".local/dev/before-restore-<thời điểm>. Chạy lại với --yes để tiếp tục."
            )
            return 2
        origin = json.loads((ROOT / "infra/config/development.json").read_text("utf-8"))["network"][
            "api_origin"
        ]
        aside = restore(source, now, str(origin))
        print(f"DEMO_SNAPSHOT_RESTORED {source.name}; previous files in {aside}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
