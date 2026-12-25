"""Restore a backup in place, while the application is closed.

There is one cluster. The backup is loaded into a second database of it, cv_manager_restore,
and the two databases then swap names in one transaction; the old data stays as
cv_manager_previous until the new data is proven. Proving it is what `prepare` does to any
database (roles, migration to this version, the document store), plus what a restore needs:

    the document store's binding     the restored data must name this store
    the privacy fence                every erasure, withdrawal, revocation and administrator's
                                     delete of a message or announcement in the live journal
                                     and in the backup's journal copy is applied again, before
                                     any document is copied
    sessions                         every sign-in of the restored data is ended
    documents                        the files the restored data still needs and the store
                                     lacks are copied from the backup into data\\restore

Nothing is written to the live document store until the new data is confirmed. Then the
copies are published and every file the restored data does not name is removed, so the files
of a person erased after the backup never come back.

The phase is kept in data\\restore-state.json; `prepare` reads it at every start:

    staging          the old data is cv_manager; the half-built copy is dropped
    swapped          not proven: the old data is put back ("restore": "rolled_back")
    confirmed        proven: the restore is completed ("restore": "completed")
    reinitializing   only on a damaged cluster (section 3.7 of docs/design/BACKUP_RESTORE.md):
                     the old cluster folder, set aside as `damaged`, is put back

Only in place: a backup of another installation (another computer, Windows account or data
folder) is refused before anything is written.
"""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import re
import shutil
import subprocess
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from ctypes import wintypes
from dataclasses import asdict, dataclass, field, replace
from datetime import UTC, datetime
from pathlib import Path
from secrets import token_urlsafe
from typing import Any, Literal, NoReturn
from uuid import UUID

import psycopg
from cv_foundation.document_storage import FileProbe, LocalFileStorage, StorageError
from psycopg import sql

from cv_api.standalone import (
    backup,
    cluster,
    installation,
    journal,
    ports,
    runtime,
    secrets,
    startup,
    upgrade,
)
from cv_api.standalone.ansi import ansi_safe
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.events import checkpoint, report
from cv_api.standalone.layout import Layout
from cv_api.standalone.secrets import OwnerPasswords
from cv_api.standalone.tool_log import tool_environment, tool_log

RESTORING, PREVIOUS, FAILED = "cv_manager_restore", "cv_manager_previous", "cv_manager_failed"
PHASES = ("staging", "swapped", "confirmed", "reinitializing")
PRE_UPGRADE = "pre-upgrade"
DAMAGED_NAME = r"pg\.damaged-[0-9]{8}-[0-9]{6}"
# The database needs room for itself (with a margin for its indexes) besides the dump.
DATABASE_GROWTH = 1.2
FREE_MARGIN = 64 * 1024 * 1024
# A failure of the current cluster, as opposed to a refusal: only these lead to the
# damaged-cluster path, and only with --accept-unsynced-journal.
DAMAGE = frozenset(
    {
        "CLUSTER_START_FAILED",
        "CLUSTER_DAMAGED",
        "CLUSTER_STATE_UNREADABLE",
        "CLUSTER_CONNECTION_FAILED",
    }
)
SECRETS_LOST = frozenset({"SECRETS_MISSING", "SECRETS_UNREADABLE"})
# Codes kept as they are when a restore is undone; any other failure is RESTORE_FAILED.
EXPLAINED = frozenset(
    {
        "BACKUP_DAMAGED",
        "BACKUP_FROM_OTHER_INSTALLATION",
        "RESTORE_DOCUMENTS_INCOMPLETE",
        "RESTORE_NO_ROOM",
        "RESTORE_COPY_FAILED",
    }
)
# The schema of pg_trgm is made by the migration owner before the data is loaded (as 0046
# does), so the extension keeps its owner; its entries are left out of the archive's list.
EXTENSION_ENTRIES = re.compile(
    r" (SCHEMA - cv_ext|EXTENSION - pg_trgm|COMMENT - EXTENSION pg_trgm)( |$)"
)
# The documents the restored data needs on disk now: those a backup copies, minus what the
# storage maintenance will clean anyway (an expired or withdrawn snapshot copy).
REQUIRED_NOW = (
    "SELECT i.object_key,i.byte_count,i.content_digest FROM cv.file_intent i "
    "JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id) "
    "WHERE i.storage_instance_id IS NOT NULL AND i.state='finalized' "
    "AND i.storage_invalidated_at IS NULL AND NOT EXISTS (SELECT 1 FROM cv.storage_cleanup c "
    "WHERE (c.tenant_id,c.scope_id,c.intent_id)=(i.tenant_id,i.scope_id,i.id)) "
    "AND NOT cv.storage_cleanup_eligible_v1(i,s,clock_timestamp()) ORDER BY i.object_key"
)
QUARANTINE = (
    "UPDATE cv.file_intent SET revision=revision+1,storage_invalidated_at=clock_timestamp() "
    "WHERE object_key=%s AND state='finalized' AND storage_invalidated_at IS NULL "
    "AND storage_copy_source_id IS NULL"
)
Connection = psycopg.Connection[tuple[object, ...]]
Recovered = Literal["rolled_back", "confirmed"]


@dataclass(frozen=True)
class State:
    phase: str
    started: str
    source: str
    schema: str
    # Only on a damaged cluster: the name the old cluster folder was set aside under.
    damaged: str | None = None
    # Only on a damaged cluster: there was no cluster folder to set aside, so undoing the
    # restore removes the new one.
    fresh: bool = False
    # Only on a damaged cluster whose secrets were lost too: new ones were sealed, and these
    # files did not exist before (the others were kept aside as <name>.before-restore).
    absent_secrets: list[str] | None = None
    # SHA-256 of the backup's manifest.json: the same backup is recognised at another path.
    manifest_sha256: str | None = None


