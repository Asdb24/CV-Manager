"""The privacy fence (0059) on a real database: what the triggers record, who may replay a
record, and that a copy of the database made before an erasure, a consent withdrawal or a
policy revocation loses it again when the record is replayed (DAT-007).

A "restored copy" is a pg_dump of the test database restored into a second database, with an
API of its own on it; its agency, accounts and sign-ins are those of the moment of the dump.
"""

from __future__ import annotations

import dataclasses
import importlib
import json
import os
import shutil
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import psycopg
import pytest
from cv_api.app import create_app
from cv_api.standalone import journal, upgrade
from cv_api.standalone.layout import Layout
from fastapi.testclient import TestClient
from network_fixture import network_workspace
from psycopg import sql
from role_business_fixture import create_candidate
from role_business_matrix_fixture import revoke_policy
from test_ai_proposal_sql import store_upload
from test_application_migration import migrate, migration_revision
from test_applications import Recruitment, checked, setup_recruitment
from test_candidate_erasure import (
    assert_finished,
    candidate_of,
    due,
    erase,
    footprint,
    rows_left,
    scopes_of,
    withdraw,
)
from test_integrity_signals import recruitment
from test_screening import acl_snapshot, apply

from scripts.standalone_payload import write_app

__all__ = ["recruitment"]

HEAD = "0064_password_change"
PREDECESSOR = "0058_candidate_erasure"
REPLAY = "SELECT cv.privacy_fence_replay_v1(%s,%s,%s,%s)"
FUNCTIONS = (
    "privacy_fence_erasure_v1",
    "privacy_fence_policy_v1",
    "privacy_fence_replay_v1",
    "privacy_fence_withdrawal_v1",
)
FENCE_KINDS = (
    "erasure",
    "withdrawal",
    "policy_revocation",
    "message_deletion",
    "announcement_deletion",
)
REVISION_CHECKS = (
    "applications",
    "assessments",
    "candidates",
    "companies",
    "documents",
    "erasure",
    "fairness",
    "integrity",
    "positions",
    "reports",
    "screening",
    "support",
)
GONE = {"scopes": 0, "applications": 0, "profiles": 0, "contacts": 0}


@dataclasses.dataclass(frozen=True)
class Fence:
    kind: str
    tenant: UUID
    subject: UUID
    at: datetime

    @property
    def arguments(self) -> tuple[str, UUID, UUID, datetime]:
        return (self.kind, self.tenant, self.subject, self.at)


def fence(r: Recruitment, kind: str | None = None) -> list[Fence]:
    with r.workspace.connect() as db:
        rows = db.execute(
            "SELECT kind,tenant_id,subject_id,at FROM cv.privacy_fence "
            "WHERE %(k)s::text IS NULL OR kind=%(k)s ORDER BY recorded_at,subject_id",
            {"k": kind},
        ).fetchall()
    return [Fence(*row) for row in rows]


def replay(r: Recruitment, record: Fence) -> list[str]:
    with r.workspace.connect() as db:
        row = db.execute(REPLAY, record.arguments).fetchone()
    assert row is not None
    return list(row[0])


def correct(r: Recruitment, candidate: str) -> None:
    """A contact correction: the old scope loses its consent, a new one becomes current."""
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{candidate}",
            headers=r.recruiter.headers(),
            json={
                **r.business.body,
                "expected_revision": 1,
                "correction_reason": "Sửa tên mẫu (hư cấu)",
                "display_name": "Tên đã sửa (hư cấu)",
            },
        )
    )


def withdraw_from(r: Recruitment, candidate: str, revision: int) -> None:
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{candidate}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": revision, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )


def unrevoked(r: Recruitment, candidate: str) -> int:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT count(*) FROM cv.privacy_scope WHERE candidate_id=%s AND revoked_at IS NULL",
            (candidate,),
        ).fetchone()
    assert row is not None
    return int(row[0])


def tool(name: str, arguments: list[str], r: Recruitment) -> None:
    found = shutil.which(name)
    assert found is not None, f"{name} of PostgreSQL 18 must be on PATH"
    config = r.workspace.configuration
    environment = {**os.environ, "PGPASSWORD": r.workspace.credentials["cv_cluster_admin"]}
    subprocess.run(  # noqa: S603 - PostgreSQL's own program, no shell
        [
            found,
            f"--host={config.host}",
            f"--port={config.port}",
            "--username=cv_cluster_admin",
            "--no-password",
            *arguments,
        ],
        env=environment,
        check=True,
        capture_output=True,
        timeout=300,
    )


