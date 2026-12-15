"""The privacy fence journal file, without a database: what a line holds, what counts as
damaged, how a damaged file is set aside, and that writers of two processes never tear it."""

from __future__ import annotations

import json
import subprocess
import sys
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from cv_api.standalone import journal
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.journal import Record
from cv_api.standalone.layout import Layout

from scripts.standalone_payload import write_app

AT = datetime(2026, 12, 9, 8, 31, 0, 500000, tzinfo=UTC)


@pytest.fixture
def layout(tmp_path: Path) -> Layout:
    result = Layout.of(write_app(tmp_path / "payload"), tmp_path / "data")
    result.data.mkdir(parents=True)
    return result


def record(kind: str = "erasure", tenant: UUID | None = None, at: datetime = AT) -> Record:
    return Record(kind, tenant or uuid4(), uuid4(), at)


def test_a_line_holds_ids_and_a_time_only_and_reads_back(layout: Layout) -> None:
    written = [
        record("erasure"),
        record("withdrawal", at=datetime(2026, 12, 9, 15, 31, tzinfo=timezone(timedelta(hours=7)))),
        record("policy_revocation"),
    ]
    assert journal.append(layout, written[:1]) == 1
    assert journal.append(layout, written[1:]) == 2
    assert journal.append(layout, []) == 0
    raw = layout.erasure_journal.read_bytes()
    assert raw.endswith(b"\n") and raw.count(b"\n") == 3
    lines = [json.loads(line) for line in raw.splitlines()]
    assert all(set(line) == {"v", "kind", "tenant", "subject", "at"} for line in lines)
    assert lines[0] == {
        "v": 1,
        "kind": "erasure",
        "tenant": str(written[0].tenant),
        "subject": str(written[0].subject),
        "at": "2026-12-09T08:31:00.500000+00:00",
    }
    # Kept in UTC whatever zone the time came in.
    assert lines[1]["at"] == "2026-12-09T08:31:00+00:00"
    found = journal.read(layout)
    assert (found.damaged, found.present) == (False, True)
    assert found.records == tuple(written)


def test_no_file_is_not_damaged(layout: Layout) -> None:
    assert journal.read(layout) == journal.Journal((), damaged=False, present=False)


def test_an_administrators_delete_is_a_record_with_the_id_only(layout: Layout) -> None:
    """0061: a message or an announcement an administrator deleted is fenced like an erasure,
    by its id and the time of the delete."""
    written = [record("message_deletion"), record("announcement_deletion")]
    assert journal.append(layout, written) == 2
    lines = [json.loads(line) for line in layout.erasure_journal.read_bytes().splitlines()]
    assert [line["kind"] for line in lines] == ["message_deletion", "announcement_deletion"]
    assert all(set(line) == {"v", "kind", "tenant", "subject", "at"} for line in lines)
    assert journal.read(layout) == journal.Journal(tuple(written), damaged=False, present=True)
    # The kinds of cv.support_deleted_key are not record kinds.
    for kind in ("message", "announcement"):
        assert journal.parse(Record(kind, uuid4(), uuid4(), AT).line().rstrip(b"\n")) is None


def test_every_kind_is_replayed_and_a_delete_before_an_erasure() -> None:
    """An erasure's cascade would remove a message pointing at the erased application without
    keeping its sender's key; the replayed delete keeps it, so it goes first."""
    order = journal.REPLAY_ORDER
    assert set(order) == set(journal.KINDS)
    assert order["message_deletion"] < order["erasure"]
    assert order["announcement_deletion"] < order["erasure"]
    assert order["withdrawal"] < order["policy_revocation"]
    assert order["erasure"] < order["policy_revocation"]
    assert journal.Outcome().replayed == dict.fromkeys(journal.KINDS, 0)