def read_state(layout: Layout) -> State | None:
    try:
        raw = json.loads(layout.restore_state.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        raise StandaloneError("RESTORE_ROLLBACK_FAILED") from None
    try:
        state = State(**raw)
    except TypeError:
        raise StandaloneError("RESTORE_ROLLBACK_FAILED") from None
    damaged, absent = state.damaged, state.absent_secrets
    if (
        state.phase not in PHASES
        or not all(isinstance(value, str) for value in (state.started, state.source, state.schema))
        or not (
            damaged is None
            or (isinstance(damaged, str) and re.fullmatch(DAMAGED_NAME, damaged) is not None)
        )
        or not isinstance(state.fresh, bool)
        or not (
            absent is None
            or (
                isinstance(absent, list)
                and all(name in (secrets.OWNER, secrets.RUNTIME) for name in absent)
            )
        )
        or ((state.fresh or absent is not None) and damaged is None)
        or not (state.manifest_sha256 is None or isinstance(state.manifest_sha256, str))
    ):
        raise StandaloneError("RESTORE_ROLLBACK_FAILED")
    return state


def write_state(layout: Layout, state: State) -> None:
    pending = layout.restore_state.with_name(layout.restore_state.name + ".new")
    try:
        with pending.open("wb") as stream:
            stream.write((json.dumps(asdict(state)) + "\n").encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(pending, layout.restore_state)
    except OSError:
        raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None


def _clear(layout: Layout) -> None:
    """The restore is over, one way or the other: its copies and its phase go."""
    shutil.rmtree(layout.restore_work, ignore_errors=True)
    if layout.restore_work.exists():
        raise StandaloneError("RESTORE_ROLLBACK_FAILED")
    layout.restore_state.unlink(missing_ok=True)


def note(layout: Layout, **fields: object) -> None:
    """One line in logs/restore.log: a stage, a code, PostgreSQL's code. Never a path of the
    backup, an id, a key or a value."""
    line = json.dumps({"at": datetime.now(UTC).isoformat(), **fields})
    try:
        with (layout.logs / "restore.log").open("a", encoding="utf-8") as log:
            log.write(line + "\n")
    except OSError:
        pass


# Databases.


def _exists(connection: Connection, name: str) -> bool:
    return (
        connection.execute("SELECT 1 FROM pg_database WHERE datname=%s", (name,)).fetchone()
        is not None
    )


def _terminate(connection: Connection, *names: str) -> None:
    connection.execute(
        "SELECT pg_terminate_backend(pid,5000) FROM pg_stat_activity "
        "WHERE datname=ANY(%s) AND pid<>pg_backend_pid()",
        (list(names),),
    )


def _drop(connection: Connection, name: str) -> None:
    connection.execute(
        sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(name))
    )


def _rename(connection: Connection, *pairs: tuple[str, str]) -> None:
    """Rename databases in one transaction: all of them or none."""
    with connection.transaction():
        for old, new in pairs:
            connection.execute(
                sql.SQL("ALTER DATABASE {} RENAME TO {}").format(
                    sql.Identifier(old), sql.Identifier(new)
                )
            )


@contextmanager
def _admin(port: int, owner: OwnerPasswords) -> Iterator[Connection]:
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin, "postgres") as connection:
        yield connection


def _roll_back_databases(port: int, owner: OwnerPasswords) -> None:
    """Put cv_manager_previous back as cv_manager. Every step can run again after a stop:
    a database that is not there any more was already dealt with."""
    with _admin(port, owner) as connection:
        _terminate(connection, cluster.DATABASE, PREVIOUS, RESTORING, FAILED)
        # Left by a rollback stopped between its rename and its drop.
        _drop(connection, FAILED)
        if _exists(connection, PREVIOUS):
            pairs = [(PREVIOUS, cluster.DATABASE)]
            if _exists(connection, cluster.DATABASE):
                pairs.insert(0, (cluster.DATABASE, FAILED))
            _rename(connection, *pairs)
            checkpoint("rolled-back")
            _drop(connection, FAILED)
        _drop(connection, RESTORING)


# Recovery, at every start.


def recover_files(layout: Layout) -> Recovered | None:
    """Before the cluster starts: a restore onto a damaged cluster that was not confirmed
    leaves an empty new cluster in place of the old one; the old one is put back."""
    state = read_state(layout)
    if state is None or state.damaged is None or state.phase == "confirmed":
        return None
    try:
        _undo_reinitialization(layout, state)
    except (OSError, StandaloneError):
        raise StandaloneError("RESTORE_ROLLBACK_FAILED") from None
    _clear(layout)
    note(layout, event="rolled_back", phase=state.phase)
    return "rolled_back"


def _stop_quietly(layout: Layout) -> None:
    """Stop this installation's server if it can be stopped. One that cannot is reported by
    the step that needs it gone (removing or moving its folder fails)."""
    try:
        if cluster.initialized(layout):
            cluster.stop(layout)
    except StandaloneError:
        pass


def _secret_aside(layout: Layout, name: str) -> Path:
    return layout.secrets / (name + ".before-restore")


def _undo_reinitialization(layout: Layout, state: State) -> None:
    """Put the damaged cluster, and the secrets it was used with, back as they were. Every step
    can run again: when the cluster was never set aside, data\\pg is still the original and is
    left alone."""
    if state.damaged is None:
        return
    aside = layout.data / state.damaged
    if aside.exists() or state.fresh:
        _stop_quietly(layout)
        if layout.cluster.exists():
            shutil.rmtree(layout.cluster)
        if aside.exists():
            os.replace(aside, layout.cluster)
    if state.absent_secrets is not None:
        for name in (secrets.OWNER, secrets.RUNTIME):
            kept = _secret_aside(layout, name)
            if kept.exists():
                os.replace(kept, layout.secrets / name)
            elif name in state.absent_secrets:
                (layout.secrets / name).unlink(missing_ok=True)


