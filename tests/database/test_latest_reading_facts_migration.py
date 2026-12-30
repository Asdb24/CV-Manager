"""Migration 0075_latest_reading_facts: upgrade, downgrade and re-upgrade on empty and populated
DBs."""

from __future__ import annotations

import hashlib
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
from .test_settled_work_migration import guard_owned, owned

PREDECESSOR = "0074_settled_work"
HEAD = "0075_latest_reading_facts"
MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "apps/api/migrations/versions"
UP_SQL = MIGRATIONS_DIR / "0075_latest_reading_facts.sql"
DOWN_SQL = MIGRATIONS_DIR / "0075_latest_reading_facts_down.sql"

REPLACED_FUNCTIONS = (
    "assessment_reviewable_v1(uuid,uuid)",
    "fact_review_usable_v1(cv.fact_review)",
)
# The new internal functions, and whether the API role may execute it directly.
NEW_FUNCTIONS = {
    "staff_pdf_parse_times_v1()": False,
    "upload_latest_reading_v1(cv.file_intent)": False,
}


def _review_rows(db: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    return db.execute(
        "SELECT tenant_id, scope_id, id, document_id, content_digest, definition_digest, "
        "item, revision, previous_id, decision, value, note, actor_id "
        "FROM cv.fact_review ORDER BY id"
    ).fetchall()


def _usability(db: psycopg.Connection[Any], scope_id: UUID) -> dict[UUID, bool]:
    rows = db.execute(
        "SELECT r.id, cv.fact_review_usable_v1(r) FROM cv.fact_review r "
        "WHERE r.scope_id=%s ORDER BY r.id",
        (scope_id,),
    ).fetchall()
    return {UUID(str(review_id)): bool(usable) for review_id, usable in rows}


def _reviewable_count(db: psycopg.Connection[Any], agency_id: UUID, scope_id: UUID) -> int:
    row = db.execute(
        "SELECT cv.assessment_reviewable_v1(%s, %s)",
        (agency_id, scope_id),
    ).fetchone()
    assert row is not None
    return int(row[0])


def test_0075_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            old_definitions = _function_defs(db, REPLACED_FUNCTIONS)
            old_owners = [owned(db, function) for function in REPLACED_FUNCTIONS]
            old_acl = _acl_snapshot(db)
            for function in NEW_FUNCTIONS:
                assert owned(db, function) is None, function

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
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)
            new_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert _function_defs(db, REPLACED_FUNCTIONS) == old_definitions
            assert _acl_snapshot(db) == old_acl
            for function in NEW_FUNCTIONS:
                assert owned(db, function) is None, function
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _function_defs(db, REPLACED_FUNCTIONS) == new_definitions
            assert _acl_snapshot(db) == new_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)


