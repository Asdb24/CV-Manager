"""Migration 0064_password_change upgrade, downgrade, and privilege round-trip on a scratch DB.

Creates a temporary empty database on the test PostgreSQL cluster and drops it in ``finally`` so
the legacy ``cv_phase03_synthetic`` database stays untouched at ``0017_used_definition_seals``.
"""

from __future__ import annotations

import hashlib
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from alembic import command
from alembic.config import Config
from cv_foundation.settings import DatabaseTestSettings
from psycopg import sql
from sqlalchemy import URL, create_engine
from sqlalchemy.pool import NullPool

PREDECESSOR = "0063_rubric_health"
HEAD = "0064_password_change"
MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "apps/api/migrations/versions"
UP_SQL = MIGRATIONS_DIR / "0064_password_change.sql"
DOWN_SQL = MIGRATIONS_DIR / "0064_password_change_down.sql"
FAKE_HASH = "$argon2id$v=19$m=65536,t=3,p=4$c3ludGhldGlj$c3ludGhldGlj"

NEW_FUNCTIONS = (
    "auth_bind_restricted_v1(uuid,text)",
    "staff_password_change_begin_v1(uuid,cv.digest)",
    "staff_password_change_v1(uuid,cv.digest,text,text)",
)
NEW_FUNCTION_NAMES = (
    "auth_bind_restricted_v1",
    "staff_password_change_begin_v1",
    "staff_password_change_v1",
)
REPLACED_FUNCTIONS = (
    "current_authority()",
    "auth_bind(uuid,text)",
    "auth_current()",
    "auth_login_finish_v2(uuid,uuid,text,cv.digest,boolean)",
    "auth_revoke(uuid)",
    "candidate_installed_limits()",
    "staff_password_reset_v1(uuid,uuid,cv.digest,integer,text)",
)


def _connect(
    config: DatabaseTestSettings,
    passwords: dict[str, str],
    dbname: str,
    role: str = "cv_cluster_admin",
) -> psycopg.Connection[Any]:
    return psycopg.connect(
        host=config.host,
        port=config.port,
        dbname=dbname,
        user=role,
        password=passwords[role],
        connect_timeout=config.connect_timeout_seconds,
        options=(
            f"-c statement_timeout={config.statement_timeout_ms} "
            f"-c lock_timeout={config.lock_timeout_ms}"
        ),
    )


def _migrate(
    config: DatabaseTestSettings,
    passwords: dict[str, str],
    dbname: str,
    direction: str,
    target: str,
) -> None:
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=passwords["cv_migrator"],
            host=config.host,
            port=config.port,
            database=dbname,
        ),
        hide_parameters=True,
        poolclass=NullPool,
        connect_args={
            "options": (
                f"-c statement_timeout={config.statement_timeout_ms} "
                f"-c lock_timeout={config.lock_timeout_ms}"
            )
        },
    )
    try:
        with engine.begin() as connection:
            alembic = Config("apps/api/alembic.ini")
            alembic.attributes.update(connection=connection, direction=direction)
            if direction == "upgrade":
                command.upgrade(alembic, target)
            else:
                command.downgrade(alembic, target)
    finally:
        engine.dispose()


def _exec_sql_as_migrator(
    config: DatabaseTestSettings, passwords: dict[str, str], dbname: str, sql_path: Path
) -> None:
    # Execute raw multi-statement migration SQL directly via psycopg (params=None) so
    # literal '%' characters in LIKE patterns are not interpreted as format placeholders.
    script = sql_path.read_text(encoding="utf-8")
    with _connect(config, passwords, dbname, role="cv_migrator") as db:
        db.execute(script)
        db.commit()


@contextmanager
def _scratch_database(config: DatabaseTestSettings, passwords: dict[str, str]) -> Iterator[str]:
    suffix = secrets.token_hex(8).translate(str.maketrans("0123456789", "ghijklmnop"))
    dbname = "cv_phase03_pwchg_" + suffix
    admin = psycopg.connect(
        host=config.host,
        port=config.port,
        dbname="postgres",
        user="cv_cluster_admin",
        password=passwords["cv_cluster_admin"],
        autocommit=True,
    )
    admin.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(sql.Identifier(dbname)))
    try:
        yield dbname
    finally:
        admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(dbname)))
        admin.close()


def _revision(db: psycopg.Connection[Any]) -> str:
    row = db.execute("SELECT version_num FROM public.alembic_version").fetchone()
    assert row is not None
    return str(row[0])


