"""A newer version's first start copies the database before changing its schema.

The "older version" is this repository's payload without its last migration; putting the
migration back is the upgrade.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from cv_api.standalone import cluster, upgrade
from cv_api.standalone import secrets as sealed
from cv_api.standalone.ansi import ansi_safe
from standalone_fixture import Installation, installed
from test_supervised_run import Supervised


@pytest.fixture
def installation() -> Iterator[Installation]:
    with installed() as result:
        yield result


def last_migration(installation: Installation) -> list[Path]:
    versions = installation.payload / "app" / "migrations" / "versions"
    newest = sorted(path.stem for path in versions.glob("[0-9]*.py"))[-1]
    return sorted(versions.glob(f"{newest}*"))


def allowed(path: Path) -> set[str]:
    """Who the access list of a file or folder names, as Windows' own tool reports it."""
    saved = path.parent / "access-list.txt"
    subprocess.run(  # noqa: S603 - Windows' own program
        ["icacls.exe", str(path), "/save", str(saved)],  # noqa: S607
        capture_output=True,
        check=True,
        timeout=30,
    )
    try:
        return set(re.findall(r";;;([^)]+)[)]", saved.read_bytes().decode("utf-16-le")))
    finally:
        saved.unlink()


def stored_revision(installation: Installation) -> str:
    owner = sealed.owner(installation.data / "secrets")
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    with cluster.connect(port, "cv_migrator", owner.migrator) as db:
        row = db.execute("SELECT version_num FROM alembic_version").fetchone()
    assert row is not None
    return str(row[0])


def test_an_upgrade_copies_the_database_first_and_the_copy_does_not_stay(
    installation: Installation,
) -> None:
    backups = installation.data / "backups"
    archive, record = backups / upgrade.ARCHIVE, backups / upgrade.RECORD
    held = installation.data.parent / "held"
    held.mkdir()
    files = last_migration(installation)
    for path in files:
        shutil.move(path, held / path.name)

    # The older version: a first run copies nothing, there was no database before it.
    older = installation.done("prepare")["schema"]
    assert not archive.exists() and not record.exists()
    assert stored_revision(installation) == older

    # The copy cannot be written: the upgrade does not start and the schema is untouched.
    for path in files:
        shutil.move(held / path.name, path)
    backups.write_text("in the way", encoding="utf-8")
    refused = installation.run("prepare")
    assert (refused.code, refused.error) == (3, "UPGRADE_BACKUP_FAILED")
    assert stored_revision(installation) == older
    backups.unlink()

    # What a start leaves when it made the folder and could not restrict it: a folder that
    # everyone on the computer may read.
    backups.mkdir()
    subprocess.run(  # noqa: S603 - Windows' own program
        ["icacls.exe", str(backups), "/grant", "*S-1-1-0:(OI)(CI)R"],  # noqa: S607
        capture_output=True,
        check=True,
        timeout=30,
    )
    assert len(allowed(backups)) > 1

    # The newer version: the database as the older one left it is archived, then migrated.
    newer = installation.done("prepare")["schema"]
    assert newer != older and stored_revision(installation) == newer
    # The archive went into a folder, and is a file, that this Windows user alone may open.
    assert len(allowed(backups)) == len(allowed(archive)) == 1
    facts = json.loads(record.read_text(encoding="utf-8"))
    assert (facts["from"], facts["to"]) == (older, newer)
    assert facts["bytes"] == archive.stat().st_size > 0
    assert facts["erasures"] == 0
    listing = subprocess.run(  # noqa: S603 - PostgreSQL's own program
        # PostgreSQL's programs read a Vietnamese folder name only through its short form.
        [str(installation.postgres_bin / "pg_restore.exe"), "--list", ansi_safe(archive)],
        capture_output=True,
        check=True,
    ).stdout.decode("utf-8", "replace")
    # The archive holds the data of the tables, not only their definitions.
    assert "TABLE DATA cv auth_installation" in listing
    assert not list(backups.glob("*.new"))
    # No password reached the tool's log.
    owner = sealed.owner(installation.data / "secrets")
    log = (installation.data / "logs" / "pg_dump.log").read_text(encoding="utf-8")
    assert owner.cluster_admin not in log

    # An ordinary start keeps the copy while it is recent...
    installation.done("prepare")
    assert json.loads(record.read_text(encoding="utf-8")) == facts
    kept = archive.read_bytes()

    # ...removes it once a candidate has been erased after it was made...
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as db:
        # The row alone, without the agency and the administrator it belongs to.
        db.execute("SET session_replication_role = replica")
        db.execute(
            "INSERT INTO cv.erasure_request(tenant_id,id,actor_id,status) "
            "VALUES (gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'verified')"
        )
    installation.done("prepare")
    assert not archive.exists() and not record.exists()

    # ...and once it is a week old, also while the application is only open and then closed:
    # the running copy checks it, not only the next start.
    run = Supervised(installation)
    try:
        run.expect("prepared")
        run.expect("ready")
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as db:
            db.execute("SET session_replication_role = replica")
            db.execute("DELETE FROM cv.erasure_request")
        backups.mkdir(exist_ok=True)
        archive.write_bytes(kept)
        facts["created"] = (datetime.now(UTC) - upgrade.KEEP - timedelta(minutes=1)).isoformat()
        record.write_text(json.dumps(facts), encoding="utf-8")
        run.send("STOP")
        run.expect("stopped")
        assert run.process.wait(timeout=60) == 0
    finally:
        run.process.kill()
    assert not archive.exists() and not record.exists()


