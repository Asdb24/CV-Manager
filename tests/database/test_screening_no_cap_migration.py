"""Migration 0068_screening_no_cap: upgrade, downgrade, re-upgrade and populated upgrade."""

from __future__ import annotations

from uuid import uuid4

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

PREDECESSOR = "0067_consent_renewal"
HEAD = "0068_screening_no_cap"
NEW_FUNCTIONS = (
    "screening_item_add_v2(uuid,uuid,uuid)",
    "screening_run_rescore_v2(uuid,text,uuid)",
)
NEW_FUNCTION_NAMES = (
    "screening_item_add_v2",
    "screening_run_rescore_v2",
)
REVOKED_FUNCTIONS = (
    "screening_item_add_v1(uuid,uuid,uuid,integer)",
    "screening_run_rescore_v1(uuid,text,uuid,integer)",
)


def test_0068_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname = ANY(%s)",
                (list(NEW_FUNCTION_NAMES),),
            ).fetchone() == (0,)
            for name in REVOKED_FUNCTIONS:
                assert db.execute(
                    "SELECT has_function_privilege('cv_runtime', %s, 'EXECUTE')",
                    (f"cv.{name}",),
                ).fetchone() == (True,)
            old_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            new_defs = _function_defs(db, NEW_FUNCTIONS)
            new_acl = _acl_snapshot(db)
            added = [row for row in new_acl if row not in old_acl]
            removed = [row for row in old_acl if row not in new_acl]
            assert [(row[0], row[1].removeprefix("cv.")) for row in added] == [
                ("function", REVOKED_FUNCTIONS[0]),
                ("function", NEW_FUNCTIONS[0]),
                ("function", REVOKED_FUNCTIONS[1]),
                ("function", NEW_FUNCTIONS[1]),
            ]
            assert [(row[0], row[1].removeprefix("cv.")) for row in removed] == [
                ("function", REVOKED_FUNCTIONS[0]),
                ("function", REVOKED_FUNCTIONS[1]),
            ]
            assert [row for row in new_acl if row not in added] == [
                row for row in old_acl if row not in removed
            ]
            for name in REVOKED_FUNCTIONS:
                assert db.execute(
                    "SELECT has_function_privilege('public', p.oid, 'EXECUTE'), "
                    "has_function_privilege('cv_runtime', p.oid, 'EXECUTE'), "
                    "has_function_privilege('cv_public', p.oid, 'EXECUTE'), "
                    "has_function_privilege('cv_probe', p.oid, 'EXECUTE') "
                    "FROM pg_proc p WHERE p.oid=%s::regprocedure",
                    (f"cv.{name}",),
                ).fetchone() == (False, False, False, False), name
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
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname = ANY(%s)",
                (list(NEW_FUNCTION_NAMES),),
            ).fetchone() == (0,)
            for name in REVOKED_FUNCTIONS:
                assert db.execute(
                    "SELECT has_function_privilege('cv_runtime', %s, 'EXECUTE')",
                    (f"cv.{name}",),
                ).fetchone() == (True,)
            assert _acl_snapshot(db) == old_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _function_defs(db, NEW_FUNCTIONS) == new_defs
            assert _acl_snapshot(db) == new_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)


def test_0068_upgrade_from_a_populated_0067(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    agency_id = uuid4()
    admin_id = uuid4()
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-0068-upgrade", "SYNTHETIC 0068 upgrade agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id, id, login_name, credential_hash, active) "
                "VALUES(%s, %s, %s, %s, true)",
                (agency_id, admin_id, "synthetic-0068-admin", FAKE_HASH),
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
