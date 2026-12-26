"""A backup of this installation into a folder the administrator chooses.

It runs while the application is open or while it is closed. The database is dumped from one
REPEATABLE READ snapshot; the list of documents to copy is read from the same snapshot. Every
file is checked against its SHA-256 while it is copied and read back from the destination
before the backup gets its final name:

    <chosen folder>\\cv-backup-YYYYMMDD-HHMMSS\\
        manifest.json            what is here, with sizes and SHA-256 (format cv-manager-backup/1)
        database.dump            pg_dump --format=custom of the database, streamed
        documents\\<32 hex>      one file per document the database still needs
        erasure-journal.jsonl    the privacy fence journal as it stood at the end
        README.txt               what this folder is, in Vietnamese

While it is written the folder is `cv-backup-....partial` with a marker file; a later backup
into the same folder removes such a folder, and nothing else.

Nothing is encrypted (owner's decision of 09/12/2026): a backup holds real personal data in
the clear, and restoring it outside this application skips the privacy fence. The result line
and README.txt say so. The application never deletes a finished backup.
"""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import shutil
import stat
import subprocess
import time
from collections.abc import Callable, Iterable, Iterator
from contextlib import ExitStack, contextmanager, suppress
from ctypes import wintypes
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import IO, Any
from uuid import UUID

import psycopg
from alembic.script import ScriptDirectory
from cv_foundation.document_storage import LocalFileStorage, StorageError
from cv_foundation.settings import Settings
from cv_foundation.windows_privacy import private, protect_directory

from cv_api.standalone import (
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
from cv_api.standalone.errors import StandaloneError, no_room
from cv_api.standalone.events import checkpoint, report
from cv_api.standalone.layout import Layout
from cv_api.standalone.secrets import OwnerPasswords
from cv_api.standalone.tool_log import tool_environment, tool_log

FORMAT = "cv-manager-backup/1"
PREFIX = "cv-backup-"
PARTIAL = ".partial"
MARKER = ".cv-backup-partial"
MANIFEST, DUMP, DOCUMENTS = "manifest.json", "database.dump", "documents"
JOURNAL_COPY, README = "erasure-journal.jsonl", "README.txt"
ABSENT_REASONS = ("erased", "cleaned", "invalidated")
CHUNK = 1024 * 1024
COMMAND_RECEIPTS = "cv.auth_command"
DRIVE_REMOTE = 4
# Room kept free at the destination besides the backup itself.
FREE_MARGIN = 64 * 1024 * 1024
# How long a document store held by the running application's maintenance is waited for.
STORE_WAIT_SECONDS = 30.0
# Short backoff when an antivirus/indexer briefly holds a file inside the partial folder.
REPLACE_RETRY_DELAYS = (0.1, 0.2, 0.4, 0.8)
NOTICE = (
    "Bản sao lưu chứa dữ liệu cá nhân thật, không được mã hóa, kèm mã băm mật khẩu (argon2) "
    "của các tài khoản ứng dụng. Hãy cất ở nơi an toàn và tự xóa khi không còn cần; chỉ khôi "
    "phục bằng ứng dụng này, trên đúng máy và tài khoản này."
)
README_TEXT = """Bản sao lưu dữ liệu của CV Manager, tạo lúc {created} (giờ UTC).

Thư mục này chứa dữ liệu cá nhân thật của ứng viên và của người dùng ứng dụng: hồ sơ, tệp
PDF, tài khoản. Dữ liệu KHÔNG được mã hóa. Nó cũng chứa mã băm mật khẩu (argon2) của mọi tài
khoản ứng dụng: ai có thư mục này có thể thử đoán mật khẩu, nên mật khẩu yếu dễ lộ. Hãy cất nó
ở nơi chỉ người có trách nhiệm mở được, và tự xóa thư mục khi không còn cần; ứng dụng không tự
xóa bản sao lưu.

Chỉ khôi phục bằng chính ứng dụng CV Manager. Khi khôi phục, ứng dụng xóa lại những người đã bị
xóa, áp lại những lần rút đồng ý, thu hồi chính sách, và xóa lại những tin nhắn, thông báo quản
trị viên đã xóa sau thời điểm sao lưu. Nếu ai đó tự đưa tệp database.dump vào PostgreSQL bằng
công cụ khác, bước đó không xảy ra.

Bản này chỉ khôi phục được tại chỗ: trên đúng máy, đúng tài khoản Windows và đúng thư mục dữ
liệu đã tạo ra nó. Đừng sửa hay xóa tệp nào trong thư mục: mọi tệp được kiểm bằng mã SHA-256,
và một bản sao lưu bị sửa sẽ bị từ chối.
"""

# Finalized documents whose file must be on disk: not quarantined (their bytes are known to
# be bad) and not cleaned by maintenance. A staff removal is reversible and keeps its file.
REQUIRED = (
    "SELECT i.object_key,i.byte_count,i.content_digest FROM cv.file_intent i "
    "WHERE i.storage_instance_id IS NOT NULL AND i.state='finalized' "
    "AND i.storage_invalidated_at IS NULL AND NOT EXISTS (SELECT 1 FROM cv.storage_cleanup c "
    "WHERE (c.tenant_id,c.scope_id,c.intent_id)=(i.tenant_id,i.scope_id,i.id)) "
    "ORDER BY i.object_key"
)
QUARANTINED = (
    "SELECT count(*) FROM cv.file_intent WHERE storage_instance_id IS NOT NULL "
    "AND state='finalized' AND storage_invalidated_at IS NOT NULL"
)
# Why a document listed in the snapshot may be gone by the time it is copied.
GONE = (
    "SELECT NOT EXISTS (SELECT 1 FROM cv.file_intent WHERE object_key=%(k)s) "
    "OR EXISTS (SELECT 1 FROM cv.erasure_file WHERE object_key=%(k)s),"
    "EXISTS (SELECT 1 FROM cv.file_intent i JOIN cv.storage_cleanup c "
    "ON (c.tenant_id,c.scope_id,c.intent_id)=(i.tenant_id,i.scope_id,i.id) "
    "WHERE i.object_key=%(k)s),"
    "EXISTS (SELECT 1 FROM cv.file_intent WHERE object_key=%(k)s "
    "AND storage_invalidated_at IS NOT NULL)"
)

Connection = psycopg.Connection[tuple[object, ...]]


@dataclass(frozen=True)
class Document:
    key: UUID
    bytes: int
    sha256: str

    def entry(self) -> dict[str, Any]:
        return {"key": self.key.hex, "bytes": self.bytes, "sha256": self.sha256}


@dataclass(frozen=True)
class Manifest:
    """A backup folder as its manifest describes it. Read strictly: a field missing, extra or
    of the wrong shape makes the backup damaged."""

    folder: Path
    created: datetime
    release: dict[str, Any]
    schema: str
    postgresql_major: str
    instance_id: UUID
    storage_binding: str | None
    dump_bytes: int
    dump_sha256: str
    database_bytes: int
    documents: tuple[Document, ...]
    absent: tuple[tuple[UUID, str], ...]
    quarantined: int
    journal_records: int
    journal_bytes: int
    journal_sha256: str
    protected: bool

    @property
    def documents_bytes(self) -> int:
        return sum(document.bytes for document in self.documents)


def _sync(stream: IO[bytes]) -> None:
    stream.flush()
    os.fsync(stream.fileno())


def digest(path: Path) -> tuple[int, str]:
    """Size and SHA-256 of a file, read whole from where it lies."""
    hashed, size = hashlib.sha256(), 0
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(CHUNK), b""):
            hashed.update(block)
            size += len(block)
    return size, hashed.hexdigest()