def dump_of(r: Recruitment, folder: Path) -> Path:
    archive = folder / f"copy-{uuid4().hex}.dump"
    tool(
        "pg_dump",
        ["--format=custom", f"--file={archive}", r.workspace.configuration.database],
        r,
    )
    return archive


@contextmanager
def restored(
    r: Recruitment, monkeypatch: pytest.MonkeyPatch, archive: Path
) -> Iterator[Recruitment]:
    """The archive restored into a second database, with its own API on it."""
    config, credentials = r.workspace.configuration, r.workspace.credentials
    name = config.database + "_copy"
    admin = psycopg.connect(
        host=config.host,
        port=config.port,
        dbname="postgres",
        user="cv_cluster_admin",
        password=credentials["cv_cluster_admin"],
        autocommit=True,
    )
    admin.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(sql.Identifier(name)))
    try:
        tool("pg_restore", ["--exit-on-error", f"--dbname={name}", str(archive)], r)
        secret = r.workspace.settings.dependencies.database_secret_env
        assert secret is not None
        with monkeypatch.context() as patch:
            patch.setenv(secret, json.dumps({**json.loads(os.environ[secret]), "database": name}))
            app = create_app(r.workspace.settings)
        with TestClient(app, base_url=r.workspace.settings.network.api_origin) as client:
            workspace = dataclasses.replace(
                r.workspace,
                configuration=config.model_copy(update={"database": name}),
                client=client,
            )
            yield dataclasses.replace(r, workspace=workspace)
    finally:
        admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))
        admin.close()


def test_an_erasure_fences_every_scope_of_the_candidate_with_its_time(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    person = create_candidate(
        r.workspace,
        r.business,
        display_name="Phạm Thị Rào (hư cấu)",
        email=f"rao-{uuid4().hex[:8]}@example.invalid",
    )
    candidate = str(person["id"])
    correct(r, candidate)
    scopes = set(scopes_of(r, candidate))
    assert len(scopes) == 2
    # The correction ended the old scope's consent, but the person did not withdraw.
    assert [row for row in fence(r) if row.subject in scopes] == []

    receipt = checked(erase(r, candidate))
    assert len(receipt["requests"]) == 2
    with r.workspace.connect() as db:
        times = {
            row[0]
            for row in db.execute(
                "SELECT requested_at FROM cv.erasure_request WHERE id=ANY(%s)",
                ([UUID(state["id"]) for state in receipt["requests"]],),
            ).fetchall()
        }
    rows = [row for row in fence(r) if row.subject in scopes]
    assert {row.subject for row in rows} == scopes
    assert {row.kind for row in rows} == {"erasure"}
    assert {row.tenant for row in rows} == {UUID(r.admin.tenant)}
    assert {row.at for row in rows} == times


def test_only_the_cluster_superuser_may_replay(recruitment: Recruitment) -> None:
    r = recruitment
    record = Fence("erasure", UUID(r.admin.tenant), uuid4(), datetime.now().astimezone())
    for role in ("cv_runtime", "cv_public"):
        with r.workspace.connect(role) as db, pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute(REPLAY, record.arguments)
    # The migration owner may run the guard's functions, but is no superuser.
    with r.workspace.connect("cv_migrator") as db:
        with pytest.raises(psycopg.errors.InsufficientPrivilege) as denied:
            db.execute(REPLAY, record.arguments)
        assert denied.value.diag.message_primary == "ERASURE_REPLAY_DENIED"
    # Arguments are checked before anything is written.
    for wrong in [
        ("delete", record.tenant, record.subject, record.at),
        ("erasure", None, record.subject, record.at),
        ("erasure", record.tenant, record.subject, None),
        ("erasure", record.tenant, record.subject, "infinity"),
    ]:
        with r.workspace.connect() as db, pytest.raises(psycopg.errors.InvalidParameterValue):
            db.execute(REPLAY, wrong)
    assert fence(r) == []

    with r.workspace.connect() as db:
        functions = db.execute(
            "SELECT p.proname,p.prosecdef,pg_get_userbyid(p.proowner),"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),p.proconfig FROM pg_proc p "
            "WHERE p.pronamespace='cv'::regnamespace AND p.proname LIKE 'privacy\\_fence\\_%%' "
            "ORDER BY 1"
        ).fetchall()
        table = db.execute(
            "SELECT relrowsecurity,relforcerowsecurity,"
            "has_table_privilege('cv_runtime','cv.privacy_fence','SELECT,INSERT,UPDATE,DELETE'),"
            "has_table_privilege('cv_public','cv.privacy_fence','SELECT,INSERT,UPDATE,DELETE'),"
            "has_table_privilege('cv_probe','cv.privacy_fence','SELECT,INSERT,UPDATE,DELETE'),"
            "has_table_privilege('cv_guard','cv.privacy_fence','UPDATE'),"
            "has_table_privilege('cv_guard','cv.privacy_fence','DELETE') "
            "FROM pg_class WHERE oid='cv.privacy_fence'::regclass"
        ).fetchone()
    assert tuple(row[0] for row in functions) == FUNCTIONS
    for name, definer, owner, runtime_ok, public_ok, probe_ok, settings in functions:
        assert definer and owner == "cv_guard" and settings, name
        assert not (runtime_ok or public_ok or probe_ok), name
    # Forced row-level security; nobody but the guard (and the superuser) reads or writes it,
    # and the guard only adds rows.
    assert table == (True, True, False, False, False, False, False)