def _staff_user_columns(db: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    return db.execute(
        "SELECT a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, "
        "pg_get_expr(d.adbin, d.adrelid) "
        "FROM pg_attribute a "
        "LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum "
        "WHERE a.attrelid='cv.staff_user'::regclass AND a.attnum > 0 AND NOT a.attisdropped "
        "ORDER BY a.attnum"
    ).fetchall()


def _end_reason_check(db: psycopg.Connection[Any]) -> str:
    row = db.execute(
        "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conrelid='cv.staff_session'::regclass AND conname='staff_session_end_reason_check'"
    ).fetchone()
    assert row is not None
    return str(row[0])


def _function_defs(
    db: psycopg.Connection[Any], signatures: tuple[str, ...]
) -> list[tuple[str, str]]:
    rows = db.execute(
        "SELECT n, pg_get_functiondef(('cv.' || n)::regprocedure) "
        "FROM unnest(%s::text[]) n ORDER BY 1",
        (list(signatures),),
    ).fetchall()
    return [(str(name), str(definition)) for name, definition in rows]


def _acl_snapshot(db: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    return db.execute(
        "SELECT 'schema', nspname::text, nspacl::text FROM pg_namespace WHERE nspname='cv' "
        "UNION ALL SELECT 'function', p.oid::regprocedure::text, p.proacl::text FROM pg_proc p "
        "WHERE p.pronamespace='cv'::regnamespace "
        "UNION ALL SELECT 'table', c.relname::text, c.relacl::text FROM pg_class c "
        "WHERE c.relnamespace='cv'::regnamespace AND c.relkind='r' ORDER BY 1, 2"
    ).fetchall()


def test_0064_password_change_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            columns_0063 = _staff_user_columns(db)
            assert not any(col[0] == "password_change_required" for col in columns_0063)
            constraint_0063 = _end_reason_check(db)
            assert "password_change" not in constraint_0063
            defs_0063 = _function_defs(db, REPLACED_FUNCTIONS)
            acls_0063 = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            columns_0064 = _staff_user_columns(db)
            pw_cols = [col for col in columns_0064 if col[0] == "password_change_required"]
            assert pw_cols == [("password_change_required", "boolean", True, "false")]
            constraint_0064 = _end_reason_check(db)
            assert "'password_change'" in constraint_0064
            defs_0064 = _function_defs(db, REPLACED_FUNCTIONS)
            assert defs_0064 != defs_0063
            acls_0064 = _acl_snapshot(db)
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)

            checked_procs = db.execute(
                "SELECT p.oid::regprocedure::text, pg_get_userbyid(p.proowner), p.prosecdef, "
                "p.proconfig, "
                "has_function_privilege('cv_runtime', p.oid, 'EXECUTE'), "
                "has_function_privilege('public', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_public', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_probe', p.oid, 'EXECUTE') "
                "FROM pg_proc p "
                "WHERE p.pronamespace='cv'::regnamespace "
                "AND p.oid::regprocedure::text = ANY(%s) ORDER BY 1",
                (["cv." + sig for sig in (*NEW_FUNCTIONS, *REPLACED_FUNCTIONS)],),
            ).fetchall()
            assert len(checked_procs) == len(NEW_FUNCTIONS) + len(REPLACED_FUNCTIONS)
            for name, owner, secdef, settings, runtime, public, web, probe in checked_procs:
                assert owner == "cv_guard" and secdef is True, name
                assert settings and "search_path=pg_catalog, cv" in settings, name
                assert (runtime, public, web, probe) == (True, False, False, False), name

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert _staff_user_columns(db) == columns_0063
            assert _end_reason_check(db) == constraint_0063
            assert _function_defs(db, REPLACED_FUNCTIONS) == defs_0063
            assert _acl_snapshot(db) == acls_0063
            assert db.execute(
                "SELECT (SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname = ANY(%s)), "
                "has_schema_privilege('cv_guard', 'cv', 'CREATE')",
                (list(NEW_FUNCTION_NAMES),),
            ).fetchone() == (0, False)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _staff_user_columns(db) == columns_0064
            assert _end_reason_check(db) == constraint_0064
            assert _function_defs(db, REPLACED_FUNCTIONS) == defs_0064
            assert _acl_snapshot(db) == acls_0064
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)

    # Confirm the legacy database fixture was untouched.
    with _connect(db_config, passwords, db_config.database) as legacy:
        assert _revision(legacy) == "0017_used_definition_seals"