def recover_database(layout: Layout, port: int, owner: OwnerPasswords) -> Recovered | None:
    """Right after the cluster starts and before `ensure_roles`, which would make an empty
    cv_manager where a swap left none. An unconfirmed restore is undone; a confirmed one is
    left for `finish`, which needs the document store."""
    state = read_state(layout)
    if state is None:
        return None
    if state.phase == "confirmed":
        return "confirmed"
    try:
        _roll_back_databases(port, owner)
    except psycopg.Error:
        raise StandaloneError("RESTORE_ROLLBACK_FAILED") from None
    except StandaloneError as error:
        if error.code.startswith("SECRETS_"):
            raise
        raise StandaloneError("RESTORE_ROLLBACK_FAILED") from None
    _clear(layout)
    note(layout, event="rolled_back", phase=state.phase)
    return "rolled_back"


def finish(layout: Layout, port: int, owner: OwnerPasswords, store: LocalFileStorage) -> None:
    """Complete a confirmed restore. Every step can run again after a stop."""
    state = read_state(layout)
    if state is None or state.phase != "confirmed":
        return
    try:
        # The restored data's fence rows (the backup's and the replayed ones) reach the file.
        journal.reconcile(layout, port, owner.cluster_admin, full=False)
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
            rows = connection.execute(
                "SELECT object_key,byte_count,content_digest FROM cv.file_intent"
            ).fetchall()
            required = [
                backup.Document(UUID(str(key)), int(str(size)), str(sha256))
                for key, size, sha256 in connection.execute(REQUIRED_NOW).fetchall()
            ]
        named = {UUID(str(key)): (int(str(size)), str(sha256)) for key, size, sha256 in rows}

        # cv_manager_previous is dropped only once every required document is in the store: a
        # copy lost after the confirmation is fetched again from the backup, and while that
        # cannot be done the restore stays unfinished (`restore --from` with the backup at
        # any path completes it).
        def quarantine(key: UUID) -> None:
            with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
                connection.execute(QUARANTINE, (key,))

        # Clear leftover uploads from staging before publishing so staging capacity cannot
        # trap a confirmed restore in RESTORE_UNFINISHED.
        for key in store.staged_keys():
            store.cleanup_stage(key)
        _publish(layout, store, required, state, quarantine)
        # Whatever the restored data does not name: uploads made after the backup and the
        # files of every erased person.
        for key in store.keys() - named.keys():
            store.cleanup_stage(key)
            store.cleanup_object(key)
            store.assert_absent(key)
        with _admin(port, owner) as connection:
            _terminate(connection, PREVIOUS, FAILED)
            _drop(connection, PREVIOUS)
            _drop(connection, FAILED)
        if state.damaged is not None:
            # The old cluster holds personal data, some of it possibly erased since. Gone
            # already when an earlier run of this step stopped later on.
            aside = layout.data / state.damaged
            shutil.rmtree(aside, ignore_errors=True)
            if aside.exists():
                raise OSError("damaged cluster not removed")
            for name in (secrets.OWNER, secrets.RUNTIME):
                _secret_aside(layout, name).unlink(missing_ok=True)
        checkpoint("finishing")
        try:
            _clear(layout)
        except StandaloneError:
            raise OSError("restore folder not removed") from None
    except (OSError, StorageError, psycopg.Error) as error:
        # The restored data is in place and proven; what is left is tried again at the
        # next start. A code of the journal or the cluster reaches the user as it is.
        code = error.code if isinstance(error, StorageError) else type(error).__name__
        note(layout, event="failed", stage="finish", error=code)
        raise StandaloneError("RESTORE_UNFINISHED") from None
    note(layout, event="completed")


def _unfinished(layout: Layout, error: Exception) -> NoReturn:
    if isinstance(error, StandaloneError) and error.code == "RESTORE_UNFINISHED":
        raise error
    code = error.code if isinstance(error, StandaloneError) else type(error).__name__
    note(layout, event="failed", stage="finish", error=code)
    raise StandaloneError("RESTORE_UNFINISHED") from None


