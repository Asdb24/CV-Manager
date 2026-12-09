"""The privacy fence journal in the installed runtime: `prepare` merges it with the database
both ways and repairs it, and the running application writes each erasure into it as it
commits, with a pass every minute (shortened here) for a notification that was lost."""

from __future__ import annotations

import json
import secrets
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from cv_api.standalone import cluster, journal
from cv_api.standalone import secrets as sealed
from cv_api.standalone.journal import Record
from cv_api.standalone.layout import Layout
from standalone_fixture import Installation, call, installed
from test_supervised_run import Supervised

KINDS = ("erasure", "withdrawal", "policy_revocation")
KINDS_OF_POLICY = ("source", "consent", "retention", "erasure", "resource")
# The test's pass interval: long enough that a record arriving well before it came by the
# notification, short enough to wait for.
PASS_SECONDS = 20.0


@pytest.fixture
def installation() -> Iterator[Installation]:
    with installed() as result:
        yield result


def layout_of(installation: Installation) -> Layout:
    return Layout.of(installation.payload, installation.data, installation.postgres_bin)


def superuser(installation: Installation) -> Any:
    owner = sealed.owner(installation.data / "secrets")
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    return cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin)


def fence_row(installation: Installation, kind: str, tenant: UUID) -> Record:
    """A fence row for a subject this database does not hold, written by the replay function
    as a restore would: no trigger fires, so no notification is sent."""
    with superuser(installation) as db:
        row = db.execute("SELECT date_trunc('milliseconds',clock_timestamp())").fetchone()
        assert row is not None
        record = Record(kind, tenant, uuid4(), row[0])
        assert db.execute(journal.REPLAY, (kind, tenant, record.subject, record.at)).fetchone()
    return record


def stored(installation: Installation) -> set[tuple[str, UUID, UUID]]:
    with superuser(installation) as db:
        return {record.key for record in journal.stored(db)}


def keys(installation: Installation) -> list[tuple[str, UUID, UUID]]:
    return [record.key for record in journal.read(layout_of(installation)).records]


def wait_for(condition: Callable[[], bool], seconds: float) -> float:
    """Seconds until `condition` held; fails after `seconds`."""
    start = time.monotonic()
    while time.monotonic() - start < seconds:
        if condition():
            return time.monotonic() - start
        time.sleep(0.1)
    raise AssertionError(f"not within {seconds} s")


def test_prepare_merges_the_journal_with_the_database_and_repairs_it(
    installation: Installation,
) -> None:
    layout = layout_of(installation)
    assert installation.done("prepare")["warnings"] == []
    # Nothing to fence yet, so no file.
    assert not layout.erasure_journal.exists()

    # What the database holds reaches the file at the next start.
    tenant = uuid4()
    rows = [fence_row(installation, kind, tenant) for kind in KINDS]
    assert installation.done("prepare")["warnings"] == []
    assert keys(installation) == [row.key for row in rows]

    # What only the file holds is replayed onto the database, and written once.
    only_in_file = Record("erasure", tenant, uuid4(), datetime.now(UTC) - timedelta(days=1))
    journal.append(layout, [only_in_file])
    assert installation.done("prepare")["warnings"] == []
    assert only_in_file.key in stored(installation)
    expected = [*(row.key for row in rows), only_in_file.key]
    assert keys(installation) == expected
    whole = layout.erasure_journal.read_bytes()

    # A damaged file is set aside as it was and written again; the start goes on.
    damaged = whole + b'{"v":1,"kind":"eras'
    layout.erasure_journal.write_bytes(damaged)
    assert installation.done("prepare")["warnings"] == [journal.REPAIRED]
    [aside] = journal.damaged_copies(layout)
    assert aside.read_bytes() == damaged
    assert layout.erasure_journal.read_bytes() == whole

    # A line lost from the end comes back from the database.
    layout.erasure_journal.write_bytes(b"".join(whole.splitlines(keepends=True)[:-1]))
    assert installation.done("prepare")["warnings"] == []
    assert sorted(keys(installation)) == sorted(expected)

    # A deleted file is written again from the database.
    layout.erasure_journal.unlink()
    assert installation.done("prepare")["warnings"] == []
    assert sorted(keys(installation)) == sorted(expected)
    assert not journal.read(layout).damaged


