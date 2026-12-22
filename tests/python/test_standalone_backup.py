"""Backup, restore and recover-secrets parts that need no PostgreSQL: the manifest and its
checks, the restore phase file, the request, the archive list filter, the destination rules,
and the SCRAM verifier."""

from __future__ import annotations

import base64
import errno
import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_api.standalone import backup, cluster, journal, restore
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.recovery import statement, verifier
from cv_api.standalone.secrets import OwnerPasswords
from cv_foundation.document_storage import FileProbe
from psycopg import pq

from scripts.standalone_payload import write_app

RECORD = journal.Record("erasure", uuid4(), uuid4(), datetime(2026, 12, 9, 8, 31, tzinfo=UTC))


def code(error: pytest.ExceptionInfo[StandaloneError]) -> str:
    return error.value.code


def make_backup(folder: Path, documents: dict[str, bytes] | None = None) -> Path:
    """A backup folder exactly as `backup` writes it, with synthetic content."""
    folder.mkdir()
    (folder / backup.DOCUMENTS).mkdir()
    dump = b"PGDMP synthetic archive"
    (folder / backup.DUMP).write_bytes(dump)
    lines = RECORD.line()
    (folder / backup.JOURNAL_COPY).write_bytes(lines)
    files = []
    for key, content in (documents or {}).items():
        (folder / backup.DOCUMENTS / key).write_bytes(content)
        files.append(
            {"key": key, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}
        )
    manifest: dict[str, Any] = {
        "format": backup.FORMAT,
        "created": "2026-12-09T08:30:12.123456+00:00",
        "release": {"manifest_version": "0.1.0"},
        "schema_revision": "0059_privacy_fence",
        "postgresql_major": "18",
        "installation": {"instance_id": str(uuid4()), "storage_binding": "a" * 64},
        "database": {
            "file": backup.DUMP,
            "bytes": len(dump),
            "sha256": hashlib.sha256(dump).hexdigest(),
            "database_bytes": 1000,
        },
        "documents": {
            "count": len(files),
            "bytes": sum(item["bytes"] for item in files),
            "files": files,
            "absent": [{"key": uuid4().hex, "reason": "erased"}],
            "quarantined": 1,
        },
        "erasure_journal": {
            "file": backup.JOURNAL_COPY,
            "records": 1,
            "bytes": len(lines),
            "sha256": hashlib.sha256(lines).hexdigest(),
        },
        "protected": True,
    }
    (folder / backup.MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
    return folder


def edit_manifest(folder: Path, change: Any) -> None:
    path = folder / backup.MANIFEST
    value = json.loads(path.read_text(encoding="utf-8"))
    change(value)
    path.write_text(json.dumps(value), encoding="utf-8")


def test_a_whole_backup_reads_and_verifies(tmp_path: Path) -> None:
    key = uuid4().hex
    folder = make_backup(tmp_path / "cv-backup-1", {key: b"%PDF synthetic"})
    manifest = backup.read_manifest(folder)
    assert manifest.schema == "0059_privacy_fence"
    assert [document.key.hex for document in manifest.documents] == [key]
    assert manifest.storage_binding == "a" * 64
    assert backup.verify(manifest) == (RECORD,)


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        (lambda m: m.update(format="cv-manager-backup/2"), "BACKUP_UNSUPPORTED_FORMAT"),
        (lambda m: m.update(extra=1), "BACKUP_DAMAGED"),
        (lambda m: m.pop("protected"), "BACKUP_DAMAGED"),
        (lambda m: m.update(created="2026-12-09T08:30:12"), "BACKUP_DAMAGED"),
        (lambda m: m["database"].update(file="..\\other.dump"), "BACKUP_DAMAGED"),
        (lambda m: m["documents"].update(count=5), "BACKUP_DAMAGED"),
        (lambda m: m["documents"]["files"][0].update(key="../x"), "BACKUP_DAMAGED"),
        (lambda m: m["documents"]["absent"][0].update(reason="lost"), "BACKUP_DAMAGED"),
        (lambda m: m["installation"].update(storage_binding="XYZ"), "BACKUP_DAMAGED"),
    ],
)
def test_a_manifest_that_is_not_exactly_one_is_refused(
    tmp_path: Path, change: Any, expected: str
) -> None:
    folder = make_backup(tmp_path / "cv-backup-1", {uuid4().hex: b"%PDF"})
    edit_manifest(folder, change)
    with pytest.raises(StandaloneError) as caught:
        backup.read_manifest(folder)
    assert code(caught) == expected