def _sync_directory(folder: Path) -> None:
    """Flush a folder's entries, through a handle opened for backup semantics. The data
    folder is on NTFS (`runtime.check_documents`), which allows it; a failure is an OSError."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateFileW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    ]
    kernel.CreateFileW.restype = wintypes.HANDLE
    kernel.FlushFileBuffers.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    generic_write, share_all, open_existing, backup_semantics = 0x40000000, 0x7, 3, 0x02000000
    handle = kernel.CreateFileW(
        str(folder), generic_write, share_all, None, open_existing, backup_semantics, None
    )
    if handle in (None, wintypes.HANDLE(-1).value):
        raise OSError(ctypes.get_last_error(), "folder not flushed")
    try:
        if not kernel.FlushFileBuffers(handle):
            raise OSError(ctypes.get_last_error(), "folder not flushed")
    finally:
        kernel.CloseHandle(handle)


def _copy_verified(source: Path, target: Path, size: int, sha256: str) -> bool:
    """Copy a document and flush it to the disk, then read it back: True when the copy on the
    disk is the document, False when its bytes are not. A drive that cannot be read or written
    raises OSError: that says nothing about the backup."""
    with source.open("rb") as stream, target.open("wb") as output:
        for block in iter(lambda: stream.read(backup.CHUNK), b""):
            output.write(block)
        output.flush()
        os.fsync(output.fileno())
    return backup.digest(target) == (size, sha256)


def _whole(path: Path, size: int, sha256: str) -> bool:
    try:
        return path.is_file() and backup.digest(path) == (size, sha256)
    except OSError:
        return False


def _supplies(state: State, key: UUID) -> bool:
    """Whether the backup of this restore holds the document. OSError while its drive cannot
    be read: then nobody can tell, and the restore waits for it."""
    if state.source == PRE_UPGRADE:
        return False
    folder = Path(state.source)
    if not (folder / backup.MANIFEST).exists():
        raise OSError("backup not reachable")
    try:
        return key in {document.key for document in backup.read_manifest(folder).documents}
    except StandaloneError:
        raise OSError("backup manifest not readable") from None


def _probe_final(store: LocalFileStorage, document: backup.Document) -> FileProbe:
    """Check whether `document` is already whole in the live store, waiting out transient
    STORAGE_BUSY locks through the shared backup retry helper."""
    return backup.retry_when_busy(
        lambda: store.probe_final(document.key, document.bytes, document.sha256)
    )


def _publish(
    layout: Layout,
    store: LocalFileStorage,
    required: list[backup.Document],
    state: State,
    quarantine: Callable[[UUID], None],
) -> None:
    """Put into the store every document the restored data requires and the store lacks,
    from its gathered copy. A copy that is missing or not whole (lost after the confirmation)
    is fetched again from the backup; while the backup cannot be reached, OSError. A document
    the backup does not hold (one the live store had, or any document of the copy made before
    an upgrade) and whose file is lost is quarantined, as storage_invalidate_v1 does."""
    folder = layout.restore_work / "documents"
    for document in required:
        key, size, sha256 = document.key, document.bytes, document.sha256
        try:
            if _probe_final(store, document) == FileProbe.VALID:
                continue
        except StorageError as error:
            if error.code != "STORAGE_INTEGRITY_FAILED":
                raise
            store.cleanup_object(key)
        path = folder / key.hex
        if not _whole(path, size, sha256):
            if not _supplies(state, key):
                note(layout, event="document-quarantined", reason="lost-not-in-backup")
                quarantine(key)
                continue
            folder.mkdir(parents=True, exist_ok=True)
            try:
                fetched = _copy_verified(
                    Path(state.source) / backup.DOCUMENTS / key.hex, path, size, sha256
                )
            except OSError:
                fetched = False
            if not fetched:
                note(layout, event="document-copy-lost")
                raise OSError("document copy lost and the backup is not reachable")
        # A stage left by an earlier attempt is not trusted: written again.
        store.cleanup_stage(key)
        with path.open("rb") as source:
            store.stage(key, iter(lambda: source.read(backup.CHUNK), b""), size, sha256)
        store.publish(key, size, sha256)


# What is being restored.


@dataclass(frozen=True)
class Source:
    label: str
    created: str
    schema: str
    postgresql_major: str
    dump: Path
    dump_bytes: int
    dump_sha256: str
    database_bytes: int
    documents: dict[UUID, backup.Document] = field(default_factory=dict)
    documents_folder: Path | None = None
    # Documents the backup left out, and why (backup.ABSENT_REASONS).
    absent: dict[UUID, str] = field(default_factory=dict)
    records: tuple[journal.Record, ...] = ()
    instance_id: UUID | None = None
    storage_binding: str | None = None
    manifest_sha256: str | None = None

    @property
    def pre_upgrade(self) -> bool:
        return self.label == PRE_UPGRADE


def _is_folder(path: Path) -> bool:
    try:
        return path.is_dir()
    except OSError:
        return False


def from_folder(folder: Path | None, *, full: bool) -> Source:
    """A backup folder, checked whole (`full`) or by its manifest and sizes only."""
    if folder is None:
        raise StandaloneError("BACKUP_NOT_FOUND")
    manifest = None
    try:
        manifest = backup.read_manifest(folder.resolve())
        if full:
            records = backup.verify(manifest, progress=True)
        else:
            backup.check_sizes(manifest)
            records = ()
        manifest_sha256 = manifest_digest(manifest.folder)
    except StandaloneError as error:
        if error.code == "BACKUP_SOURCE_UNREADABLE":
            raise StandaloneError("RESTORE_COPY_FAILED") from None
        # Its manifest was read, then the drive went.
        if error.code == "BACKUP_NOT_FOUND" and manifest and not _is_folder(manifest.folder):
            raise StandaloneError("RESTORE_COPY_FAILED") from None
        raise
    except OSError:
        raise StandaloneError("RESTORE_COPY_FAILED") from None
    return Source(
        label=str(manifest.folder),
        created=manifest.created.isoformat(),
        schema=manifest.schema,
        postgresql_major=manifest.postgresql_major,
        dump=manifest.folder / backup.DUMP,
        dump_bytes=manifest.dump_bytes,
        dump_sha256=manifest.dump_sha256,
        database_bytes=manifest.database_bytes,
        documents={document.key: document for document in manifest.documents},
        documents_folder=manifest.folder / backup.DOCUMENTS,
        absent=dict(manifest.absent),
        records=records,
        instance_id=manifest.instance_id,
        storage_binding=manifest.storage_binding,
        manifest_sha256=manifest_sha256,
    )


def manifest_digest(folder: Path) -> str:
    try:
        return hashlib.sha256((folder / backup.MANIFEST).read_bytes()).hexdigest()
    except FileNotFoundError:
        raise StandaloneError("BACKUP_NOT_FOUND") from None
    except OSError:
        raise StandaloneError("BACKUP_SOURCE_UNREADABLE") from None


def _resume_with(layout: Layout, folder: Path) -> bool:
    """A confirmed restore whose finishing needs the backup again (a copy was lost) learns
    where the same backup is now: True when `folder` is that backup (the same manifest, so the
    same installation, store and files), wherever the drive was mounted this time."""
    state = read_state(layout)
    if state is None or state.phase != "confirmed" or state.manifest_sha256 is None:
        return False
    try:
        manifest = backup.read_manifest(folder.resolve())
        if manifest_digest(manifest.folder) != state.manifest_sha256:
            return False
    except StandaloneError:
        return False
    write_state(layout, replace(state, source=str(manifest.folder)))
    note(layout, event="source-moved")
    return True


def from_pre_upgrade(layout: Layout, *, full: bool) -> Source:
    """The copy made before the last upgrade, for the version that was in use before it."""
    facts = upgrade.read(layout)
    if facts is None or not isinstance(facts.get("sha256"), str):
        raise StandaloneError("PRE_UPGRADE_COPY_MISSING")
    if facts["from"] != backup.revisions(layout)[1]:
        raise StandaloneError("PRE_UPGRADE_NOT_FOR_THIS_VERSION")
    archive = layout.backups / upgrade.ARCHIVE
    if full:
        report("verify", 0, 1)
        try:
            if backup.digest(archive) != (facts["bytes"], facts["sha256"]):
                raise StandaloneError("BACKUP_DAMAGED")
        except OSError:
            raise StandaloneError("PRE_UPGRADE_COPY_MISSING") from None
        report("verify", 1, 1)
    return Source(
        label=PRE_UPGRADE,
        created=str(facts["created"]),
        schema=str(facts["from"]),
        postgresql_major=cluster.MAJOR,
        dump=archive,
        dump_bytes=int(facts["bytes"]),
        dump_sha256=str(facts["sha256"]),
        database_bytes=int(facts["bytes"]),
    )


def _source(layout: Layout, folder: Path | None, pre_upgrade: bool, *, full: bool) -> Source:
    source = from_pre_upgrade(layout, full=full) if pre_upgrade else from_folder(folder, full=full)
    known, head = backup.revisions(layout)
    place = backup.Place(known, head, None, None)
    backup.require_compatible(source.schema, source.postgresql_major, None, None, place)
    return source


# The request the Settings panel writes; the shell runs `restore --pending` at the next open.


def request(
    layout: Layout, folder: Path | None, *, pre_upgrade: bool, accept_unsynced: bool
) -> dict[str, Any]:
    """Quick checks only, while the application may be running: the manifest and sizes, the
    schema, the PostgreSQL version and the installation. The full check runs at the next
    open, before anything is touched."""
    layout.ensure()
    with startup.backing_up(layout):
        if pre_upgrade:
            source = from_pre_upgrade(layout, full=False)
        else:
            source = from_folder(folder, full=False)
        backup.require_compatible(
            source.schema,
            source.postgresql_major,
            source.instance_id,
            source.storage_binding,
            backup.current_place(layout),
        )
        value = {
            "source": source.label,
            "created": source.created,
            "accept_unsynced_journal": accept_unsynced,
        }
        pending = layout.restore_request.with_name(layout.restore_request.name + ".new")
        try:
            pending.write_text(json.dumps(value, ensure_ascii=False) + "\n", encoding="utf-8")
            os.replace(pending, layout.restore_request)
        except OSError:
            raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
    return {"requested": {"created": source.created, "schema": source.schema}}


def read_request(layout: Layout) -> tuple[Path | None, bool, bool] | None:
    """(folder, pre-upgrade, accept unsynced journal) of the request, or None."""
    try:
        raw = json.loads(layout.restore_request.read_text(encoding="utf-8"))
        label, accept = raw["source"], raw["accept_unsynced_journal"]
        if not isinstance(label, str) or not isinstance(accept, bool):
            raise ValueError("request")
    except FileNotFoundError:
        return None
    except (OSError, ValueError, KeyError, TypeError):
        # A request that cannot be read is not carried out; it goes, like a consumed one.
        layout.restore_request.unlink(missing_ok=True)
        raise StandaloneError("BACKUP_NOT_FOUND") from None
    if label == PRE_UPGRADE:
        return None, True, accept
    return Path(label), False, accept


# The restore.


@dataclass
class _Run:
    layout: Layout
    source: Source
    port: int
    owner: OwnerPasswords
    state: State
    replayed: dict[str, int] = field(default_factory=lambda: dict.fromkeys(journal.KINDS, 0))
    documents: int = 0
    schema_to: str = ""


def run(
    layout: Layout,
    folder: Path | None,
    *,
    pre_upgrade: bool,
    accept_unsynced: bool,
    pending: bool = False,
) -> dict[str, Any]:
    layout.ensure()
    with startup.owning(layout), startup.serving(layout), startup.backing_up(layout):
        if pending:
            asked = read_request(layout)
            if asked is None:
                return {"restored": None}
            folder, pre_upgrade, accept_unsynced = asked
        try:
            if layout.restore_state.exists():
                # The backup of a confirmed restore, supplied again at a new path, completes it.
                resumed = folder is not None and not pre_upgrade and _resume_with(layout, folder)
                _recover_earlier(layout)
                if resumed:
                    layout.restore_request.unlink(missing_ok=True)
                    return {"restored": {"completed": "earlier restore"}}
            # One attempt per request: a failure does not come back at every start.
            layout.restore_request.unlink(missing_ok=True)
            report("verify")
            source = _source(layout, folder, pre_upgrade, full=True)
            return _restore(layout, source, accept_unsynced)
        finally:
            try:
                cluster.stop(layout)
            except StandaloneError:
                pass  # the next start finds it running and uses it


def _recover_earlier(layout: Layout) -> None:
    """What an interrupted restore left is finished or undone first, as `prepare` would."""
    recover_files(layout)
    if not layout.restore_state.exists():
        return
    port, owner = startup.cluster_up(layout)
    if recover_database(layout, port, owner) == "confirmed":
        try:
            opened = startup.open_database(layout, port, owner, copy_before_upgrade=False)
            finish(layout, port, owner, opened.store)
        except Exception as error:
            _unfinished(layout, error)


def _starts(layout: Layout) -> bool:
    """Whether the cluster's server runs and is ready, or can be started; no password is
    needed for that. A server still replaying its log is waited for. False only for a code
    of DAMAGE: another PostgreSQL version or no free port is a refusal, as with readable
    secrets."""
    try:
        cluster.require_supported(layout)
        cluster.ensure_ready(
            layout,
            lambda: ports.choose(startup.read_ports(layout).postgres),
            patient=True,
        )
    except StandaloneError as error:
        if error.code in DAMAGE:
            note(layout, event="damaged", code=error.code)
            return False
        raise
    return True


def _readable(layout: Layout) -> tuple[int, OwnerPasswords] | None:
    """The current cluster started and its database read, or None when it is damaged. A
    secret that cannot be read or is refused is not damage while the cluster itself starts:
    recover-secrets is for that. Lost secrets on a cluster that does not start either are
    part of the damage: the damaged-cluster path seals new ones. The server is started first,
    without any password, and waited for while it replays its log."""
    if not cluster.initialized(layout) or not _starts(layout):
        return None
    try:
        port, owner = startup.cluster_up(layout)
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
            connection.execute("SELECT count(*) FROM pg_class").fetchone()
            if journal.fenced(connection):
                connection.execute("SELECT count(*) FROM cv.privacy_fence").fetchone()
    except StandaloneError as error:
        if error.code in DAMAGE:
            note(layout, event="damaged", code=error.code)
            return None
        # Lost secrets on a cluster that starts (checked above): recover-secrets is for that.
        raise
    except psycopg.Error as error:
        note(layout, event="damaged", sqlstate=error.diag.sqlstate)
        return None
    return port, owner


def _restore(layout: Layout, source: Source, accept_unsynced: bool) -> dict[str, Any]:
    started = datetime.now(UTC).isoformat()
    state = State(
        "staging", started, source.label, source.schema, manifest_sha256=source.manifest_sha256
    )
    current = _readable(layout)
    if current is None:
        return _restore_damaged(layout, source, state, accept_unsynced)
    port, owner = current
    cluster.ensure_roles(
        port,
        owner.cluster_admin,
        {"cv_migrator": owner.migrator, "cv_runtime": secrets.runtime(layout.secrets)},
    )
    work = _Run(layout, source, port, owner, state)
    report("journal")
    # The file and the current fence become the same set before anything is replaced.
    journal.reconcile(layout, port, owner.cluster_admin, full=True)
    store = _store(layout, port)
    if not source.pre_upgrade:
        _check_installation(work, store)
    _check_room(work, store)
    return _stage_and_swap(work)


def _store(layout: Layout, port: int) -> LocalFileStorage:
    settings = runtime.write(
        layout, ports.choose(startup.read_ports(layout).api, frozenset({port}))
    )
    return runtime.check_documents(settings)


def _check_installation(work: _Run, store: LocalFileStorage) -> None:
    """In place only: the same installation id, the same document store, and no agency this
    installation does not have (including agencies already recorded in its privacy fence)."""
    source = work.source
    with cluster.connect(work.port, cluster.SUPERUSER, work.owner.cluster_admin) as connection:
        row = connection.execute("SELECT instance_id FROM cv.auth_installation").fetchone()
        tenants = {
            UUID(str(tenant)) for (tenant,) in connection.execute("SELECT id FROM cv.agency")
        }
        if journal.fenced(connection):
            fence_rows = connection.execute("SELECT DISTINCT tenant_id FROM cv.privacy_fence")
            tenants.update(UUID(str(tenant)) for (tenant,) in fence_rows)
    other = (
        row is None
        or UUID(str(row[0])) != source.instance_id
        or (source.storage_binding is not None and store.root_binding() != source.storage_binding)
        or any(record.tenant not in tenants for record in source.records)
    )
    if other:
        raise StandaloneError("BACKUP_FROM_OTHER_INSTALLATION")


def _check_room(work: _Run, store: LocalFileStorage) -> None:
    source = work.source
    missing = 0
    for document in source.documents.values():
        try:
            valid = _probe_final(store, document)
        except StorageError:
            valid = FileProbe.MISSING
        if valid != FileProbe.VALID:
            missing += document.bytes
    # The store lives in the data folder. Each missing document is there twice at the peak: its
    # gathered copy stays in restore\documents until the restore is cleared, while publication
    # writes it into the store, which refuses a write that would eat into its reserve.
    needed = (
        int(source.database_bytes * DATABASE_GROWTH)
        + source.dump_bytes
        + 2 * missing
        + store.free_reserve_bytes
    )
    if shutil.disk_usage(work.layout.data).free < needed + FREE_MARGIN:
        raise StandaloneError("RESTORE_NO_ROOM")


def _restore_damaged(
    layout: Layout, source: Source, state: State, accept_unsynced: bool
) -> dict[str, Any]:
    """The current cluster cannot start or its database cannot be read, so its fence rows are
    out of reach. Only on request, and only with a journal file that is whole: the empty
    cluster made in place of the damaged one plays the old data's part."""
    if not accept_unsynced:
        raise StandaloneError("RESTORE_JOURNAL_NOT_SYNCED")
    found = journal.read(layout)
    if not found.present or found.damaged:
        raise StandaloneError("RESTORE_JOURNAL_UNAVAILABLE")
    if not source.pre_upgrade:
        _check_damaged_installation(layout, source)
    absent: list[str] | None = None
    try:
        owner = secrets.owner(layout.secrets)
        runtime_password = secrets.runtime(layout.secrets)
    except StandaloneError as error:
        if error.code not in SECRETS_LOST:
            raise
        # The damaged cluster is replaced, so its passwords are not needed: new ones are
        # sealed for the new cluster, and the old files are kept aside until confirmation.
        owner = secrets.OwnerPasswords(token_urlsafe(32), token_urlsafe(32))
        runtime_password = token_urlsafe(32)
        names = (secrets.OWNER, secrets.RUNTIME)
        absent = [name for name in names if not (layout.secrets / name).exists()]
    damaged = "pg.damaged-" + datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    state = replace(
        state,
        phase="reinitializing",
        damaged=damaged,
        fresh=not layout.cluster.exists(),
        absent_secrets=absent,
    )
    write_state(layout, state)
    try:
        _stop_quietly(layout)
        if layout.cluster.exists():
            os.replace(layout.cluster, layout.data / damaged)
        if absent is not None:
            for name in (secrets.OWNER, secrets.RUNTIME):
                if (layout.secrets / name).exists():
                    os.replace(layout.secrets / name, _secret_aside(layout, name))
            secrets.replace(layout.secrets, owner, runtime_password)
        cluster.discard_leftovers(layout)
        cluster.initialize(layout, owner.cluster_admin)
        port = ports.choose(startup.read_ports(layout).postgres)
        cluster.start(layout, port)
        cluster.ensure_roles(
            port,
            owner.cluster_admin,
            {"cv_migrator": owner.migrator, "cv_runtime": runtime_password},
        )
        work = _Run(layout, source, port, owner, replace(state, phase="staging"))
        report("journal")
        journal.reconcile(layout, port, owner.cluster_admin, full=True)
        _check_room(work, _store(layout, port))
    except BaseException as error:
        _fail_damaged(layout, state, error)
        raise AssertionError("unreachable") from None
    return _stage_and_swap(work)