def revisions(layout: Layout) -> tuple[frozenset[str], str]:
    """Every revision this version knows, and its head."""
    script = ScriptDirectory.from_config(installation.alembic_config(layout))
    heads = script.get_heads()
    if len(heads) != 1:
        raise StandaloneError("PAYLOAD_INCOMPLETE")
    return frozenset(revision.revision for revision in script.walk_revisions()), heads[0]


def stored_revision(connection: Connection) -> str | None:
    if connection.execute("SELECT to_regclass('public.alembic_version')").fetchone() == (None,):
        return None
    row = connection.execute("SELECT version_num FROM alembic_version").fetchone()
    return str(row[0]) if row and row[0] is not None else None


def retry_when_busy[T](action: Callable[[], T]) -> T:
    """Run `action`, retrying with backoff while the store reports STORAGE_BUSY."""
    deadline, pause = time.monotonic() + STORE_WAIT_SECONDS, 0.2
    while True:
        try:
            return action()
        except StorageError as error:
            if error.code != "STORAGE_BUSY":
                raise
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise
            time.sleep(min(pause, remaining))
            pause = min(pause * 2, 2.0)


def open_store(settings: Settings, *, root: Path | None = None) -> LocalFileStorage:
    """The document store as the API opens it. While the running application's maintenance
    holds it, opening is tried again for up to `seconds`."""
    policy = settings.dependencies.document_storage
    target = settings.dependencies.document_root if root is None else root
    if policy is None or target is None:
        raise StandaloneError("CONFIGURATION_INVALID")
    try:
        return retry_when_busy(
            lambda: LocalFileStorage(
                Path(target),
                settings.realm_key,
                max_bytes=settings.resources.max_pdf_bytes,
                staging_capacity_bytes=policy.staging_capacity_bytes,
                free_reserve_bytes=policy.free_reserve_bytes,
            ),
        )
    except StorageError as error:
        if error.code == "STORAGE_BUSY":
            raise StandaloneError("BACKUP_STORAGE_BUSY") from None
        raise StandaloneError("DOCUMENT_STORAGE_ROOT_UNAVAILABLE") from None


# Reading a backup folder.


def _hex(value: object, length: int) -> str:
    if (
        not isinstance(value, str)
        or len(value) != length
        or any(char not in "0123456789abcdef" for char in value)
    ):
        raise ValueError("not lowercase hex")
    return value


def _count(value: object) -> int:
    if type(value) is not int or value < 0:
        raise ValueError("not a count")
    return value


def _fields(value: object, names: set[str]) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != names:
        raise ValueError("unexpected fields")
    return value


def _dir_exists(path: Path) -> bool:
    try:
        return path.is_dir()
    except OSError:
        return False


def _file_exists(path: Path) -> bool:
    try:
        return path.is_file()
    except OSError:
        return False


def _read_error(folder: Path, error: OSError) -> StandaloneError:
    if isinstance(error, IsADirectoryError):
        return StandaloneError("BACKUP_DAMAGED")
    if isinstance(error, FileNotFoundError) and _dir_exists(folder):
        return StandaloneError("BACKUP_DAMAGED")
    return StandaloneError("BACKUP_SOURCE_UNREADABLE")