def test_missing_and_unreadable_manifests(tmp_path: Path) -> None:
    with pytest.raises(StandaloneError) as caught:
        backup.read_manifest(tmp_path / "absent")
    assert code(caught) == "BACKUP_NOT_FOUND"
    (tmp_path / backup.MANIFEST).write_bytes(b"\xff not json")
    with pytest.raises(StandaloneError) as caught:
        backup.read_manifest(tmp_path)
    assert code(caught) == "BACKUP_DAMAGED"


@pytest.mark.parametrize("target", ["dump", "document", "journal", "missing"])
def test_any_changed_or_missing_file_makes_the_backup_damaged(tmp_path: Path, target: str) -> None:
    key = uuid4().hex
    folder = make_backup(tmp_path / "cv-backup-1", {key: b"%PDF synthetic"})
    path = {
        "dump": folder / backup.DUMP,
        "document": folder / backup.DOCUMENTS / key,
        "journal": folder / backup.JOURNAL_COPY,
        "missing": folder / backup.DOCUMENTS / key,
    }[target]
    if target == "missing":
        path.unlink()
    else:
        data = bytearray(path.read_bytes())
        data[0] ^= 0x01
        path.write_bytes(bytes(data))
    manifest = backup.read_manifest(folder)
    with pytest.raises(StandaloneError) as caught:
        backup.verify(manifest)
    assert code(caught) == "BACKUP_DAMAGED"


def test_a_journal_copy_must_hold_whole_records(tmp_path: Path) -> None:
    folder = make_backup(tmp_path / "cv-backup-1")
    cut = RECORD.line()[:-1]
    (folder / backup.JOURNAL_COPY).write_bytes(cut)

    def same_hash(value: dict[str, Any]) -> None:
        value["erasure_journal"].update(bytes=len(cut), sha256=hashlib.sha256(cut).hexdigest())

    edit_manifest(folder, same_hash)
    with pytest.raises(StandaloneError) as caught:
        backup.verify(backup.read_manifest(folder))
    assert code(caught) == "BACKUP_DAMAGED"


def layout(tmp_path: Path) -> Layout:
    payload = write_app(tmp_path / "payload")
    return Layout.of(payload, tmp_path / "data", tmp_path / "bin")


def test_a_destination_must_be_an_existing_folder_outside_the_installation(
    tmp_path: Path,
) -> None:
    place = layout(tmp_path)
    place.ensure()
    for inside in (place.data, place.data / "logs", place.payload / "app"):
        with pytest.raises(StandaloneError) as caught:
            backup._destination(place, inside)
        assert code(caught) == "BACKUP_DESTINATION_INSIDE_DATA"
    for invalid in (None, tmp_path / "absent", place.release_manifest):
        with pytest.raises(StandaloneError) as caught:
            backup._destination(place, invalid)
        assert code(caught) == "BACKUP_DESTINATION_INVALID"
    outside = tmp_path / "Sao lưu"
    outside.mkdir()
    assert backup._destination(place, outside) == outside.resolve()
    assert list(outside.iterdir()) == []


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        # What a write through Python's file objects gives: errno alone, no winerror.
        (OSError(errno.ENOSPC, "No space left on device"), "BACKUP_NO_ROOM"),
        (OSError(None, "handle disk full", None, 39), "BACKUP_NO_ROOM"),
        (OSError(None, "disk full", None, 112), "BACKUP_NO_ROOM"),
        (PermissionError(errno.EACCES, "denied"), "BACKUP_DESTINATION_INVALID"),
    ],
)
def test_a_drive_that_fills_up_is_told_as_no_room(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, error: OSError, expected: str
) -> None:
    def full(descriptor: int) -> None:
        raise error

    monkeypatch.setattr("os.fsync", full)
    with pytest.raises(StandaloneError) as caught:
        backup._write(tmp_path / backup.MANIFEST, b"{}")
    assert code(caught) == expected


