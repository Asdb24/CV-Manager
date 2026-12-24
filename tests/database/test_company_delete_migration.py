"""Migration 0066_company_delete: upgrade, downgrade, re-upgrade and populated upgrade."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_foundation.settings import DatabaseTestSettings
from psycopg.types.json import Jsonb

from .test_password_change_migration import (
    FAKE_HASH,
    _acl_snapshot,
    _connect,
    _function_defs,
    _migrate,
    _revision,
    _scratch_database,
)

PREDECESSOR = "0065_audit_repairs"
HEAD = "0066_company_delete"
NEW_FUNCTIONS = (
    "company_change_immutable_v1()",
    "company_delete_v1(uuid,integer,uuid)",
)
NEW_FUNCTION_NAMES = (
    "company_change_immutable_v1",
    "company_delete_v1",
)


def _company_change_fk(db: psycopg.Connection[Any]) -> tuple[str, str]:
    row = db.execute(
        "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conrelid='cv.company_change'::regclass "
        "AND confrelid='cv.company'::regclass AND contype='f'"
    ).fetchone()
    assert row is not None
    return str(row[0]), str(row[1])


def _company_change_trigger(db: psycopg.Connection[Any]) -> str:
    row = db.execute(
        "SELECT pg_get_triggerdef(oid) FROM pg_trigger "
        "WHERE tgrelid='cv.company_change'::regclass AND tgname='immutable' AND NOT tgisinternal"
    ).fetchone()
    assert row is not None
    return str(row[0])


def test_0066_company_delete_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            old_fk = _company_change_fk(db)
            assert "ON DELETE CASCADE" not in old_fk[1]
            old_trigger = _company_change_trigger(db)
            assert "immutable_row()" in old_trigger
            old_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            new_fk = _company_change_fk(db)
            assert new_fk[0] == old_fk[0]
            assert "ON DELETE CASCADE" in new_fk[1]
            new_trigger = _company_change_trigger(db)
            assert "company_change_immutable_v1()" in new_trigger
            new_defs = _function_defs(db, NEW_FUNCTIONS)
            new_acl = _acl_snapshot(db)
            added = [row for row in new_acl if row not in old_acl]
            assert [row[1].removeprefix("cv.") for row in added] == list(NEW_FUNCTIONS)
            assert [row for row in new_acl if row not in added] == old_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)
            rows = db.execute(
                "SELECT n, pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig, "
                "has_function_privilege('public', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_runtime', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_public', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_probe', p.oid, 'EXECUTE') "
                "FROM unnest(%s::text[]) n JOIN pg_proc p ON p.oid=('cv.'||n)::regprocedure "
                "ORDER BY 1",
                (list(NEW_FUNCTIONS),),
            ).fetchall()
            assert rows == [
                (
                    "company_change_immutable_v1()",
                    "cv_guard",
                    True,
                    ["search_path=pg_catalog, cv"],
                    False,
                    False,
                    False,
                    False,
                ),
                (
                    "company_delete_v1(uuid,integer,uuid)",
                    "cv_guard",
                    True,
                    ["search_path=pg_catalog, cv"],
                    False,
                    True,
                    False,
                    False,
                ),
            ]

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert _company_change_fk(db) == old_fk
            assert _company_change_trigger(db) == old_trigger
            assert _acl_snapshot(db) == old_acl
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname = ANY(%s)",
                (list(NEW_FUNCTION_NAMES),),
            ).fetchone() == (0,)
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _company_change_fk(db) == new_fk
            assert _company_change_trigger(db) == new_trigger
            assert _function_defs(db, NEW_FUNCTIONS) == new_defs
            assert _acl_snapshot(db) == new_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)


def test_0066_company_delete_upgrade_from_0065_with_companies_and_history(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    agency_id = uuid4()
    admin_id = uuid4()
    empty_company_id = uuid4()
    used_company_id = uuid4()
    position_id = uuid4()
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-0066-upgrade", "SYNTHETIC 0066 upgrade agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id, id, login_name, credential_hash, active) "
                "VALUES(%s, %s, %s, %s, true)",
                (agency_id, admin_id, "synthetic-0066-admin", FAKE_HASH),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id, user_id, role, active, revision) "
                "VALUES(%s, %s, 'admin', true, 1)",
                (agency_id, admin_id),
            )
            for company_id, name in (
                (empty_company_id, "SYNTHETIC empty company"),
                (used_company_id, "SYNTHETIC used company"),
            ):
                db.execute(
                    "INSERT INTO cv.company(tenant_id, id, name, revision) VALUES(%s, %s, %s, 1)",
                    (agency_id, company_id, name),
                )
                db.execute(
                    "INSERT INTO cv.company_change("
                    "tenant_id, company_id, actor_id, purpose_id, operation_key, action, "
                    "before_record, after_record) "
                    "VALUES(%s, %s, %s, NULL, %s, 'create', NULL, %s)",
                    (
                        agency_id,
                        company_id,
                        admin_id,
                        uuid4(),
                        Jsonb({"id": str(company_id), "name": name, "revision": 1}),
                    ),
                )
            db.execute(
                "INSERT INTO cv.position(tenant_id, id, company_id, title, revision) "
                "VALUES(%s, %s, %s, 'SYNTHETIC existing position', 1)",
                (agency_id, position_id, used_company_id),
            )
            db.commit()

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert db.execute("SELECT count(*) FROM cv.company").fetchone() == (2,)
            assert db.execute("SELECT count(*) FROM cv.company_change").fetchone() == (2,)
            assert db.execute("SELECT count(*) FROM cv.position").fetchone() == (1,)

            # Direct DELETE and UPDATE of history stay refused while the parent company exists.
            db.execute("SAVEPOINT sp_direct_delete")
            with pytest.raises(psycopg.errors.CheckViolation):
                db.execute(
                    "DELETE FROM cv.company_change WHERE company_id=%s",
                    (empty_company_id,),
                )
            db.execute("ROLLBACK TO SAVEPOINT sp_direct_delete")

            db.execute("SAVEPOINT sp_direct_update")
            with pytest.raises(psycopg.errors.CheckViolation):
                db.execute(
                    "UPDATE cv.company_change SET action='update' WHERE company_id=%s",
                    (empty_company_id,),
                )
            db.execute("ROLLBACK TO SAVEPOINT sp_direct_update")

            # Deleting the company cascades its company_change rows while keeping others intact.
            db.execute(
                "DELETE FROM cv.company WHERE (tenant_id, id)=(%s, %s)",
                (agency_id, empty_company_id),
            )
            assert db.execute(
                "SELECT count(*) FROM cv.company_change WHERE company_id=%s",
                (empty_company_id,),
            ).fetchone() == (0,)
            assert db.execute(
                "SELECT count(*) FROM cv.company_change WHERE company_id=%s",
                (used_company_id,),
            ).fetchone() == (1,)
            db.commit()

        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
