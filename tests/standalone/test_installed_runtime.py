"""First run, first administrator, shutdown and second run of the installed copy, through the
same commands the desktop shell runs."""

from __future__ import annotations

import json
import secrets
from collections.abc import Iterator

import pytest
from cv_api.standalone import cluster
from cv_api.standalone import secrets as sealed
from standalone_fixture import Installation, call, installed, stop_api, wait_ready

from scripts.windows_access import allowed, inherit_again

DEVELOPMENT_ORIGIN = "http://127.0.0.1:1427"


@pytest.fixture
def installation() -> Iterator[Installation]:
    with installed() as result:
        yield result


def test_first_run_bootstrap_shutdown_and_second_run(installation: Installation) -> None:
    prepared = installation.done("prepare")
    origin = prepared["api_origin"]
    assert prepared["state"] == "new" and prepared["client"]["api_origin"] == origin
    assert prepared["client"]["profile"] == "standalone"
    assert prepared["client"]["release_kind"] == "installed"

    # The running server is durable, reachable on loopback only, and logs no statements.
    owner = sealed.owner(installation.data / "secrets")
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin, "postgres") as db:
        shown = {
            name: db.execute(f"SHOW {name}").fetchone()[0]  # type: ignore[index]
            for name in ["fsync", "listen_addresses", "wal_sync_method", "log_min_error_statement"]
        }
    assert shown == {
        "fsync": "on",
        "listen_addresses": "127.0.0.1",
        "wal_sync_method": "fsync",
        "log_min_error_statement": "panic",
    }
    assert not (installation.data / "pg.new").exists()
    assert not (installation.data / "secrets" / "initdb.pw").exists()

    # Nothing written in clear holds a database password. The schema is left out: a migration
    # may be named after one (0064_password_change).
    api_json = (installation.data / "config" / "api.json").read_text(encoding="utf-8")
    assert "password" not in api_json
    assert "password" not in json.dumps({**prepared, "schema": None})

    api = installation.serve()
    try:
        wait_ready(origin, api)
        status, instance = call(origin, "/auth/v1/instance")
        assert status == 200 and instance["state"] == "new", instance

        # Only the application's own WebView is a client of the installed API.
        status, refused = call(origin, "/auth/v1/instance", page_origin=DEVELOPMENT_ORIGIN)
        assert (status, refused["code"]) == (403, "ORIGIN_DENIED")

        password = secrets.token_urlsafe(24)
        account = {
            "instance_id": instance["instance_id"],
            "login_name": "quantri",
            "password": password,
        }
        bootstrap = {**account, "agency_name": "Cơ quan thử nghiệm (dữ liệu tổng hợp)"}

        # Without the proof issued for this moment nobody becomes the administrator.
        status, denied = call(
            origin, "/auth/v1/bootstrap", bootstrap, X_Bootstrap_Authority=secrets.token_urlsafe(32)
        )
        assert status in {401, 403}, denied

        first = installation.done("proof")["startup"]
        second = installation.done("proof")["startup"]
        assert first != second
        # A newer proof replaces the older one.
        status, denied = call(origin, "/auth/v1/bootstrap", bootstrap, X_Bootstrap_Authority=first)
        assert status in {401, 403}, denied
        status, created = call(
            origin, "/auth/v1/bootstrap", bootstrap, X_Bootstrap_Authority=second
        )
        assert status == 200, created

        # Once the administrator exists no further proof is issued.
        refused_proof = installation.run("proof")
        assert (refused_proof.code, refused_proof.error) == (3, "INSTALLATION_INITIALIZED")

        status, session = call(origin, "/auth/v1/login", account)
        assert status == 200, session
        token = session["token"]
        status, policies = call(origin, "/staff/v1/policies", Authorization=f"Bearer {token}")
        assert status == 200 and isinstance(policies, list)

        # A second API for the same data folder is refused while this one runs.
        again = installation.run("serve")
        assert (again.code, again.error) == (3, "API_ALREADY_RUNNING")
        assert stop_api(api) == 0
    finally:
        if api.poll() is None:
            api.kill()
    assert installation.done("stop") == {"stopped": True}
    assert installation.done("stop") == {"stopped": False}
    assert not (installation.data / "pg" / "postmaster.pid").exists()

    # Only the API itself says it holds the port, once it does.
    served = (installation.data.parent / "serve.log").read_text(encoding="utf-8")
    assert json.dumps({"bound": int(origin.rsplit(":", 1)[1])}) in served

    # A newer version brings another authentication policy: the stored copy follows it, so
    # signing in keeps working instead of failing with AUTH_POLICY_MISMATCH.
    policy_file = installation.payload / "app" / "config" / "authentication-standalone.json"
    policy = json.loads(policy_file.read_text(encoding="utf-8"))
    policy["version"] = "standalone-auth-v2"
    policy_file.write_text(json.dumps(policy), encoding="utf-8")
    # And other candidate limits: they are stored as a new revision, so writes keep working.
    template_file = installation.payload / "app" / "config" / "standalone.json"
    template = json.loads(template_file.read_text(encoding="utf-8"))
    template["resources"]["candidate_name_characters"] -= 1
    template_file.write_text(json.dumps(template), encoding="utf-8")
    # And an earlier version left the data folder as the shell made it for its web view, with
    # the list of the folder above, and everything in it inherited that.
    data = installation.data
    kept = [
        data,
        data / "pg" / "PG_VERSION",
        data / "config" / "api.json",
        data / "logs",
        data / "erasure-journal.jsonl",
    ]
    kept += [data / "documents", *(data / "secrets").iterdir()]
    inherit_again(data)
    assert all(len(allowed(path)) > 1 for path in kept)

    # Second run: the same ports while they are free, the workspace as it was left.
    prepared_again = installation.done("prepare")
    assert prepared_again["state"] == "initialized"
    # The folder and what the earlier version wrote are this Windows account's alone again.
    for path in kept:
        assert len(allowed(path)) == 1, path
    port = json.loads((installation.data / "state.json").read_text(encoding="utf-8"))["postgres"]
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as db:
        stored = db.execute(
            "SELECT (SELECT policy->>'version' FROM cv.auth_installation),"
            "(SELECT max(revision) FROM cv.candidate_limit_revision)"
        ).fetchone()
    assert stored == ("standalone-auth-v2", 2)
    assert prepared_again["api_origin"] == origin and prepared_again["schema"] == prepared["schema"]
    api = installation.serve()
    try:
        wait_ready(origin, api)
        status, instance = call(origin, "/auth/v1/instance")
        assert status == 200 and instance["state"] == "initialized"
        status, session = call(origin, "/auth/v1/login", account)
        assert status == 200, session
        assert stop_api(api) == 0
    finally:
        if api.poll() is None:
            api.kill()

    # No log of the installation holds a database password.
    passwords = [owner.cluster_admin, owner.migrator, sealed.runtime(installation.data / "secrets")]
    for log in [*(installation.data / "logs").rglob("*"), *installation.data.parent.glob("*.log")]:
        if log.is_file():
            text = log.read_text(encoding="utf-8", errors="replace")
            assert not any(password in text for password in passwords), log.name

    # Nothing of this installation is written outside its two folders.
    assert sorted(path.name for path in installation.data.iterdir()) == sorted(
        [
            "config",
            "documents",
            # The privacy fence journal, written by every start (empty while there is nothing
            # to fence), and the lock taken around it.
            "erasure-journal.jsonl",
            "erasure-journal.lock",
            "logs",
            "models",
            "pg",
            "secrets",
            "serve.lock",
            "state.json",
            "tmp",
        ]
    )


def test_a_data_folder_that_spells_a_windows_variable(installation: Installation) -> None:
    # pg_ctl starts the server through cmd.exe, which would put the variable's value there.
    installation.data = installation.data.parent / "%TEMP%"
    assert installation.done("prepare")["state"] == "new"
    assert installation.done("stop") == {"stopped": True}


def test_an_installation_folder_with_a_percent_sign(installation: Installation) -> None:
    # The migrations read their folder through ConfigParser, where % starts a reference.
    folder = installation.payload.parent / "50% %(xong)s"
    installation.payload = installation.payload.rename(folder)
    assert installation.done("prepare")["state"] == "new"
    assert installation.done("stop") == {"stopped": True}


def test_serve_before_prepare_and_an_incomplete_payload_are_refused(
    installation: Installation,
) -> None:
    refused = installation.run("serve")
    assert (refused.code, refused.error) == (3, "NOT_PREPARED")
    refused = installation.run("proof")
    assert (refused.code, refused.error) == (3, "NOT_PREPARED")
    (installation.payload / "release.json").unlink()
    refused = installation.run("prepare")
    assert (refused.code, refused.error) == (3, "PAYLOAD_INCOMPLETE")
    assert not installation.data.exists()