def read_manifest(folder: Path) -> Manifest:
    """BACKUP_NOT_FOUND without a manifest, BACKUP_UNSUPPORTED_FORMAT for another format,
    BACKUP_SOURCE_UNREADABLE when the drive cannot be read, BACKUP_DAMAGED for anything else
    that is not exactly a manifest of this format."""
    path = folder / MANIFEST
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        raise StandaloneError("BACKUP_NOT_FOUND") from None
    except IsADirectoryError:
        raise StandaloneError("BACKUP_DAMAGED") from None
    except OSError:
        try:
            if not folder.is_dir():
                raise StandaloneError("BACKUP_NOT_FOUND") from None
            if path.is_dir():
                raise StandaloneError("BACKUP_DAMAGED") from None
        except OSError:
            pass
        raise StandaloneError("BACKUP_SOURCE_UNREADABLE") from None
    try:
        value = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise StandaloneError("BACKUP_DAMAGED") from None
    if isinstance(value, dict) and "format" in value and value["format"] != FORMAT:
        raise StandaloneError("BACKUP_UNSUPPORTED_FORMAT")
    try:
        top = _fields(
            value,
            {
                "format",
                "created",
                "release",
                "schema_revision",
                "postgresql_major",
                "installation",
                "database",
                "documents",
                "erasure_journal",
                "protected",
            },
        )
        created = datetime.fromisoformat(top["created"])
        if created.tzinfo is None or not isinstance(top["release"], dict):
            raise ValueError("created")
        schema, major = top["schema_revision"], top["postgresql_major"]
        if not isinstance(schema, str) or not schema or not isinstance(major, str):
            raise ValueError("schema")
        place = _fields(top["installation"], {"instance_id", "storage_binding"})
        binding = place["storage_binding"]
        database = _fields(top["database"], {"file", "bytes", "sha256", "database_bytes"})
        documents = _fields(top["documents"], {"count", "bytes", "files", "absent", "quarantined"})
        copy = _fields(top["erasure_journal"], {"file", "records", "bytes", "sha256"})
        if database["file"] != DUMP or copy["file"] != JOURNAL_COPY:
            raise ValueError("file names")
        if not isinstance(documents["files"], list) or not isinstance(documents["absent"], list):
            raise ValueError("documents")
        files = tuple(
            Document(
                UUID(hex=_hex(entry["key"], 32)),
                _count(entry["bytes"]),
                _hex(entry["sha256"], 64),
            )
            for entry in (_fields(item, {"key", "bytes", "sha256"}) for item in documents["files"])
        )
        absent = tuple(
            (UUID(hex=_hex(entry["key"], 32)), str(entry["reason"]))
            for entry in (_fields(item, {"key", "reason"}) for item in documents["absent"])
        )
        if (
            any(reason not in ABSENT_REASONS for _, reason in absent)
            or len({document.key for document in files}) != len(files)
            or _count(documents["count"]) != len(files)
            or _count(documents["bytes"]) != sum(document.bytes for document in files)
            or not isinstance(top["protected"], bool)
        ):
            raise ValueError("documents")
        return Manifest(
            folder=folder,
            created=created,
            release=top["release"],
            schema=schema,
            postgresql_major=major,
            instance_id=UUID(place["instance_id"]),
            storage_binding=None if binding is None else _hex(binding, 64),
            dump_bytes=_count(database["bytes"]),
            dump_sha256=_hex(database["sha256"], 64),
            database_bytes=_count(database["database_bytes"]),
            documents=files,
            absent=absent,
            quarantined=_count(documents["quarantined"]),
            journal_records=_count(copy["records"]),
            journal_bytes=_count(copy["bytes"]),
            journal_sha256=_hex(copy["sha256"], 64),
            protected=top["protected"],
        )
    except (ValueError, TypeError, KeyError, AttributeError):
        raise StandaloneError("BACKUP_DAMAGED") from None


def check_sizes(manifest: Manifest) -> None:
    """Every file the manifest names is there with its size. Quick: nothing is hashed."""
    expected = [
        (manifest.folder / DUMP, manifest.dump_bytes),
        (manifest.folder / JOURNAL_COPY, manifest.journal_bytes),
        *(
            (manifest.folder / DOCUMENTS / document.key.hex, document.bytes)
            for document in manifest.documents
        ),
    ]
    try:
        for path, size in expected:
            info = path.stat()
            if not stat.S_ISREG(info.st_mode) or info.st_size != size:
                raise StandaloneError("BACKUP_DAMAGED")
    except OSError as error:
        raise _read_error(manifest.folder, error) from None


def journal_copy(manifest: Manifest) -> tuple[journal.Record, ...]:
    """The records of the backup's journal copy; every line must be exactly one."""
    try:
        data = (manifest.folder / JOURNAL_COPY).read_bytes()
    except OSError as error:
        raise _read_error(manifest.folder, error) from None
    lines = data.split(b"\n")
    if lines.pop() != b"":
        raise StandaloneError("BACKUP_DAMAGED")
    records = [journal.parse(line) for line in lines]
    if any(record is None for record in records) or len(records) != manifest.journal_records:
        raise StandaloneError("BACKUP_DAMAGED")
    return journal.union(record for record in records if record is not None)


