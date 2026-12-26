"""Migration 0073_final_checks: upgrade, downgrade and re-upgrade on empty and populated DBs."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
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
    _exec_sql_as_migrator,
    _function_defs,
    _migrate,
    _revision,
    _scratch_database,
)
from .test_visible_work_migration import guard_owned, indexes, owned

PREDECESSOR = "0072_contact_match"
HEAD = "0073_final_checks"
MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "apps/api/migrations/versions"
UP_SQL = MIGRATIONS_DIR / "0073_final_checks.sql"
DOWN_SQL = MIGRATIONS_DIR / "0073_final_checks_down.sql"

REPLACED_FUNCTIONS = (
    "ai_job_claim_v1(uuid,bytea)",
    "ai_job_complete_v1(uuid,bytea,jsonb)",
    "application_move_v1(uuid,integer,cv.stage,text,uuid,integer)",
    "candidate_only_in_companies_v1(uuid,uuid[])",
    "candidate_validate_final()",
    "candidate_write_v2(text,uuid,integer,uuid,jsonb,jsonb)",
    "company_delete_v2(uuid,integer,integer,integer,uuid)",
)
NEW_FUNCTIONS = {
    "ai_job_lock_live_v1(uuid,bytea,text[])": False,
}
INDEXES = {
    "company_purge_candidate_pkey",
    "company_purge_candidate_candidate",
}


def _purge_candidate_table_state(db: psycopg.Connection[Any]) -> tuple[Any, ...] | None:
    return db.execute(
        "SELECT pg_get_userbyid(c.relowner),c.relrowsecurity,c.relforcerowsecurity,"
        "has_table_privilege('cv_guard',c.oid,'SELECT'),"
        "has_table_privilege('cv_guard',c.oid,'INSERT'),"
        "has_table_privilege('cv_guard',c.oid,'UPDATE'),"
        "has_table_privilege('cv_guard',c.oid,'DELETE'),"
        "has_table_privilege('public',c.oid,'SELECT'),"
        "has_table_privilege('cv_runtime',c.oid,'SELECT'),"
        "has_table_privilege('cv_public',c.oid,'SELECT'),"
        "has_table_privilege('cv_probe',c.oid,'SELECT') "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname='cv' AND c.relname='company_purge_candidate'"
    ).fetchone()


def test_0073_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            old_definitions, old_indexes = _function_defs(db, REPLACED_FUNCTIONS), indexes(db)
            old_owners = [owned(db, function) for function in REPLACED_FUNCTIONS]
            old_acl = _acl_snapshot(db)
            assert _purge_candidate_table_state(db) is None
            assert INDEXES.isdisjoint(old_indexes)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            new_definitions = _function_defs(db, REPLACED_FUNCTIONS)
            assert all(
                new != old for new, old in zip(new_definitions, old_definitions, strict=True)
            )
            assert [owned(db, function) for function in REPLACED_FUNCTIONS] == old_owners
            for function, runtime in NEW_FUNCTIONS.items():
                assert owned(db, function) == guard_owned(runtime=runtime), function
            assert _purge_candidate_table_state(db) == (
                "cv_migrator",
                True,
                True,
                True,
                True,
                False,
                False,
                False,
                False,
                False,
                False,
            )
            assert indexes(db) == old_indexes | INDEXES
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)
            new_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert _function_defs(db, REPLACED_FUNCTIONS) == old_definitions
            assert _acl_snapshot(db) == old_acl
            assert _purge_candidate_table_state(db) is None
            assert indexes(db) == old_indexes
            for function in NEW_FUNCTIONS:
                assert owned(db, function) is None

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _function_defs(db, REPLACED_FUNCTIONS) == new_definitions
            assert _acl_snapshot(db) == new_acl
            assert indexes(db) == old_indexes | INDEXES


def _seed_policies(db: psycopg.Connection[Any], tenant_id: Any, user_id: Any) -> dict[str, Any]:
    now = datetime.now(UTC)
    activated = now - timedelta(minutes=5)
    expires = now + timedelta(days=1)
    base: dict[str, Any] = {
        "synthetic_only": True,
        "production_approval": False,
        "clock": "database-utc",
        "candidate_policy_format": "candidate-role-v2",
        "description": "SYNTHETIC migration test policy",
    }
    extras: dict[str, dict[str, Any]] = {
        "source": {"candidate_source_kinds": ["staff_entry"]},
        "consent": {"candidate_consent_required": True},
        "retention": {
            "retention_seconds": 3600,
            "candidate_restore_allowed": True,
            "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
        },
        "erasure": {"candidate_erasure_allowed": True},
        "resource": {
            "contact_max_characters": 2000,
            "candidate_max_page_size": 200,
            "candidate_duplicate_limit": 5,
            "candidate_search_characters": 120,
        },
    }
    ids: dict[str, Any] = {}
    for kind, extra in extras.items():
        policy_id = uuid4()
        db.execute(
            "INSERT INTO cv.policy_version(tenant_id,id,kind,version,owner_user_id,owner_role,"
            "synthetic_only,activated_at,expires_at,definition) "
            "VALUES(%s,%s,%s,%s,%s,'workspace-admin',true,%s,%s,%s)",
            (
                tenant_id,
                policy_id,
                kind,
                f"synthetic-0073-{kind}",
                user_id,
                activated,
                expires,
                Jsonb({**base, **extra}),
            ),
        )
        ids[kind] = policy_id
    return ids


def test_0073_populated_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    agency_id = uuid4()
    user_id = uuid4()
    company_id = uuid4()
    position_id = uuid4()
    candidate_id = uuid4()
    scope_id = uuid4()
    application_id = uuid4()
    now = datetime.now(UTC)

    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,%s)",
                (agency_id, "synthetic-0073-pop", "SYNTHETIC 0073 populated agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active,"
                "display_name) VALUES(%s,%s,'synthetic-0073-admin',%s,true,'Synthetic Admin')",
                (agency_id, user_id, FAKE_HASH),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id,user_id,role,active,revision) "
                "VALUES(%s,%s,'admin',true,1)",
                (agency_id, user_id),
            )
            policies = _seed_policies(db, agency_id, user_id)
            db.execute(
                "INSERT INTO cv.company(tenant_id,id,name,revision) "
                "VALUES(%s,%s,'Công ty Mẫu 0073 (hư cấu)',1)",
                (agency_id, company_id),
            )
            db.execute(
                "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) "
                "VALUES(%s,%s,%s,'Vị trí Mẫu 0073 (hư cấu)',1)",
                (agency_id, position_id, company_id),
            )
            db.execute(
                "INSERT INTO cv.candidate(tenant_id,id,revision,removed_at) VALUES(%s,%s,1,NULL)",
                (agency_id, candidate_id),
            )
            db.execute(
                "INSERT INTO cv.privacy_scope(tenant_id,id,candidate_id,purpose_id,privacy_epoch,"
                "source_policy_id,consent_policy_id,retention_policy_id,erasure_policy_id,"
                "resource_policy_id,consent_at,consent_expires_at,revoked_at,synthetic) "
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
                    now + timedelta(hours=1),
                ),
            )
            db.execute(
                "INSERT INTO cv.candidate_profile_v2(tenant_id,candidate_id,current_scope_id,"
                "revision,archived_at) VALUES(%s,%s,%s,1,NULL)",
                (agency_id, candidate_id, scope_id),
            )
            db.execute(
                "INSERT INTO cv.application(tenant_id,scope_id,id,candidate_id,position_id,stage,"
                "revision) VALUES(%s,%s,%s,%s,%s,'received',1)",
                (agency_id, scope_id, application_id, candidate_id, position_id),
            )
            db.commit()

        def core_rows(db: psycopg.Connection[Any]) -> tuple[Any, ...]:
            row = db.execute(
                "SELECT (SELECT count(*) FROM cv.company WHERE id=%s),"
                "(SELECT count(*) FROM cv.position WHERE id=%s),"
                "(SELECT count(*) FROM cv.candidate WHERE id=%s),"
                "(SELECT count(*) FROM cv.privacy_scope WHERE id=%s),"
                "(SELECT count(*) FROM cv.candidate_profile_v2 WHERE candidate_id=%s),"
                "(SELECT count(*) FROM cv.application WHERE id=%s)",
                (company_id, position_id, candidate_id, scope_id, candidate_id, application_id),
            ).fetchone()
            assert row is not None
            return tuple(row)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert core_rows(db) == (1, 1, 1, 1, 1, 1)
            db.execute("SET LOCAL ROLE cv_guard")
            db.execute(
                "INSERT INTO cv.company_purge_candidate(tenant_id,scope_id,candidate_id,"
                "company_id) VALUES(%s,%s,%s,%s)",
                (agency_id, scope_id, candidate_id, uuid4()),
            )
            assert db.execute("SELECT count(*) FROM cv.company_purge_candidate").fetchone() == (1,)
            db.commit()

        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)

        _exec_sql_as_migrator(db_config, passwords, dbname, DOWN_SQL)
        with _connect(db_config, passwords, dbname) as db:
            assert _purge_candidate_table_state(db) is None
            assert owned(db, "ai_job_lock_live_v1(uuid,bytea,text[])") is None
            assert core_rows(db) == (1, 1, 1, 1, 1, 1)
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)

        _exec_sql_as_migrator(db_config, passwords, dbname, UP_SQL)
        with _connect(db_config, passwords, dbname) as db:
            assert _purge_candidate_table_state(db) is not None
            assert owned(db, "ai_job_lock_live_v1(uuid,bytea,text[])") == guard_owned(runtime=False)
            assert core_rows(db) == (1, 1, 1, 1, 1, 1)
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)