def test_a_backup_is_refused_while_a_restore_is_pending(tmp_path: Path) -> None:
    place = layout(tmp_path)
    place.ensure()
    outside = tmp_path / "out"
    outside.mkdir()
    for pending in (place.restore_state, place.restore_request):
        pending.write_text("{}", encoding="utf-8")
        with pytest.raises(StandaloneError) as caught:
            backup.create(place, outside)
        assert code(caught) == "RESTORE_PENDING"
        pending.unlink()


def test_only_marked_partial_folders_are_swept(tmp_path: Path) -> None:
    marked = tmp_path / "cv-backup-20261209-1.partial"
    marked.mkdir()
    (marked / backup.MARKER).write_bytes(b"")
    ours = make_backup(tmp_path / "cv-backup-20261209-2.partial")
    foreign = tmp_path / "cv-backup-20261209-3.partial"
    foreign.mkdir()
    (foreign / "notes.txt").write_text("someone else's", encoding="utf-8")
    finished = make_backup(tmp_path / "cv-backup-20261209-4")
    backup._sweep(tmp_path)
    assert not marked.exists() and not ours.exists()
    assert foreign.exists() and finished.exists()


def test_the_restore_phase_file_round_trips_and_refuses_damage(tmp_path: Path) -> None:
    place = layout(tmp_path)
    place.ensure()
    assert restore.read_state(place) is None
    state = restore.State("swapped", "2026-12-09T08:00:00+00:00", "D:\\x", "0059", None)
    restore.write_state(place, state)
    assert restore.read_state(place) == state
    assert not place.restore_state.with_name("restore-state.json.new").exists()
    for damaged in (
        b"{",
        b"[]",
        b'{"phase":"elsewhere","started":"","source":"","schema":""}',
        b'{"phase":"staging","started":"","source":"","schema":"","damaged":"..\\\\pg"}',
        b'{"phase":"staging","started":"","source":"","schema":"","extra":1}',
    ):
        place.restore_state.write_bytes(damaged)
        with pytest.raises(StandaloneError) as caught:
            restore.read_state(place)
        assert code(caught) == "RESTORE_ROLLBACK_FAILED"


def test_a_restore_request_names_its_source(tmp_path: Path) -> None:
    place = layout(tmp_path)
    place.ensure()
    assert restore.read_request(place) is None
    place.restore_request.write_text(
        json.dumps({"source": "E:\\Sao lưu\\cv-backup-1", "accept_unsynced_journal": False}),
        encoding="utf-8",
    )
    assert restore.read_request(place) == (Path("E:\\Sao lưu\\cv-backup-1"), False, False)
    place.restore_request.write_text(
        json.dumps({"source": restore.PRE_UPGRADE, "accept_unsynced_journal": True}),
        encoding="utf-8",
    )
    assert restore.read_request(place) == (None, True, True)
    place.restore_request.write_text("{", encoding="utf-8")
    with pytest.raises(StandaloneError) as caught:
        restore.read_request(place)
    assert code(caught) == "BACKUP_NOT_FOUND"
    assert not place.restore_request.exists()


def test_the_restore_list_leaves_out_only_the_extension_made_beforehand() -> None:
    listing = [
        "; Archive created at 2026-12-09 08:30:12 UTC",
        "4; 2615 16390 SCHEMA - cv_ext cv_migrator",
        "5; 3079 16391 EXTENSION - pg_trgm ",
        "5; 3079 16391 EXTENSION - pg_trgm",
        "6; 0 0 COMMENT - EXTENSION pg_trgm ",
        "7; 0 0 ACL - SCHEMA cv_ext cv_migrator",
        "8; 2615 16400 SCHEMA - cv cv_migrator",
        "9; 1259 16500 TABLE cv cv_extras cv_guard",
        "10; 1255 16600 FUNCTION cv pg_trgm_like(text) cv_guard",
    ]
    kept = [line for line in listing if restore.EXTENSION_ENTRIES.search(line) is None]
    assert kept == [listing[0], *listing[5:]]