@pytest.mark.parametrize(
    "bad",
    [
        b"not json",
        b"[]",
        b"",  # an empty line in the middle
        b'{"v":1,"kind":"erasure","tenant":"x","subject":"y","at":"2026-12-09T08:31:00+00:00"}',
        b'{"v":2,"kind":"erasure","tenant":"%(u)s","subject":"%(u)s","at":"2026-12-09T08:31:00+00:00"}',
        b'{"v":true,"kind":"erasure","tenant":"%(u)s","subject":"%(u)s","at":"2026-12-09T08:31:00+00:00"}',
        b'{"v":1,"kind":"delete","tenant":"%(u)s","subject":"%(u)s","at":"2026-12-09T08:31:00+00:00"}',
        b'{"v":1,"kind":"erasure","tenant":"%(u)s","subject":"%(u)s","at":"2026-12-09T08:31:00"}',
        b'{"v":1,"kind":"erasure","tenant":"%(U)s","subject":"%(u)s","at":"2026-12-09T08:31:00+00:00"}',
        b'{"v":1,"kind":"erasure","tenant":"%(u)s","subject":"%(u)s","at":"2026-12-09T08:31:00+00:00","name":"A"}',
    ],
)
def test_a_line_that_is_not_exactly_a_record_marks_the_file_damaged(
    layout: Layout, bad: bytes
) -> None:
    ids = {b"u": str(uuid4()).encode(), b"U": str(uuid4()).upper().encode()}
    bad = bad.replace(b"%(u)s", ids[b"u"]).replace(b"%(U)s", ids[b"U"])
    good = [record(), record()]
    layout.erasure_journal.write_bytes(good[0].line() + bad + b"\n" + good[1].line())
    found = journal.read(layout)
    assert found.damaged and found.records == tuple(good)


@pytest.mark.parametrize(
    "bad",
    [
        # Valid ISO times whose UTC value falls outside what Python's datetime holds.
        b'{"v":1,"kind":"erasure","tenant":"%(u)s","subject":"%(u)s","at":"0001-01-01T00:00:00+01:00"}',
        b'{"v":1,"kind":"erasure","tenant":"%(u)s","subject":"%(u)s","at":"9999-12-31T23:59:59-01:00"}',
        # Nested deeper than the JSON parser recurses.
        b"[" * 200_000,
    ],
    ids=["before-year-1", "after-year-9999", "deep-nesting"],
)
def test_a_line_that_breaks_the_parser_is_damage_not_a_crash(layout: Layout, bad: bytes) -> None:
    bad = bad.replace(b"%(u)s", str(uuid4()).encode())
    assert journal.parse(bad) is None
    good = record()
    layout.erasure_journal.write_bytes(good.line() + bad + b"\n")
    found = journal.read(layout)
    assert found.damaged and found.records == (good,)


def test_a_last_line_cut_short_marks_the_file_damaged(layout: Layout) -> None:
    good, torn = record(), record()
    layout.erasure_journal.write_bytes(good.line() + torn.line()[:-1])
    found = journal.read(layout)
    assert found.damaged and found.records == (good,)
    # Without its newline even a whole record is not trusted.
    layout.erasure_journal.write_bytes(good.line()[:-1])
    assert journal.read(layout).damaged


def test_repair_sets_the_file_aside_and_rewrites_it_from_both_copies(layout: Layout) -> None:
    kept, cut, in_database = record(), record(), record("withdrawal")
    original = kept.line() + b"garbage\n" + cut.line()[:20]
    layout.erasure_journal.write_bytes(original)
    found = journal.read(layout)
    assert found.damaged
    aside = journal.repair(layout, journal.union(found.records, [in_database, kept]))
    # The damaged bytes are kept as they were, beside the new file.
    assert aside.read_bytes() == original
    assert aside.name.startswith("erasure-journal.damaged-") and aside.suffix == ".jsonl"
    assert layout.erasure_journal.read_bytes() == kept.line() + in_database.line()
    assert journal.read(layout) == journal.Journal((kept, in_database), False, True)
    assert not layout.erasure_journal.with_name("erasure-journal.jsonl.new").exists()
    # Only the latest three damaged copies stay (named by when they were set aside).
    later = datetime.now(UTC) + timedelta(days=1)
    for minute in range(4):
        layout.erasure_journal.write_bytes(b"bad\n")
        journal.repair(layout, [kept], now=later + timedelta(minutes=minute))
    names = [path.name for path in journal.damaged_copies(layout)]
    assert len(names) == 3 and aside.name not in names
    assert names[-1] == (later + timedelta(minutes=3)).strftime(
        "erasure-journal.damaged-%Y%m%d-%H%M%S-%f.jsonl"
    )


