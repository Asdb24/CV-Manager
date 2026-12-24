"""The privacy fence journal in the installed runtime: `prepare` merges it with the database
both ways and repairs it, and the running application writes each erasure into it as it
commits, with a pass every minute (shortened here) for a notification that was lost."""

from __future__ import annotations

import hashlib
import json
import os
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
    # Nothing to fence yet, but the file is there from the first start on: from then, a
    # missing file is a lost one.
    assert layout.erasure_journal.read_bytes() == b""

    # What the database holds reaches the file at the next start, of every kind (an
    # administrator's delete of a message or an announcement too, 0061).
    tenant = uuid4()
    rows = [fence_row(installation, kind, tenant) for kind in journal.KINDS]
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
        self.instance = UUID(instance["instance_id"])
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

    def erase(self, candidate: str, expected_revision: int = 1) -> None:
        self.post(
            f"/staff/v1/candidates/{candidate}/erasure",
            {"expected_revision": expected_revision},
        )

    def withdraw(self, candidate: str) -> None:
        self.post(
            f"/staff/v1/candidates/{candidate}/withdraw",
            {"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )

    def revoke(self, policy: str) -> None:
        self.post(f"/staff/v1/policies/{policy}/revoke", {"reason": "Thu hồi thử (hư cấu)"})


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


def listeners(installation: Installation) -> list[int]:
    with superuser(installation) as db:
        return [int(str(row[0])) for row in db.execute(LISTENERS).fetchall()]


def stop(run: Supervised) -> None:
    run.send("STOP")
    while (event := run.next()) is not None and event["event"] != "stopped":
        assert event["event"] != "warning", event
    assert event is not None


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
        stop(run)
        assert last.key in keys(installation)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)

    # Opened again with a pass that never comes during the test: what commits while the
    # listener is disconnected reaches the file as soon as it is listening again.
    run = Supervised(installation, options=("--retire-seconds", "3600"))
    try:
        run.expect("prepared")
        run.expect("ready")
        wait_for(lambda: len(listeners(installation)) == 1, 30)
        [listener] = listeners(installation)
        # A notified row in the file means the listener has synced since it connected; any
        # sync after that needs a new request.
        heard = fence_row(installation, "policy_revocation", uuid4())
        with superuser(installation) as db:
            db.execute("SELECT pg_notify('cv_privacy_fence','')")
        wait_for(lambda: heard.key in keys(installation), 30)
        # Written without a notification while the listener is connected: nothing syncs it.
        missed = fence_row(installation, "withdrawal", uuid4())
        time.sleep(2)
        assert missed.key not in keys(installation)
        with superuser(installation) as db:
            db.execute("SELECT pg_terminate_backend(%s)", (listener,))
        wait_for(lambda: listeners(installation) not in ([], [listener]), 30)
        assert wait_for(lambda: missed.key in keys(installation), 30) < 5
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)


def pg_tool(installation: Installation, name: str, arguments: list[str]) -> None:
    owner = sealed.owner(installation.data / "secrets")
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    subprocess.run(  # noqa: S603 - PostgreSQL's own program, no shell
        [
            str(installation.postgres_bin / f"{name}.exe"),
            "--host=127.0.0.1",
            f"--port={port}",
            f"--username={cluster.SUPERUSER}",
            "--no-password",
            *arguments,
        ],
        env={**os.environ, "PGPASSWORD": owner.cluster_admin},
        check=True,
        capture_output=True,
        timeout=300,
    )


