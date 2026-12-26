"""The privacy fence journal: the second copy of cv.privacy_fence, kept outside the database.

A backup of the database made before an erasure still holds the erased person. Restoring it
must not bring that person back (DAT-007), so every erasure, consent withdrawal and policy
revocation, and every message or announcement an administrator deleted (0061), is kept twice:

    cv.privacy_fence             rows written in the same transaction, by triggers (0059)
                                 or by the administrator's delete (0061)
    data/erasure-journal.jsonl   one line per row, written by this module

One line, UTF-8, ending in a newline, with exactly these fields:

    {"v":1,"kind":"erasure","tenant":"<uuid>","subject":"<uuid>","at":"<ISO time>"}

`kind` is erasure (subject: the erased privacy scope), withdrawal (the scope whose consent
ended), policy_revocation (the revoked policy version), message_deletion (the message an
administrator deleted) or announcement_deletion (the announcement an administrator deleted). A
record is identified by (kind, tenant, subject); `at` is when it happened. No name, contact,
file key or content: the ids are still pseudonymous personal data, kept only to carry erasures
and deletions out against older copies.

The two copies are merged both ways under `erasure-journal.lock`:
  - rows the file lacks are appended to it (the running application, at each notification on
    channel cv_privacy_fence and once a minute; every start; shutdown);
  - at a start, records the database lacks are replayed onto it through
    cv.privacy_fence_replay_v1, which erases, withdraws, revokes or deletes what this database
    still holds and writes the missing row;
  - a damaged file (a line that is not exactly a record, or a last line cut short) is copied
    aside and written again from both copies: the database holds every record the file had
    once the merge has run. The file is never truncated in place.
"""

from __future__ import annotations

import json
import msvcrt
import os
import shutil
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import IO, Protocol
from uuid import UUID

import psycopg

from cv_api.standalone import cluster
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout

KINDS = (
    "erasure",
    "withdrawal",
    "policy_revocation",
    "message_deletion",
    "announcement_deletion",
)
# A withdrawal is replayed before a revocation of the policies its scope pins, an erasure
# before a revocation of the erasure policy it needs. An administrator's delete comes first:
# an erasure's cascade would remove a message pointing at the erased application without
# keeping its sender's key, which the replayed delete keeps.
REPLAY_ORDER = {
    "message_deletion": 0,
    "announcement_deletion": 0,
    "withdrawal": 1,
    "erasure": 2,
    "policy_revocation": 3,
}
FIELDS = frozenset({"v", "kind", "tenant", "subject", "at"})
CHANNEL = "cv_privacy_fence"
# Reported, not raised: a damaged file was set aside and written again from both copies.
REPAIRED = "ERASURE_JOURNAL_REPAIRED"
DAMAGED_KEPT = 3
REPLAY = "SELECT cv.privacy_fence_replay_v1(%s,%s,%s,%s)"

Key = tuple[str, UUID, UUID]


@dataclass(frozen=True)
class Record:
    kind: str
    tenant: UUID
    subject: UUID
    at: datetime

    @property
    def key(self) -> Key:
        return (self.kind, self.tenant, self.subject)

    def line(self) -> bytes:
        value = {
            "v": 1,
            "kind": self.kind,
            "tenant": str(self.tenant),
            "subject": str(self.subject),
            "at": self.at.astimezone(UTC).isoformat(),
        }
        return (json.dumps(value, separators=(",", ":")) + "\n").encode("utf-8")


def _uuid(value: object) -> UUID | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = UUID(value)
    except ValueError:
        return None
    # Only the form this module writes, so that one record has one spelling.
    return parsed if str(parsed) == value else None


