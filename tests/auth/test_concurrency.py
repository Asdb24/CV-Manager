"""Authenticated staff requests must not serialize on the installation row."""

from __future__ import annotations

import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import uuid4

import pytest
from conftest import AuthWorkspace
from cv_api.authentication import Passwords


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


def test_write_staff_hashing_does_not_block_other_staff_requests(
    workspace: AuthWorkspace, monkeypatch: pytest.MonkeyPatch
) -> None:
    workspace.bootstrap()
    admin = workspace.login()
    recruiter_secret = secrets.token_urlsafe(24)
    created = workspace.client.post(
        "/staff/v1/users",
        headers={
            "Authorization": "Bearer " + admin["token"],
            "Idempotency-Key": str(uuid4()),
        },
        json={
            "login_name": "synthetic-recruiter",
            "password": recruiter_secret,
            "role": "recruiter",
        },
    )
    assert created.status_code == 200, created.json().get("code")
    other = workspace.login("synthetic-recruiter", recruiter_secret)

    hashing_started = threading.Event()
    allow_finish = threading.Event()
    hash_calls = 0
    original_hash = Passwords.hash
    timeout = workspace.settings.network.request_timeout_ms / 1000

    def gated_hash(self: Passwords, value: str) -> str:
        nonlocal hash_calls
        hash_calls += 1
        hashing_started.set()
        allow_finish.wait(timeout=timeout)
        return original_hash(self, value)

    monkeypatch.setattr(Passwords, "hash", gated_hash)

    def create_new_staff() -> Any:
        return workspace.client.post(
            "/staff/v1/users",
            headers={
                "Authorization": "Bearer " + admin["token"],
                "Idempotency-Key": str(uuid4()),
            },
            json={
                "login_name": "synthetic-created",
                "password": secrets.token_urlsafe(24),
                "role": "recruiter",
            },
        )

    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(create_new_staff)
        try:
            assert hashing_started.wait(timeout=5)
            started = time.monotonic()
            access = workspace.client.get(
                "/staff/v1/access",
                headers={"Authorization": "Bearer " + other["token"]},
            )
            elapsed = time.monotonic() - started
        finally:
            allow_finish.set()
        create_response = future.result(timeout=timeout)

    assert access.status_code == 200, access.json().get("code")
    assert elapsed < workspace.configuration.lock_timeout_ms / 1000
    assert create_response.status_code == 200, create_response.json().get("code")
    assert hash_calls == 1

    # Non-admin callers and invalid passwords are refused before reaching Passwords.hash.
    hash_calls = 0
    denied = workspace.client.post(
        "/staff/v1/users",
        headers={
            "Authorization": "Bearer " + other["token"],
            "Idempotency-Key": str(uuid4()),
        },
        json={
            "login_name": "synthetic-denied",
            "password": secrets.token_urlsafe(24),
            "role": "recruiter",
        },
    )
    assert denied.status_code == 403
    assert denied.json()["code"] == "ACCESS_DENIED"
    assert hash_calls == 0

    bad_policy = workspace.client.post(
        "/staff/v1/users",
        headers={
            "Authorization": "Bearer " + admin["token"],
            "Idempotency-Key": str(uuid4()),
        },
        json={
            "login_name": "synthetic-short-pw",
            "password": "x" * 5,
            "role": "recruiter",
        },
    )
    assert bad_policy.status_code == 422
    assert bad_policy.json()["code"] == "PASSWORD_POLICY"
    assert hash_calls == 0
