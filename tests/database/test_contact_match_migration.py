"""Migration 0072_contact_match: upgrade, downgrade and re-upgrade on empty and populated DBs."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from cv_foundation.settings import DatabaseTestSettings
from psycopg.types.json import Jsonb

from .test_password_change_migration import (
    FAKE_HASH,
    _acl_snapshot,
    _connect,
    _exec_sql_as_migrator,
    _function_defs,
    _migrate,
    _revision,
    _scratch_database,
)
from .test_visible_work_migration import owned

PREDECESSOR = "0071_visible_work"
HEAD = "0072_contact_match"
MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "apps/api/migrations/versions"
UP_SQL = MIGRATIONS_DIR / "0072_contact_match.sql"
DOWN_SQL = MIGRATIONS_DIR / "0072_contact_match_down.sql"

NEW_FUNCTION = "contact_phone_key_v1(text)"
REPLACED_FUNCTIONS = (
    "candidate_consent_renew_v1"
    "(uuid,integer,uuid,boolean,timestamp with time zone,text,text,jsonb)",
    "candidate_page_v2(uuid,text,boolean,integer,jsonb)",
    "candidate_write_base_v2(text,uuid,integer,uuid,jsonb,jsonb)",
)


def _immutable_trigger_enabled(db: psycopg.Connection[Any]) -> str:
    row = db.execute(
        "SELECT tgenabled FROM pg_trigger "
        "WHERE tgrelid='cv.candidate_normalization'::regclass AND tgname='immutable'"
    ).fetchone()
    assert row is not None
    return str(row[0])


def _assert_normalization_immutable(db: psycopg.Connection[Any], scope_id: UUID) -> None:
    db.execute("SAVEPOINT sp_immutable")
    with pytest.raises(psycopg.errors.CheckViolation, match="IMMUTABLE_HISTORY"):
        db.execute(
            "UPDATE cv.candidate_normalization SET phone_key='0000' WHERE scope_id=%s",
            (scope_id,),
        )
    db.execute("ROLLBACK TO SAVEPOINT sp_immutable")


def _phone_rows(
    db: psycopg.Connection[Any], tenant_id: UUID
) -> dict[UUID, tuple[str | None, str | None]]:
    return {
        row[0]: (row[1], row[2])
        for row in db.execute(
            "SELECT n.scope_id, r.phone, n.phone_key "
            "FROM cv.candidate_normalization n "
            "JOIN cv.contact_revision r "
            "ON (r.tenant_id,r.scope_id,r.id)=(n.tenant_id,n.scope_id,n.contact_id) "
            "WHERE n.tenant_id=%s",
            (tenant_id,),
        ).fetchall()
    }


def test_0072_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            old_definitions = _function_defs(db, REPLACED_FUNCTIONS)
            old_owners = [owned(db, function) for function in REPLACED_FUNCTIONS]
            old_acl = _acl_snapshot(db)
            assert db.execute("SELECT to_regprocedure(%s)", (f"cv.{NEW_FUNCTION}",)).fetchone() == (
                None,
            )

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            new_definitions = _function_defs(db, REPLACED_FUNCTIONS)
            assert all(
                new != old for new, old in zip(new_definitions, old_definitions, strict=True)
            )
            assert [owned(db, function) for function in REPLACED_FUNCTIONS] == old_owners
            assert owned(db, NEW_FUNCTION) == (
                "cv_guard",
                False,
                ["search_path=pg_catalog, cv"],
                False,
                False,
                False,
                False,
            )
            assert db.execute(
                "SELECT provolatile FROM pg_proc WHERE oid=to_regprocedure(%s)",
                (f"cv.{NEW_FUNCTION}",),
            ).fetchone() == ("i",)
            assert _immutable_trigger_enabled(db) == "O"
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)
            new_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert db.execute("SELECT to_regprocedure(%s)", (f"cv.{NEW_FUNCTION}",)).fetchone() == (
                None,
            )
            assert _function_defs(db, REPLACED_FUNCTIONS) == old_definitions
            assert _acl_snapshot(db) == old_acl
            assert _immutable_trigger_enabled(db) == "O"
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _function_defs(db, REPLACED_FUNCTIONS) == new_definitions
            assert _acl_snapshot(db) == new_acl
            assert _immutable_trigger_enabled(db) == "O"
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)


def test_0072_populated_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Backfill existing candidate_normalization.phone_key cleanly without losing contacts."""
    agency_id = uuid4()
    admin_id = uuid4()
    now = datetime.now(UTC)
    policy_end = now + timedelta(hours=2)
    consent_end = now + timedelta(hours=1)
    cases: list[tuple[str | None, str | None, str | None]] = [
        ("0901\u2013234\u2013567", "0901\u2013234\u2013567", "0901234567"),
        ("0902\u2014345\u2014678", "0902\u2014345\u2014678", "0902345678"),
        ("0903/456/789", "0903/456/789", "0903456789"),
        ("0904_567_890", "0904_567_890", "0904567890"),
        ("+84 (90) 111-2222", "+84901112222", "84901112222"),
        ("chưa có", "chưacó", None),
        (None, None, None),
    ]
    seeded: list[tuple[UUID, str | None, str | None, str | None]] = []

    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-0072-upgrade", "SYNTHETIC 0072 upgrade agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id, id, login_name, credential_hash, active) "
                "VALUES(%s, %s, %s, %s, true)",
                (agency_id, admin_id, "synthetic-0072-admin", FAKE_HASH),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id, user_id, role, active, revision) "
                "VALUES(%s, %s, 'admin', true, 1)",
                (agency_id, admin_id),
            )
            policies: dict[str, UUID] = {}
            for kind in ("source", "consent", "retention", "erasure", "resource"):
                pid = uuid4()
                policies[kind] = pid
                db.execute(
                    "INSERT INTO cv.policy_version VALUES(%s,%s,%s,%s,%s,%s,true,%s,%s,%s)",
                    (
                        agency_id,
                        pid,
                        kind,
                        f"synthetic-0072-{kind}",
                        admin_id,
                        "workspace-admin",
                        now - timedelta(minutes=5),
                        policy_end,
                        Jsonb(
                            {
                                "synthetic_only": True,
                                "production_approval": False,
                                "clock": "database-utc",
                            }
                        ),
                    ),
                )
            for idx, (phone, old_key, new_key) in enumerate(cases):
                candidate_id = uuid4()
                scope_id = uuid4()
                contact_id = uuid4()
                seeded.append((scope_id, phone, old_key, new_key))
                db.execute(
                    "INSERT INTO cv.candidate VALUES(%s,%s,1,NULL)",
                    (agency_id, candidate_id),
                )
                db.execute(
                    "INSERT INTO cv.privacy_scope("
                    "tenant_id,id,candidate_id,purpose_id,privacy_epoch,"
                    "source_policy_id,consent_policy_id,retention_policy_id,"
                    "erasure_policy_id,resource_policy_id,"
                    "consent_at,consent_expires_at,revoked_at,synthetic) "
                    "VALUES(%s,%s,%s,NULL,%s,%s,%s,%s,%s,%s,%s,%s,NULL,true)",
                    (
                        agency_id,
                        scope_id,
                        candidate_id,
                        uuid4(),
                        policies["source"],
                        policies["consent"],
                        policies["retention"],
                        policies["erasure"],
                        policies["resource"],
                        now,
                        consent_end,
                    ),
                )
                db.execute(
                    "INSERT INTO cv.contact_revision VALUES(%s,%s,%s,1,%s,%s,%s,%s)",
                    (
                        agency_id,
                        scope_id,
                        contact_id,
                        f"Ứng viên mẫu {idx}",
                        f"u{idx}@example.invalid" if phone is None else None,
                        phone,
                        admin_id,
                    ),
                )
                db.execute(
                    "INSERT INTO cv.candidate_normalization "
                    "VALUES(%s,%s,%s,%s,%s,%s,'candidate-contact-v1')",
                    (
                        agency_id,
                        scope_id,
                        contact_id,
                        f"ứng viên mẫu {idx}",
                        f"u{idx}@example.invalid" if phone is None else None,
                        old_key,
                    ),
                )
            db.commit()

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            rows = _phone_rows(db, agency_id)
            for scope_id, phone, _old_key, new_key in seeded:
                assert rows[scope_id] == (phone, new_key)
            _assert_normalization_immutable(db, seeded[0][0])
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)

        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)

        _exec_sql_as_migrator(db_config, passwords, dbname, DOWN_SQL)
        with _connect(db_config, passwords, dbname) as db:
            assert db.execute("SELECT to_regprocedure(%s)", (f"cv.{NEW_FUNCTION}",)).fetchone() == (
                None,
            )
            rows_down = _phone_rows(db, agency_id)
            for scope_id, phone, old_key, _new_key in seeded:
                assert rows_down[scope_id] == (phone, old_key)
            _assert_normalization_immutable(db, seeded[0][0])
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)

        _exec_sql_as_migrator(db_config, passwords, dbname, UP_SQL)
        with _connect(db_config, passwords, dbname) as db:
            rows_reup = _phone_rows(db, agency_id)
            for scope_id, phone, _old_key, new_key in seeded:
                assert rows_reup[scope_id] == (phone, new_key)
            _assert_normalization_immutable(db, seeded[0][0])
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)