def verify(manifest: Manifest, *, progress: bool = False) -> tuple[journal.Record, ...]:
    """Hash every file of the backup against its manifest, then read the journal copy."""
    check_sizes(manifest)
    expected = [
        (manifest.folder / DUMP, manifest.dump_bytes, manifest.dump_sha256),
        (manifest.folder / JOURNAL_COPY, manifest.journal_bytes, manifest.journal_sha256),
        *(
            (manifest.folder / DOCUMENTS / document.key.hex, document.bytes, document.sha256)
            for document in manifest.documents
        ),
    ]
    for done, (path, size, sha256) in enumerate(expected, start=1):
        try:
            if digest(path) != (size, sha256):
                raise StandaloneError("BACKUP_DAMAGED")
        except OSError as error:
            raise _read_error(manifest.folder, error) from None
        if progress:
            report("verify", done, len(expected))
    return journal_copy(manifest)


# Making a backup.


def _destination(layout: Layout, destination: Path | None) -> Path:
    if destination is None:
        raise StandaloneError("BACKUP_DESTINATION_INVALID")
    try:
        target = destination.resolve()
        if not target.is_dir():
            raise StandaloneError("BACKUP_DESTINATION_INVALID")
    except OSError:
        raise StandaloneError("BACKUP_DESTINATION_INVALID") from None
    for inside in (layout.data, layout.payload):
        if target == inside or target.is_relative_to(inside):
            raise StandaloneError("BACKUP_DESTINATION_INSIDE_DATA")
    probe = target / f".cv-backup-probe-{os.getpid()}"
    try:
        probe.write_bytes(b"")
        probe.unlink()
    except OSError as error:
        raise _write_failed(error) from None
    return target


def _discard_partial(folder: Path) -> None:
    """Remove an incomplete backup folder, keeping its marker while any other entry
    remains so a later `_sweep()` finishes removing the leftovers."""
    if not _dir_exists(folder):
        return
    marker = folder / MARKER
    if not _file_exists(marker):
        with suppress(OSError):
            marker.write_bytes(b"")
        if not _file_exists(marker):
            return
    try:
        entries = list(folder.iterdir())
    except OSError:
        return
    for entry in entries:
        if entry.name == MARKER:
            continue
        with suppress(OSError):
            if entry.is_dir() and not entry.is_symlink():
                shutil.rmtree(entry, ignore_errors=True)
            else:
                entry.unlink()
    try:
        if any(entry.name != MARKER for entry in folder.iterdir()):
            return
    except OSError:
        return
    with suppress(OSError):
        marker.unlink(missing_ok=True)
        folder.rmdir()
        return
    with suppress(OSError):
        marker.write_bytes(b"")


def _sweep(target: Path) -> None:
    """Remove what an interrupted backup left in this folder: only a folder of ours."""
    for folder in target.glob(PREFIX + "*" + PARTIAL):
        ours = _file_exists(folder / MARKER)
        if not ours:
            try:
                ours = json.loads((folder / MANIFEST).read_bytes()).get("format") == FORMAT
            except (OSError, ValueError, AttributeError):
                ours = False
        if ours:
            _discard_partial(folder)


@contextmanager
def _database(layout: Layout) -> Iterator[tuple[int, OwnerPasswords]]:
    """The running database server: the application's when it is open, otherwise one this
    command starts on the installation's cluster and stops again."""
    with ExitStack() as stack:
        try:
            stack.enter_context(startup.owning(layout))
            closed = True
        except StandaloneError as error:
            if error.code != "ALREADY_RUNNING":
                raise
            closed = False
        if closed and (not cluster.initialized(layout) or not layout.api_configuration.is_file()):
            raise StandaloneError("NOT_PREPARED")
        owner = secrets.owner(layout.secrets)
        if closed:
            cluster.require_supported(layout)

        def choose_port() -> int:
            if not closed:
                raise StandaloneError("DATABASE_STOPPED")
            return ports.choose(startup.read_ports(layout).postgres)

        port, started = cluster.ensure_ready(layout, choose_port, patient=False)
        try:
            yield port, owner
        finally:
            if started:
                try:
                    cluster.stop(layout)
                except StandaloneError:
                    pass  # the next start finds it running and uses it


# What a step answers when its connection goes away.
_CONNECTION_LOST = frozenset(
    {"CLUSTER_CONNECTION_FAILED", "ERASURE_REPLAY_FAILED", "BACKUP_DUMP_FAILED"}
)


@contextmanager
def _stop_named(layout: Layout) -> Iterator[None]:
    """A database that stopped during the backup is named as such, whichever step met it."""
    try:
        yield
    except (psycopg.Error, StandaloneError) as error:
        if isinstance(error, StandaloneError) and error.code not in _CONNECTION_LOST:
            raise
        try:
            stopped = cluster.running_port(layout) is None
        except (StandaloneError, OSError):
            stopped = False
        if stopped:
            raise StandaloneError("DATABASE_STOPPED") from None
        if isinstance(error, StandaloneError):
            raise
        raise StandaloneError("BACKUP_DUMP_FAILED") from None


def _require_head(layout: Layout, port: int, owner: OwnerPasswords) -> str:
    """The journal steps need this version's fence; a backup never migrates. A new version
    installed and not opened yet, or a newer database, is refused."""
    _, head = revisions(layout)
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
        stored = stored_revision(connection)
    if stored != head:
        raise StandaloneError("NOT_PREPARED")
    return head


@dataclass
class _Snapshot:
    identifier: str
    schema: str
    instance_id: UUID
    database_bytes: int
    quarantined: int
    documents: tuple[Document, ...]