class Workspace:
    """An administrator of a new installation, over HTTP, as the desktop app drives it."""

    def __init__(self, origin: str, run: Supervised) -> None:
        self.origin = origin
        run.send("PROOF")
        startup = run.expect("proof")["startup"]
        status, instance = call(origin, "/auth/v1/instance")
        assert status == 200, instance
        account = {
            "instance_id": instance["instance_id"],
            "login_name": "quantri",
            "password": secrets.token_urlsafe(24),
        }
        status, created = call(
            origin,
            "/auth/v1/bootstrap",
            {**account, "agency_name": "Cơ quan thử nghiệm (dữ liệu tổng hợp)"},
            X_Bootstrap_Authority=startup,
        )
        assert status == 200, created
        status, session = call(origin, "/auth/v1/login", account)
        assert status == 200, session
        self.token = session["token"]
        policies = self.post("/staff/v1/policies/defaults", {})
        self.pins = {f"{kind}_policy_id": policies[kind] for kind in KINDS_OF_POLICY}

    def post(self, path: str, body: dict[str, Any]) -> Any:
        status, value = call(
            self.origin,
            path,
            body,
            Authorization="Bearer " + self.token,
            Idempotency_Key=str(uuid4()),
        )
        assert status in {200, 201}, (path, status, value)
        return value

    def candidate(self, name: str) -> str:
        created = self.post(
            "/staff/v1/candidates",
            {
                "display_name": name,
                "email": f"rao-{uuid4().hex[:8]}@example.invalid",
                "phone": None,
                "source_kind": "staff_entry",
                "source_description": "Nhập tay (dữ liệu tổng hợp)",
                **self.pins,
                "consent_confirmed": True,
                "synthetic": True,
                "consent_expires_at": (datetime.now(UTC) + timedelta(minutes=30)).isoformat(),
            },
        )
        return str(created["candidate"]["id"])

    def erase(self, candidate: str) -> None:
        self.post(f"/staff/v1/candidates/{candidate}/erasure", {})


LISTENERS = (
    "SELECT pid FROM pg_stat_activity WHERE usename='cv_cluster_admin' "
    "AND query='LISTEN cv_privacy_fence' AND pid<>pg_backend_pid()"
)

MERGER = """
import sys
from pathlib import Path

from cv_api.standalone import journal, secrets
from cv_api.standalone.layout import Layout

layout = Layout.of(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
password = secrets.owner(layout.secrets).cluster_admin
for _ in range(int(sys.argv[5])):
    journal.reconcile(layout, int(sys.argv[4]), password, full=False)
"""


def erasures(installation: Installation) -> int:
    return sum(1 for key in keys(installation) if key[0] == "erasure")


def test_the_running_application_writes_each_erasure_into_the_journal(
    installation: Installation,
) -> None:
    layout = layout_of(installation)
    run = Supervised(installation, options=("--retire-seconds", str(PASS_SECONDS)))
    try:
        prepared = run.expect("prepared")
        assert prepared["warnings"] == []
        run.expect("ready")
        admin = Workspace(prepared["api_origin"], run)
        first, second = admin.candidate("Phạm Thị Rào (hư cấu)"), admin.candidate("Lê Văn Rời")

        # An erasure is in the file within seconds of its commit: the notification, not the
        # pass, brought it.
        admin.erase(first)
        assert wait_for(lambda: erasures(installation) == 1, 30) < 5
        assert keys(installation)[0][0] == "erasure"

        # A row that came without a notification (a lost one) reaches the file by the pass.
        silent = fence_row(installation, "withdrawal", uuid4())
        assert wait_for(lambda: silent.key in keys(installation), PASS_SECONDS + 15) > 0

        # The listener loses its connection: it connects again, and the next erasure comes
        # through it within seconds.
        with superuser(installation) as db:
            [(listener,)] = db.execute(LISTENERS).fetchall()
            db.execute("SELECT pg_terminate_backend(%s)", (listener,))

        def listening_again() -> bool:
            with superuser(installation) as db:
                pids = [row[0] for row in db.execute(LISTENERS).fetchall()]
            return bool(pids) and listener not in pids

        wait_for(listening_again, 60)
        admin.erase(second)
        assert wait_for(lambda: erasures(installation) == 2, 30) < 5

        # Another process merging the journal while the application writes it: no line is
        # torn, lost or written twice.
        port = json.loads(layout.state.read_text(encoding="utf-8"))["postgres"]
        merger = subprocess.Popen(  # noqa: S603 - this interpreter
            [
                sys.executable,
                "-c",
                MERGER,
                str(layout.payload),
                str(layout.data),
                str(layout.postgres_bin),
                str(port),
                "40",
            ],
            stderr=subprocess.PIPE,
        )
        tenant = uuid4()
        for _ in range(30):
            fence_row(installation, "policy_revocation", tenant)
            with superuser(installation) as db:
                db.execute("SELECT pg_notify('cv_privacy_fence','')")
        _, error = merger.communicate(timeout=300)
        assert merger.returncode == 0, error.decode("utf-8", "replace")
        wait_for(lambda: set(keys(installation)) == stored(installation), PASS_SECONDS + 15)
        found = journal.read(layout)
        assert not found.damaged
        lines = layout.erasure_journal.read_bytes().count(b"\n")
        assert lines == len(found.records) == len(stored(installation))

        # A row written just before the application closes is in the file after it closed.
        last = fence_row(installation, "erasure", tenant)
        run.send("STOP")
        while (event := run.next()) is not None and event["event"] != "stopped":
            assert event["event"] != "warning", event
        assert event is not None
        assert last.key in keys(installation)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