def test_a_start_replays_what_only_the_journal_holds_and_removes_the_files(
    installation: Installation,
) -> None:
    """The database goes back to a copy made before an erasure, a withdrawal and a policy
    revocation (all three missing at once); the journal still has them. The next start puts
    all three back, and the erased person's file leaves the document store again."""
    layout = layout_of(installation)
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Workspace(prepared["api_origin"], run)
        erased, withdrawn = admin.candidate("Phan Thị Tệp (hư cấu)"), admin.candidate("Lâm Rút")
        content = b"%PDF-1.4 synthetic"
        key = uuid4()
        with superuser(installation) as db:
            row = db.execute(
                "SELECT s.id FROM cv.privacy_scope s WHERE s.candidate_id=%s", (erased,)
            ).fetchone()
            assert row is not None
            scope = row[0]
            intent, document = uuid4(), uuid4()
            db.execute(
                "INSERT INTO cv.file_intent(tenant_id,scope_id,id,object_key,purpose,state,"
                "byte_count,content_digest,expires_at,revision,storage_instance_id,"
                "storage_candidate_id,storage_epoch,storage_candidate_revision,storage_actor_id,"
                "storage_operation_key,storage_document_id,storage_scan_required,"
                "storage_integrity_verified_at,storage_removed_at,storage_invalidated_at) "
                "SELECT s.tenant_id,s.id,%s,%s,'resume','finalized',%s,%s,now()+interval '1 day',"
                "1,%s,s.candidate_id,s.privacy_epoch,1,"
                "(SELECT user_id FROM cv.membership WHERE role='admin' LIMIT 1),%s,%s,false,"
                "now(),NULL,NULL FROM cv.privacy_scope s WHERE s.id=%s",
                (
                    intent,
                    key,
                    len(content),
                    hashlib.sha256(content).hexdigest(),
                    admin.instance,
                    uuid4(),
                    document,
                    scope,
                ),
            )
        [objects] = list(layout.documents.glob("standalone-*/objects"))
        stored_file = objects / key.hex
        stored_file.write_bytes(content)
        archive = installation.data.parent.parent / "before.dump"
        pg_tool(installation, "pg_dump", ["--format=custom", f"--file={archive}", "cv_manager"])

        admin.withdraw(withdrawn)
        admin.erase(erased)
        admin.revoke(admin.pins["resource_policy_id"])
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    records = {record.kind: record for record in journal.read(layout).records}
    assert set(records) == set(KINDS)

    # The database as it was before: the three are in the journal only.
    installation.done("prepare")  # the database server runs again
    owner = sealed.owner(installation.data / "secrets")
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin, "postgres") as db:
        db.execute("DROP DATABASE cv_manager WITH (FORCE)")
        db.execute("CREATE DATABASE cv_manager OWNER cv_migrator")
    pg_tool(installation, "pg_restore", ["--exit-on-error", "--dbname=cv_manager", str(archive)])
    stored_file.write_bytes(content)
    assert {record.key for record in records.values()}.isdisjoint(stored(installation))

    # The first start replays and commits, but cannot delete the file (another program holds
    # it open): the start stops, and says why in the log.
    with stored_file.open("rb"):
        refused = installation.run("prepare")
    assert (refused.code, refused.error) == (3, "ERASURE_REPLAY_FAILED")
    assert stored_file.exists()
    failures = [
        json.loads(line)
        for line in (layout.logs / "erasure-journal.log").read_text(encoding="utf-8").splitlines()
    ]
    assert failures[-1]["stage"] == "remove-files"
    assert key.hex not in (layout.logs / "erasure-journal.log").read_text(encoding="utf-8")
    # The journal and the database now agree, so nothing is left to replay; the next start
    # still finds the erased person's file in the erasure outbox and deletes it.
    assert stored(installation) == {record.key for record in journal.read(layout).records}

    assert installation.done("prepare")["warnings"] == []
    with superuser(installation) as db:
        left = db.execute(
            "SELECT (SELECT count(*) FROM cv.privacy_scope WHERE candidate_id=%s),"
            "(SELECT count(*) FROM cv.file_intent WHERE object_key=%s),"
            "(SELECT revoked_at FROM cv.privacy_scope WHERE candidate_id=%s),"
            "(SELECT reason FROM cv.policy_revocation WHERE policy_id=%s)",
            (erased, key, withdrawn, admin.pins["resource_policy_id"]),
        ).fetchone()
        replayed = db.execute(
            "SELECT requested_at,replayed_at FROM cv.erasure_request WHERE replayed_at IS NOT NULL"
        ).fetchall()
    assert left == (0, 0, records["withdrawal"].at, "restore-replay")
    assert [row[0] for row in replayed] == [records["erasure"].at]
    assert not stored_file.exists()
    assert not list(objects.parent.glob("staging/" + key.hex + "*"))
    assert stored(installation) == {record.key for record in journal.read(layout).records}