def test_0064_password_change_populated_downgrade_preserves_users_and_converts_end_reason(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Exercise 0064_password_change_down.sql and re-upgrade on a populated scratch database.

    ``apps/api/migrations/env.py`` intentionally raises ``POPULATED_DOWNGRADE_FORBIDDEN`` whenever
    Alembic downgrades a database whose ``cv.agency`` table is non-empty, so this test verifies
    that guard first and then runs the SQL migration files directly as ``cv_migrator`` inside a
    transaction to prove data preservation and ``end_reason='password_change' -> 'revoked'``.
    """
    agency_id = uuid4()
    user_id = uuid4()
    live_session_id = uuid4()
    ended_session_id = uuid4()
    created_at = datetime(2026, 1, 1, 10, 0, 0, tzinfo=UTC)
    expires_at = datetime(2026, 1, 1, 18, 0, 0, tzinfo=UTC)
    fixed_revoked_at = datetime(2026, 1, 1, 11, 22, 33, 456789, tzinfo=UTC)
    live_digest = hashlib.sha256(b"synthetic-live-session").hexdigest()
    ended_digest = hashlib.sha256(b"synthetic-ended-session").hexdigest()

    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-pop-downgrade", "SYNTHETIC populated downgrade agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user("
                "tenant_id, id, login_name, credential_hash, active, display_name, "
                "password_change_required) VALUES(%s, %s, %s, %s, %s, %s, %s)",
                (
                    agency_id,
                    user_id,
                    "synthetic-pop-user",
                    FAKE_HASH,
                    True,
                    "Synthetic User",
                    True,
                ),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id, user_id, role, active, revision) "
                "VALUES(%s, %s, %s, %s, %s)",
                (agency_id, user_id, "recruiter", True, 1),
            )
            db.execute(
                "INSERT INTO cv.staff_session("
                "tenant_id, id, user_id, token_digest, expires_at, revoked_at, created_at, "
                "end_reason) VALUES(%s, %s, %s, %s, %s, %s, %s, %s)",
                (
                    agency_id,
                    live_session_id,
                    user_id,
                    live_digest,
                    expires_at,
                    None,
                    created_at,
                    None,
                ),
            )
            db.execute(
                "INSERT INTO cv.staff_session("
                "tenant_id, id, user_id, token_digest, expires_at, revoked_at, created_at, "
                "end_reason) VALUES(%s, %s, %s, %s, %s, %s, %s, %s)",
                (
                    agency_id,
                    ended_session_id,
                    user_id,
                    ended_digest,
                    expires_at,
                    fixed_revoked_at,
                    created_at,
                    "password_change",
                ),
            )
            db.commit()

        # Alembic's env.py refuses downgrades on populated databases by design.
        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)

        # Apply 0064_password_change_down.sql directly as cv_migrator in a transaction.
        _exec_sql_as_migrator(db_config, passwords, dbname, DOWN_SQL)
        with _connect(db_config, passwords, dbname) as db:
            assert not any(col[0] == "password_change_required" for col in _staff_user_columns(db))
            assert "password_change" not in _end_reason_check(db)
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)

            user_row = db.execute(
                "SELECT login_name, credential_hash, active, display_name "
                "FROM cv.staff_user WHERE tenant_id=%s AND id=%s",
                (agency_id, user_id),
            ).fetchone()
            assert user_row == ("synthetic-pop-user", FAKE_HASH, True, "Synthetic User")

            sessions = dict(
                (str(row[0]), (row[1], row[2]))
                for row in db.execute(
                    "SELECT id, revoked_at, end_reason FROM cv.staff_session "
                    "WHERE tenant_id=%s AND user_id=%s",
                    (agency_id, user_id),
                ).fetchall()
            )
            assert sessions[str(live_session_id)] == (None, None)
            assert sessions[str(ended_session_id)] == (fixed_revoked_at, "revoked")

            # Confirm the restored 0062 check constraint rejects 'password_change'.
            db.execute("SAVEPOINT sp_reject_pwchg")
            with pytest.raises(psycopg.errors.CheckViolation):
                db.execute(
                    "UPDATE cv.staff_session SET end_reason='password_change' "
                    "WHERE tenant_id=%s AND id=%s",
                    (agency_id, ended_session_id),
                )
            db.execute("ROLLBACK TO SAVEPOINT sp_reject_pwchg")

        # Re-applying 0064_password_change.sql succeeds cleanly and preserves every row.
        _exec_sql_as_migrator(db_config, passwords, dbname, UP_SQL)
        with _connect(db_config, passwords, dbname) as db:
            pw_cols = [
                col for col in _staff_user_columns(db) if col[0] == "password_change_required"
            ]
            assert pw_cols == [("password_change_required", "boolean", True, "false")]
            assert "'password_change'" in _end_reason_check(db)
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)

            user_after = db.execute(
                "SELECT login_name, credential_hash, active, display_name, "
                "password_change_required FROM cv.staff_user WHERE tenant_id=%s AND id=%s",
                (agency_id, user_id),
            ).fetchone()
            assert user_after == ("synthetic-pop-user", FAKE_HASH, True, "Synthetic User", False)

            sessions_after = dict(
                (str(row[0]), (row[1], row[2]))
                for row in db.execute(
                    "SELECT id, revoked_at, end_reason FROM cv.staff_session "
                    "WHERE tenant_id=%s AND user_id=%s",
                    (agency_id, user_id),
                ).fetchall()
            )
            assert sessions_after[str(live_session_id)] == (None, None)
            assert sessions_after[str(ended_session_id)] == (fixed_revoked_at, "revoked")