def test_0075_populated_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Exercise upgrade, direct SQL downgrade and re-upgrade on populated multi-reading reviews."""
    agency_id = uuid4()
    admin_id = uuid4()
    session_id = uuid4()
    candidate_id = uuid4()
    scope_id = uuid4()
    epoch_id = uuid4()
    intent_id = uuid4()
    document_id = uuid4()
    old_attempt_id = uuid4()
    new_attempt_id = uuid4()
    old_review_id = uuid4()
    new_review_id = uuid4()
    policies = {kind: uuid4() for kind in ("source", "consent", "retention", "erasure", "resource")}
    content_digest = "a" * 64
    old_definition = "1" * 64
    new_definition = "2" * 64
    session_digest = hashlib.sha256(b"synthetic-0075-session").hexdigest()

    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-0075-pop", "SYNTHETIC 0075 populated agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id, id, login_name, credential_hash, active) "
                "VALUES(%s, %s, %s, %s, true)",
                (agency_id, admin_id, "synthetic-0075-admin", FAKE_HASH),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id, user_id, role, active, revision) "
                "VALUES(%s, %s, 'admin', true, 1)",
                (agency_id, admin_id),
            )
            db.execute(
                "INSERT INTO cv.staff_session(tenant_id, id, user_id, token_digest, expires_at) "
                "VALUES(%s, %s, %s, %s, clock_timestamp() + interval '1 hour')",
                (agency_id, session_id, admin_id, session_digest),
            )
            inst_row = db.execute(
                "UPDATE cv.auth_installation SET state='initialized', tenant_id=%s, "
                "realm='local', realm_key='synthetic-0075-pop' WHERE singleton "
                "RETURNING instance_id",
                (agency_id,),
            ).fetchone()
            assert inst_row is not None
            instance_id = inst_row[0]
            for kind, policy_id in policies.items():
                db.execute(
                    "INSERT INTO cv.policy_version("
                    "tenant_id, id, kind, version, owner_user_id, owner_role, synthetic_only, "
                    "activated_at, expires_at, definition) "
                    "VALUES(%s, %s, %s, 'v1', %s, 'agency-admin', true, "
                    "clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 day', "
                    "'{}'::jsonb)",
                    (agency_id, policy_id, kind, admin_id),
                )
            db.execute(
                "INSERT INTO cv.candidate(tenant_id, id, revision, removed_at) "
                "VALUES(%s, %s, 1, NULL)",
                (agency_id, candidate_id),
            )
            db.execute(
                "INSERT INTO cv.privacy_scope("
                "tenant_id, id, candidate_id, purpose_id, privacy_epoch, "
                "source_policy_id, consent_policy_id, retention_policy_id, "
                "erasure_policy_id, resource_policy_id, consent_at, consent_expires_at, "
                "revoked_at, synthetic) "
                "VALUES(%s, %s, %s, NULL, %s, %s, %s, %s, %s, %s, "
                "clock_timestamp() - interval '1 minute', "
                "clock_timestamp() + interval '1 hour', NULL, true)",
                (
                    agency_id,
                    scope_id,
                    candidate_id,
                    epoch_id,
                    policies["source"],
                    policies["consent"],
                    policies["retention"],
                    policies["erasure"],
                    policies["resource"],
                ),
            )
            db.execute(
                "INSERT INTO cv.file_intent("
                "tenant_id, scope_id, id, object_key, purpose, state, byte_count, "
                "content_digest, expires_at, revision, storage_instance_id, "
                "storage_candidate_id, storage_epoch, storage_candidate_revision, "
                "storage_actor_id, storage_operation_key, storage_document_id, "
                "storage_scan_required, storage_integrity_verified_at) "
                "VALUES(%s, %s, %s, %s, 'resume', 'finalized', 128, %s, "
                "clock_timestamp() + interval '1 hour', 1, %s, %s, %s, 1, %s, %s, %s, "
                "false, clock_timestamp())",
                (
                    agency_id,
                    scope_id,
                    intent_id,
                    uuid4(),
                    content_digest,
                    instance_id,
                    candidate_id,
                    epoch_id,
                    admin_id,
                    uuid4(),
                    document_id,
                ),
            )
            db.execute(
                "INSERT INTO cv.staff_pdf_upload("
                "tenant_id, scope_id, intent_id, file_name, duplicate_allowed, "
                "page_count, version_number) "
                "VALUES(%s, %s, %s, 'synthetic.pdf', false, 1, 1)",
                (agency_id, scope_id, intent_id),
            )
            db.execute(
                "INSERT INTO cv.document_version("
                "tenant_id, scope_id, id, intent_id, version, content_digest, media_type, "
                "byte_count, source_at, integrity_verified_at, security_state, parser_state) "
                "VALUES(%s, %s, %s, %s, 1, %s, 'application/pdf', 128, "
                "clock_timestamp(), clock_timestamp(), 'not_required', 'pending')",
                (agency_id, scope_id, document_id, intent_id, content_digest),
            )
            db.execute(
                "INSERT INTO cv.staff_pdf_extraction("
                "tenant_id, scope_id, instance_id, content_digest, definition_digest, "
                "result_digest, result) VALUES "
                "(%s, %s, %s, %s, %s, %s, %s), "
                "(%s, %s, %s, %s, %s, %s, %s)",
                (
                    agency_id,
                    scope_id,
                    instance_id,
                    content_digest,
                    old_definition,
                    "c" * 64,
                    Jsonb({"assertions": [{"kind": "quantity"}, {"kind": "skill"}]}),
                    agency_id,
                    scope_id,
                    instance_id,
                    content_digest,
                    new_definition,
                    "d" * 64,
                    Jsonb({"assertions": [{"kind": "quantity"}, {"kind": "contact"}]}),
                ),
            )
            db.execute(
                "INSERT INTO cv.staff_pdf_parse_attempt("
                "tenant_id, scope_id, instance_id, id, document_id, document_revision, "
                "actor_id, session_id, definition_digest, deadline, state, error_code, closed_at) "
                "VALUES "
                "(%s, %s, %s, %s, %s, 1, %s, %s, %s, clock_timestamp() + interval '1 minute', "
                "'ready', NULL, clock_timestamp() - interval '1 minute'), "
                "(%s, %s, %s, %s, %s, 1, %s, %s, %s, clock_timestamp() + interval '1 minute', "
                "'ready', NULL, clock_timestamp())",
                (
                    agency_id,
                    scope_id,
                    instance_id,
                    old_attempt_id,
                    document_id,
                    admin_id,
                    session_id,
                    old_definition,
                    agency_id,
                    scope_id,
                    instance_id,
                    new_attempt_id,
                    document_id,
                    admin_id,
                    session_id,
                    new_definition,
                ),
            )
            db.execute(
                "INSERT INTO cv.fact_review("
                "tenant_id, scope_id, id, document_id, content_digest, definition_digest, "
                "item, revision, previous_id, decision, value, note, actor_id) VALUES "
                "(%s, %s, %s, %s, %s, %s, 1, 1, NULL, 'confirmed', NULL, NULL, %s), "
                "(%s, %s, %s, %s, %s, %s, 1, 1, NULL, 'confirmed', NULL, NULL, %s)",
                (
                    agency_id,
                    scope_id,
                    old_review_id,
                    document_id,
                    content_digest,
                    old_definition,
                    admin_id,
                    agency_id,
                    scope_id,
                    new_review_id,
                    document_id,
                    content_digest,
                    new_definition,
                    admin_id,
                ),
            )
            assert _usability(db, scope_id) == {old_review_id: True, new_review_id: True}
            assert _reviewable_count(db, agency_id, scope_id) == 1
            before_upgrade = _review_rows(db)
            db.commit()

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _review_rows(db) == before_upgrade
            assert _usability(db, scope_id) == {old_review_id: False, new_review_id: True}
            assert _reviewable_count(db, agency_id, scope_id) == 1

        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)

        _exec_sql_as_migrator(db_config, passwords, dbname, DOWN_SQL)
        with _connect(db_config, passwords, dbname) as db:
            assert owned(db, "upload_latest_reading_v1(cv.file_intent)") is None
            assert _review_rows(db) == before_upgrade
            assert _usability(db, scope_id) == {old_review_id: True, new_review_id: True}
            assert _reviewable_count(db, agency_id, scope_id) == 1
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)

        _exec_sql_as_migrator(db_config, passwords, dbname, UP_SQL)
        with _connect(db_config, passwords, dbname) as db:
            assert owned(db, "upload_latest_reading_v1(cv.file_intent)") == guard_owned(
                runtime=False
            )
            assert _review_rows(db) == before_upgrade
            assert _usability(db, scope_id) == {old_review_id: False, new_review_id: True}
            assert _reviewable_count(db, agency_id, scope_id) == 1
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard','cv','CREATE')"
            ).fetchone() == (False,)

            # The clock was two hours ahead at the old reading and has been corrected since.
            db.execute(
                "UPDATE cv.staff_pdf_parse_attempt "
                "SET closed_at=clock_timestamp()+interval '2 hours' "
                "WHERE id=%s",
                (old_attempt_id,),
            )
            assert _usability(db, scope_id) == {old_review_id: True, new_review_id: False}
            reread_id = uuid4()
            db.execute(
                "INSERT INTO cv.staff_pdf_parse_attempt("
                "tenant_id, scope_id, instance_id, id, document_id, document_revision, "
                "actor_id, session_id, definition_digest, deadline, state) "
                "SELECT tenant_id, scope_id, instance_id, %s, document_id, document_revision, "
                "actor_id, session_id, definition_digest, deadline, 'running' "
                "FROM cv.staff_pdf_parse_attempt WHERE id=%s",
                (reread_id, new_attempt_id),
            )
            db.execute(
                "UPDATE cv.staff_pdf_parse_attempt SET state='ready', closed_at=clock_timestamp() "
                "WHERE id=%s",
                (reread_id,),
            )
            assert _usability(db, scope_id) == {old_review_id: False, new_review_id: True}

    with _connect(db_config, passwords, db_config.database) as legacy:
        assert _revision(legacy) == "0017_used_definition_seals"