def test_the_scram_verifier_is_the_one_libpq_computes() -> None:
    connection = pq.PGconn.connect(b"host=127.0.0.1 port=1 connect_timeout=1")
    try:
        reference = connection.encrypt_password(
            b"synthetic-password", b"cv_runtime", b"scram-sha-256"
        ).decode("ascii")
    finally:
        connection.finish()
    iterations, rest = reference.split("$", 1)[1].split(":", 1)
    salt = base64.b64decode(rest.split("$", 1)[0])
    assert verifier("synthetic-password", salt, int(iterations)) == reference
    assert verifier("synthetic-password") != verifier("synthetic-password")


def test_single_user_statements_take_only_checked_values() -> None:
    line = statement("cv_runtime", verifier("x"))
    assert line.endswith(b"$do$;\n") and line.count(b"\n") == 1
    for role, value in (
        ("cv_runtime'; DROP", verifier("x")),
        ("cv_runtime", "md5abc"),
        ("cv_runtime", verifier("x") + "'"),
        ("cv_runtime", verifier("x") + "\n"),
    ):
        with pytest.raises(StandaloneError) as caught:
            statement(role, value)
        assert code(caught) == "SECRETS_RECOVERY_FAILED"


def test_a_refused_password_is_told_apart_from_other_failures() -> None:
    refused = psycopg.OperationalError(
        'connection failed: FATAL:  password authentication failed for user "cv_runtime"'
    )
    assert cluster.login_refused(refused)
    assert not cluster.login_refused(psycopg.OperationalError("connection refused"))


def test_changes_after_counts_only_records_later_than_the_backup() -> None:
    created = datetime(2026, 12, 9, 8, 30, tzinfo=UTC)
    records = (
        journal.Record("erasure", uuid4(), uuid4(), created.replace(minute=29)),
        journal.Record("erasure", uuid4(), uuid4(), created.replace(minute=31)),
        journal.Record("withdrawal", uuid4(), uuid4(), created.replace(hour=9)),
        journal.Record("policy_revocation", uuid4(), uuid4(), created),
        journal.Record("message_deletion", uuid4(), uuid4(), created.replace(minute=45)),
        journal.Record("message_deletion", uuid4(), uuid4(), created.replace(hour=10)),
        journal.Record("announcement_deletion", uuid4(), uuid4(), created.replace(minute=1)),
    )
    assert backup._changes_after(records, created) == {
        "erasure": 1,
        "withdrawal": 1,
        "policy_revocation": 0,
        "message_deletion": 2,
        "announcement_deletion": 0,
    }


def test_a_network_share_gets_no_access_list(tmp_path: Path) -> None:
    assert backup.remote(Path("\\\\server\\share\\Sao lưu"))
    assert not backup.remote(tmp_path)


def test_the_restore_phase_names_its_damaged_cluster_and_secrets(tmp_path: Path) -> None:
    place = layout(tmp_path)
    place.ensure()
    state = restore.State(
        "reinitializing",
        "2026-12-09T08:00:00+00:00",
        "D:\\x",
        "0059",
        "pg.damaged-20261209-080000",
        fresh=True,
        absent_secrets=["owner.secret"],
    )
    restore.write_state(place, state)
    assert restore.read_state(place) == state
    for damaged in (
        {"fresh": True},
        {"absent_secrets": ["../x"]},
        {"fresh": "yes", "damaged": "pg.damaged-20261209-080000"},
    ):
        raw = {"phase": "staging", "started": "", "source": "", "schema": "", **damaged}
        place.restore_state.write_text(json.dumps(raw), encoding="utf-8")
        with pytest.raises(StandaloneError) as caught:
            restore.read_state(place)
        assert code(caught) == "RESTORE_ROLLBACK_FAILED"


def test_a_failure_can_be_injected_at_a_named_point(monkeypatch: pytest.MonkeyPatch) -> None:
    from cv_api.standalone import events

    monkeypatch.setattr(events, "FAIL_AT", "raise:swapped,other")
    with pytest.raises(events.InjectedFailure):
        events.checkpoint("swapped")
    events.checkpoint("staged")