def parse(line: bytes) -> Record | None:
    """The record on one line (without its newline), or None when it is not exactly one."""
    try:
        value = json.loads(line.decode("utf-8"))
    except (ValueError, RecursionError):
        # Not JSON, or nested deeper than the parser recurses.
        return None
    if not isinstance(value, dict) or set(value) != FIELDS:
        return None
    version, kind, at = value["v"], value["kind"], value["at"]
    tenant, subject = _uuid(value["tenant"]), _uuid(value["subject"])
    if type(version) is not int or version != 1 or kind not in KINDS or not isinstance(at, str):
        return None
    if tenant is None or subject is None:
        return None
    try:
        instant = datetime.fromisoformat(at)
        if instant.tzinfo is None:
            return None
        # A valid time whose UTC value lies outside what datetime holds overflows here.
        instant = instant.astimezone(UTC)
    except (ValueError, OverflowError):
        return None
    return Record(kind, tenant, subject, instant)


def union(*groups: Iterable[Record]) -> tuple[Record, ...]:
    """Every key once, the first record seen for it kept, in the order seen."""
    seen: dict[Key, Record] = {}
    for group in groups:
        for record in group:
            seen.setdefault(record.key, record)
    return tuple(seen.values())


def missing(records: Iterable[Record], known: Iterable[Record]) -> list[Record]:
    """Records in `records` whose key `known` lacks, deduplicated and in replay order."""
    have = {record.key for record in known}
    needed = [record for record in union(records) if record.key not in have]
    needed.sort(key=lambda record: (REPLAY_ORDER[record.kind], record.at))
    return needed


def for_tenants(records: Iterable[Record], tenants: Iterable[UUID]) -> tuple[Record, ...]:
    """Only the records of these tenants: a backup's copy is merged into this installation
    only for the agencies it holds."""
    allowed = frozenset(tenants)
    return tuple(record for record in records if record.tenant in allowed)


@dataclass(frozen=True)
class Journal:
    records: tuple[Record, ...]
    damaged: bool
    present: bool


@contextmanager
def locked(layout: Layout) -> Iterator[None]:
    """Held around every read-then-write of the journal, by any process of this installation.
    Windows retries a taken lock for about ten seconds before giving up."""
    try:
        handle = layout.journal_lock.open("a+b")
    except OSError:
        raise StandaloneError("ERASURE_JOURNAL_UNWRITABLE") from None
    try:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        except OSError:
            raise StandaloneError("ERASURE_JOURNAL_BUSY") from None
        try:
            yield
        finally:
            try:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            except OSError:
                pass  # closing the handle below releases it as well
    finally:
        handle.close()


def read(layout: Layout) -> Journal:
    """The valid records of the file. Any other line, or a last line without its newline,
    marks the file damaged; the valid lines are still returned."""
    try:
        data = layout.erasure_journal.read_bytes()
    except FileNotFoundError:
        return Journal((), damaged=False, present=False)
    except OSError:
        raise StandaloneError("ERASURE_JOURNAL_UNWRITABLE") from None
    lines = data.split(b"\n")
    damaged = lines.pop() != b""
    records: list[Record] = []
    for line in lines:
        record = parse(line)
        if record is None:
            damaged = True
        else:
            records.append(record)
    return Journal(union(records), damaged=damaged, present=True)


def _sync(stream: IO[bytes]) -> None:
    stream.flush()
    os.fsync(stream.fileno())


def append(layout: Layout, records: Iterable[Record]) -> int:
    """Add lines at the end and flush them to the disk. Never rewrites what is there."""
    data = b"".join(record.line() for record in records)
    if not data:
        return 0
    try:
        with layout.erasure_journal.open("ab") as stream:
            stream.write(data)
            _sync(stream)
    except OSError:
        raise StandaloneError("ERASURE_JOURNAL_UNWRITABLE") from None
    return data.count(b"\n")


def rewrite(layout: Layout, records: Iterable[Record]) -> None:
    """Replace the file whole: written under another name, flushed, then renamed over it."""
    pending = layout.erasure_journal.with_name(layout.erasure_journal.name + ".new")
    try:
        with pending.open("wb") as stream:
            stream.write(b"".join(record.line() for record in records))
            _sync(stream)
        os.replace(pending, layout.erasure_journal)
    except OSError:
        raise StandaloneError("ERASURE_JOURNAL_UNWRITABLE") from None