def _check_damaged_installation(layout: Layout, source: Source) -> None:
    """Without the old database only the document store tells installations apart: the
    backup must name this store. A store that is not there is not made here."""
    settings = runtime.installed(layout)
    root, realm = settings.dependencies.document_root, settings.realm_key
    if root is None:
        raise StandaloneError("CONFIGURATION_INVALID")
    if (
        source.storage_binding is None
        or not LocalFileStorage.made_at(Path(root), realm)
        or runtime.check_documents(settings).root_binding() != source.storage_binding
    ):
        raise StandaloneError("BACKUP_FROM_OTHER_INSTALLATION")


def _fail_damaged(layout: Layout, state: State, error: BaseException) -> None:
    try:
        _undo_reinitialization(layout, state)
        _clear(layout)
    except (OSError, StandaloneError):
        raise StandaloneError("RESTORE_ROLLBACK_FAILED") from None
    _failed(layout, error)


def _failed(layout: Layout, error: BaseException) -> None:
    """Raise the code a restore that was undone reports."""
    code = error.code if isinstance(error, StandaloneError) else type(error).__name__
    note(layout, event="failed", code=code)
    if isinstance(error, StandaloneError) and error.code in EXPLAINED:
        raise StandaloneError(error.code) from None
    if isinstance(error, (StandaloneError, Exception)):
        raise StandaloneError("RESTORE_FAILED") from None
    raise error


