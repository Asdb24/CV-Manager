"""Exercise the protected-storage SQL boundary on owned PostgreSQL."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from queue import Queue
from threading import Event
from time import monotonic, sleep
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace, make_workspace
from psycopg import sql
from role_business_fixture import (
    bootstrap_business,
    create_candidate,
    definitions,
    headers,
    policy_body,
)
from role_business_matrix_fixture import (
    accept,
    bind,
    finish,
    foreign_profile,
    install_public_grant,
    public_database,
    public_fixture,
)
from test_application_migration import migrate, migration_revision

HEAD = "0043_document_storage"
PREDECESSOR = "0042_guard_legacy_intake"
PAYLOAD = b"%PDF-1.7\n% SYNTHETIC phase13 SQL fixture\n"
DIGEST = hashlib.sha256(PAYLOAD).hexdigest()
SIZE = len(PAYLOAD)
TTL = 300
ROOT_ID = hashlib.sha256(b"SYNTHETIC protected root A").hexdigest()
OTHER_ROOT_ID = hashlib.sha256(b"SYNTHETIC protected root B").hexdigest()


@contextmanager
def authorized(
    w: AuthWorkspace, session: dict[str, Any], *, use_root: bool = False
) -> Iterator[psycopg.Connection[Any]]:
    with w.connect("cv_runtime") as db:
        bind(db, w, session)
        if use_root:
            call(db, "storage_use_root_v1", w.settings.realm, ROOT_ID)
        yield db
        finish(db)


@contextmanager
def legacy_authorized(
    w: AuthWorkspace, session: dict[str, Any]
) -> Iterator[psycopg.Connection[Any]]:
    with w.connect("cv_runtime") as db:
        assert db.execute(
            "SELECT has_function_privilege(current_user,'cv.bind_session(text)','EXECUTE')"
        ).fetchone() == (True,)
        db.execute("SELECT cv.bind_session(%s)", (session["token"],))
        yield db
        finish(db)


def call(db: psycopg.Connection[Any], command: str, *values: Any) -> Any:
    row = db.execute(
        sql.SQL("SELECT cv.{}({})").format(
            sql.Identifier(command), sql.SQL(",").join(sql.Placeholder() for _ in values)
        ),
        values,
    ).fetchone()
    assert row is not None
    return row[0]


def assert_denied(
    db: psycopg.Connection[Any], state: str, message: str, command: str, *values: Any
) -> None:
    with (
        pytest.raises(psycopg.Error, match=re.escape(message)) as caught,
        db.transaction(),
    ):
        call(db, command, *values)
    assert caught.value.sqlstate == state


def reservation_args(w: AuthWorkspace, c: dict[str, Any], key: UUID) -> tuple[Any, ...]:
    return w.settings.realm, c["id"], c["revision"], key


def finalize(
    w: AuthWorkspace,
    session: dict[str, Any],
    c: dict[str, Any],
    *,
    scan: bool = False,
) -> dict[str, Any]:
    values = reservation_args(w, c, uuid4())
    with authorized(w, session) as db:
        call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, scan)
    with authorized(w, session) as db:
        call(db, "storage_written_v1", *values, SIZE, DIGEST)
    with authorized(w, session) as db:
        result: dict[str, Any] = call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False)
    return result


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_root_binding_commits_once_and_use_cannot_replace_or_initialize(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    business = bootstrap_business(w)
    realm = w.settings.realm

    def root_rows() -> list[Any]:
        with w.connect() as db:
            return db.execute("SELECT * FROM cv.storage_root_binding").fetchall()

    with w.connect("cv_runtime") as db:
        assert_denied(db, "42501", "AUTH_DENIED", "storage_bind_root_v1", realm, ROOT_ID)
    with authorized(w, business.recruiter) as db:
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_use_root_v1", realm, ROOT_ID)
        for operation in ("storage_bind_root_v1", "storage_use_root_v1"):
            assert_denied(db, "23514", "STORAGE_INPUT_INVALID", operation, realm, None)
            assert_denied(db, "23514", "cv.digest", operation, realm, "0" * 63)
            opposite = "server" if realm == "local" else "local"
            assert_denied(db, "42501", "STORAGE_DENIED", operation, opposite, ROOT_ID)
    assert root_rows() == []
    with w.connect("cv_runtime") as db:
        bind(db, w, business.admin)
        call(db, "storage_bind_root_v1", realm, ROOT_ID)
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_use_root_v1", realm, ROOT_ID)
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_maintenance_v1", realm, 1)
        db.rollback()
    assert root_rows() == []
    with authorized(w, business.recruiter) as db:
        call(db, "storage_bind_root_v1", realm, ROOT_ID)
    [original] = root_rows()
    assert str(original[0]) == w.instance_id
    assert str(original[1]) == business.admin["identity"]["tenant_id"]
    assert original[2:4] == (realm, ROOT_ID)
    with authorized(w, business.admin) as db:
        call(db, "storage_bind_root_v1", realm, ROOT_ID)
        call(db, "storage_use_root_v1", realm, ROOT_ID)
        for operation in ("storage_bind_root_v1", "storage_use_root_v1"):
            assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", operation, realm, OTHER_ROOT_ID)
        call(db, "storage_use_root_v1", realm, ROOT_ID)
    assert root_rows() == [original]
    with w.connect() as db:
        assert db.execute(
            "SELECT relrowsecurity,relforcerowsecurity "
            "FROM pg_class WHERE oid='cv.storage_root_binding'::regclass"
        ).fetchone() == (True, True)
    for role in ("cv_runtime", "cv_public", "cv_probe"):
        with w.connect(role) as db:
            assert db.execute(
                "SELECT has_table_privilege('cv.storage_root_binding',"
                "'SELECT,INSERT,UPDATE,DELETE')"
            ).fetchone() == (False,)
            for operation in ("storage_bind_root_v1", "storage_use_root_v1"):
                assert db.execute(
                    "SELECT has_function_privilege(%s,'EXECUTE')",
                    (f"cv.{operation}(text,cv.digest)",),
                ).fetchone() == (role == "cv_runtime",)
            for guard in (
                "cv.storage_root_require_v1(cv.auth_installation,boolean,cv.digest)",
                "cv.storage_root_context_v1(cv.auth_installation,cv.digest,boolean)",
            ):
                assert db.execute(
                    "SELECT has_function_privilege(%s,'EXECUTE')", (guard,)
                ).fetchone() == (False,)


@pytest.mark.parametrize("second_root", [ROOT_ID, OTHER_ROOT_ID], ids=["exact", "different"])
def test_concurrent_first_root_bind_keeps_one_pin(
    workspace: AuthWorkspace, second_root: str
) -> None:
    w = workspace
    business = bootstrap_business(w)
    realm = w.settings.realm
    second_pid: Queue[int] = Queue()

    def bind_second() -> str | None:
        try:
            with legacy_authorized(w, business.recruiter) as db:
                second_pid.put(db.info.backend_pid)
                call(db, "storage_bind_root_v1", realm, second_root)
        except psycopg.Error as error:
            return error.sqlstate
        return None

    with ThreadPoolExecutor(max_workers=1) as executor:
        with legacy_authorized(w, business.admin) as first:
            call(first, "storage_bind_root_v1", realm, ROOT_ID)
            pending = executor.submit(bind_second)
            backend = second_pid.get(timeout=8)
            with w.connect() as observer:
                deadline = monotonic() + 8
                while True:
                    row = observer.execute(
                        "SELECT pg_blocking_pids(%s),query FROM pg_stat_activity WHERE pid=%s",
                        (backend, backend),
                    ).fetchone()
                    assert row is not None
                    if first.info.backend_pid in row[0]:
                        assert "storage_bind_root_v1" in row[1]
                        break
                    assert monotonic() < deadline, "Concurrent first bind did not wait for the pin"
                    sleep(0.025)
        assert pending.result(timeout=15) == (None if second_root == ROOT_ID else "P1311")
    with w.connect() as db:
        assert db.execute("SELECT root_identity FROM cv.storage_root_binding").fetchall() == [
            (ROOT_ID,)
        ]


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_maintenance_root_context_is_transaction_owned_and_reset_fails_closed(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    business = bootstrap_business(w)
    realm = w.settings.realm
    person = create_candidate(w, business)
    # Commit the first root before creating any managed file intent.
    with authorized(w, business.admin) as db:
        call(db, "storage_bind_root_v1", realm, ROOT_ID)
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_maintenance_v1", realm, 1)
    document = finalize(w, business.recruiter, person)
    request = uuid4()
    with authorized(w, business.admin) as db:
        assert call(db, "erase_scope", person["scope_id"], request) == request

    def erasure_state() -> Any:
        with w.connect() as db:
            return db.execute(
                "SELECT r.status,e.deleted_at,e.storage_deleted_by "
                "FROM cv.erasure_request r JOIN cv.erasure_file e "
                "ON (e.tenant_id,e.request_id)=(r.tenant_id,r.id) WHERE r.id=%s",
                (request,),
            ).fetchone()

    before = erasure_state()
    assert before == ("files_pending", None, None)
    with authorized(w, business.admin) as db:
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_maintenance_v1", realm, 1)
        db.execute("CREATE TEMP TABLE cv_storage_root_context_v1(fake int) ON COMMIT DROP")
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_use_root_v1", realm, ROOT_ID)
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_maintenance_v1", realm, 1)
    with w.connect("cv_runtime") as db:
        bind(db, w, business.admin)
        call(db, "storage_use_root_v1", realm, ROOT_ID)
        [first] = call(db, "storage_maintenance_v1", realm, 1)
        assert first["kind"] == "erasure" and first["object_key"] == document["object_key"]
        db.rollback()
    with authorized(w, business.admin) as db:
        assert_denied(
            db,
            "P1311",
            "STORAGE_ROOT_MISMATCH",
            "storage_maintenance_finish_v1",
            realm,
            first["receipt"],
        )
        assert_denied(
            db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_use_root_v1", realm, OTHER_ROOT_ID
        )
        call(db, "storage_use_root_v1", realm, ROOT_ID)
        assert_denied(
            db,
            "P1308",
            "STORAGE_NOT_FOUND",
            "storage_maintenance_finish_v1",
            realm,
            first["receipt"],
        )
    assert erasure_state() == before

    # Synthetic reset of the pin as database owner. An initialized service's
    # use path must not recreate it or acknowledge pending erasure.
    with w.connect() as db:
        assert db.execute("DELETE FROM cv.storage_root_binding").rowcount == 1
    with authorized(w, business.admin) as db:
        for operation in ("storage_bind_root_v1", "storage_use_root_v1"):
            for digest in (ROOT_ID, OTHER_ROOT_ID):
                assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", operation, realm, digest)
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_maintenance_v1", realm, 1)
        assert_denied(
            db,
            "P1311",
            "STORAGE_ROOT_MISMATCH",
            "storage_maintenance_finish_v1",
            realm,
            first["receipt"],
        )
    assert erasure_state() == before
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.storage_root_binding").fetchone() == (0,)


@pytest.mark.parametrize("state", ["reserved", "written", "finalized"])
def test_missing_pin_cannot_be_replaced_while_managed_intent_exists(
    workspace: AuthWorkspace, state: str
) -> None:
    w = workspace
    business = bootstrap_business(w)
    session = business.recruiter
    person = create_candidate(w, business)
    values = reservation_args(w, person, uuid4())
    realm = w.settings.realm
    with authorized(w, session) as db:
        call(db, "storage_bind_root_v1", realm, ROOT_ID)
    with authorized(w, session, use_root=True) as db:
        intent = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, False)
    if state in ("written", "finalized"):
        with authorized(w, session, use_root=True) as db:
            intent = call(db, "storage_written_v1", *values, SIZE, DIGEST)
    if state == "finalized":
        with authorized(w, session, use_root=True) as db:
            intent = call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False)
    assert intent["state"] == state
    with authorized(w, session) as db:
        call(db, "storage_bind_root_v1", realm, ROOT_ID)
        call(db, "storage_use_root_v1", realm, ROOT_ID)
    with w.connect() as db:
        assert db.execute("DELETE FROM cv.storage_root_binding").rowcount == 1
    with authorized(w, business.admin) as db:
        for operation in ("storage_bind_root_v1", "storage_use_root_v1"):
            for digest in (ROOT_ID, OTHER_ROOT_ID):
                assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", operation, realm, digest)
        assert_denied(db, "P1311", "STORAGE_ROOT_MISMATCH", "storage_maintenance_v1", realm, 1)
    with authorized(w, session) as db:
        assert call(db, "storage_intent_v1", *values) == intent
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.storage_root_binding").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.storage_cleanup").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.erasure_file").fetchone() == (0,)


def test_reserve_write_finalize_replay_and_real_grants(workspace: AuthWorkspace) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    other = create_candidate(w, business)
    key = uuid4()
    values = reservation_args(w, person, key)
    with authorized(w, business.recruiter) as db:
        reserved = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, False)
    assert reserved["state"] == "reserved"
    assert reserved["revision"] == 1
    assert reserved["integrity_verified_at"] is None
    assert reserved["parser_state"] == "pending"
    assert reserved["object_key"] != str(key)
    assert len({reserved["object_key"], reserved["intent_id"], reserved["document_id"]}) == 3
    assert reserved["scope_id"] == person["scope_id"]
    assert reserved["privacy_epoch"] == person["privacy_epoch"]

    with authorized(w, business.recruiter) as db:
        assert call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL + 1, False) == reserved
        assert_denied(
            db,
            "P1309",
            "STORAGE_CONFLICT",
            "storage_reserve_v1",
            *values,
            SIZE + 1,
            DIGEST,
            TTL,
            False,
        )
        assert_denied(
            db, "P1309", "STORAGE_CONFLICT", "storage_finalize_v1", *values, SIZE, DIGEST, False
        )
        assert_denied(
            db, "P1309", "STORAGE_CONFLICT", "storage_written_v1", *values, SIZE, "f" * 64
        )
        assert_denied(
            db,
            "P1309",
            "STORAGE_CONFLICT",
            "storage_intent_v1",
            w.settings.realm,
            other["id"],
            other["revision"],
            key,
        )
        assert_denied(
            db,
            "P1308",
            "STORAGE_NOT_FOUND",
            "storage_intent_v1",
            *values[:3],
            reserved["object_key"],
        )
        assert_denied(
            db,
            "P1308",
            "STORAGE_NOT_FOUND",
            "storage_document_v1",
            *values[:3],
            reserved["document_id"],
            "read",
        )
    with authorized(w, business.admin) as db:
        assert_denied(db, "P1308", "STORAGE_NOT_FOUND", "storage_intent_v1", *values)
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)
        assert db.execute("SELECT state,revision FROM cv.file_intent").fetchall() == [
            ("reserved", 1)
        ]

    with authorized(w, business.recruiter) as db:
        written = call(db, "storage_written_v1", *values, SIZE, DIGEST)
        assert written["state"] == "written" and written["revision"] == 2
    with w.connect("cv_runtime") as db:
        bind(db, w, business.recruiter)
        assert call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False)["state"] == "finalized"
        db.rollback()
    with w.connect() as db:
        assert db.execute("SELECT state,revision FROM cv.file_intent").fetchall() == [
            ("written", 2)
        ]
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)
    with authorized(w, business.recruiter) as db:
        committed = call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False)
        assert committed["security_state"] == "not_required"
        assert committed["parser_state"] == "pending"
        assert committed["integrity_verified_at"] is not None and committed["revision"] == 3
    with authorized(w, business.recruiter) as db:
        assert call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False) == committed
        assert_denied(
            db,
            "P1310",
            "STORAGE_UNAVAILABLE",
            "storage_finalize_v1",
            *values,
            SIZE,
            DIGEST,
            True,
        )
        assert_denied(
            db,
            "P1310",
            "STORAGE_UNAVAILABLE",
            "storage_reserve_v1",
            *values,
            SIZE,
            DIGEST,
            TTL,
            True,
        )
        assert call(db, "storage_document_v1", *values[:3], committed["document_id"], "read") == {
            **committed,
            "id": committed["document_id"],
        }
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (1,)
        assert db.execute(
            "SELECT action,count(*) FROM cv.audit_event WHERE action LIKE 'storage.%' "
            "GROUP BY action ORDER BY action"
        ).fetchall() == [("storage.finalized", 1), ("storage.reserve", 1), ("storage.written", 1)]
    for role in ("cv_runtime", "cv_public", "cv_probe"):
        with w.connect(role) as db:
            for table in ("file_intent", "document_version", "storage_cleanup", "erasure_file"):
                for operation in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"):
                    assert db.execute(
                        "SELECT has_table_privilege(%s,%s)", (f"cv.{table}", operation)
                    ).fetchone() == (False,)
            with pytest.raises(psycopg.errors.InsufficientPrivilege), db.transaction():
                db.execute("UPDATE cv.file_intent SET state='finalized' WHERE false")
            with pytest.raises(psycopg.errors.InsufficientPrivilege), db.transaction():
                db.execute("SELECT object_key FROM cv.file_intent")
            with pytest.raises(psycopg.errors.InsufficientPrivilege), db.transaction():
                db.execute(
                    "SELECT cv.storage_transition_v1(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)"
                )
            for private_guard in (
                "cv.storage_intent_lookup_v1(cv.auth_installation,uuid)",
                "cv.storage_intent_lock_v1(cv.auth_installation,cv.privacy_scope,integer,uuid)",
                "cv.storage_intent_row_lock_v1(cv.file_intent)",
                "cv.storage_intent_binding_v1(cv.privacy_scope,cv.file_intent,integer)",
                "cv.storage_intent_check_v1(cv.privacy_scope,cv.file_intent,integer)",
            ):
                assert db.execute(
                    "SELECT has_function_privilege(%s,'EXECUTE')", (private_guard,)
                ).fetchone() == (False,)
            assert db.execute(
                "SELECT to_regprocedure('cv.storage_finalize_v1("
                "text,uuid,integer,uuid,bigint,cv.digest)')"
            ).fetchone() == (None,)
            assert db.execute(
                "SELECT has_function_privilege('cv.storage_finalize_v1("
                "text,uuid,integer,uuid,bigint,cv.digest,boolean)','EXECUTE')"
            ).fetchone() == (role == "cv_runtime",)
            if role != "cv_runtime":
                with pytest.raises(psycopg.errors.InsufficientPrivilege), db.transaction():
                    call(db, "storage_intent_v1", *values)
    with w.connect("cv_runtime") as db:
        assert_denied(db, "42501", "AUTH_DENIED", "storage_intent_v1", *values)


def test_input_scope_expiry_and_final_revision_guards(workspace: AuthWorkspace) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    values = reservation_args(w, person, uuid4())
    foreign = foreign_profile(w, business)
    opposite = "server" if w.settings.realm == "local" else "local"
    with authorized(w, business.recruiter) as db:
        assert_denied(db, "42501", "STORAGE_DENIED", "storage_intent_v1", opposite, *values[1:])
        for args in (
            (*values[:3], None, SIZE, DIGEST, TTL, False),
            (*values, 0, DIGEST, TTL, False),
            (*values, None, DIGEST, TTL, False),
            (*values, SIZE, None, TTL, False),
            (*values, SIZE, DIGEST, 0, False),
            (*values, SIZE, DIGEST, TTL, None),
            (*values, w.settings.resources.max_pdf_bytes + 1, DIGEST, TTL, False),
        ):
            assert_denied(db, "23514", "STORAGE_INPUT_INVALID", "storage_reserve_v1", *args)
        assert_denied(
            db, "23514", "cv.digest", "storage_reserve_v1", *values, SIZE, "bad", TTL, False
        )
        assert_denied(
            db, "P1308", "STORAGE_NOT_FOUND", "storage_intent_v1", values[0], uuid4(), *values[2:]
        )
        assert_denied(
            db, "P1309", "STORAGE_CONFLICT", "storage_intent_v1", *values[:2], 2, values[3]
        )
        assert_denied(
            db,
            "P1308",
            "STORAGE_NOT_FOUND",
            "storage_intent_v1",
            values[0],
            foreign["person"],
            *values[2:],
        )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.file_intent").fetchone() == (0,)

    with authorized(w, business.recruiter) as db:
        reserved = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, 3600, False)
        assert datetime.fromisoformat(reserved["expires_at"]) == datetime.fromisoformat(
            person["consent_expires_at"]
        )
    with authorized(w, business.recruiter) as db:
        call(db, "storage_written_v1", *values, SIZE, DIGEST)
    with pytest.raises(psycopg.Error, match="STORAGE_DENIED") as caught:
        with authorized(w, business.recruiter) as db:
            call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False)
            # Combine two SQL operations to test the final recheck despite
            # locks, as an application transaction could otherwise do.
            db.execute(
                "SELECT cv.candidate_write_v2('archive',%s,%s,%s,%s,"
                "cv.candidate_installed_limits()->'definition')",
                (person["id"], person["revision"], uuid4(), '{"reason":"SYNTHETIC archive"}'),
            )
    assert caught.value.sqlstate == "42501"
    with w.connect() as db:
        assert db.execute("SELECT state FROM cv.file_intent").fetchall() == [("written",)]
        assert db.execute(
            "SELECT archived_at FROM cv.candidate_profile_v2 WHERE candidate_id=%s",
            (person["id"],),
        ).fetchone() == (None,)
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)
    with w.connect() as db:
        db.execute(
            "UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE id=%s",
            (person["scope_id"],),
        )
    with authorized(w, business.recruiter) as db:
        assert_denied(
            db, "42501", "STORAGE_DENIED", "storage_reserve_v1", *values, SIZE, DIGEST, TTL, False
        )
        assert_denied(
            db, "42501", "STORAGE_DENIED", "storage_finalize_v1", *values, SIZE, DIGEST, False
        )


def test_runtime_reservation_honors_installed_scope_size_and_ttl_bounds(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    business = bootstrap_business(w)
    session = business.recruiter
    definition = {**definitions(w)["resource"], "max_pdf_bytes": SIZE}
    response = w.client.post(
        "/staff/v1/policies",
        headers=headers(business.admin),
        json=policy_body("resource", definition),
    )
    assert response.status_code == 200, response.json().get("code")
    person = create_candidate(w, business, resource_policy_id=response.json()["policy_id"])
    assert w.settings.resources.max_pdf_bytes > SIZE
    values = reservation_args(w, person, uuid4())
    with authorized(w, session) as db:
        for declared_bytes, ttl in (
            (SIZE + 1, TTL),
            (2**63 - 1, TTL),
            (SIZE, 86401),
            (SIZE, 2**31 - 1),
        ):
            assert_denied(
                db,
                "23514",
                "STORAGE_INPUT_INVALID",
                "storage_reserve_v1",
                *values,
                declared_bytes,
                DIGEST,
                ttl,
                False,
            )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.file_intent").fetchone() == (0,)
        assert db.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action LIKE 'storage.%'"
        ).fetchone() == (0,)
    with authorized(w, session) as db:
        result = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, 86400, False)
        assert result["byte_count"] == SIZE
        assert datetime.fromisoformat(result["expires_at"]) == datetime.fromisoformat(
            person["consent_expires_at"]
        )


def test_reservation_expiry_is_checked_again_at_commit(workspace: AuthWorkspace) -> None:
    w = workspace
    business = bootstrap_business(w)
    with authorized(w, business.admin) as db:
        call(db, "storage_bind_root_v1", w.settings.realm, ROOT_ID)
    person = create_candidate(w, business)
    session = business.recruiter
    args = reservation_args(w, person, uuid4())
    with authorized(w, session) as db:
        reservation = call(db, "storage_reserve_v1", *args, SIZE, DIGEST, TTL, False)
    with w.connect() as db:
        db.execute(
            "UPDATE cv.file_intent SET expires_at=clock_timestamp()+interval '2 seconds' "
            "WHERE id=%s",
            (reservation["intent_id"],),
        )
    with pytest.raises(psycopg.Error, match="STORAGE_DENIED") as caught:
        with authorized(w, session) as db:
            written = call(db, "storage_written_v1", *args, SIZE, DIGEST)
            assert written["state"] == "written"
            db.execute(
                "SELECT pg_sleep_until(%s::timestamptz + interval '10 milliseconds')",
                (written["expires_at"],),
            )
    assert caught.value.sqlstate == "42501"
    with authorized(w, session) as db:
        assert_denied(db, "P1310", "STORAGE_UNAVAILABLE", "storage_intent_v1", *args)
    with authorized(w, business.admin, use_root=True) as db:
        [expired] = call(db, "storage_maintenance_v1", args[0], 1)
        assert expired["object_key"] == reservation["object_key"]
        call(db, "storage_maintenance_finish_v1", args[0], expired["receipt"])
    with w.connect() as db:
        assert db.execute("SELECT state,revision FROM cv.file_intent").fetchall() == [
            ("reserved", 1)
        ]
        assert db.execute("SELECT count(*) FROM cv.storage_cleanup").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)


def test_quarantine_remove_restore_and_invalidate(workspace: AuthWorkspace) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    session = business.recruiter
    ready = finalize(w, session, person)
    quarantined = finalize(w, session, person, scan=True)
    assert quarantined["security_state"] == "quarantined"
    assert quarantined["integrity_verified_at"] and quarantined["parser_state"] == "pending"
    args = (w.settings.realm, person["id"], person["revision"], ready["document_id"])
    with authorized(w, session) as db:
        assert_denied(
            db,
            "P1310",
            "STORAGE_UNAVAILABLE",
            "storage_document_v1",
            *args[:3],
            quarantined["document_id"],
            "read",
        )
        assert_denied(db, "P1309", "STORAGE_CONFLICT", "storage_remove_v1", *args, 2)
        removed = call(db, "storage_remove_v1", *args, ready["revision"])
        assert removed["removed_at"] is not None and removed["revision"] == 4
    with authorized(w, session) as db:
        assert_denied(db, "P1310", "STORAGE_UNAVAILABLE", "storage_document_v1", *args, "read")
        eligible = call(db, "storage_document_v1", *args, "restore")
        assert eligible == removed
        assert_denied(
            db, "P1309", "STORAGE_CONFLICT", "storage_restore_v1", *args, 4, SIZE + 1, DIGEST
        )
        restored = call(db, "storage_restore_v1", *args, 4, SIZE, DIGEST)
        assert restored["removed_at"] is None and restored["revision"] == 5
        assert restored["integrity_verified_at"] == ready["integrity_verified_at"]
    with authorized(w, session) as db:
        invalidated = call(db, "storage_invalidate_v1", *args, restored["revision"])
        assert invalidated["invalidated_at"] and invalidated["security_state"] == "quarantined"
        assert_denied(db, "P1310", "STORAGE_UNAVAILABLE", "storage_document_v1", *args, "read")
    with w.connect() as db:
        assert db.execute(
            "SELECT security_state,parser_state FROM cv.document_version ORDER BY security_state"
        ).fetchall() == [("not_required", "pending"), ("quarantined", "pending")]
    quarantined_args = (*args[:3], quarantined["document_id"])
    with authorized(w, session) as db:
        removed = call(db, "storage_remove_v1", *quarantined_args, quarantined["revision"])
        invalidated = call(db, "storage_invalidate_v1", *quarantined_args, removed["revision"])
        assert invalidated["removed_at"] == removed["removed_at"]
        assert invalidated["invalidated_at"] is not None
        assert_denied(
            db,
            "P1310",
            "STORAGE_UNAVAILABLE",
            "storage_document_v1",
            *quarantined_args,
            "restore",
        )


@pytest.mark.parametrize(
    ("reserved_scan", "replayed_scan", "final_scan"),
    [(False, False, True), (True, False, False), (False, True, False)],
)
def test_scanner_policy_is_monotonic_across_reserve_and_finalize(
    workspace: AuthWorkspace, reserved_scan: bool, replayed_scan: bool, final_scan: bool
) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    session = business.recruiter
    values = reservation_args(w, person, uuid4())
    with authorized(w, session) as db:
        reserved = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, reserved_scan)
    with authorized(w, session) as db:
        written = call(db, "storage_written_v1", *values, SIZE, DIGEST)
        assert written["security_state"] == ("scan_pending" if reserved_scan else "not_required")
    with authorized(w, session) as db:
        replayed = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, replayed_scan)
        assert replayed["intent_id"] == reserved["intent_id"] and replayed["state"] == "written"
        assert replayed["security_state"] == (
            "scan_pending" if reserved_scan or replayed_scan else "not_required"
        )
        assert_denied(
            db,
            "23514",
            "STORAGE_INPUT_INVALID",
            "storage_finalize_v1",
            *values,
            SIZE,
            DIGEST,
            None,
        )
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)
    with authorized(w, session) as db:
        committed = call(db, "storage_finalize_v1", *values, SIZE, DIGEST, final_scan)
        assert (
            committed["security_state"] == "quarantined" and committed["parser_state"] == "pending"
        )
    for current_scan in (True, False):
        with authorized(w, session) as db:
            assert (
                call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, current_scan)
                == committed
            )
            assert call(db, "storage_finalize_v1", *values, SIZE, DIGEST, current_scan) == committed
            assert_denied(
                db,
                "P1310",
                "STORAGE_UNAVAILABLE",
                "storage_document_v1",
                *values[:3],
                committed["document_id"],
                "read",
            )
    with w.connect() as db:
        assert db.execute(
            "SELECT i.storage_scan_required,d.security_state,i.revision "
            "FROM cv.file_intent i JOIN cv.document_version d ON d.intent_id=i.id"
        ).fetchall() == [(True, "quarantined", replayed["revision"] + 1)]
        assert db.execute(
            "SELECT count(*) FROM cv.audit_event WHERE action='storage.finalized'"
        ).fetchone() == (1,)


@pytest.mark.parametrize("workspace", ["server"], indirect=True)
def test_copy_requested_expiry_binds_retry_even_when_effective_expiry_is_same(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    session = business.recruiter
    source = finalize(w, session, person)
    key = uuid4()
    args = (*reservation_args(w, person, key)[:3], source["document_id"], key)
    consent = datetime.fromisoformat(person["consent_expires_at"])
    requested = consent + timedelta(minutes=3)
    changed = requested + timedelta(seconds=1)
    with authorized(w, session) as db:
        first = call(db, "storage_copy_reserve_v1", *args, requested)
        assert datetime.fromisoformat(first["expires_at"]) == consent

    def readback() -> tuple[Any, Any]:
        with w.connect() as db:
            return (
                db.execute(
                    "SELECT to_jsonb(i) FROM cv.file_intent i WHERE i.id=%s", (first["intent_id"],)
                ).fetchone(),
                db.execute(
                    "SELECT id,action FROM cv.audit_event WHERE action LIKE 'storage.%' ORDER BY id"
                ).fetchall(),
            )

    before = readback()
    assert datetime.fromisoformat(before[0][0]["storage_copy_requested_expires_at"]) == requested
    with authorized(w, session) as db:
        assert_denied(db, "P1309", "STORAGE_CONFLICT", "storage_copy_reserve_v1", *args, changed)
        assert call(db, "storage_copy_reserve_v1", *args, requested) == first
    assert readback() == before
    values = reservation_args(w, person, key)
    with authorized(w, session) as db:
        call(db, "storage_written_v1", *values, SIZE, DIGEST)
        assert_denied(
            db,
            "P1310",
            "STORAGE_UNAVAILABLE",
            "storage_finalize_v1",
            *values,
            SIZE,
            DIGEST,
            True,
        )
        assert call(db, "storage_intent_v1", *values)["state"] == "written"
    with authorized(w, session) as db:
        committed = call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False)
    before = readback()
    with authorized(w, session) as db:
        assert_denied(db, "P1309", "STORAGE_CONFLICT", "storage_copy_reserve_v1", *args, changed)
        assert call(db, "storage_copy_reserve_v1", *args, requested) == committed
    assert readback() == before


@pytest.mark.parametrize("workspace", ["server"], indirect=True)
def test_copy_erasure_and_bounded_admin_receipts(workspace: AuthWorkspace) -> None:
    w = workspace
    business = bootstrap_business(w)
    with authorized(w, business.admin) as db:
        call(db, "storage_bind_root_v1", w.settings.realm, ROOT_ID)
    session = business.recruiter
    person = create_candidate(w, business)
    ready = finalize(w, session, person)
    key = uuid4()
    values = reservation_args(w, person, key)
    expires = datetime.now(UTC) + timedelta(minutes=4)
    with authorized(w, session) as db:
        copy = call(db, "storage_copy_reserve_v1", *values[:3], ready["document_id"], key, expires)
        assert copy["copy_source_id"] == ready["document_id"]
        assert copy["document_id"] is None and copy["object_key"] != ready["object_key"]
        assert copy["content_digest"] == DIGEST and copy["scope_id"] == ready["scope_id"]
    with authorized(w, session) as db:
        call(db, "storage_written_v1", *values, SIZE, DIGEST)
    with authorized(w, session) as db:
        copied = call(db, "storage_finalize_v1", *values, SIZE, DIGEST, False)
        assert copied["state"] == "finalized" and copied["integrity_verified_at"]
        assert_denied(db, "42501", "ACCESS_DENIED", "storage_maintenance_v1", values[0], 1)
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (1,)

    with w.connect() as db:
        db.execute(
            "UPDATE cv.file_intent SET expires_at=clock_timestamp() WHERE id=%s",
            (copy["intent_id"],),
        )
    with authorized(w, session) as db:
        assert_denied(db, "P1310", "STORAGE_UNAVAILABLE", "storage_intent_v1", *values)
    with authorized(w, business.admin) as db:
        assert_denied(db, "42501", "STORAGE_DENIED", "storage_maintenance_v1", "local", 1)
    with w.connect("cv_runtime") as db:
        bind(db, w, business.admin)
        call(db, "storage_use_root_v1", w.settings.realm, ROOT_ID)
        [claim] = call(db, "storage_maintenance_v1", values[0], 1)
        assert claim["kind"] == "intent" and claim["object_key"] == copy["object_key"]
        assert_denied(
            db,
            "P1308",
            "STORAGE_NOT_FOUND",
            "storage_maintenance_finish_v1",
            values[0],
            copy["object_key"],
        )
        db.rollback()
    with authorized(w, business.admin, use_root=True) as db:
        assert_denied(
            db,
            "P1308",
            "STORAGE_NOT_FOUND",
            "storage_maintenance_finish_v1",
            values[0],
            claim["receipt"],
        )
        [retry] = call(db, "storage_maintenance_v1", values[0], 1)
        assert retry["receipt"] != claim["receipt"] and retry["object_key"] == claim["object_key"]
        call(db, "storage_maintenance_finish_v1", values[0], retry["receipt"])
        assert call(db, "storage_maintenance_v1", values[0], 1) == []

    request = uuid4()
    with authorized(w, business.admin) as db:
        assert call(db, "erase_scope", person["scope_id"], request) == request
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.file_intent").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.storage_cleanup").fetchone() == (0,)
        assert {
            str(key)
            for (key,) in db.execute(
                "SELECT object_key FROM cv.erasure_file WHERE request_id=%s", (request,)
            ).fetchall()
        } == {copy["object_key"], ready["object_key"]}
    for _ in range(2):
        with authorized(w, business.admin, use_root=True) as db:
            [entry] = call(db, "storage_maintenance_v1", values[0], 1)
            assert entry["kind"] == "erasure"
            call(db, "storage_maintenance_finish_v1", values[0], entry["receipt"])
    with w.connect() as db:
        assert db.execute(
            "SELECT status FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == ("verified",)
        assert db.execute(
            "SELECT count(*) FROM cv.erasure_file WHERE deleted_at IS NOT NULL"
        ).fetchone() == (2,)


@pytest.mark.parametrize("workspace", ["server"], indirect=True)
def test_cleanup_revoked_copy_and_abandoned_source_preserves_final_source(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    business = bootstrap_business(w)
    with authorized(w, business.admin) as db:
        call(db, "storage_bind_root_v1", w.settings.realm, ROOT_ID)
    person = create_candidate(w, business)
    session = business.recruiter
    source = finalize(w, session, person)
    original_key = uuid4()
    args = reservation_args(w, person, original_key)
    deadline = datetime.now(UTC) + timedelta(minutes=4)
    copy_args = (*args[:3], source["document_id"])
    with authorized(w, session) as db:
        first_copy = call(db, "storage_copy_reserve_v1", *copy_args, original_key, deadline)
        call(db, "storage_written_v1", *args, SIZE, DIGEST)
    with pytest.raises(psycopg.Error, match="STORAGE_DENIED") as caught:
        with authorized(w, session) as db:
            call(db, "storage_finalize_v1", *args, SIZE, DIGEST, False)
            call(db, "storage_remove_v1", *copy_args, source["revision"])
    assert caught.value.sqlstate == "42501"
    with authorized(w, session) as db:
        assert call(db, "storage_intent_v1", *args)["state"] == "written"
        call(db, "storage_finalize_v1", *args, SIZE, DIGEST, False)
    with authorized(w, session) as db:
        removed = call(db, "storage_remove_v1", *copy_args, source["revision"])
    with authorized(w, session) as db:
        assert_denied(db, "P1310", "STORAGE_UNAVAILABLE", "storage_intent_v1", *args)
        restored = call(db, "storage_restore_v1", *copy_args, removed["revision"], SIZE, DIGEST)
    with authorized(w, session) as db:
        assert_denied(
            db,
            "P1310",
            "STORAGE_UNAVAILABLE",
            "storage_copy_reserve_v1",
            *copy_args,
            original_key,
            deadline,
        )
        second_copy = call(db, "storage_copy_reserve_v1", *copy_args, uuid4(), deadline)
        assert restored["id"] == source["document_id"]
    with authorized(w, business.admin, use_root=True) as db:
        [claim] = call(db, "storage_maintenance_v1", args[0], 10)
        assert claim["object_key"] == first_copy["object_key"]
        call(db, "storage_maintenance_finish_v1", args[0], claim["receipt"])
    with authorized(w, session) as db:
        invalidated = call(db, "storage_invalidate_v1", *copy_args, restored["revision"])
        assert invalidated["invalidated_at"] is not None
        abandoned = call(
            db,
            "storage_reserve_v1",
            *args[:3],
            uuid4(),
            SIZE,
            DIGEST,
            TTL,
            False,
        )
    with authorized(w, business.admin, use_root=True) as db:
        [claim] = call(db, "storage_maintenance_v1", args[0], 10)
        assert claim["object_key"] == second_copy["object_key"]
        call(db, "storage_maintenance_finish_v1", args[0], claim["receipt"])
    still_ready = finalize(w, session, person)
    revoked_key = uuid4()
    with authorized(w, session) as db:
        revoked_copy = call(
            db,
            "storage_copy_reserve_v1",
            *args[:3],
            still_ready["document_id"],
            revoked_key,
            deadline,
        )
    response = w.client.post(
        f"/staff/v1/candidates/{person['id']}/withdraw",
        headers=headers(session),
        json={"expected_revision": person["revision"], "reason": "SYNTHETIC withdrawal"},
    )
    assert response.status_code == 200, response.json().get("code")
    with authorized(w, session) as db:
        assert_denied(db, "42501", "STORAGE_DENIED", "storage_intent_v1", *args[:3], revoked_key)
    with authorized(w, business.admin, use_root=True) as db:
        claims = call(db, "storage_maintenance_v1", args[0], 10)
        assert {entry["object_key"] for entry in claims} == {
            abandoned["object_key"],
            revoked_copy["object_key"],
        }
        for claim in claims:
            call(db, "storage_maintenance_finish_v1", args[0], claim["receipt"])
        assert call(db, "storage_maintenance_v1", args[0], 10) == []
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (2,)
        assert db.execute(
            "SELECT count(*) FROM cv.storage_cleanup WHERE intent_id IN (%s,%s)",
            (source["intent_id"], still_ready["intent_id"]),
        ).fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.storage_cleanup").fetchone() == (4,)


@pytest.mark.parametrize("workspace", ["server"], indirect=True)
@pytest.mark.parametrize(
    ("operation", "expected_state"),
    [
        ("storage_intent_v1", "reserved"),
        ("storage_written_v1", "written"),
        ("storage_finalize_v1", "finalized"),
    ],
)
def test_copy_replay_races_legacy_bound_copy_operation(
    workspace: AuthWorkspace, operation: str, expected_state: str
) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    session = business.recruiter
    source = finalize(w, session, person)
    values = reservation_args(w, person, uuid4())
    expires = datetime.fromisoformat(person["consent_expires_at"])
    reserve_args = (*values[:3], source["document_id"], values[3], expires)
    with authorized(w, session) as db:
        prior = call(db, "storage_copy_reserve_v1", *reserve_args)
        if operation == "storage_finalize_v1":
            prior = call(db, "storage_written_v1", *values, SIZE, DIGEST)

    parameters = {
        "storage_intent_v1": values,
        "storage_written_v1": (*values, SIZE, DIGEST),
        "storage_finalize_v1": (*values, SIZE, DIGEST, False),
    }
    second_pid: Queue[int] = Queue()

    def copy_operation() -> Any:
        with legacy_authorized(w, session) as db:
            second_pid.put(db.info.backend_pid)
            return call(db, operation, *parameters[operation])

    with ThreadPoolExecutor(max_workers=1) as executor:
        with legacy_authorized(w, session) as first:
            call(first, "storage_document_v1", *values[:3], source["document_id"], "read")
            pending = executor.submit(copy_operation)
            backend = second_pid.get(timeout=8)
            with w.connect() as observer:
                deadline = monotonic() + 8
                while True:
                    row = observer.execute(
                        "SELECT pg_blocking_pids(%s),query FROM pg_stat_activity WHERE pid=%s",
                        (backend, backend),
                    ).fetchone()
                    assert row is not None
                    if first.info.backend_pid in row[0]:
                        assert operation in row[1]
                        break
                    assert monotonic() < deadline, "Copy operation did not reach the source lock"
                    sleep(0.025)
            # The concurrent operation must be waiting on the source without
            # already owning the copy row needed by this reservation replay.
            assert call(first, "storage_copy_reserve_v1", *reserve_args) == prior
        result = pending.result(timeout=15)
    assert result["state"] == expected_state
    assert result["intent_id"] == prior["intent_id"] and result["object_key"] == prior["object_key"]
    with authorized(w, session) as db:
        assert call(db, "storage_copy_reserve_v1", *reserve_args) == result
    with w.connect() as db:
        assert db.execute(
            "SELECT state,revision FROM cv.file_intent WHERE id=%s", (result["intent_id"],)
        ).fetchone() == (expected_state, result["revision"])
        assert db.execute(
            "SELECT count(*) FROM cv.audit_event WHERE record_id=%s AND action='storage.reserve'",
            (result["intent_id"],),
        ).fetchone() == (1,)


@pytest.mark.parametrize("workspace", ["server"], indirect=True)
def test_conflicting_copy_retry_does_not_wait_for_source_rows(workspace: AuthWorkspace) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    session = business.recruiter
    first_source = finalize(w, session, person)
    other_source = finalize(w, session, person)
    values = reservation_args(w, person, uuid4())
    expires = datetime.fromisoformat(person["consent_expires_at"])
    reserve_args = (*values[:3], first_source["document_id"], values[3], expires)
    with authorized(w, session) as db:
        reserved = call(db, "storage_copy_reserve_v1", *reserve_args)

    def reject_conflicts() -> None:
        with legacy_authorized(w, session) as db:
            for document_id, requested in (
                (other_source["document_id"], expires),
                (first_source["document_id"], expires + timedelta(seconds=1)),
            ):
                assert_denied(
                    db,
                    "P1309",
                    "STORAGE_CONFLICT",
                    "storage_copy_reserve_v1",
                    *values[:3],
                    document_id,
                    values[3],
                    requested,
                )

    with ThreadPoolExecutor(max_workers=1) as executor:
        with legacy_authorized(w, session) as first:
            for document in (first_source, other_source):
                call(first, "storage_document_v1", *values[:3], document["document_id"], "read")
            executor.submit(reject_conflicts).result(timeout=8)
    with authorized(w, session) as db:
        assert call(db, "storage_copy_reserve_v1", *reserve_args) == reserved
    with w.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.file_intent WHERE storage_operation_key=%s", (values[3],)
        ).fetchone() == (1,)


def test_same_key_concurrent_replay_uses_one_intent(workspace: AuthWorkspace) -> None:
    w = workspace
    business = bootstrap_business(w)
    person = create_candidate(w, business)
    values = reservation_args(w, person, uuid4())
    entered = Event()

    def reserve_again() -> Any:
        with w.connect("cv_runtime") as db:
            entered.set()
            bind(db, w, business.recruiter)
            record = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, False)
            finish(db)
        return record

    with ThreadPoolExecutor(max_workers=1) as executor:
        with authorized(w, business.recruiter) as db:
            first = call(db, "storage_reserve_v1", *values, SIZE, DIGEST, TTL, False)
            concurrent = executor.submit(reserve_again)
            assert entered.wait(5)
            assert not concurrent.done()
        assert concurrent.result(timeout=15) == first
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.file_intent").fetchone() == (1,)


def test_populated_legacy_storage_upgrade_keeps_positional_writes(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=PREDECESSOR
    ) as w:
        assert migration_revision(w) == PREDECESSOR
        business = bootstrap_business(w)
        publication = public_fixture(w, business)
        with public_database(w).public_transaction() as tx:
            accept(tx, publication, uuid4())

        def legacy_rows() -> tuple[list[Any], list[Any]]:
            with w.connect() as db:
                return (
                    db.execute(
                        "SELECT tenant_id,scope_id,id,object_key,purpose,state,byte_count,"
                        "content_digest,expires_at,revision FROM cv.file_intent ORDER BY id"
                    ).fetchall(),
                    db.execute(
                        "SELECT tenant_id,scope_id,id,intent_id,version,content_digest,"
                        "media_type,byte_count,source_at,received_at "
                        "FROM cv.document_version ORDER BY id"
                    ).fetchall(),
                )

        before = legacy_rows()
        assert [len(rows) for rows in before] == [1, 1]
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD and legacy_rows() == before
        new_grant = replace(publication, grant=uuid4(), proof=str(uuid4()))
        install_public_grant(w, new_grant)
        with public_database(w).public_transaction() as tx:
            receipt = accept(tx, new_grant, uuid4())
        with w.connect() as db:
            assert db.execute("SELECT storage_instance_id FROM cv.file_intent").fetchall() == [
                (None,),
                (None,),
            ]
            assert db.execute(
                "SELECT integrity_verified_at,security_state,parser_state FROM cv.document_version"
            ).fetchall() == [(None, None, None), (None, None, None)]

            scope = db.execute(
                "SELECT scope_id FROM cv.intake WHERE receipt=%s", (receipt,)
            ).fetchone()
            assert scope is not None
        erasure = uuid4()
        with authorized(w, business.admin) as db:
            call(db, "storage_bind_root_v1", w.settings.realm, ROOT_ID)
            assert call(db, "erase_scope", scope[0], erasure) == erasure
        with authorized(w, business.admin, use_root=True) as db:
            assert call(db, "storage_maintenance_v1", w.settings.realm, 1) == []
        with w.connect() as db:
            assert db.execute(
                "SELECT storage_instance_id,deleted_at FROM cv.erasure_file WHERE request_id=%s",
                (erasure,),
            ).fetchone() == (None, None)


def test_empty_down_then_up_storage_catalog(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with make_workspace(pytestconfig, monkeypatch, "local", tmp_path, migration_revision=HEAD) as w:
        check_empty_storage_catalog(w)


def check_empty_storage_catalog(w: AuthWorkspace) -> None:
    assert migration_revision(w) == HEAD
    migrate(w, "downgrade", PREDECESSOR)
    assert migration_revision(w) == PREDECESSOR
    with w.connect() as db:
        for table in ("cv.storage_cleanup", "cv.storage_root_binding"):
            assert db.execute("SELECT to_regclass(%s)", (table,)).fetchone() == (None,)
        assert db.execute(
            "SELECT has_table_privilege('cv_runtime','cv.file_intent','SELECT')"
        ).fetchone() == (True,)
    migrate(w, "upgrade", HEAD)
    assert migration_revision(w) == HEAD