def damaged_copies(layout: Layout) -> list[Path]:
    """Damaged files set aside, oldest first."""
    return sorted(layout.data.glob("erasure-journal.damaged-*.jsonl"))


def repair(layout: Layout, records: Iterable[Record], now: datetime | None = None) -> Path:
    """Copy the damaged file aside (the latest three are kept), then write `records` in its
    place. The original bytes stay in the copy; the file is replaced by a rename, never cut."""
    stamp = (now or datetime.now(UTC)).astimezone(UTC).strftime("%Y%m%d-%H%M%S-%f")
    aside = layout.data / f"erasure-journal.damaged-{stamp}.jsonl"
    try:
        shutil.copyfile(layout.erasure_journal, aside)
        with aside.open("rb+") as stream:
            _sync(stream)
    except OSError:
        raise StandaloneError("ERASURE_JOURNAL_UNWRITABLE") from None
    rewrite(layout, records)
    for old in damaged_copies(layout)[:-DAMAGED_KEPT]:
        old.unlink(missing_ok=True)
    return aside


@dataclass
class Outcome:
    appended: int = 0
    replayed: dict[str, int] = field(default_factory=lambda: dict.fromkeys(KINDS, 0))
    repaired: bool = False
    # Files of scopes erased by the replay, for the caller to remove from the document store.
    removed: list[UUID] = field(default_factory=list)


def fenced(connection: psycopg.Connection[tuple[object, ...]]) -> bool:
    """Whether this database has the fence (0059). Only a test payload made older than this
    code lacks it."""
    row = connection.execute(
        "SELECT to_regprocedure('cv.privacy_fence_replay_v1(text,uuid,uuid,timestamptz)')"
        " IS NOT NULL"
    ).fetchone()
    return bool(row and row[0])


def note(layout: Layout, **fields: object) -> None:
    """One line in logs/erasure-journal.log, the log the user may be asked to send: what
    happened and PostgreSQL's code and message where there is one (a project code or a C-locale
    sentence), never an id, a file key or a row's values."""
    line = json.dumps({"at": datetime.now(UTC).isoformat(), **fields}, ensure_ascii=False)
    try:
        with (layout.logs / "erasure-journal.log").open("a", encoding="utf-8") as log:
            log.write(line + "\n")
    except OSError:
        pass


def _failed(layout: Layout, stage: str, error: BaseException | None = None) -> StandaloneError:
    """Log why the fence could not be applied, then return the error to raise."""
    fields: dict[str, object] = {"event": "failed", "stage": stage}
    if error is not None:
        fields["error"] = type(error).__name__
    if isinstance(error, psycopg.Error):
        fields["sqlstate"] = error.diag.sqlstate
        fields["message"] = error.diag.message_primary
    note(layout, **fields)
    return StandaloneError("ERASURE_REPLAY_FAILED")


def stored(
    connection: psycopg.Connection[tuple[object, ...]], layout: Layout | None = None
) -> tuple[Record, ...]:
    """Every fence row. Read as the cluster superuser, which row-level security lets through."""
    rows = connection.execute(
        "SELECT kind,tenant_id,subject_id,at FROM cv.privacy_fence "
        "ORDER BY recorded_at,kind,tenant_id,subject_id"
    ).fetchall()
    records = []
    for kind, tenant, subject, at in rows:
        if not (
            kind in KINDS
            and isinstance(tenant, UUID)
            and isinstance(subject, UUID)
            and isinstance(at, datetime)
        ):
            if layout is not None:
                raise _failed(layout, "read-fence-row")
            raise StandaloneError("ERASURE_REPLAY_FAILED")
        records.append(Record(str(kind), tenant, subject, at.astimezone(UTC)))
    return tuple(records)


