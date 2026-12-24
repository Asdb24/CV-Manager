"""`recover-secrets` on a real cluster: lost, damaged or refused passwords are replaced for
this Windows account, in single-user mode, and the data stays as it was."""

from __future__ import annotations

import secrets
from collections.abc import Iterator

import pytest
from backup_workspace import Admin, layout_of, passwords, stop, superuser
from cv_api.standalone import cluster
from cv_api.standalone import secrets as sealed
from standalone_fixture import Installation, call, installed
from test_supervised_run import Supervised


@pytest.fixture
def installation() -> Iterator[Installation]:
    with installed() as result:
        yield result


def refused(installation: Installation, command: str, *options: str) -> str:
    result = installation.run(command, *options)
    assert result.code == 3, (command, result.code, result.error)
    return result.error


def random_passwords() -> tuple[sealed.OwnerPasswords, str]:
    return (
        sealed.OwnerPasswords(secrets.token_urlsafe(32), secrets.token_urlsafe(32)),
        secrets.token_urlsafe(32),
    )


def test_recover_secrets_replaces_lost_damaged_and_refused_passwords(
    installation: Installation,
) -> None:
    folder = installation.data / "secrets"
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin = Admin(prepared["api_origin"], run)
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)
    installation.done("prepare")
    with superuser(installation) as db:
        row = db.execute("SELECT count(*) FROM cv.staff_user").fetchone()
    seen = set(passwords(installation))

    # Readable and accepted: nothing to recover; a running server stays running.
    assert refused(installation, "recover-secrets") == "SECRETS_READABLE"
    assert cluster.running_port(layout_of(installation)) is not None

    # Readable and accepted while stopped: the server it started is stopped again.
    installation.done("stop")
    assert cluster.running_port(layout_of(installation)) is None
    assert refused(installation, "recover-secrets") == "SECRETS_READABLE"
    assert cluster.running_port(layout_of(installation)) is None

    # The owner's file is lost.
    (folder / sealed.OWNER).unlink()
    assert refused(installation, "prepare") == "SECRETS_MISSING"
    # The application is closed and its server stopped, as on a real machine: the server is
    # started once without a password, stopped, and only then is single-user mode used.
    installation.done("stop")
    assert cluster.running_port(layout_of(installation)) is None
    server_log = installation.data / "logs" / "postgresql.log"
    started = server_log.read_text("utf-8", "replace").count("ready to accept connections")
    assert installation.done("recover-secrets") == {"recovered": True}
    after = server_log.read_text("utf-8", "replace").count("ready to accept connections")
    assert after == started + 1
    assert cluster.running_port(layout_of(installation)) is None
    assert seen.isdisjoint(passwords(installation))
    seen |= set(passwords(installation))
    installation.done("prepare")

    # The API's file is damaged.
    (folder / sealed.RUNTIME).write_bytes(b"not sealed")
    assert refused(installation, "prepare") == "SECRETS_UNREADABLE"
    installation.done("recover-secrets")
    seen |= set(passwords(installation))
    installation.done("prepare")

    # Readable passwords the server refuses: all three, then only the API's (a stop between
    # the two files of an earlier recovery).
    sealed.replace(folder, *random_passwords())
    assert refused(installation, "prepare") == "SECRETS_REJECTED"
    installation.done("recover-secrets")
    installation.done("prepare")
    sealed.replace(folder, sealed.owner(folder), secrets.token_urlsafe(32))
    assert refused(installation, "prepare") == "SECRETS_REJECTED"
    installation.done("recover-secrets")
    seen |= set(passwords(installation))
    installation.done("prepare")

    # Stopped after the server took the new passwords and before they were sealed: the next
    # start says so, and running the command again repairs it.
    sealed.replace(folder, *random_passwords())
    stopped = installation.run("recover-secrets", "--fail-at", "sealed")
    assert stopped.code == 9, stopped.error
    assert refused(installation, "prepare") == "SECRETS_REJECTED"
    installation.done("recover-secrets")
    seen |= set(passwords(installation))

    # The data is as it was, and the administrator signs in with the same account.
    run = Supervised(installation)
    try:
        prepared = run.expect("prepared")
        run.expect("ready")
        admin.login(prepared["api_origin"])
        status, _ = call(prepared["api_origin"], "/ready")
        assert status == 200
        with superuser(installation) as db:
            assert db.execute("SELECT count(*) FROM cv.staff_user").fetchone() == row
        stop(run)
    finally:
        if run.process.poll() is None:
            run.process.kill()
        run.process.wait(timeout=60)

    # No password, old or new, in any log or output.
    texts = [path.read_text("utf-8", "replace") for path in (installation.data / "logs").glob("*")]
    texts += [path.read_text("utf-8", "replace") for path in installation.data.parent.glob("*.out")]
    texts += [path.read_text("utf-8", "replace") for path in installation.data.parent.glob("*.err")]
    for password in seen:
        assert all(password not in text for text in texts)