def test_a_record_whose_subject_is_absent_is_still_kept(recruitment: Recruitment) -> None:
    r = recruitment
    tenant = UUID(r.admin.tenant)
    with r.workspace.connect() as db:
        instant = db.execute("SELECT clock_timestamp()-interval '1 day'").fetchone()
    assert instant is not None
    records = [Fence(kind, tenant, uuid4(), instant[0]) for kind in FENCE_KINDS]
    for record in records:
        assert replay(r, record) == []
        # Again: still nothing to do, and still one row.
        assert replay(r, record) == []
    assert fence(r) == records


def test_a_copy_made_before_an_erasure_loses_the_person_again(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    r = recruitment
    application = apply(r, "Đoàn Văn Sao (hư cấu)")
    intent = store_upload(r, application, "f1" * 32)
    candidate = candidate_of(application)
    scopes = scopes_of(r, candidate)
    archive = dump_of(r, tmp_path)
    checked(erase(r, candidate))
    [record] = fence(r, "erasure")
    assert record.subject == scopes[0]

    with restored(r, monkeypatch, archive) as copy:
        # The copy still holds the person.
        assert footprint(copy, candidate)["scopes"] == 1
        assert fence(copy) == []
        with copy.workspace.connect() as db:
            key = db.execute("SELECT object_key FROM cv.file_intent WHERE id=%s", (intent,))
            row = key.fetchone()
        assert row is not None
        assert replay(copy, record) == [row[0].hex]
        assert footprint(copy, candidate) == GONE
        assert rows_left(copy, scopes) == {}
        with copy.workspace.connect() as db:
            requests = db.execute(
                "SELECT requested_at,replayed_at,status,scope_id FROM cv.erasure_request "
                "WHERE replayed_at IS NOT NULL"
            ).fetchall()
            files = db.execute("SELECT count(*) FROM cv.erasure_file").fetchone()
        [(requested, replayed, status, scope)] = requests
        # The time the person was erased, not the time of the replay.
        assert requested == record.at and replayed > record.at
        assert (status, scope, files) == ("files_pending", None, (1,))
        assert fence(copy) == [record]
        # A second replay finds nothing left and changes nothing.
        assert replay(copy, record) == []
        with copy.workspace.connect() as db:
            again = db.execute("SELECT count(*) FROM cv.erasure_request").fetchone()
        assert again == (1,)
        # The API's maintenance finishes the request as it finishes an ordinary erasure.
        listed = due(copy)
        with copy.workspace.connect() as db:
            finished = db.execute("SELECT status FROM cv.erasure_request").fetchone()
        assert finished is not None
        assert_finished(
            copy,
            {"requests": [{"status": finished[0]}], "complete": finished[0] == "verified"},
            has_files=True,
        )
        assert listed["files_pending"] == int(finished[0] == "files_pending")


def test_a_withdrawal_is_fenced_and_replayed_with_its_time(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    r = recruitment
    application = apply(r, "Vũ Thị Rút (hư cấu)")
    candidate = candidate_of(application)
    [scope] = scopes_of(r, candidate)
    archive = dump_of(r, tmp_path)
    withdraw(r, application)
    [record] = fence(r, "withdrawal")
    with r.workspace.connect() as db:
        revoked = db.execute(
            "SELECT revoked_at FROM cv.privacy_scope WHERE id=%s", (scope,)
        ).fetchone()
    assert (record.tenant, record.subject) == (UUID(r.admin.tenant), scope)
    assert revoked == (record.at,)

    with restored(r, monkeypatch, archive) as copy:
        assert candidate not in {item["candidate_id"] for item in due(copy)["items"]}
        assert replay(copy, record) == []
        with copy.workspace.connect() as db:
            restored_revoked = db.execute(
                "SELECT revoked_at FROM cv.privacy_scope WHERE id=%s", (scope,)
            ).fetchone()
        assert restored_revoked == (record.at,)
        [item] = [item for item in due(copy)["items"] if item["candidate_id"] == candidate]
        assert item["consent_status"] == "withdrawn"
        assert datetime.fromisoformat(item["consent_ended_at"]) == record.at
        # The replay's own update is fenced once, with the same time.
        assert fence(copy) == [record]


def test_a_withdrawal_after_a_contact_edit_fences_every_scope_of_the_person(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """Backup, edit the contact (the first scope ends, a second becomes current), withdraw:
    the copy's current scope is the first one, and it must lose its consent too."""
    r = recruitment
    application = apply(r, "Trịnh Văn Đổi (hư cấu)")
    candidate = candidate_of(application)
    [first] = scopes_of(r, candidate)
    archive = dump_of(r, tmp_path)
    correct(r, candidate)
    withdraw_from(r, candidate, 2)
    scopes = set(scopes_of(r, candidate))
    assert first in scopes and len(scopes) == 2
    records = fence(r, "withdrawal")
    with r.workspace.connect() as db:
        current = db.execute(
            "SELECT s.revoked_at FROM cv.candidate_profile_v2 p JOIN cv.privacy_scope s "
            "ON (s.tenant_id,s.id)=(p.tenant_id,p.current_scope_id) WHERE p.candidate_id=%s",
            (candidate,),
        ).fetchone()
    assert current is not None
    # One record per scope of the person, all at the time consent was withdrawn.
    assert {record.subject for record in records} == scopes
    assert {record.at for record in records} == {current[0]}

    with restored(r, monkeypatch, archive) as copy:
        assert unrevoked(copy, candidate) == 1
        for record in records:
            assert replay(copy, record) == []
        assert unrevoked(copy, candidate) == 0
        [item] = [item for item in due(copy)["items"] if item["candidate_id"] == candidate]
        assert item["consent_status"] == "withdrawn"
        assert datetime.fromisoformat(item["consent_ended_at"]) == current[0]


def test_a_policy_revocation_is_fenced_and_replayed_with_an_admin(
    recruitment: Recruitment, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    r = recruitment
    policy = UUID(r.business.body["retention_policy_id"])
    archive = dump_of(r, tmp_path)
    revoke_policy(r.workspace, r.business, "retention")
    [record] = fence(r, "policy_revocation")
    assert (record.tenant, record.subject) == (UUID(r.admin.tenant), policy)

    with restored(r, monkeypatch, archive) as copy:
        with copy.workspace.connect() as db:
            assert db.execute(
                "SELECT count(*) FROM cv.policy_revocation WHERE policy_id=%s", (policy,)
            ).fetchone() == (0,)
        assert replay(copy, record) == []
        with copy.workspace.connect() as db:
            row = db.execute(
                "SELECT r.revoked_at,r.reason,m.role FROM cv.policy_revocation r "
                "JOIN cv.membership m ON (m.tenant_id,m.user_id)=(r.tenant_id,r.actor_id) "
                "WHERE r.policy_id=%s",
                (policy,),
            ).fetchone()
        assert row == (record.at, "restore-replay", "admin")
        assert fence(copy) == [record]
        assert replay(copy, record) == []


def test_a_notification_is_sent_at_commit_and_not_after_a_rollback(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = apply(r, "Lê Văn Báo (hư cấu)")
    candidate = candidate_of(application)
    [scope] = scopes_of(r, candidate)
    with r.workspace.connect() as listener:
        listener.autocommit = True
        listener.execute("LISTEN cv_privacy_fence")
        with r.workspace.connect() as db:
            db.execute(
                "INSERT INTO cv.erasure_request(tenant_id,id,scope_id,actor_id,status) "
                "VALUES(%s,gen_random_uuid(),%s,%s,'requested')",
                (r.admin.tenant, scope, r.admin.user),
            )
            # Not before commit...
            assert list(listener.notifies(timeout=1.0)) == []
            db.rollback()
        # ...and never for a transaction rolled back.
        assert list(listener.notifies(timeout=1.0)) == []
        assert fence(r) == []
        checked(erase(r, candidate))
        [notice] = list(listener.notifies(timeout=5.0, stop_after=1))
        assert (notice.channel, notice.payload) == ("cv_privacy_fence", "")


def test_the_last_erasure_counts_the_fence(recruitment: Recruitment) -> None:
    """The copy made before an upgrade goes once someone was erased after it was made, also
    when an older backup restored since took the erasure request away."""
    r = recruitment
    with r.workspace.connect() as db:
        assert upgrade.last_erasure(db) is None
        now = db.execute("SELECT clock_timestamp()").fetchone()
    assert now is not None
    later = now[0] + timedelta(hours=1)
    replay(r, Fence("erasure", UUID(r.admin.tenant), uuid4(), later))
    replay(r, Fence("withdrawal", UUID(r.admin.tenant), uuid4(), later + timedelta(hours=1)))
    with r.workspace.connect() as db:
        assert upgrade.last_erasure(db) == later


def test_an_administrators_delete_counts_as_an_erasure(recruitment: Recruitment) -> None:
    """A payload before 0061 cannot read a fence that holds a deleted message or announcement,
    so the copy made before the upgrade goes at the first such delete, as after an erasure."""
    r = recruitment
    tenant = UUID(r.admin.tenant)
    with r.workspace.connect() as db:
        assert upgrade.last_erasure(db) is None
        now = db.execute("SELECT clock_timestamp()").fetchone()
    assert now is not None
    later = now[0] + timedelta(hours=1)
    replay(r, Fence("message_deletion", tenant, uuid4(), later))
    with r.workspace.connect() as db:
        assert upgrade.last_erasure(db) == later
    replay(r, Fence("announcement_deletion", tenant, uuid4(), later + timedelta(hours=1)))
    replay(r, Fence("withdrawal", tenant, uuid4(), later + timedelta(hours=2)))
    with r.workspace.connect() as db:
        assert upgrade.last_erasure(db) == later + timedelta(hours=1)


def test_a_replayed_erasure_counts_as_erased_when_it_was_replayed(
    recruitment: Recruitment,
) -> None:
    """A replay keeps the original requested_at; the copy made before an upgrade earlier in
    the same start still held the person, so the replay's own time must count."""
    r = recruitment
    candidate = candidate_of(apply(r, "Đào Thị Cũ (hư cấu)"))
    [scope] = scopes_of(r, candidate)
    with r.workspace.connect() as db:
        now = db.execute("SELECT clock_timestamp()").fetchone()
    assert now is not None
    long_ago = now[0] - timedelta(days=30)
    replay(r, Fence("erasure", UUID(r.admin.tenant), scope, long_ago))
    with r.workspace.connect() as db:
        replayed = db.execute("SELECT replayed_at FROM cv.erasure_request").fetchone()
        assert replayed is not None and replayed[0] > now[0]
        assert upgrade.last_erasure(db) == replayed[0]


def test_a_start_finds_the_files_an_earlier_replay_left_on_disk(
    recruitment: Recruitment, tmp_path: Path
) -> None:
    """A replay committed, then the start stopped before the files were deleted. The next
    start has nothing to replay but still returns those files' keys, and never a key of a
    document that is still live."""
    r = recruitment
    erased = apply(r, "Kiều Văn Sót (hư cấu)")
    intent = store_upload(r, erased, "a1" * 32)
    live = store_upload(r, apply(r, "Tô Thị Còn (hư cấu)"), "b2" * 32)
    [scope] = scopes_of(r, candidate_of(erased))
    with r.workspace.connect() as db:
        keys = db.execute(
            "SELECT id,object_key FROM cv.file_intent WHERE id=ANY(%s)", ([intent, live],)
        ).fetchall()
    key_of = {row[0]: row[1] for row in keys}
    record = Fence("erasure", UUID(r.admin.tenant), scope, datetime.now().astimezone())
    assert replay(r, record) == [key_of[intent].hex]
    with r.workspace.connect() as db:
        # An outbox row naming a live document's key (it cannot happen through the
        # functions) must still never lead to deleting that document.
        db.execute(
            "INSERT INTO cv.erasure_file(tenant_id,request_id,object_key) "
            "SELECT tenant_id,id,%s FROM cv.erasure_request",
            (key_of[live],),
        )
    layout = Layout.of(write_app(tmp_path / "payload"), tmp_path / "data")
    layout.data.mkdir(parents=True)
    layout.logs.mkdir()
    config = r.workspace.configuration

    def start() -> journal.Outcome:
        return journal.reconcile(
            layout,
            config.port,
            r.workspace.credentials["cv_cluster_admin"],
            full=True,
            database=config.database,
        )

    outcome = start()
    assert outcome.replayed == dict.fromkeys(FENCE_KINDS, 0)
    assert outcome.removed == [key_of[intent]]
    # Still pending, so asked again at the next start...
    assert start().removed == [key_of[intent]]
    # ...until storage maintenance records the file as deleted.
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.erasure_file SET deleted_at=now() WHERE object_key=%s", (key_of[intent],)
        )
    assert start().removed == []


def test_the_migration_fences_what_the_database_already_knows(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with (
        network_workspace(pytestconfig, monkeypatch, tmp_path, revision=PREDECESSOR) as w,
        # Undone before the workspace's own patches are, so no module keeps the predecessor.
        monkeypatch.context() as patch,
    ):
        # Every API module that checks the schema revision serves the predecessor here.
        for module in REVISION_CHECKS:
            patch.setattr(
                importlib.import_module(f"cv_api.{module}"), "SCHEMA_REVISION", PREDECESSOR
            )
        r = setup_recruitment(w)
        withdrawn = apply(r, "Hồ Thị Cũ (hư cấu)")
        withdraw(r, withdrawn)
        [withdrawn_scope] = scopes_of(r, candidate_of(withdrawn))
        corrected = str(
            create_candidate(
                w,
                r.business,
                display_name="Mai Văn Sửa (hư cấu)",
                email=f"sua-{uuid4().hex[:8]}@example.invalid",
            )["id"]
        )
        with w.connect() as db:
            db.execute("SET LOCAL ROLE cv_guard")
            old = db.execute(
                "SELECT current_scope_id FROM cv.candidate_profile_v2 WHERE candidate_id=%s",
                (corrected,),
            ).fetchone()
        assert old is not None
        correct(r, corrected)
        # Edited, then withdrawn: every scope of the person is fenced.
        twice = str(
            create_candidate(
                w,
                r.business,
                display_name="Lý Thị Hai (hư cấu)",
                email=f"hai-{uuid4().hex[:8]}@example.invalid",
            )["id"]
        )
        correct(r, twice)
        withdraw_from(r, twice, 2)
        twice_scopes = scopes_of(r, twice)
        assert len(twice_scopes) == 2
        with w.connect() as db:
            db.execute("SET LOCAL ROLE cv_guard")
            twice_at = db.execute(
                "SELECT s.revoked_at FROM cv.candidate_profile_v2 p JOIN cv.privacy_scope s "
                "ON (s.tenant_id,s.id)=(p.tenant_id,p.current_scope_id) WHERE p.candidate_id=%s",
                (twice,),
            ).fetchone()
        assert twice_at is not None
        revoke_policy(w, r.business, "resource")
        with w.connect() as db:
            db.execute("SET LOCAL ROLE cv_guard")
            times = db.execute(
                "SELECT (SELECT revoked_at FROM cv.privacy_scope WHERE id=%s),"
                "(SELECT revoked_at FROM cv.policy_revocation WHERE policy_id=%s)",
                (withdrawn_scope, r.business.body["resource_policy_id"]),
            ).fetchone()
        assert times is not None and None not in times

        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        tenant = UUID(r.admin.tenant)
        policy = UUID(r.business.body["resource_policy_id"])
        assert set(fence(r)) == {
            Fence("withdrawal", tenant, withdrawn_scope, times[0]),
            *(Fence("withdrawal", tenant, scope, twice_at[0]) for scope in twice_scopes),
            Fence("policy_revocation", tenant, policy, times[1]),
        }
        # The corrected candidate's old scope lost its consent without a withdrawal.
        assert old[0] not in {row.subject for row in fence(r)}


def test_empty_database_downgrade_and_upgrade(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as w:
        with w.connect() as db:
            head = acl_snapshot(db)
        migrate(w, "downgrade", PREDECESSOR)
        assert migration_revision(w) == PREDECESSOR
        with w.connect() as db:
            assert db.execute(
                "SELECT to_regclass('cv.privacy_fence'),"
                "has_schema_privilege('cv_guard','cv','CREATE'),"
                "(SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname LIKE 'privacy\\_fence\\_%%'),"
                "(SELECT count(*) FROM pg_attribute WHERE attrelid='cv.erasure_request'::regclass "
                "AND attname='replayed_at' AND NOT attisdropped),"
                "(SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'privacy\\_fence\\_%%')"
            ).fetchone() == (None, False, 0, 0, 0)
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        with w.connect() as db:
            assert acl_snapshot(db) == head