def _snapshot(connection: Connection) -> _Snapshot:
    connection.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
    identifier = str(_one(connection, "SELECT pg_export_snapshot()"))
    instance = UUID(str(_one(connection, "SELECT instance_id FROM cv.auth_installation")))
    documents = tuple(
        Document(UUID(str(key)), int(str(size)), str(sha256))
        for key, size, sha256 in connection.execute(REQUIRED).fetchall()
    )
    return _Snapshot(
        identifier=identifier,
        schema=str(stored_revision(connection)),
        instance_id=instance,
        database_bytes=int(str(_one(connection, "SELECT pg_database_size(current_database())"))),
        quarantined=int(str(_one(connection, QUARANTINED))),
        documents=tuple({document.key: document for document in documents}.values()),
    )


def _one(connection: Connection, query: str) -> object:
    row = connection.execute(query).fetchone()
    if row is None:
        raise StandaloneError("BACKUP_DUMP_FAILED")
    return row[0]


def _write_failed(error: OSError) -> StandaloneError:
    return StandaloneError("BACKUP_NO_ROOM" if no_room(error) else "BACKUP_DESTINATION_INVALID")


def _dump(layout: Layout, port: int, password: str, snapshot: str, target: Path) -> tuple[int, str]:
    """pg_dump of the snapshot, streamed through Python into `target` and hashed on the way:
    the destination's path never reaches a PostgreSQL program. Its stderr reaches
    logs/pg_dump.log without the server's DETAIL and CONTEXT lines (tool_log)."""
    with tool_log(layout, "pg_dump") as log:
        process = subprocess.Popen(  # noqa: S603 - a program of this installation, no shell
            [
                ansi_safe(layout.tool("pg_dump")),
                "--format=custom",
                # Retry receipts of staff commands: their digests are keyed hashes of the
                # passwords staff accounts were created with, far quicker to guess against
                # than the argon2 hashes. Nothing needs them after a restore.
                f"--exclude-table-data={COMMAND_RECEIPTS}",
                f"--snapshot={snapshot}",
                "--host=127.0.0.1",
                f"--port={port}",
                f"--username={cluster.SUPERUSER}",
                "--no-password",
                cluster.DATABASE,
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=log,
            env=tool_environment(password),
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        stream = process.stdout
        if stream is None:
            raise StandaloneError("BACKUP_DUMP_FAILED")
        hashed, size = hashlib.sha256(), 0
        try:
            with target.open("xb") as output:
                for block in iter(lambda: stream.read(CHUNK), b""):
                    output.write(block)
                    hashed.update(block)
                    size += len(block)
                _sync(output)
        except OSError as error:
            process.kill()
            raise _write_failed(error) from None
        finally:
            stream.close()
            code = process.wait()
    if code != 0 or size == 0:
        raise StandaloneError("BACKUP_DUMP_FAILED")
    return size, hashed.hexdigest()


def listable(layout: Layout, archive: Path) -> bool:
    """Whether pg_restore reads the archive's table of contents. The archive goes through
    stdin, so its path never has to be one PostgreSQL's programs can open."""
    with tool_log(layout, "pg_restore") as log:
        process = subprocess.Popen(  # noqa: S603 - a program of this installation, no shell
            [ansi_safe(layout.tool("pg_restore")), "--list"],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=log,
            env=tool_environment(),
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        sink = process.stdin
        if sink is None:
            return False
        try:
            with archive.open("rb") as source:
                for block in iter(lambda: source.read(CHUNK), b""):
                    sink.write(block)
        except OSError:
            pass  # it stopped reading once it had the table of contents
        finally:
            try:
                sink.close()
            except OSError:
                pass
        return process.wait() == 0


def _copy_document(
    layout: Layout, store: LocalFileStorage, document: Document, folder: Path
) -> str | None:
    try:
        content = retry_when_busy(
            lambda: store.read_verified(document.key, document.bytes, document.sha256)
        )
    except StorageError as error:
        if error.code == "STORAGE_MISSING":
            return "missing"
        if error.code == "STORAGE_INTEGRITY_FAILED":
            return "damaged"
        if error.code == "STORAGE_BUSY":
            journal.note(layout, event="backup-document", outcome="busy", error=error.code)
            raise StandaloneError("BACKUP_STORAGE_BUSY") from None
        journal.note(layout, event="backup-document", outcome="unavailable", error=error.code)
        raise StandaloneError("DOCUMENT_STORAGE_ROOT_UNAVAILABLE") from None
    try:
        with (folder / document.key.hex).open("xb") as output:
            output.write(content)
            _sync(output)
    except OSError as error:
        raise _write_failed(error) from None
    return None


def _copy_documents(
    layout: Layout,
    store: LocalFileStorage,
    documents: tuple[Document, ...],
    folder: Path,
) -> list[tuple[Document, str]]:
    """Copy each document after checking it; return the ones that could not be copied."""
    try:
        folder.mkdir()
    except OSError as error:
        raise _write_failed(error) from None
    failed: list[tuple[Document, str]] = []
    for done, document in enumerate(documents, start=1):
        reason = _copy_document(layout, store, document, folder)
        if reason is not None:
            failed.append((document, reason))
        report("documents", done, len(documents))
    return failed


def _explain(
    layout: Layout, port: int, owner: OwnerPasswords, failed: list[tuple[Document, str]]
) -> list[tuple[UUID, str]]:
    """A document that vanished while it was copied is accepted when the database now says
    why (erased, cleaned by maintenance, quarantined); otherwise the backup stops."""
    if not failed:
        return []
    journal.reconcile(layout, port, owner.cluster_admin, full=False)
    absent: list[tuple[UUID, str]] = []
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
        for document, how in failed:
            row = connection.execute(GONE, {"k": document.key}).fetchone()
            reasons = [
                reason for reason, held in zip(ABSENT_REASONS, row or (), strict=False) if held
            ]
            if not reasons:
                journal.note(layout, event="backup-document", outcome=how)
                raise StandaloneError(
                    "BACKUP_DOCUMENT_MISSING" if how == "missing" else "BACKUP_DOCUMENT_DAMAGED"
                )
            absent.append((document.key, reasons[0]))
    return absent


def _copy_journal(layout: Layout, target: Path) -> tuple[int, int, str]:
    """The journal as it stands now, copied under its lock: (records, bytes, sha256)."""
    with journal.locked(layout):
        try:
            data = layout.erasure_journal.read_bytes()
        except OSError:
            raise StandaloneError("ERASURE_JOURNAL_UNWRITABLE") from None
    lines = data.split(b"\n")
    if lines.pop() != b"" or any(journal.parse(line) is None for line in lines):
        raise StandaloneError("ERASURE_JOURNAL_DAMAGED")
    try:
        with target.open("xb") as output:
            output.write(data)
            _sync(output)
    except OSError as error:
        raise _write_failed(error) from None
    return len(lines), len(data), hashlib.sha256(data).hexdigest()


def _write(path: Path, data: bytes) -> None:
    pending = path.with_name(path.name + ".new")
    try:
        with pending.open("xb") as output:
            output.write(data)
            _sync(output)
        os.replace(pending, path)
    except OSError as error:
        raise _write_failed(error) from None


def _damage(path: Path) -> None:
    """Flip one byte in the middle (tests only): the read-back must notice."""
    with path.open("r+b") as stream:
        stream.seek(path.stat().st_size // 2)
        byte = stream.read(1)
        stream.seek(-1, os.SEEK_CUR)
        stream.write(bytes([byte[0] ^ 0xFF]))
        _sync(stream)


def _final_name(target: Path, created: datetime) -> Path:
    stamp = created.astimezone().strftime("%Y%m%d-%H%M%S")
    name, number = PREFIX + stamp, 1
    try:
        while (target / name).exists() or (target / (name + PARTIAL)).exists():
            number += 1
            name = f"{PREFIX}{stamp}-{number}"
    except OSError as error:
        raise _write_failed(error) from None
    return target / name


def create(layout: Layout, destination: Path | None, *, damage: bool = False) -> dict[str, Any]:
    """Make one backup into `destination` and return what the result line reports."""
    layout.ensure()
    target = _destination(layout, destination)
    if layout.restore_state.exists() or layout.restore_request.exists():
        raise StandaloneError("RESTORE_PENDING")
    with startup.backing_up(layout), _database(layout) as (port, owner), _stop_named(layout):
        _require_head(layout, port, owner)
        _sweep(target)
        report("journal")
        journal.reconcile(layout, port, owner.cluster_admin, full=False)
        store = open_store(runtime.installed(layout))
        created = datetime.now(UTC)
        final = _final_name(target, created)
        partial = final.with_name(final.name + PARTIAL)
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
            snapshot = _snapshot(connection)
            needed = snapshot.database_bytes + sum(d.bytes for d in snapshot.documents)
            try:
                if shutil.disk_usage(target).free < needed + FREE_MARGIN:
                    raise StandaloneError("BACKUP_NO_ROOM")
                partial.mkdir()
                (partial / MARKER).write_bytes(b"")
            except OSError as error:
                raise _write_failed(error) from None
            try:
                return _fill(
                    layout,
                    port,
                    owner,
                    store,
                    connection,
                    snapshot,
                    created,
                    partial,
                    final,
                    damage,
                )
            except BaseException:
                _discard_partial(partial)
                raise


def remote(path: Path) -> bool:
    """Whether the folder is on a network share. Its server keeps an access list written
    here but checks it against its own accounts, so a list naming only this account can shut
    the very session that wrote it out."""
    text = str(path)
    if text.startswith("\\\\"):
        return True
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetVolumePathNameW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD]
    kernel.GetVolumePathNameW.restype = wintypes.BOOL
    kernel.GetDriveTypeW.argtypes = [wintypes.LPCWSTR]
    kernel.GetDriveTypeW.restype = wintypes.UINT
    volume = ctypes.create_unicode_buffer(32768)
    if not kernel.GetVolumePathNameW(text, volume, len(volume)):
        # Cannot tell: treated as remote, so no list is written that could lock us out.
        return True
    return bool(kernel.GetDriveTypeW(volume.value) == DRIVE_REMOTE)


def _open_up(folder: Path) -> None:
    """Give the folder back an access list everyone may use, so that it can be removed."""
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    advapi.SetNamedSecurityInfoW.argtypes = [
        wintypes.LPWSTR,
        ctypes.c_int,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
    ]
    advapi.SetNamedSecurityInfoW.restype = wintypes.DWORD
    dacl, unprotected = 0x4, 0x20000000
    advapi.SetNamedSecurityInfoW(str(folder), 1, dacl | unprotected, None, None, None, None)


def _protect(partial: Path) -> bool:
    """Restrict the folder to this account where the volume allows it, and prove this
    account can still write in it before any personal data goes there. False on a network
    share (left as it is) and on FAT or exFAT (no access list)."""
    if remote(partial):
        return False
    try:
        protect_directory(partial)
        protected = private(partial)
    except OSError:
        return False
    probe = partial / ".cv-backup-probe"
    try:
        probe.write_bytes(b"")
        probe.unlink()
    except OSError:
        _open_up(partial)
        raise StandaloneError("BACKUP_DESTINATION_ACL_UNSUPPORTED") from None
    return protected


def _finalize_partial(partial: Path, final: Path) -> None:
    """Drop the partial marker and rename the verified backup into place, retrying brief
    Windows sharing locks before failing."""
    try:
        (partial / MARKER).unlink(missing_ok=True)
    except OSError as error:
        raise _write_failed(error) from None
    delays = iter(REPLACE_RETRY_DELAYS)
    try:
        while True:
            try:
                os.replace(partial, final)
                return
            except PermissionError:
                delay = next(delays, None)
                if delay is None:
                    raise
                time.sleep(delay)
    except OSError as error:
        with suppress(OSError):
            (partial / MARKER).write_bytes(b"")
        raise _write_failed(error) from None


def _fill(
    layout: Layout,
    port: int,
    owner: OwnerPasswords,
    store: LocalFileStorage,
    connection: Connection,
    snapshot: _Snapshot,
    created: datetime,
    partial: Path,
    final: Path,
    damage: bool,
) -> dict[str, Any]:
    protected = _protect(partial)
    report("database")
    dump_bytes, dump_sha256 = _dump(
        layout, port, owner.cluster_admin, snapshot.identifier, partial / DUMP
    )
    # The snapshot is held until pg_dump has finished with it.
    connection.execute("COMMIT")
    if not listable(layout, partial / DUMP):
        raise StandaloneError("BACKUP_DUMP_FAILED")
    checkpoint("dumped")
    failed = _copy_documents(layout, store, snapshot.documents, partial / DOCUMENTS)
    absent = _explain(layout, port, owner, failed)
    gone = {key for key, _ in absent}
    copied = tuple(document for document in snapshot.documents if document.key not in gone)
    # What committed since the snapshot reaches the journal before it is copied.
    journal.reconcile(layout, port, owner.cluster_admin, full=False)
    records, journal_bytes, journal_sha256 = _copy_journal(layout, partial / JOURNAL_COPY)
    readme = README_TEXT.format(created=created.isoformat(timespec="seconds")).encode("utf-8")
    _write(partial / README, readme)
    try:
        release = json.loads(layout.release_manifest.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise StandaloneError("PAYLOAD_INCOMPLETE") from None
    try:
        storage_binding = retry_when_busy(store.root_binding)
    except StorageError as error:
        if error.code == "STORAGE_BUSY":
            journal.note(layout, event="backup-store", outcome="busy", error=error.code)
            raise StandaloneError("BACKUP_STORAGE_BUSY") from None
        journal.note(layout, event="backup-store", outcome="unavailable", error=error.code)
        raise StandaloneError("DOCUMENT_STORAGE_ROOT_UNAVAILABLE") from None
    manifest = {
        "format": FORMAT,
        "created": created.isoformat(),
        "release": release,
        "schema_revision": snapshot.schema,
        "postgresql_major": cluster.MAJOR,
        "installation": {
            "instance_id": str(snapshot.instance_id),
            # The identity of this installation's document store, which a restore compares
            # with the store it would write into: in place only.
            "storage_binding": storage_binding,
        },
        "database": {
            "file": DUMP,
            "bytes": dump_bytes,
            "sha256": dump_sha256,
            "database_bytes": snapshot.database_bytes,
        },
        "documents": {
            "count": len(copied),
            "bytes": sum(document.bytes for document in copied),
            "files": [document.entry() for document in copied],
            "absent": [{"key": key.hex, "reason": reason} for key, reason in absent],
            "quarantined": snapshot.quarantined,
        },
        "erasure_journal": {
            "file": JOURNAL_COPY,
            "records": records,
            "bytes": journal_bytes,
            "sha256": journal_sha256,
        },
        "protected": protected,
    }
    written = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")
    _write(partial / MANIFEST, written)
    if damage:
        _damage(partial / DUMP)
    checkpoint("written")
    # Read back what was written, from the destination: a drive that loses writes is caught
    # here and not on the day the backup is needed.
    expected = [
        (partial / DUMP, dump_bytes, dump_sha256),
        (partial / JOURNAL_COPY, journal_bytes, journal_sha256),
        (partial / MANIFEST, len(written), hashlib.sha256(written).hexdigest()),
        (partial / README, len(readme), hashlib.sha256(readme).hexdigest()),
        *(
            (partial / DOCUMENTS / document.key.hex, document.bytes, document.sha256)
            for document in copied
        ),
    ]
    for done, (path, size, sha256) in enumerate(expected, start=1):
        try:
            if digest(path) != (size, sha256):
                raise StandaloneError("BACKUP_WRITE_VERIFY_FAILED")
        except OSError:
            raise StandaloneError("BACKUP_WRITE_VERIFY_FAILED") from None
        report("verify", done, len(expected))
    _finalize_partial(partial, final)
    return {
        "backup": {
            "folder": str(final),
            "created": created.isoformat(),
            "schema": snapshot.schema,
            "documents": len(copied),
            "bytes": dump_bytes + sum(document.bytes for document in copied) + journal_bytes,
            "protected": protected,
            "encrypted": False,
            "notice": NOTICE,
        }
    }


# Looking at backups (the Settings panel's list).


def _changes_after(
    live: Iterable[journal.Record], copied: Iterable[journal.Record]
) -> dict[str, int]:
    counts = dict.fromkeys(journal.KINDS, 0)
    for record in journal.missing(live, copied):
        counts[record.kind] += 1
    return counts


def _current_instance(layout: Layout) -> UUID | None:
    """This installation's id from its running database, read only; None when it is not
    running or cannot be read."""
    try:
        port = cluster.running_port(layout) if cluster.initialized(layout) else None
        if port is None:
            return None
        owner = secrets.owner(layout.secrets)
        with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
            row = connection.execute("SELECT instance_id FROM cv.auth_installation").fetchone()
    except (StandaloneError, psycopg.Error):
        return None
    return UUID(str(row[0])) if row else None


def _current_storage_binding(layout: Layout) -> str | None:
    """This installation's document store identity; None when the store does not
    exist yet or cannot be read."""
    try:
        settings = runtime.installed(layout)
        if not LocalFileStorage.made_at(layout.documents, settings.realm_key):
            return None
        return open_store(settings, root=layout.documents).root_binding()
    except (StandaloneError, OSError):
        return None


@dataclass(frozen=True)
class Place:
    known: frozenset[str]
    head: str
    instance_id: UUID | None
    storage_binding: str | None


def current_place(layout: Layout) -> Place:
    known, head = revisions(layout)
    return Place(known, head, _current_instance(layout), _current_storage_binding(layout))


def compatibility(
    schema: str,
    postgresql_major: str,
    instance_id: UUID | None,
    storage_binding: str | None,
    place: Place,
) -> str:
    if schema not in place.known:
        return "newer"
    if postgresql_major != cluster.MAJOR:
        return "unsupported"
    if (
        place.instance_id is not None
        and instance_id is not None
        and instance_id != place.instance_id
    ):
        return "other_installation"
    if (
        place.storage_binding is not None
        and storage_binding is not None
        and storage_binding != place.storage_binding
    ):
        return "other_installation"
    return "same" if schema == place.head else "older"


def require_compatible(
    schema: str,
    postgresql_major: str,
    instance_id: UUID | None,
    storage_binding: str | None,
    place: Place,
) -> str:
    verdict = compatibility(schema, postgresql_major, instance_id, storage_binding, place)
    if verdict == "newer":
        raise StandaloneError("BACKUP_NEWER_THAN_APPLICATION")
    if verdict == "unsupported":
        raise StandaloneError("CLUSTER_VERSION_UNSUPPORTED")
    if verdict == "other_installation":
        raise StandaloneError("BACKUP_FROM_OTHER_INSTALLATION")
    return verdict


def _is_backup(path: Path) -> bool:
    name = path.name.lower()
    if not name.startswith(PREFIX) or name.endswith(PARTIAL):
        return False
    try:
        return path.is_dir() and (path / MANIFEST).exists()
    except PermissionError:
        return False


def _candidates(folder: Path) -> list[Path]:
    try:
        if (folder / MANIFEST).exists():
            return [folder]
        return sorted(path for path in folder.iterdir() if _is_backup(path))
    except OSError:
        raise StandaloneError("BACKUP_SOURCE_UNREADABLE") from None


def inspect(
    layout: Layout, folder: Path | None, *, check: bool, pre_upgrade: bool
) -> dict[str, Any]:
    """The backups in `folder` (a backup folder or a folder holding several), what restoring
    each would mean here, and with `pre_upgrade` the copy made before the last upgrade."""
    result: dict[str, Any] = {"backups": []}
    if folder is not None:
        try:
            info = folder.stat()
        except (FileNotFoundError, NotADirectoryError):
            raise StandaloneError("BACKUP_NOT_FOUND") from None
        except OSError:
            raise StandaloneError("BACKUP_SOURCE_UNREADABLE") from None
        if not stat.S_ISDIR(info.st_mode):
            raise StandaloneError("BACKUP_NOT_FOUND")
        place = current_place(layout)
        head = place.head
        live = journal.read(layout).records
        for candidate in _candidates(folder):
            item: dict[str, Any] = {"folder": str(candidate)}
            try:
                manifest = read_manifest(candidate)
                if check:
                    copied = verify(manifest)
                else:
                    check_sizes(manifest)
                    copied = journal_copy(manifest)
            except StandaloneError as error:
                if error.code == "BACKUP_SOURCE_UNREADABLE":
                    raise
                if error.code == "BACKUP_NOT_FOUND" and not _dir_exists(folder):
                    raise StandaloneError("BACKUP_SOURCE_UNREADABLE") from None
                item["compatible"] = (
                    "unsupported" if error.code == "BACKUP_UNSUPPORTED_FORMAT" else "damaged"
                )
                result["backups"].append(item)
                continue
            compatible = compatibility(
                manifest.schema,
                manifest.postgresql_major,
                manifest.instance_id,
                manifest.storage_binding,
                place,
            )
            try:
                protected = private(candidate)
            except OSError:
                protected = False
            item.update(
                created=manifest.created.isoformat(),
                schema=manifest.schema,
                compatible=compatible,
                documents=len(manifest.documents),
                bytes=manifest.dump_bytes + manifest.documents_bytes + manifest.journal_bytes,
                changes_after=_changes_after(live, copied),
                protected=protected,
            )
            result["backups"].append(item)
    else:
        _, head = revisions(layout)
    if pre_upgrade:
        facts = upgrade.read(layout)
        result["pre_upgrade"] = (
            None
            if facts is None
            else {
                "created": facts["created"],
                "from": facts["from"],
                "to": facts["to"],
                "usable": facts["from"] == head,
            }
        )
    return result