def _undo(work: _Run, error: BaseException) -> None:
    """Put the old data back (step 15) and report why the restore stopped."""
    try:
        if work.state.damaged is not None:
            _undo_reinitialization(work.layout, work.state)
        else:
            _roll_back_databases(work.port, work.owner)
        _clear(work.layout)
    except (OSError, StandaloneError, psycopg.Error):
        note(work.layout, event="rollback-failed")
        raise StandaloneError("RESTORE_ROLLBACK_FAILED") from None
    _failed(work.layout, error)


def _stage_and_swap(work: _Run) -> dict[str, Any]:
    layout = work.layout
    write_state(layout, work.state)
    try:
        report("copy")
        dump = _copy_dump(work)
        report("database")
        _load(work, dump)
    except BaseException as error:
        _undo(work, error)
        raise AssertionError("unreachable") from None
    checkpoint("staged")
    work.state = replace(work.state, phase="swapped")
    write_state(layout, work.state)
    try:
        report("swap")
        with _admin(work.port, work.owner) as connection:
            _terminate(connection, cluster.DATABASE, RESTORING)
            _rename(connection, (cluster.DATABASE, PREVIOUS), (RESTORING, cluster.DATABASE))
        checkpoint("swapped")
        _prove(work)
    except BaseException as error:
        _undo(work, error)
        raise AssertionError("unreachable") from None
    work.state = replace(work.state, phase="confirmed")
    write_state(layout, work.state)
    try:
        checkpoint("confirmed")
        report("cleanup")
        store = _store(layout, work.port)
        finish(layout, work.port, work.owner, store)
    except Exception as error:
        _unfinished(layout, error)
    return {
        "restored": {
            "created": work.source.created,
            "schema_from": work.source.schema,
            "schema_to": work.schema_to,
            "replayed": work.replayed,
            "documents": work.documents,
        }
    }