def test_a_restore_source_keeps_why_each_document_was_left_out(tmp_path: Path) -> None:
    folder = make_backup(tmp_path / "cv-backup-1", {uuid4().hex: b"%PDF"})
    [(key, reason)] = backup.read_manifest(folder).absent
    source = restore.from_folder(folder, full=False)
    assert source.absent == {key: reason} and reason == "erased"


def test_a_document_copy_tells_a_bad_drive_from_bad_bytes(tmp_path: Path) -> None:
    content = b"%PDF synthetic"
    source, target = tmp_path / "source", tmp_path / "copy"
    source.write_bytes(content)
    digest = hashlib.sha256(content).hexdigest()
    assert restore._copy_verified(source, target, len(content), digest)
    assert not restore._copy_verified(source, target, len(content), "0" * 64)
    with pytest.raises(OSError):
        restore._copy_verified(tmp_path / "unplugged", target, len(content), digest)


class _EmptyStore:
    def probe_final(self, key: object, size: int, digest: str) -> FileProbe:
        return FileProbe.MISSING


def test_a_backup_drive_gone_while_documents_are_gathered_is_a_copy_failure(
    tmp_path: Path,
) -> None:
    place = layout(tmp_path)
    place.ensure()
    place.restore_work.mkdir()
    content = b"%PDF synthetic"
    document = backup.Document(uuid4(), len(content), hashlib.sha256(content).hexdigest())
    source = restore.Source(
        label="E:\\cv-backup-1",
        created="2026-12-09T08:30:12+00:00",
        schema="0059_privacy_fence",
        postgresql_major="18",
        dump=tmp_path / "unplugged" / "database.dump",
        dump_bytes=1,
        dump_sha256="0" * 64,
        database_bytes=1,
        documents={document.key: document},
        # Checked whole a moment ago, now gone with its drive.
        documents_folder=tmp_path / "unplugged" / backup.DOCUMENTS,
    )
    state = restore.State("staging", "", source.label, source.schema)
    work = restore._Run(place, source, 1, OwnerPasswords("a" * 43, "b" * 43), state)
    with pytest.raises(StandaloneError) as caught:
        restore._gather(work, _EmptyStore(), [document])  # type: ignore[arg-type]
    assert code(caught) == "RESTORE_COPY_FAILED"


class _ReservingStore(_EmptyStore):
    free_reserve_bytes = 512


@pytest.mark.parametrize(
    ("free", "refused"),
    [(3812 + restore.FREE_MARGIN - 1, True), (3812 + restore.FREE_MARGIN, False)],
)
def test_the_room_check_counts_both_copies_of_a_missing_document_and_the_store_reserve(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, free: int, refused: bool
) -> None:
    place = layout(tmp_path)
    place.ensure()
    document = backup.Document(uuid4(), 1000, "0" * 64)
    source = restore.Source(
        label="E:\\cv-backup-1",
        created="2026-12-09T08:30:12+00:00",
        schema="0059_privacy_fence",
        postgresql_major="18",
        dump=tmp_path / "database.dump",
        dump_bytes=100,
        dump_sha256="0" * 64,
        database_bytes=1000,
        documents={document.key: document},
    )
    state = restore.State("staging", "", source.label, source.schema)
    work = restore._Run(place, source, 1, OwnerPasswords("a" * 43, "b" * 43), state)

    class Usage:
        def __init__(self, free: int) -> None:
            self.free = free

    monkeypatch.setattr("shutil.disk_usage", lambda path: Usage(free))
    # The database at 1.2 times its size, plus the dump, plus the gathered copy and its
    # published twin, plus what the store keeps free.
    assert int(1000 * restore.DATABASE_GROWTH) + 100 + 2 * 1000 + 512 == 3812
    if refused:
        with pytest.raises(StandaloneError) as caught:
            restore._check_room(work, _ReservingStore())  # type: ignore[arg-type]
        assert code(caught) == "RESTORE_NO_ROOM"
    else:
        restore._check_room(work, _ReservingStore())  # type: ignore[arg-type]