def replay(
    layout: Layout, connection: psycopg.Connection[tuple[object, ...]], record: Record
) -> list[UUID]:
    """Apply one record to this database in a transaction of its own."""
    try:
        with connection.transaction():
            row = connection.execute(
                REPLAY, (record.kind, record.tenant, record.subject, record.at)
            ).fetchone()
    except psycopg.Error as error:
        raise _failed(layout, "replay-" + record.kind, error) from None
    keys = row[0] if row else None
    if not isinstance(keys, list) or not all(isinstance(key, str) for key in keys):
        raise _failed(layout, "replay-result")
    try:
        return [UUID(hex=key) for key in keys]
    except ValueError as error:
        raise _failed(layout, "replay-result", error) from None


# Files of erased scopes not yet recorded as deleted: what storage maintenance (0043) claims,
# never the key of a document that is still live. Object keys are random and unique per
# agency; the store names a file by its key alone, so a live intent of any agency excludes it.
PENDING_FILES = (
    "SELECT DISTINCT f.object_key FROM cv.erasure_file f JOIN cv.erasure_request r "
    "ON (r.tenant_id,r.id)=(f.tenant_id,f.request_id) "
    "WHERE r.status='files_pending' AND f.deleted_at IS NULL "
    "AND NOT EXISTS (SELECT 1 FROM cv.file_intent i WHERE i.object_key=f.object_key) "
    "ORDER BY f.object_key"
)


def pending_files(connection: psycopg.Connection[tuple[object, ...]]) -> list[UUID]:
    rows = connection.execute(PENDING_FILES).fetchall()
    return [row[0] for row in rows if isinstance(row[0], UUID)]


def reconcile(
    layout: Layout, port: int, password: str, *, full: bool, database: str = cluster.DATABASE
) -> Outcome:
    """Merge the file and the database. `full` (at a start) also replays the file's records
    that the database lacks, and returns the files still to delete: those of the scopes it
    erased, and those an earlier start replayed but stopped before deleting (the replay had
    committed, so this start has nothing to replay for them). Otherwise (while running) only
    the file is completed.

    A missing file is always written, empty when there is nothing to fence, so that from the
    first start on a missing file means a lost one."""
    outcome = Outcome()
    with locked(layout):
        journal = read(layout)
        with cluster.connect(port, cluster.SUPERUSER, password, database) as connection:
            try:
                if not fenced(connection):
                    # A database below 0059 (only a test payload older than this code): no replay
                    # can have run on it, and its outbox belongs to the API's maintenance.
                    return outcome
                rows = stored(connection, layout)
                if full:
                    needed = missing(journal.records, rows)
                    for record in needed:
                        outcome.removed.extend(replay(layout, connection, record))
                        outcome.replayed[record.kind] += 1
                    if needed:
                        rows = stored(connection, layout)
            except psycopg.Error as error:
                raise _failed(layout, "read-fence", error) from None
            if full:
                try:
                    pending = pending_files(connection)
                except psycopg.Error as error:
                    raise _failed(layout, "read-outbox", error) from None
                outcome.removed = list(dict.fromkeys([*outcome.removed, *pending]))
        if journal.damaged:
            aside = repair(layout, union(journal.records, rows))
            note(layout, event="repaired", set_aside=aside.name)
            outcome.repaired = True
        elif not journal.present:
            rewrite(layout, rows)
            outcome.appended = len(rows)
        else:
            written = {record.key for record in journal.records}
            outcome.appended = append(layout, [row for row in rows if row.key not in written])
    return outcome


class Cleanup(Protocol):
    def cleanup_stage(self, key: UUID) -> bool: ...
    def cleanup_object(self, key: UUID) -> bool: ...
    def assert_absent(self, key: UUID) -> None: ...


def remove_files(layout: Layout, store: Cleanup, keys: Iterable[UUID]) -> None:
    """Delete the files of scopes the replay erased. One already gone is fine; the erasure
    requests stay files_pending until the API's maintenance finds nothing left and verifies
    them."""
    try:
        for key in keys:
            store.cleanup_stage(key)
            store.cleanup_object(key)
            store.assert_absent(key)
    except Exception as error:  # noqa: BLE001 - any store failure stops the start with one code
        raise _failed(layout, "remove-files", error) from None