def _copy_dump(work: _Run) -> Path:
    """A verified local copy: pg_restore reads a file whose hash was just checked, through a
    path PostgreSQL's programs can open, and the swap does not depend on the backup drive."""
    folder = work.layout.restore_work
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir()
    target = folder / "database.dump"
    hashed, size = hashlib.sha256(), 0
    try:
        with work.source.dump.open("rb") as source, target.open("xb") as output:
            for block in iter(lambda: source.read(backup.CHUNK), b""):
                output.write(block)
                hashed.update(block)
                size += len(block)
            output.flush()
            os.fsync(output.fileno())
    except OSError:
        raise StandaloneError("RESTORE_COPY_FAILED") from None
    if (size, hashed.hexdigest()) != (work.source.dump_bytes, work.source.dump_sha256):
        # Changed since it was checked a moment ago.
        raise StandaloneError("BACKUP_DAMAGED")
    return target


def _tool(layout: Layout, name: str, arguments: list[str], password: str) -> str:
    """Run a PostgreSQL program as the cluster administrator; its output, or RESTORE_FAILED.
    Its stderr reaches logs/<name>.log without the server's DETAIL and CONTEXT lines, which
    hold the values of a row that failed to load (tool_log)."""
    with tool_log(layout, name) as log:
        result = subprocess.run(  # noqa: S603 - a program of this installation, no shell
            [ansi_safe(layout.tool(name)), *arguments],
            check=False,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=log,
            env=tool_environment(password),
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    if result.returncode != 0:
        raise StandaloneError("RESTORE_FAILED")
    return result.stdout.decode("utf-8", "replace")


def _load(work: _Run, dump: Path) -> None:
    """Build cv_manager_restore from the archive, with the database-level grants a migrated
    database has (those are not in an archive made without --create)."""
    layout, port, owner = work.layout, work.port, work.owner
    with _admin(port, owner) as connection:
        _drop(connection, RESTORING)
        name = sql.Identifier(RESTORING)
        connection.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(name))
        connection.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(name))
        connection.execute(
            sql.SQL("GRANT CONNECT ON DATABASE {} TO cv_migrator, cv_runtime").format(name)
        )
    with cluster.connect(port, "cv_migrator", owner.migrator, RESTORING) as connection:
        connection.execute("CREATE SCHEMA cv_ext")
        connection.execute("REVOKE ALL ON SCHEMA cv_ext FROM PUBLIC")
        connection.execute("CREATE EXTENSION pg_trgm SCHEMA cv_ext")
        # 0013 grants it, on the database it ran in.
        connection.execute(
            sql.SQL("GRANT TEMPORARY ON DATABASE {} TO cv_guard").format(sql.Identifier(RESTORING))
        )
    listing = _tool(layout, "pg_restore", ["--list", ansi_safe(dump)], owner.cluster_admin)
    kept = [line for line in listing.splitlines() if EXTENSION_ENTRIES.search(line) is None]
    entries = layout.restore_work / "restore.list"
    entries.write_text("\n".join(kept) + "\n", encoding="utf-8")
    _tool(
        layout,
        "pg_restore",
        [
            "--exit-on-error",
            "--single-transaction",
            f"--use-list={ansi_safe(entries)}",
            f"--dbname={RESTORING}",
            "--host=127.0.0.1",
            f"--port={port}",
            f"--username={cluster.SUPERUSER}",
            "--no-password",
            ansi_safe(dump),
        ],
        owner.cluster_admin,
    )


