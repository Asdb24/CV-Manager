"""Migration 0070_ai_pace: upgrade, downgrade and re-upgrade swap one board for the next."""

from __future__ import annotations

from typing import Any

import psycopg
from cv_foundation.settings import DatabaseTestSettings

from .test_password_change_migration import (
    _acl_snapshot,
    _connect,
    _function_defs,
    _migrate,
    _revision,
    _scratch_database,
)

PREDECESSOR = "0069_company_purge"
HEAD = "0070_ai_pace"
OLD_BOARD = "screening_board_v3(uuid,cv.digest)"
NEW_BOARD = "screening_board_v4(uuid,cv.digest)"


def readers(db: psycopg.Connection[Any], board: str) -> tuple[Any, ...] | None:
    return db.execute(
        "SELECT pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,"
        "has_function_privilege('public',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_probe',p.oid,'EXECUTE') "
        "FROM pg_proc p WHERE p.oid=to_regprocedure(%s)",
        (f"cv.{board}",),
    ).fetchone()


def guard_owned(*, runtime: bool) -> tuple[Any, ...]:
    return ("cv_guard", True, ["search_path=pg_catalog, cv"], False, runtime, False, False)


def test_0070_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert readers(db, OLD_BOARD) == guard_owned(runtime=True)
            assert readers(db, NEW_BOARD) is None
            old_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert readers(db, OLD_BOARD) == guard_owned(runtime=False)
            assert readers(db, NEW_BOARD) == guard_owned(runtime=True)
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)
            new_acl, new_defs = _acl_snapshot(db), _function_defs(db, (NEW_BOARD,))

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert readers(db, NEW_BOARD) is None
            assert _acl_snapshot(db) == old_acl

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _acl_snapshot(db) == new_acl
            assert _function_defs(db, (NEW_BOARD,)) == new_defs
