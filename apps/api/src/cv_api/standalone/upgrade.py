"""A copy of the database, taken before a newer version changes its schema.

A newer installed version migrates the database of an older one at its first start. Just
before, `prepare` writes one `pg_dump` archive into the data folder's backups directory:

    backups/before-upgrade.dump   custom-format archive of the database as the old version left it
    backups/before-upgrade.json   {"from": revision, "to": revision, "created": ISO time,
                                   "bytes": size, "sha256": digest, "erasures": count}

Only one is kept: the next upgrade replaces it. It is for going back on this computer after an
upgrade that turned out wrong, and it holds personal data, so it does not stay: it is removed
once it is a week old, or once a candidate was erased or an administrator deleted a message or
an announcement after it was made (an archive that could bring an erased person back must not
exist; a payload before 0061 cannot restore it then). That is checked at every start, every
minute while open, and at close. A failed dump stops the upgrade, the database left untouched.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import psycopg
from alembic.script import ScriptDirectory
from cv_foundation.windows_privacy import protect_directory

from cv_api.standalone import cluster, installation
from cv_api.standalone.ansi import ansi_safe
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.secrets import OwnerPasswords
from cv_api.standalone.tool_log import tool_environment, tool_log

ARCHIVE, RECORD = "before-upgrade.dump", "before-upgrade.json"
KEEP = timedelta(days=7)
# Room kept free besides the archive itself, which is never larger than the database.
FREE_MARGIN = 64 * 1024 * 1024
CHUNK = 1024 * 1024
FENCE_KINDS = ("erasure", "message_deletion", "announcement_deletion")


def pending(layout: Layout, port: int, migrator_password: str) -> tuple[str, str] | None:
    """(stored revision, this version's revision) when this start is about to change the
    schema of an existing database; None for a new database, one already up to date, or one
    a newer version wrote (which `migrate` refuses)."""
    script = ScriptDirectory.from_config(installation.alembic_config(layout))
    heads = script.get_heads()
    if len(heads) != 1:
        raise StandaloneError("PAYLOAD_INCOMPLETE")
    with cluster.connect(port, "cv_migrator", migrator_password) as connection:
        if connection.execute("SELECT to_regclass('alembic_version')").fetchone() == (None,):
            return None
        row = connection.execute("SELECT version_num FROM alembic_version").fetchone()
    stored = str(row[0]) if row and row[0] is not None else None
    known = {revision.revision for revision in script.walk_revisions()}
    if stored is None or stored == heads[0] or stored not in known:
        return None
    return stored, heads[0]


def _tool(layout: Layout, name: str, arguments: list[str], password: str | None = None) -> bool:
    # Only the exit code is used: pg_dump writes to --file and pg_restore's listing is not
    # needed. stderr reaches logs/<name>.log without the server's DETAIL lines (tool_log).
    with tool_log(layout, name) as log:
        result = subprocess.run(  # noqa: S603 - a program of this installation, no shell
            [ansi_safe(layout.tool(name)), *arguments],
            check=False,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=log,
            env=tool_environment(password),
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    return result.returncode == 0


def _digest(path: Path) -> str:
    hashed = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(CHUNK), b""):
            hashed.update(block)
    return hashed.hexdigest()


def before_migration(
    layout: Layout, port: int, owner: OwnerPasswords, now: datetime | None = None
) -> dict[str, Any] | None:
    """Write the archive when this start upgrades an existing database. Returns its record."""
    change = pending(layout, port, owner.migrator)
    if change is None:
        return None
    # What an earlier upgrade or a stopped dump left goes first: a copy past its time must
    # not wait for this start to succeed, and its room counts for the new one.
    retire(layout, port, owner, now)
    folder = layout.backups
    try:
        folder.mkdir(parents=True, exist_ok=True)
        # Every time, not only when the folder is made: a start that made it and then failed
        # to restrict it leaves a folder with the wider list of a shell-made data folder.
        protect_directory(folder, contents=True)
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
            row = connection.execute("SELECT pg_database_size(%s)", (cluster.DATABASE,)).fetchone()
            erasures = erasure_count(connection)
        size = int(str(row[0])) if row else 0
        if shutil.disk_usage(folder).free < size + FREE_MARGIN:
            raise StandaloneError("UPGRADE_BACKUP_NO_ROOM")
        archive, record = folder / (ARCHIVE + ".new"), folder / (RECORD + ".new")
        archive.unlink(missing_ok=True)
        # The cluster administrator reads every row: the migration owner cannot read tables
        # under forced row-level security.
        dumped = _tool(
            layout,
            "pg_dump",
            [
                "--format=custom",
                "--host=127.0.0.1",
                f"--port={port}",
                f"--username={cluster.SUPERUSER}",
                "--no-password",
                f"--file={ansi_safe(archive)}",
                cluster.DATABASE,
            ],
            owner.cluster_admin,
        )
        # An archive pg_restore cannot list is not one to rely on.
        if (
            not dumped
            or not archive.is_file()
            or archive.stat().st_size == 0
            or not _tool(layout, "pg_restore", ["--list", ansi_safe(archive)])
        ):
            archive.unlink(missing_ok=True)
            raise StandaloneError("UPGRADE_BACKUP_FAILED")
        facts = {
            "from": change[0],
            "to": change[1],
            "created": (now or datetime.now(UTC)).isoformat(),
            "bytes": archive.stat().st_size,
            "sha256": _digest(archive),
            "erasures": erasures,
        }
        record.write_text(json.dumps(facts) + "\n", encoding="utf-8")
        # The old record goes first: an archive is only read through a record that names its
        # size, so a stop between these steps never leaves a record beside another archive.
        (folder / RECORD).unlink(missing_ok=True)
        os.replace(archive, folder / ARCHIVE)
        os.replace(record, folder / RECORD)
    except OSError:
        raise StandaloneError("UPGRADE_BACKUP_FAILED") from None
    return facts


def read(layout: Layout) -> dict[str, Any] | None:
    """The record of the archive in place, or None when there is no usable one."""
    try:
        facts = json.loads((layout.backups / RECORD).read_text(encoding="utf-8"))
        archive = layout.backups / ARCHIVE
        if isinstance(facts, dict):
            erasures: object = facts.get("erasures")
            if (
                isinstance(facts.get("from"), str)
                and isinstance(facts.get("to"), str)
                and datetime.fromisoformat(facts["created"]).tzinfo is not None
                and archive.is_file()
                and archive.stat().st_size == facts.get("bytes")
                and (erasures is None or (type(erasures) is int and erasures >= 0))
            ):
                return facts
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


def outdated(
    facts: dict[str, Any] | None,
    now: datetime,
    last_erasure: datetime | None,
    erasures: int | None = None,
) -> bool:
    """Whether the archive must go: unusable, a week away from creation, or older than an
    erasure."""
    if facts is None:
        return True
    created = datetime.fromisoformat(facts["created"])
    if abs(now - created) >= KEEP:
        return True
    recorded: object = facts.get("erasures")
    if type(recorded) is int and erasures is not None:
        return erasures != recorded
    return last_erasure is not None and last_erasure >= created


def _fence_support(connection: psycopg.Connection[tuple[object, ...]]) -> tuple[bool, bool]:
    """Whether this database has the privacy fence (0059) and `replayed_at` on requests."""
    fence = connection.execute(
        "SELECT to_regclass('cv.privacy_fence') IS NOT NULL,"
        "EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='cv.erasure_request'::regclass "
        "AND attname='replayed_at' AND NOT attisdropped)"
    ).fetchone()
    return (bool(fence[0]), bool(fence[1])) if fence else (False, False)


def last_erasure(connection: psycopg.Connection[tuple[object, ...]]) -> datetime | None:
    """When the last candidate was erased. The erasure requests alone can go back in time
    after an older backup is restored; the privacy fence (0059) keeps every erasure the
    journal knows. A replayed erasure keeps the original requested_at but erased the person
    from this database only when it was replayed (replayed_at): a copy made earlier in the
    same start still held them. A database not yet migrated to 0059 (this runs before the
    migration too) has only the requests.

    An administrator's delete of a message or an announcement (0061) counts too: a payload
    before 0061 cannot read a fence that holds one, so a copy it would be offered must go at
    the first such delete, as after an erasure."""
    has_fence, has_replayed = _fence_support(connection)
    times = [connection.execute("SELECT max(requested_at) FROM cv.erasure_request").fetchone()]
    if has_fence:
        times.append(
            connection.execute(
                "SELECT max(at) FROM cv.privacy_fence WHERE kind = ANY(%s)",
                (list(FENCE_KINDS),),
            ).fetchone()
        )
    if has_replayed:
        times.append(
            connection.execute("SELECT max(replayed_at) FROM cv.erasure_request").fetchone()
        )
    found = [row[0] for row in times if row and isinstance(row[0], datetime)]
    return max(found) if found else None


def erasure_count(connection: psycopg.Connection[tuple[object, ...]]) -> int:
    """How many erasures and fenced message or announcement deletions the database knows.

    Comparing this count against `before-upgrade.json` detects any erasure, replayed erasure,
    or administrator message or announcement deletion after the copy was made even when the
    system clock moved backward."""
    has_fence, has_replayed = _fence_support(connection)
    counts = [connection.execute("SELECT count(*) FROM cv.erasure_request").fetchone()]
    if has_fence:
        counts.append(
            connection.execute(
                "SELECT count(*) FROM cv.privacy_fence WHERE kind = ANY(%s)",
                (list(FENCE_KINDS),),
            ).fetchone()
        )
    if has_replayed:
        counts.append(
            connection.execute("SELECT count(replayed_at) FROM cv.erasure_request").fetchone()
        )
    return sum(row[0] for row in counts if row and isinstance(row[0], int))


def retire(layout: Layout, port: int, owner: OwnerPasswords, now: datetime | None = None) -> bool:
    """Remove an archive that must no longer exist. True when one was removed. Run at every
    start, every minute while the application is open, and when it closes."""
    folder = layout.backups
    if not folder.is_dir():
        return False
    try:
        for leftover in (ARCHIVE + ".new", RECORD + ".new"):
            (folder / leftover).unlink(missing_ok=True)
        if not (folder / ARCHIVE).exists() and not (folder / RECORD).exists():
            return False
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
            last = last_erasure(connection)
            count = erasure_count(connection)
        if not outdated(read(layout), now or datetime.now(UTC), last, count):
            return False
        (folder / RECORD).unlink(missing_ok=True)
        (folder / ARCHIVE).unlink(missing_ok=True)
    except OSError:
        # Personal data that should be gone is still there: say so rather than start.
        raise StandaloneError("UPGRADE_BACKUP_NOT_REMOVED") from None
    return True