def _prove(work: _Run) -> None:
    """Step 14: the new cv_manager is brought to this version and checked, the fence is
    applied, sessions end, and the documents it needs are gathered. Any failure undoes it."""
    layout, port, owner, source = work.layout, work.port, work.owner, work.source
    report("migrate")
    opened = startup.open_database(layout, port, owner, copy_before_upgrade=False)
    work.schema_to = opened.schema
    store = opened.store
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
        row = connection.execute(
            "SELECT b.root_identity FROM cv.storage_root_binding b "
            "JOIN cv.auth_installation a ON a.instance_id=b.instance_id"
        ).fetchone()
        if row is not None and str(row[0]) != store.root_binding():
            raise StandaloneError("BACKUP_FROM_OTHER_INSTALLATION")
        report("replay")
        records = journal.union(journal.read(layout).records, source.records)
        for record in journal.missing(records, journal.stored(connection, layout)):
            # The database part only: the files are reconciled once the data is confirmed.
            journal.replay(layout, connection, record)
            work.replayed[record.kind] += 1
        report("check")
        # A session signed out after the backup must not become valid again.
        connection.execute(
            "UPDATE cv.staff_session SET revoked_at=clock_timestamp(), end_reason='restore' "
            "WHERE revoked_at IS NULL"
        )
        # The key of staff command receipts travels in the backup, which leaves the locked data
        # folder; the receipts themselves do not (backup.COMMAND_RECEIPTS). The restored data
        # gets a key of its own, so the one in the backup keys nothing that exists.
        connection.execute(
            "UPDATE cv.auth_installation SET command_secret=%s "
            "WHERE singleton AND command_secret IS NOT NULL",
            (token_urlsafe(32),),
        )
        required = [
            backup.Document(UUID(str(key)), int(str(size)), str(sha256))
            for key, size, sha256 in connection.execute(REQUIRED_NOW).fetchall()
        ]
    report("documents", 0, len(required))
    quarantine = _gather(work, store, required)
    if quarantine:
        # As storage_invalidate_v1 (0043) does when a document fails its check on reading: the
        # restored data stops offering a document whose bytes the backup does not have.
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
            for document in quarantine:
                connection.execute(QUARANTINE, (document.key,))
    work.documents = len(required) - len(quarantine)
    installation.configure(layout, port, owner, opened.settings)


def _gather(
    work: _Run, store: LocalFileStorage, required: list[backup.Document]
) -> list[backup.Document]:
    """Copy from the backup what the restored data needs and the live store lacks, each copy
    flushed to the disk before the restore can be confirmed. The files of people erased by the
    replay are no longer needed, so they are never copied. Returns the documents to quarantine:
    those the backup could not copy because they had been quarantined after its snapshot."""
    source = work.source
    folder = work.layout.restore_work / "documents"
    folder.mkdir(exist_ok=True)
    quarantine: list[backup.Document] = []
    for done, document in enumerate(required, start=1):
        reason = source.absent.get(document.key)
        if reason == "invalidated":
            quarantine.append(document)
            report("documents", done, len(required))
            continue
        try:
            if _probe_final(store, document) == FileProbe.VALID:
                report("documents", done, len(required))
                continue
        except StorageError as error:
            if error.code != "STORAGE_INTEGRITY_FAILED":
                raise
        listed = source.documents.get(document.key)
        if reason is not None or listed is None or source.documents_folder is None:
            # Erased or cleaned after the snapshot, yet the restored data still needs it.
            raise StandaloneError("RESTORE_DOCUMENTS_INCOMPLETE")
        if listed != document:
            raise StandaloneError("RESTORE_DOCUMENTS_INCOMPLETE")
        target = folder / document.key.hex
        # The backup was checked whole moments ago: a file gone now is a drive gone.
        try:
            whole = _copy_verified(
                source.documents_folder / document.key.hex, target, document.bytes, document.sha256
            )
        except OSError:
            raise StandaloneError("RESTORE_COPY_FAILED") from None
        if not whole:
            raise StandaloneError("BACKUP_DAMAGED")
        report("documents", done, len(required))
    try:
        _sync_directory(folder)
    except OSError:
        raise StandaloneError("RESTORE_COPY_FAILED") from None
    return quarantine
