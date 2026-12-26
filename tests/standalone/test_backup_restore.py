"""Backup and in-place restore of the installed runtime on a real PostgreSQL.

A backup is made while the application runs; people are erased and withdraw their consent
after it; the restore brings the data back as it was and applies every one of those again
before the data opens, so nobody erased comes back, in the database or in the document store.
Interrupted backups and restores leave either the old data or the new, never a mix.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from collections.abc import Iterator
from pathlib import Path
from uuid import UUID, uuid4

import psycopg
import pytest
from backup_workspace import (
    Admin,
    add_document,
    fingerprint,
    layout_of,
    objects_folder,
    passwords,
    port_of,
    stop,
    stored_keys,
    superuser,
)
from cv_api.standalone import backup, cluster, journal, restore, runtime, startup, upgrade
from cv_api.standalone import secrets as sealed
from cv_api.standalone.ansi import ansi_safe
from standalone_fixture import Installation, call, installed
from test_supervised_run import Supervised
from test_upgrade_backup import allowed

A_NAME, A_EMAIL = "Trần Thị Xóa (hư cấu)", "xoa-sau-sao-luu@example.invalid"
B_NAME, B_EMAIL = "Ngô Văn Giữ (hư cấu)", "giu-lai@example.invalid"
C_NAME, C_EMAIL = "Lý Thị Rút (hư cấu)", "rut-dong-y@example.invalid"
STAGES = ["verify", "journal", "copy", "database", "swap", "migrate", "replay", "check"]


@pytest.fixture
def installation() -> Iterator[Installation]:
    with installed() as result:
        yield result


def backup_root(installation: Installation) -> Path:
    folder = installation.data.parent.parent / "Sao lưu"
    folder.mkdir(exist_ok=True)
    return folder


def make_backup(installation: Installation, *options: str) -> Path:
    result = installation.run("backup", "--to", str(backup_root(installation)), *options)
    assert result.code == 0, (result.error, installation.logs())
    return Path(result.value["backup"]["folder"])


def pg_restore(installation: Installation, *arguments: str) -> str:
    return subprocess.run(  # noqa: S603 - PostgreSQL's own program
        [str(installation.postgres_bin / "pg_restore.exe"), *arguments],
        capture_output=True,
        check=True,
        timeout=300,
    ).stdout.decode("utf-8", "replace")


def listing(installation: Installation, dump: Path) -> str:
    return pg_restore(installation, "--list", ansi_safe(dump))


def dump_script(installation: Installation, dump: Path) -> str:
    """The archive as the SQL script pg_restore would run: the data in clear text."""
    return pg_restore(installation, "--file=-", ansi_safe(dump))


def counts(installation: Installation, candidate: UUID) -> tuple[int, int]:
    with superuser(installation) as db:
        row = db.execute(
            "SELECT (SELECT count(*) FROM cv.privacy_scope WHERE candidate_id=%s),"
            "(SELECT count(*) FROM cv.candidate_profile_v2 WHERE candidate_id=%s)",
            (candidate, candidate),
        ).fetchone()
    assert row is not None
    return int(row[0]), int(row[1])


def databases(installation: Installation) -> set[str]:
    with superuser(installation, "postgres") as db:
        return {str(row[0]) for row in db.execute("SELECT datname FROM pg_database").fetchall()}


def test_backup_then_erasure_then_restore_keeps_the_erased_person_erased(
    installation: Installation,
) -> None:
    layout = layout_of(installation)
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        erased = admin.candidate(A_NAME, A_EMAIL)
        kept = admin.candidate(B_NAME, B_EMAIL)
        withdrawn = admin.candidate(C_NAME, C_EMAIL)
        erased_file = add_document(installation, erased, b"%PDF-1.4 A synthetic")
        kept_content = b"%PDF-1.4 B synthetic " + bytes(range(256)) * 64
        kept_file = add_document(installation, kept, kept_content)
        # Cleaned by maintenance and quarantined: neither has a file, neither is required.
        add_document(installation, kept, b"cleaned", cleaned=True, on_disk=False)
        add_document(installation, withdrawn, b"quarantined", invalidated=True, on_disk=False)
        # The store is bound to this installation, as the API binds it at its first document.
        store = backup.open_store(runtime.settings_of(layout))
        with superuser(installation) as db:
            db.execute(
                "INSERT INTO cv.storage_root_binding(instance_id,tenant_id,realm,root_identity) "
                "SELECT instance_id,tenant_id,'local',%s FROM cv.auth_installation",
                (store.root_binding(),),
            )
        # A staff account made through the API leaves a retry receipt keyed by command_secret.
        # Its display name (0062) and mandatory password-change state (0064) travel in the backup.
        recruiter = admin.post(
            "/staff/v1/users",
            {
                "login_name": "tuyendung",
                "role": "recruiter",
                "password": "synthetic-password-1",
                "display_name": "Nhân viên tổng hợp",
            },
        )
        reset_pw = "synthetic-reset-pw-1"
        admin.post(
            f"/staff/v1/users/{recruiter['user_id']}/password",
            {"password": reset_pw, "expected_revision": recruiter["revision"]},
        )
        # Another account changes its own password while holding two live sessions so a session
        # with end_reason='password_change' also round-trips through backup and restore.
        admin.post(
            "/staff/v1/users",
            {
                "login_name": "doimatkhau",
                "role": "recruiter",
                "password": "synthetic-password-change-1",
            },
        )
        change_login = {
            "instance_id": str(admin.instance),
            "login_name": "doimatkhau",
            "password": "synthetic-password-change-1",
        }
        s_status_1, s_body_1 = call(prepared["api_origin"], "/auth/v1/login", change_login)
        s_status_2, s_body_2 = call(prepared["api_origin"], "/auth/v1/login", change_login)
        assert s_status_1 == 200 and s_status_2 == 200
        chg_status, chg_body = call(
            prepared["api_origin"],
            "/auth/v1/password",
            {
                "current_password": "synthetic-password-change-1",
                "new_password": "synthetic-password-change-2",
            },
            Authorization="Bearer " + s_body_1["token"],
            Idempotency_Key=str(uuid4()),
        )
        assert chg_status == 200 and chg_body["password_change_required"] is False
        pw_change_ended_session = UUID(s_body_2["identity"]["session_id"])
        with superuser(installation) as db:
            command_secret = db.execute(
                "SELECT command_secret FROM cv.auth_installation"
            ).fetchone()
            digests = [row[0] for row in db.execute("SELECT payload_digest FROM cv.auth_command")]
        assert command_secret is not None and digests
        before = fingerprint(installation)
        old_token = admin.token

        # A backup while the application is open.
        result = installation.run("backup", "--to", str(backup_root(installation)))
        assert result.code == 0, (result.error, installation.logs())
        made = result.value["backup"]
        folder = Path(made["folder"])
        assert folder.parent == backup_root(installation)
        assert folder.name.startswith("cv-backup-") and folder.is_dir()
        assert (made["documents"], made["encrypted"], made["protected"]) == (2, False, True)
        assert "không được mã hóa" in made["notice"]
        stages = [event["stage"] for event in result.events]
        assert stages[:3] == ["journal", "database", "documents"]
        assert not list(backup_root(installation).glob("*.partial"))
        manifest = json.loads((folder / backup.MANIFEST).read_text(encoding="utf-8"))
        assert manifest["format"] == backup.FORMAT
        assert {entry["key"] for entry in manifest["documents"]["files"]} == {
            erased_file.hex,
            kept_file.hex,
        }
        assert manifest["documents"]["quarantined"] == 1
        assert manifest["installation"]["storage_binding"] == store.root_binding()
        readme = (folder / backup.README).read_text("utf-8")
        assert "không được mã hóa" in readme.lower()
        assert "argon2" in made["notice"] and "argon2" in readme
        # No retry receipt of a staff command: their digests are quick to guess passwords
        # against. The key travels, but the restored data gets a new one (below).
        script = dump_script(installation, folder / backup.DUMP)
        assert "TABLE DATA cv auth_command" not in listing(installation, folder / backup.DUMP)
        assert all(digest not in script for digest in digests)
        # Only this Windows account may open the backup folder and what is in it.
        assert len(allowed(folder)) == len(allowed(folder / backup.DUMP)) == 1
        # Neither the journal copy nor the manifest names anyone.
        for path in (folder / backup.MANIFEST, folder / backup.JOURNAL_COPY):
            text = path.read_bytes()
            for value in (A_NAME, B_NAME, C_NAME, A_EMAIL, B_EMAIL, C_EMAIL):
                assert value.encode("utf-8") not in text

        # After the backup: one person erased, one withdraws, one document uploaded.
        admin.erase(erased)
        admin.withdraw(withdrawn)
        late = add_document(installation, kept, b"%PDF-1.4 uploaded after the backup")
        with superuser(installation) as db:
            row = db.execute(
                "SELECT s.revoked_at FROM cv.privacy_scope s JOIN cv.candidate_profile_v2 p "
                "ON (p.tenant_id,p.current_scope_id)=(s.tenant_id,s.id) WHERE p.candidate_id=%s",
                (withdrawn,),
            ).fetchone()
        assert row is not None and row[0] is not None
        withdrawn_at = row[0]
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    live_journal = {record.key for record in journal.read(layout).records}
    assert {kind for kind, _, _ in live_journal} == {"erasure", "withdrawal"}

    # Restore while the application is closed.
    restored = installation.run("restore", "--from", str(folder))
    assert restored.code == 0, (restored.error, installation.logs())
    stages = [event["stage"] for event in restored.events]
    assert [stage for stage in STAGES if stage in stages] == STAGES
    value = restored.value["restored"]
    assert value["replayed"]["erasure"] >= 1 and value["replayed"]["withdrawal"] >= 1
    assert value["documents"] == 2 - 1  # the erased person's résumé is no longer needed
    assert not layout.restore_state.exists() and not layout.restore_work.exists()
    assert cluster.running_port(layout) is None

    # The next start finds nothing to do.
    prepared = installation.done("prepare")
    assert "restore" not in prepared and prepared["warnings"] == []
    assert databases(installation) >= {"cv_manager"}
    assert not databases(installation) & {restore.PREVIOUS, restore.RESTORING, restore.FAILED}
    assert counts(installation, erased) == (0, 0)
    assert counts(installation, kept) == (1, 1)
    with superuser(installation) as db:
        replayed = db.execute(
            "SELECT count(*) FROM cv.erasure_request WHERE replayed_at IS NOT NULL"
        ).fetchone()
        intents = db.execute(
            "SELECT object_key FROM cv.file_intent WHERE object_key=ANY(%s)",
            ([erased_file, late],),
        ).fetchall()
        revoked = db.execute(
            "SELECT s.revoked_at FROM cv.privacy_scope s JOIN cv.candidate_profile_v2 p "
            "ON (p.tenant_id,p.current_scope_id)=(s.tenant_id,s.id) WHERE p.candidate_id=%s",
            (withdrawn,),
        ).fetchone()
        sessions = db.execute(
            "SELECT count(*) FROM cv.staff_session WHERE revoked_at IS NULL"
        ).fetchone()
        ended = db.execute(
            "SELECT count(*) FILTER (WHERE end_reason='restore') FROM cv.staff_session"
        ).fetchone()
        named = db.execute(
            "SELECT display_name, password_change_required "
            "FROM cv.staff_user WHERE login_name='tuyendung'"
        ).fetchone()
        pw_changed_session = db.execute(
            "SELECT end_reason FROM cv.staff_session WHERE id=%s",
            (pw_change_ended_session,),
        ).fetchone()
    assert replayed == (1,)
    # The restore ended the sessions it found open and says why; the name, mandatory password
    # change flag, and prior 'password_change' end_reason all survived intact.
    assert ended is not None and ended[0] >= 1
    assert named == ("Nhân viên tổng hợp", True)
    assert pw_changed_session == ("password_change",)
    assert intents == []
    assert revoked == (withdrawn_at,)
    assert sessions == (0,)
    # The erased person's file and the upload made after the backup are gone from the store;
    # the kept document is there, byte for byte.
    keys = stored_keys(installation)
    assert erased_file.hex not in keys and late.hex not in keys
    kept_path = objects_folder(installation) / kept_file.hex
    assert hashlib.sha256(kept_path.read_bytes()).digest() == hashlib.sha256(kept_content).digest()
    # Owners, grants, row security and definer rights are those of the database backed up.
    assert fingerprint(installation) == before
    # The journal holds every record, the backup's and the live ones.
    assert live_journal <= {record.key for record in journal.read(layout).records}

    # Every sign-in of the restored data ended; the administrator signs in again.
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        status, _ = call(
            prepared["api_origin"], "/staff/v1/candidates", Authorization="Bearer " + old_token
        )
        assert status == 401
        admin.token = admin.login(prepared["api_origin"])
        # The reset account still requires a password change after restore and is blocked on /staff.
        r_login_status, r_login_body = call(
            prepared["api_origin"],
            "/auth/v1/login",
            {
                "instance_id": str(admin.instance),
                "login_name": "tuyendung",
                "password": reset_pw,
            },
        )
        assert r_login_status == 200 and r_login_body["password_change_required"] is True
        r_blocked_status, r_blocked_body = call(
            prepared["api_origin"],
            "/staff/v1/access",
            Authorization="Bearer " + r_login_body["token"],
        )
        assert r_blocked_status == 403 and r_blocked_body["code"] == "PASSWORD_CHANGE_REQUIRED"
        # Staff commands work with the restored data's new key.
        admin.post(
            "/staff/v1/users",
            {"login_name": "tuyendung2", "role": "recruiter", "password": "synthetic-password-2"},
        )
        with superuser(installation) as db:
            rotated = db.execute("SELECT command_secret FROM cv.auth_installation").fetchone()
        assert rotated is not None and rotated != command_secret and len(rotated[0]) >= 43
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)

    # No password in any log, in the output of backup and restore, or in the backup.
    texts = [result.output, restored.output, (folder / backup.MANIFEST).read_text("utf-8")]
    texts += [log.read_text("utf-8", "replace") for log in (installation.data / "logs").glob("*")]
    for password in passwords(installation):
        assert all(password not in text for text in texts)
    assert port_of(installation) > 0


def test_lost_journal_after_an_older_restore_keeps_the_erasure(installation: Installation) -> None:
    """Back up before A exists and after; erase A; restore the older backup and lose the
    journal file: the database keeps the fence, and restoring the newer backup right away
    keeps A erased."""
    layout = layout_of(installation)
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        older = make_backup(installation)
        erased = admin.candidate(A_NAME, A_EMAIL)
        newer = make_backup(installation)
        admin.erase(erased)
        # Asked for from the Settings panel while the application runs: quick checks, then a
        # request the next open carries out. A backup waits for it.
        requested = installation.done("restore", "--request", "--from", str(older))
        manifest = backup.read_manifest(older)
        assert requested == {
            "requested": {"created": manifest.created.isoformat(), "schema": manifest.schema}
        }
        assert layout.restore_request.is_file()
        refused = installation.run("backup", "--to", str(backup_root(installation)))
        assert (refused.code, refused.error) == (3, "RESTORE_PENDING")
        # What the Settings panel lists: both backups were made before the erasure, so
        # restoring either would apply it again.
        listed = installation.done("backup-inspect", "--from", str(backup_root(installation)))
        changes = {item["folder"]: item["changes_after"] for item in listed["backups"]}
        assert changes[str(older)]["erasure"] == changes[str(newer)]["erasure"] == 1
        assert {item["compatible"] for item in listed["backups"]} == {"same"}
        # Clock skew: even if the backup's created timestamp is in the future, inspect counts
        # erasures absent from the backup's journal copy.
        skewed = Path(shutil.copytree(newer, backup_root(installation) / "bản lệch giờ"))
        skewed_manifest = skewed / backup.MANIFEST
        skewed_data = json.loads(skewed_manifest.read_text(encoding="utf-8"))
        skewed_data["created"] = "2099-01-01T00:00:00+00:00"
        skewed_manifest.write_text(json.dumps(skewed_data), encoding="utf-8")
        for extra in ((), ("--verify",)):
            found = installation.done("backup-inspect", "--from", str(skewed), *extra)
            [checked] = found["backups"]
            assert checked["changes_after"]["erasure"] == 1
        shutil.rmtree(skewed)
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    assert installation.done("restore", "--pending")["restored"]["created"]
    assert not layout.restore_request.exists()
    assert installation.done("restore", "--pending") == {"restored": None}

    # The journal file is lost and nothing starts before the next restore: the restore itself
    # writes the current database's fence into the file before it replaces that database.
    layout.erasure_journal.unlink()
    restored = installation.done("restore", "--from", str(newer))["restored"]
    assert restored["replayed"]["erasure"] == 1
    assert [record.kind for record in journal.read(layout).records] == ["erasure"]
    installation.done("prepare")
    assert counts(installation, erased) == (0, 0)


SENTINEL = "INSERT INTO cv.auth_attempt VALUES (%s,now(),1)"


def sentinel(installation: Installation) -> str:
    """A row written after the backup: present while the old data is in place."""
    digest = hashlib.sha256(uuid4().bytes).hexdigest()
    with superuser(installation) as db:
        db.execute(SENTINEL, (digest,))
    return digest


def has(installation: Installation, digest: str) -> bool:
    with superuser(installation) as db:
        row = db.execute("SELECT 1 FROM cv.auth_attempt WHERE login_digest=%s", (digest,))
        return row.fetchone() is not None


def store_files(installation: Installation) -> dict[str, bytes]:
    namespace = objects_folder(installation).parent
    return {
        str(path.relative_to(namespace)): path.read_bytes()
        for path in namespace.rglob("*")
        if path.is_file()
    }


def test_interrupted_backups_and_restores_leave_the_old_data_or_the_new(
    installation: Installation,
) -> None:
    layout = layout_of(installation)
    content = b"%PDF-1.4 kept synthetic"
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        kept = admin.candidate(B_NAME, B_EMAIL)
        kept_file = add_document(installation, kept, content)
        erased = admin.candidate(A_NAME, A_EMAIL)
        erased_file = add_document(installation, erased, b"%PDF-1.4 erased synthetic")
        folder = make_backup(installation)
        admin.erase(erased)
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    # The start removes the erased person's file; from here the store only changes by restore.
    installation.done("prepare")
    root = backup_root(installation)

    # A backup stopped half-way leaves a marked folder; the next backup removes it.
    for point in ("dumped", "written"):
        stopped = installation.run("backup", "--to", str(root), "--fail-at", point)
        assert stopped.code == 9, stopped.error
        [partial] = list(root.glob("*.partial"))
        assert (partial / backup.MARKER).is_file()
        again = make_backup(installation)
        assert not list(root.glob("*.partial"))
        shutil.rmtree(again)
    # What the destination did not keep is caught by the read-back, and nothing stays.
    damaged = installation.run("backup", "--to", str(root), "--damage-after-write")
    assert (damaged.code, damaged.error) == (3, "BACKUP_WRITE_VERIFY_FAILED")
    assert [path.name for path in root.iterdir()] == [folder.name]
    # Another backup of this installation, for later.
    second = make_backup(installation)

    installation.done("prepare")
    after = sentinel(installation)
    files = store_files(installation)

    # Stopped once the copy is loaded: the old data stays and the copy goes.
    stopped = installation.run("restore", "--from", str(folder), "--fail-at", "staged")
    assert stopped.code == 9, stopped.error
    assert json.loads(layout.restore_state.read_text("utf-8"))["phase"] == "staging"
    assert installation.done("prepare")["restore"] == "rolled_back"
    assert has(installation, after)
    assert not databases(installation) & {restore.RESTORING, restore.PREVIOUS}
    assert not layout.restore_work.exists() and not layout.restore_state.exists()
    assert store_files(installation) == files

    # Stopped right after the swap: the old data comes back.
    stopped = installation.run("restore", "--from", str(folder), "--fail-at", "swapped")
    assert stopped.code == 9, stopped.error
    # Nothing else runs on a pending restore: a backup is refused...
    refused = installation.run("backup", "--to", str(root))
    assert (refused.code, refused.error) == (3, "RESTORE_PENDING")
    # ...but lost secrets can be recovered first, since finishing it needs them.
    (installation.data / "secrets" / sealed.OWNER).unlink()
    refused = installation.run("prepare")
    assert (refused.code, refused.error) == (3, "SECRETS_MISSING")
    assert installation.done("recover-secrets") == {"recovered": True}
    assert installation.done("prepare")["restore"] == "rolled_back"
    assert has(installation, after)
    assert not databases(installation) & {restore.RESTORING, restore.PREVIOUS}
    assert store_files(installation) == files

    # The new data fails its checks after the swap: the old data is put back.
    failed = installation.run("restore", "--from", str(folder), "--fail-at", "raise:swapped")
    assert (failed.code, failed.error) == (3, "RESTORE_FAILED")
    assert not layout.restore_state.exists() and not layout.restore_work.exists()
    installation.done("prepare")
    assert has(installation, after)
    assert not databases(installation) & {restore.RESTORING, restore.PREVIOUS, restore.FAILED}
    # The same, stopped between putting the old data back and dropping the failed copy: the
    # next start finishes the rollback and drops it.
    stopped = installation.run(
        "restore", "--from", str(folder), "--fail-at", "raise:swapped,rolled-back"
    )
    assert stopped.code == 9, stopped.error
    assert restore.FAILED in databases(installation)
    assert installation.done("prepare")["restore"] == "rolled_back"
    assert has(installation, after)
    assert not databases(installation) & {restore.RESTORING, restore.PREVIOUS, restore.FAILED}
    assert store_files(installation) == files

    # Stopped once the new data is proven: the next start completes it. The store lost a
    # document the backup has; only that one is gathered, never the erased person's.
    (objects_folder(installation) / kept_file.hex).unlink()
    stopped = installation.run("restore", "--from", str(folder), "--fail-at", "confirmed")
    assert stopped.code == 9, stopped.error
    gathered = {path.name for path in (layout.restore_work / "documents").iterdir()}
    assert gathered == {kept_file.hex}
    # The copy did not survive the power cut (gone from the folder) and the backup drive is not
    # there: nothing is dropped and the restore stays unfinished...
    (layout.restore_work / "documents" / kept_file.hex).unlink()
    away = folder.with_name(folder.name + "-o-khac")
    folder.rename(away)
    refused = installation.run("prepare")
    assert (refused.code, refused.error) == (3, "RESTORE_UNFINISHED")
    assert restore.PREVIOUS in databases(installation)
    assert layout.restore_state.exists()
    # ...a backup that is not this one changes nothing...
    other = installation.run("restore", "--from", str(second))
    assert (other.code, other.error) == (3, "RESTORE_UNFINISHED")
    # ...and the same backup at another path (another drive letter) completes it.
    resumed = installation.done("restore", "--from", str(away))
    assert resumed == {"restored": {"completed": "earlier restore"}}
    assert not layout.restore_state.exists() and not layout.restore_work.exists()
    assert "restore" not in installation.done("prepare")
    assert restore.PREVIOUS not in databases(installation)
    away.rename(folder)
    assert not has(installation, after)
    assert not databases(installation) & {restore.RESTORING, restore.PREVIOUS}
    assert not layout.restore_work.exists() and not layout.restore_state.exists()
    assert counts(installation, erased) == (0, 0)
    assert (objects_folder(installation) / kept_file.hex).read_bytes() == content
    with superuser(installation) as db:
        named = {row[0].hex for row in db.execute("SELECT object_key FROM cv.file_intent")}
    assert erased_file.hex not in stored_keys(installation)
    assert stored_keys(installation) <= named

    # An unexpected error after confirmation reports RESTORE_UNFINISHED (never claims the old
    # data stayed intact), logs the cause, and the next start completes the restore.
    restore_log = layout.logs / "restore.log"
    before_log = restore_log.read_text("utf-8") if restore_log.exists() else ""
    unfinished = installation.run("restore", "--from", str(folder), "--fail-at", "raise:confirmed")
    assert (unfinished.code, unfinished.error) == (3, "RESTORE_UNFINISHED")
    assert layout.restore_state.exists()
    assert "InjectedFailure" in restore_log.read_text("utf-8").removeprefix(before_log)
    assert installation.done("prepare")["restore"] == "completed"
    assert not layout.restore_state.exists() and not layout.restore_work.exists()

    # The swap is one transaction: when its second rename fails, the first did not happen.
    with superuser(installation, "postgres") as db:
        db.execute("CREATE DATABASE cv_rename_probe")
        with pytest.raises(psycopg.Error):
            restore._rename(db, ("cv_rename_probe", "cv_rename_moved"), ("cv_absent", "cv_x"))
        names = {row[0] for row in db.execute("SELECT datname FROM pg_database").fetchall()}
        db.execute("DROP DATABASE cv_rename_probe")
    assert "cv_rename_probe" in names and "cv_rename_moved" not in names


TEST_ONLY = '''"""A revision after the last real one (tests only)."""

from alembic import op

revision = "0060_test_only"
down_revision = "{head}"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SELECT 1")


def downgrade() -> None:
    pass
'''


def test_a_newer_backup_is_refused_and_the_copy_before_an_upgrade_restores(
    installation: Installation,
) -> None:
    layout = layout_of(installation)
    head = installation.done("prepare")["schema"]
    extra = installation.payload / "app" / "migrations" / "versions" / "0060_test_only.py"
    extra.write_text(TEST_ONLY.format(head=head), encoding="utf-8")
    # The newer version's first start copies the database before upgrading it.
    assert installation.done("prepare")["schema"] == "0060_test_only"
    copy = upgrade.read(layout)
    assert copy is not None and copy["from"] == head
    newer = make_backup(installation)
    refused = installation.run("restore", "--pre-upgrade")
    assert (refused.code, refused.error) == (3, "PRE_UPGRADE_NOT_FOR_THIS_VERSION")
    installation.done("prepare")
    after = sentinel(installation)

    # The version used before the upgrade is installed again.
    extra.unlink()
    refused = installation.run("prepare")
    assert (refused.code, refused.error) == (3, "DATABASE_NEWER_THAN_APPLICATION")
    # A backup the newer version made is refused before anything is touched.
    refused = installation.run("restore", "--from", str(newer))
    assert (refused.code, refused.error) == (3, "BACKUP_NEWER_THAN_APPLICATION")
    [listed] = installation.done("backup-inspect", "--from", str(newer))["backups"]
    assert listed["compatible"] == "newer"
    assert not layout.restore_state.exists() and not layout.restore_work.exists()
    installation.run("prepare")  # refused again, but the database server runs
    assert has(installation, after)
    assert restore.RESTORING not in databases(installation)

    # The copy made before the upgrade brings that version's data back.
    restored = installation.done("restore", "--pre-upgrade")["restored"]
    assert (restored["schema_from"], restored["schema_to"]) == (head, head)
    assert installation.done("prepare")["schema"] == head
    assert not has(installation, after)
    # The copy stays; it retires by its usual rule.
    assert upgrade.read(layout) == copy
    shutil.rmtree(layout.backups)
    refused = installation.run("restore", "--pre-upgrade")
    assert (refused.code, refused.error) == (3, "PRE_UPGRADE_COPY_MISSING")


def test_a_backup_from_before_0062_restores_with_no_names_and_its_sessions_ended(
    installation: Installation,
) -> None:
    """A backup made at 0061 by the version before 0062, restored by this one.

    The API of this repository runs only at the head, so the accounts and open sessions are
    made there; then 0062's own down script, run by the migration owner as Alembic would,
    takes the database back to 0061 (Alembic itself refuses a populated database). The payload
    without 0062 and what came after it is the older version, which makes the backup; putting
    the migrations back is the newer version, which restores it.
    """
    versions = installation.payload / "app" / "migrations" / "versions"
    later = sorted(path for path in versions.iterdir() if path.name >= "0062_staff_sessions")
    assert later and later[0].stem == "0062_staff_sessions"
    downs = [
        path.read_text("utf-8")
        for path in sorted(
            (path for path in later if path.name.endswith("_down.sql")),
            key=lambda path: path.name,
            reverse=True,
        )
    ]
    assert downs
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        admin.post(
            "/staff/v1/users",
            {"login_name": "tuyendung", "role": "recruiter", "password": "synthetic-password-1"},
        )
        admin.login(prepared["api_origin"])  # a second open session
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)

    held = installation.data.parent / "held-0062"
    held.mkdir()
    for path in later:
        shutil.move(path, held / path.name)
    # Refused (the database is newer than this payload), but the database server runs.
    installation.run("prepare")
    owner = sealed.owner(installation.data / "secrets")
    with (
        cluster.connect(port_of(installation), "cv_migrator", owner.migrator) as db,
        db.transaction(),
    ):
        for down in downs:
            db.execute(down)
        db.execute("UPDATE alembic_version SET version_num='0061_staff_chat'")
    with superuser(installation) as db:
        open_at_backup = {
            row[0]
            for row in db.execute(
                "SELECT id FROM cv.staff_session WHERE revoked_at IS NULL"
            ).fetchall()
        }
        dropped = db.execute(
            "SELECT count(*) FROM information_schema.columns WHERE table_schema='cv' "
            "AND (table_name,column_name) IN "
            "(('staff_user','display_name'),('staff_user','password_change_required'),"
            "('staff_session','end_reason'))"
        ).fetchone()
    assert len(open_at_backup) >= 2 and dropped == (0,)
    older = installation.done("prepare")["schema"]
    assert older == "0061_staff_chat"
    folder = make_backup(installation)
    assert backup.read_manifest(folder).schema == older

    # The newer version is installed and restores the older backup.
    for path in later:
        shutil.move(held / path.name, path)
    [listed] = installation.done("backup-inspect", "--from", str(folder))["backups"]
    assert listed["compatible"] == "older"
    restored = installation.done("restore", "--from", str(folder))["restored"]
    head = sorted(path.stem for path in later if path.suffix == ".py")[-1]
    assert (restored["schema_from"], restored["schema_to"]) == (older, head)
    assert installation.done("prepare")["schema"] == head
    with superuser(installation) as db:
        names = db.execute("SELECT display_name FROM cv.staff_user").fetchall()
        sessions = db.execute(
            "SELECT id,revoked_at IS NOT NULL,end_reason FROM cv.staff_session"
        ).fetchall()
    # No display name is backfilled.
    assert len(names) == 2 and all(name == (None,) for name in names)
    ended = {row[0]: (row[1], row[2]) for row in sessions}
    # Every session open in the backup was ended by the restore, which says why.
    assert open_at_backup <= ended.keys()
    assert all(ended[session] == (True, "restore") for session in open_at_backup)


def flip(path: Path) -> None:
    data = bytearray(path.read_bytes())
    data[len(data) // 2] ^= 0xFF
    path.write_bytes(bytes(data))


def test_damaged_busy_and_foreign_backups_are_refused(installation: Installation) -> None:
    layout = layout_of(installation)
    root = backup_root(installation)
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        kept = admin.candidate(B_NAME, B_EMAIL)
        kept_file = add_document(installation, kept, b"%PDF-1.4 kept synthetic")
        admin.erase(admin.candidate(A_NAME, A_EMAIL))
        folder = make_backup(installation)
        # Busy: the application is open, another backup runs, the folder is the data folder.
        refused = installation.run("restore", "--from", str(folder))
        assert (refused.code, refused.error) == (3, "ALREADY_RUNNING")
        with startup.backing_up(layout):
            refused = installation.run("backup", "--to", str(root))
        assert (refused.code, refused.error) == (3, "BACKUP_BUSY")
        refused = installation.run("backup", "--to", str(installation.data / "logs"))
        assert (refused.code, refused.error) == (3, "BACKUP_DESTINATION_INSIDE_DATA")
        refused = installation.run("backup", "--to", str(root / "không có"))
        assert (refused.code, refused.error) == (3, "BACKUP_DESTINATION_INVALID")
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    # Opening the application while a command holds the cluster says so.
    with startup.owning(layout), startup.backing_up(layout):
        refused = installation.run("run")
    assert (refused.code, refused.error) == (3, "BACKUP_IN_PROGRESS")
    installation.done("prepare")
    after = sentinel(installation)
    written = layout.erasure_journal.read_bytes()
    assert written

    # One byte changed anywhere in the backup: refused, nothing touched.
    for name in (f"{backup.DOCUMENTS}/{kept_file.hex}", backup.DUMP, backup.JOURNAL_COPY):
        damaged = Path(shutil.copytree(folder, root / "bản hỏng"))
        flip(damaged / name)
        refused = installation.run("restore", "--from", str(damaged))
        assert (refused.code, refused.error) == (3, "BACKUP_DAMAGED"), name
        shutil.rmtree(damaged)
    refused = installation.run("restore", "--from", str(root / "không có"))
    assert (refused.code, refused.error) == (3, "BACKUP_NOT_FOUND")
    assert not layout.restore_state.exists() and not layout.restore_work.exists()

    # A backup of another installation is refused, and this one's journal is unchanged.
    with installed() as other:
        other.done("prepare")
        foreign = make_backup(other)
        installation.done("prepare")
        [listed] = installation.done("backup-inspect", "--from", str(foreign))["backups"]
        assert listed["compatible"] == "other_installation"
        refused = installation.run("restore", "--from", str(foreign))
        assert (refused.code, refused.error) == (3, "BACKUP_FROM_OTHER_INSTALLATION")
    assert layout.erasure_journal.read_bytes() == written
    installation.done("prepare")
    assert has(installation, after)

    # A document the database needs is missing from the store, and nothing explains it.
    stored = objects_folder(installation) / kept_file.hex
    content = stored.read_bytes()
    stored.unlink()
    refused = installation.run("backup", "--to", str(root))
    assert (refused.code, refused.error) == (3, "BACKUP_DOCUMENT_MISSING")
    assert sorted(path.name for path in root.iterdir()) == [folder.name]
    stored.write_bytes(content)

    # What the Settings panel lists: the backup, its compatibility, what changed since.
    listed = installation.done("backup-inspect", "--from", str(root), "--verify")
    [item] = listed["backups"]
    assert (item["compatible"], item["documents"], item["protected"]) == ("same", 1, True)
    assert item["changes_after"] == {
        "erasure": 0,
        "withdrawal": 0,
        "policy_revocation": 0,
        "message_deletion": 0,
        "announcement_deletion": 0,
    }

    # Another PostgreSQL major version is unsupported in both inspect and restore --request.
    old_pg = Path(shutil.copytree(folder, root / "bản pg cũ"))
    old_pg_manifest = old_pg / backup.MANIFEST
    old_pg_data = json.loads(old_pg_manifest.read_text(encoding="utf-8"))
    old_pg_data["postgresql_major"] = "17"
    old_pg_manifest.write_text(json.dumps(old_pg_data), encoding="utf-8")
    [listed] = installation.done("backup-inspect", "--from", str(old_pg))["backups"]
    assert listed["compatible"] == "unsupported"
    refused = installation.run("restore", "--request", "--from", str(old_pg))
    assert (refused.code, refused.error) == (3, "CLUSTER_VERSION_UNSUPPORTED")
    assert not layout.restore_request.exists()
    shutil.rmtree(old_pg)

    # Same instance_id but another document store binding (moved data folder): refused before
    # writing restore-request.json.
    moved = Path(shutil.copytree(folder, root / "bản đổi thư mục"))
    moved_manifest = moved / backup.MANIFEST
    moved_data = json.loads(moved_manifest.read_text(encoding="utf-8"))
    moved_data["installation"]["storage_binding"] = "0" * 64
    moved_manifest.write_text(json.dumps(moved_data), encoding="utf-8")
    [listed] = installation.done("backup-inspect", "--from", str(moved))["backups"]
    assert listed["compatible"] == "other_installation"
    refused = installation.run("restore", "--request", "--from", str(moved))
    assert (refused.code, refused.error) == (3, "BACKUP_FROM_OTHER_INSTALLATION")
    assert not layout.restore_request.exists()
    shutil.rmtree(moved)

    # A document the backup left out because it went missing after the snapshot, as the
    # manifest says. Cleaned or erased, yet still needed by the restored data: refused...
    left_out = Path(shutil.copytree(folder, root / "bản thiếu tệp"))
    (left_out / backup.DOCUMENTS / kept_file.hex).unlink()
    stored.unlink()

    def leave_out(reason: str) -> None:
        path = left_out / backup.MANIFEST
        value = json.loads(path.read_text(encoding="utf-8"))
        value["documents"].update(
            files=[], count=0, bytes=0, absent=[{"key": kept_file.hex, "reason": reason}]
        )
        path.write_text(json.dumps(value), encoding="utf-8")

    leave_out("cleaned")
    refused = installation.run("restore", "--from", str(left_out))
    assert (refused.code, refused.error) == (3, "RESTORE_DOCUMENTS_INCOMPLETE")
    installation.done("prepare")
    assert has(installation, after)
    # The same document while the live store still had it: nothing to copy. Its file is then
    # lost after the confirmation, and the backup cannot supply it: the restore completes and
    # quarantines it instead of waiting for ever.
    stored.write_bytes(content)
    stopped = installation.run("restore", "--from", str(left_out), "--fail-at", "confirmed")
    assert stopped.code == 9, stopped.error
    stored.unlink()
    assert installation.done("prepare")["restore"] == "completed"
    with superuser(installation) as db:
        row = db.execute(
            "SELECT storage_invalidated_at IS NOT NULL FROM cv.file_intent WHERE object_key=%s",
            (kept_file,),
        ).fetchone()
    assert row == (True,)
    assert "document-quarantined" in (layout.logs / "restore.log").read_text("utf-8")
    # ...quarantined after the snapshot: the restored data quarantines it as well, as the
    # application does with a document that fails its check, instead of offering it.
    leave_out("invalidated")
    restored = installation.done("restore", "--from", str(left_out))["restored"]
    assert restored["documents"] == 0
    installation.done("prepare")
    with superuser(installation) as db:
        row = db.execute(
            "SELECT storage_invalidated_at IS NOT NULL,revision FROM cv.file_intent "
            "WHERE object_key=%s",
            (kept_file,),
        ).fetchone()
    assert row == (True, 2)


def test_a_damaged_cluster_is_restored_only_on_request(installation: Installation) -> None:
    """The cluster does not start and the owner's secret is lost as well: recover-secrets
    cannot help, and the restore with --accept-unsynced-journal replaces both."""
    layout = layout_of(installation)
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        kept = admin.candidate(B_NAME, B_EMAIL)
        erased = admin.candidate(A_NAME, A_EMAIL)
        add_document(installation, erased, b"%PDF-1.4 erased synthetic")
        folder = make_backup(installation)
        admin.erase(erased)
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    control = installation.data / "pg" / "global" / "pg_control"
    control.unlink()
    secrets_folder = installation.data / "secrets"
    (secrets_folder / sealed.OWNER).unlink()
    runtime_secret = (secrets_folder / sealed.RUNTIME).read_bytes()
    refused = installation.run("recover-secrets")
    assert (refused.code, refused.error) == (3, "CLUSTER_START_FAILED")

    # The current fence cannot be read: only on request, and only with a whole journal.
    refused = installation.run("restore", "--from", str(folder))
    assert (refused.code, refused.error) == (3, "RESTORE_JOURNAL_NOT_SYNCED")
    kept_journal = layout.erasure_journal.read_bytes()
    layout.erasure_journal.unlink()
    accept = ("--from", str(folder), "--accept-unsynced-journal")
    refused = installation.run("restore", *accept)
    assert (refused.code, refused.error) == (3, "RESTORE_JOURNAL_UNAVAILABLE")
    layout.erasure_journal.write_bytes(kept_journal)

    # In place only, also here: another installation's backup is refused before anything moves.
    with installed() as other:
        other.done("prepare")
        foreign = make_backup(other)
        refused = installation.run("restore", "--from", str(foreign), "--accept-unsynced-journal")
    assert (refused.code, refused.error) == (3, "BACKUP_FROM_OTHER_INSTALLATION")
    assert not list(installation.data.glob("pg.damaged-*")) and not layout.restore_state.exists()
    assert not control.exists()

    # Stopped half-way: the damaged cluster and the secrets are put back as they were, not
    # the empty new cluster and the new secrets.
    stopped = installation.run("restore", *accept, "--fail-at", "swapped")
    assert stopped.code == 9, stopped.error
    assert list(installation.data.glob("pg.damaged-*"))
    refused = installation.run("prepare")
    assert (refused.code, refused.error) == (3, "SECRETS_MISSING")
    assert not list(installation.data.glob("pg.damaged-*"))
    assert not control.exists()
    assert not (secrets_folder / sealed.OWNER).exists()
    assert (secrets_folder / sealed.RUNTIME).read_bytes() == runtime_secret

    # Stopped after the old cluster was removed and before the phase file was: the next
    # start completes it.
    stopped = installation.run("restore", *accept, "--fail-at", "finishing")
    assert stopped.code == 9, stopped.error
    assert not list(installation.data.glob("pg.damaged-*")) and layout.restore_state.exists()
    assert installation.done("prepare")["restore"] == "completed"
    assert not layout.restore_state.exists()
    assert not list(secrets_folder.glob("*.before-restore"))
    assert counts(installation, erased) == (0, 0)
    assert counts(installation, kept) == (1, 1)

    # The application opens on the restored data with the new secrets.
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin.login(prepared["api_origin"])
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    restored = installation.done("restore", "--from", str(folder))["restored"]
    assert restored["replayed"]["erasure"] == 1


def test_restore_clears_staging_leftovers_before_publishing_documents(
    installation: Installation,
) -> None:
    """Leftover staging files filling staging_capacity_bytes (including keys named by the
    restored database) must be cleared before _publish so a confirmed restore never stalls in
    RESTORE_UNFINISHED."""
    layout = layout_of(installation)
    config = json.loads(layout.base_configuration.read_text(encoding="utf-8"))
    config["resources"]["max_pdf_bytes"] = 4096
    config["dependencies"]["document_storage"]["staging_capacity_bytes"] = 6144
    layout.base_configuration.write_text(json.dumps(config), encoding="utf-8")

    content = b"%PDF-1.4 " + b"x" * 3063
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        kept = admin.candidate(B_NAME, B_EMAIL)
        kept_file = add_document(installation, kept, content)
        # Named in cv.file_intent of the backup (invalidated so not copied into objects).
        staged = add_document(installation, kept, b"q" * 3500, invalidated=True, on_disk=False)
        folder = make_backup(installation)
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)

    staging = objects_folder(installation).parent / "staging"
    (staging / f"{staged.hex}.part").write_bytes(b"q" * 3500)
    (staging / uuid4().hex).write_bytes(b"u" * 2000)
    (objects_folder(installation) / kept_file.hex).unlink()

    restored = installation.run("restore", "--from", str(folder))
    assert restored.code == 0, (restored.error, installation.logs())
    assert not layout.restore_state.exists() and not layout.restore_work.exists()
    assert list(staging.iterdir()) == []
    assert (objects_folder(installation) / kept_file.hex).read_bytes() == content
    assert "restore" not in installation.done("prepare")


def test_backup_after_restoring_pre_bootstrap_backup_and_rebootstrapping_restores(
    installation: Installation,
) -> None:
    """Restoring a pre-bootstrap backup preserves prior privacy-fence records; re-bootstrapping
    creates a new agency UUID while later backups carry those fence records and must still
    restore onto this installation."""
    installation.done("prepare")
    before_bootstrap = make_backup(installation)

    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin1 = Admin(prepared["api_origin"], run)
        with superuser(installation) as db:
            first_row = db.execute("SELECT id FROM cv.agency").fetchone()
        assert first_row is not None
        first_agency = first_row[0]
        admin1.erase(admin1.candidate(A_NAME, A_EMAIL))
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)

    installation.done("restore", "--from", str(before_bootstrap))

    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        Admin(prepared["api_origin"], run)
        with superuser(installation) as db:
            second_row = db.execute("SELECT id FROM cv.agency").fetchone()
        assert second_row is not None
        second_agency = second_row[0]
        assert second_agency != first_agency
        after_rebootstrap = make_backup(installation)
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)

    [listed] = installation.done("backup-inspect", "--from", str(after_rebootstrap))["backups"]
    assert listed["compatible"] == "same"
    restored = installation.run("restore", "--from", str(after_rebootstrap))
    assert restored.code == 0, (restored.error, installation.logs())
    installation.done("prepare")
    with superuser(installation) as db:
        agencies = {row[0] for row in db.execute("SELECT id FROM cv.agency").fetchall()}
        fenced_tenants = {
            row[0]
            for row in db.execute("SELECT DISTINCT tenant_id FROM cv.privacy_fence").fetchall()
        }
    assert agencies == {second_agency}
    assert first_agency in fenced_tenants