def test_clock_skew_does_not_keep_a_copy_past_a_deletion_or_a_week(
    installation: Installation,
) -> None:
    installation.done("prepare")
    backups = installation.data / "backups"
    backups.mkdir(exist_ok=True)
    archive, record = backups / upgrade.ARCHIVE, backups / upgrade.RECORD
    owner = sealed.owner(installation.data / "secrets")
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    current = stored_revision(installation)
    payload = b"dump"

    def place(created: datetime, erasures: int) -> None:
        archive.write_bytes(payload)
        data = {
            "from": current,
            "to": current,
            "created": created.isoformat(),
            "bytes": len(payload),
            "sha256": "0" * 64,
            "erasures": erasures,
        }
        record.write_text(json.dumps(data), encoding="utf-8")

    # Clock moved backward by an hour: kept while no deletion happens...
    place(datetime.now(UTC) + timedelta(hours=1), erasures=0)
    installation.done("prepare")
    assert archive.exists() and record.exists()

    # ...retired as soon as an erasure is recorded at real time (< created)...
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as db:
        db.execute("SET session_replication_role = replica")
        db.execute(
            "INSERT INTO cv.erasure_request(tenant_id,id,actor_id,status) "
            "VALUES (gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'verified')"
        )
        assert upgrade.erasure_count(db) == 1
    installation.done("prepare")
    assert not archive.exists() and not record.exists()

    # ...and as soon as an administrator's message or announcement delete (or a fenced erasure)
    # is recorded at real time (< created)...
    count = 1
    for kind in ("message_deletion", "announcement_deletion", "erasure"):
        place(datetime.now(UTC) + timedelta(hours=1), erasures=count)
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as db:
            db.execute(
                "INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at) "
                "VALUES (%s,gen_random_uuid(),gen_random_uuid(),clock_timestamp())",
                (kind,),
            )
            count += 1
            assert upgrade.erasure_count(db) == count
        installation.done("prepare")
        assert not archive.exists() and not record.exists()

    # ...and when a replayed erasure updates replayed_at at real time (< created)...
    place(datetime.now(UTC) + timedelta(hours=1), erasures=count)
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as db:
        db.execute("SET session_replication_role = replica")
        db.execute("UPDATE cv.erasure_request SET replayed_at = clock_timestamp()")
        count += 1
        assert upgrade.erasure_count(db) == count
    installation.done("prepare")
    assert not archive.exists() and not record.exists()

    # ...and once `created` is more than a week in the future, even with no new deletions.
    place(datetime.now(UTC) + upgrade.KEEP + timedelta(minutes=1), erasures=count)
    installation.done("prepare")
    assert not archive.exists() and not record.exists()
