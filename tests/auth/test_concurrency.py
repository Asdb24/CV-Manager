"""Authenticated staff requests must not serialize on the installation row."""

from __future__ import annotations

import time

from conftest import AuthWorkspace


def test_open_staff_transaction_does_not_block_another_request(workspace: AuthWorkspace) -> None:
    workspace.bootstrap()
    first = workspace.login()
    second = workspace.login()
    with workspace.connect("cv_runtime") as held:
        # An in-flight request: session bound, transaction still open.
        held.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, first["token"]))
        started = time.monotonic()
        response = workspace.client.get(
            "/staff/v1/access", headers={"Authorization": "Bearer " + second["token"]}
        )
        elapsed = time.monotonic() - started
        held.rollback()
    assert response.status_code == 200, response.json().get("code")
    # Before migration 0047 this waited for lock_timeout and failed with DATABASE_BUSY.
    assert elapsed < workspace.configuration.lock_timeout_ms / 1000
