"""Migration 0067_consent_renewal: upgrade, downgrade, re-upgrade and populated upgrade."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_foundation.settings import DatabaseTestSettings

from .test_password_change_migration import (
    FAKE_HASH,
    _acl_snapshot,
    _connect,
    _function_defs,
    _migrate,
    _revision,
    _scratch_database,
)

PREDECESSOR = "0066_company_delete"
HEAD = "0067_consent_renewal"
NEW_FUNCTIONS = (
    (
        "candidate_consent_renew_v1"
        "(uuid,integer,uuid,boolean,timestamp with time zone,text,text,jsonb)"
    ),
    "screening_consent_v1(uuid)",
)
NEW_FUNCTION_NAMES = (
    "candidate_consent_renew_v1",
    "screening_consent_v1",
)
REPLACED_FUNCTIONS = (
    "candidate_record_v2(cv.candidate_profile_v2)",
    "scope_policy_check()",
)


def _candidate_change_action_check(db: psycopg.Connection[Any]) -> tuple[str, str]:
    row = db.execute(
        "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conrelid='cv.candidate_change_v2'::regclass "
        "AND contype='c' AND pg_get_constraintdef(oid) LIKE '%withdraw%'"
    ).fetchone()
    assert row is not None
    return str(row[0]), str(row[1])


def test_0067_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert db.execute("SELECT to_regclass('cv.consent_renewal')").fetchone() == (None,)
            old_check = _candidate_change_action_check(db)
            assert "'renew'" not in old_check[1]
            old_defs = _function_defs(db, REPLACED_FUNCTIONS)
            old_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert db.execute("SELECT to_regclass('cv.consent_renewal')").fetchone() != (None,)
            assert db.execute(
                "SELECT pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity, "
                "has_table_privilege('cv_runtime', c.oid, 'SELECT'), "
                "has_table_privilege('cv_public', c.oid, 'SELECT'), "
                "has_table_privilege('cv_probe', c.oid, 'SELECT'), "
                "has_table_privilege('cv_guard', c.oid, 'SELECT'), "
                "has_table_privilege('cv_guard', c.oid, 'INSERT'), "
                "has_table_privilege('cv_guard', c.oid, 'UPDATE'), "
                "has_table_privilege('cv_guard', c.oid, 'DELETE') "
                "FROM pg_class c WHERE c.oid='cv.consent_renewal'::regclass"
            ).fetchone() == (
                "cv_migrator",
                True,
                True,
                False,
                False,
                False,
                True,
                True,
                False,
                False,
            )
            new_check = _candidate_change_action_check(db)
            assert new_check[0] == old_check[0]
            assert "'renew'" in new_check[1]
            new_defs = _function_defs(db, (*NEW_FUNCTIONS, *REPLACED_FUNCTIONS))
            new_acl = _acl_snapshot(db)
            added = [row for row in new_acl if row not in old_acl]
            assert [(row[0], row[1].removeprefix("cv.")) for row in added] == [
                ("function", NEW_FUNCTIONS[0]),
                ("function", NEW_FUNCTIONS[1]),
                ("table", "consent_renewal"),
            ]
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
                (list((*NEW_FUNCTIONS, *REPLACED_FUNCTIONS)),),
            ).fetchall()
            assert rows == [
                (
                    NEW_FUNCTIONS[0],
                    "cv_guard",
                    True,
                    ["search_path=pg_catalog, cv"],
                    False,
                    True,
                    False,
                    False,
                ),
                (
                    REPLACED_FUNCTIONS[0],
                    "cv_guard",
                    True,
                    ["search_path=pg_catalog, cv"],
                    False,
                    False,
                    False,
                    False,
                ),
                (
                    REPLACED_FUNCTIONS[1],
                    "cv_migrator",
                    False,
                    ["search_path=pg_catalog, cv"],
                    False,
                    False,
                    False,
                    False,
                ),
                (
                    NEW_FUNCTIONS[1],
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
            assert db.execute("SELECT to_regclass('cv.consent_renewal')").fetchone() == (None,)
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname = ANY(%s)",
                (list(NEW_FUNCTION_NAMES),),
            ).fetchone() == (0,)
            assert _function_defs(db, REPLACED_FUNCTIONS) == old_defs
            assert _candidate_change_action_check(db) == old_check
            assert _acl_snapshot(db) == old_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert db.execute("SELECT to_regclass('cv.consent_renewal')").fetchone() != (None,)
            assert _candidate_change_action_check(db) == new_check
            assert _function_defs(db, (*NEW_FUNCTIONS, *REPLACED_FUNCTIONS)) == new_defs
            assert _acl_snapshot(db) == new_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)


def test_0067_upgrade_from_a_populated_0066(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    agency_id = uuid4()
    admin_id = uuid4()
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-0067-upgrade", "SYNTHETIC 0067 upgrade agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id, id, login_name, credential_hash, active) "
                "VALUES(%s, %s, %s, %s, true)",
                (agency_id, admin_id, "synthetic-0067-admin", FAKE_HASH),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id, user_id, role, active, revision) "
                "VALUES(%s, %s, 'admin', true, 1)",
                (agency_id, admin_id),
            )
            db.commit()

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert db.execute(
                "SELECT count(*) FROM cv.agency WHERE id=%s", (agency_id,)
            ).fetchone() == (1,)
            assert db.execute(
                "SELECT count(*) FROM cv.staff_user WHERE id=%s", (admin_id,)
            ).fetchone() == (1,)
            assert db.execute(
                "SELECT count(*) FROM cv.membership WHERE user_id=%s", (admin_id,)
            ).fetchone() == (1,)

        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