def test_union_is_by_key_and_a_backup_copy_is_cut_to_this_installation() -> None:
    tenant, other = uuid4(), uuid4()
    first = record("erasure", tenant)
    same_key_later = Record(first.kind, first.tenant, first.subject, AT + timedelta(days=1))
    same_subject_other_kind = Record("withdrawal", first.tenant, first.subject, AT)
    foreign = record("policy_revocation", other)
    merged = journal.union([first], [same_key_later, same_subject_other_kind], [foreign, first])
    assert merged == (first, same_subject_other_kind, foreign)
    assert journal.for_tenants(merged, [tenant]) == (first, same_subject_other_kind)
    assert journal.for_tenants(merged, []) == ()


WRITER = """
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from cv_api.standalone import journal
from cv_api.standalone.layout import Layout

layout = Layout.of(Path(sys.argv[1]), Path(sys.argv[2]))
for _ in range(int(sys.argv[3])):
    with journal.locked(layout):
        before = journal.read(layout)
        assert not before.damaged
        journal.append(layout, [journal.Record("erasure", uuid4(), uuid4(), datetime.now(UTC))])
        # Nobody else wrote between this process's read and its write.
        assert len(journal.read(layout).records) == len(before.records) + 1
"""


def test_two_processes_writing_under_the_lock_never_tear_or_lose_a_line(layout: Layout) -> None:
    writers = [
        subprocess.Popen(  # noqa: S603 - this interpreter
            [sys.executable, "-c", WRITER, str(layout.payload), str(layout.data), "200"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        for _ in range(2)
    ]
    for writer in writers:
        _, error = writer.communicate(timeout=300)
        assert writer.returncode == 0, error.decode("utf-8", "replace")
    found = journal.read(layout)
    assert not found.damaged
    assert len(found.records) == 400
    assert layout.erasure_journal.read_bytes().count(b"\n") == 400


def test_a_lock_held_elsewhere_is_waited_for_then_refused(layout: Layout) -> None:
    holder = subprocess.Popen(  # noqa: S603 - this interpreter
        [
            sys.executable,
            "-c",
            "import sys,time\n"
            "from pathlib import Path\n"
            "from cv_api.standalone import journal\n"
            "from cv_api.standalone.layout import Layout\n"
            "with journal.locked(Layout.of(Path(sys.argv[1]), Path(sys.argv[2]))):\n"
            "    print('held', flush=True)\n"
            "    time.sleep(30)\n",
            str(layout.payload),
            str(layout.data),
        ],
        stdout=subprocess.PIPE,
    )
    try:
        assert holder.stdout is not None and holder.stdout.readline().strip() == b"held"
        with pytest.raises(StandaloneError) as refused, journal.locked(layout):
            pass
        assert refused.value.code == "ERASURE_JOURNAL_BUSY"
    finally:
        holder.kill()
        holder.wait(timeout=30)
    with journal.locked(layout):
        pass


class FailingStore:
    def cleanup_stage(self, key: UUID) -> bool:
        return False

    def cleanup_object(self, key: UUID) -> bool:
        raise PermissionError(5, "Access is denied")

    def assert_absent(self, key: UUID) -> None:
        return None


def test_a_failed_file_removal_is_logged_without_the_key(layout: Layout) -> None:
    layout.logs.mkdir()
    key = uuid4()
    with pytest.raises(StandaloneError) as failed:
        journal.remove_files(layout, FailingStore(), [key])
    assert failed.value.code == "ERASURE_REPLAY_FAILED"
    text = (layout.logs / "erasure-journal.log").read_text(encoding="utf-8")
    [line] = [json.loads(entry) for entry in text.splitlines()]
    assert line["event"] == "failed" and line["stage"] == "remove-files"
    assert line["error"] == "PermissionError"
    assert key.hex not in text and str(key) not in text
