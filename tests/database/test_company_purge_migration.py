"""Migration 0069_company_purge: upgrade, downgrade, re-upgrade and legacy advisory guard."""

from __future__ import annotations

import hashlib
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

PREDECESSOR = "0068_screening_no_cap"
HEAD = "0069_company_purge"
NEW_FUNCTIONS = (
    "candidate_only_in_companies_v1(uuid,uuid[])",
    "company_delete_preview_v1(uuid[])",
    "company_delete_v2(uuid,integer,integer,integer,uuid)",
)
NEW_FUNCTION_NAMES = (
    "candidate_only_in_companies_v1",
    "company_delete_preview_v1",
    "company_delete_v2",
)
GRANTED_DELETE_TABLES = (
    "job_source_version",
    "position_change",
    "recommendation_policy_version",
    "rubric_change",
    "rubric_definition",
    "rubric_engine_activation",
    "rubric_source_reference",
    "screening_run",
)


def test_0069_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert db.execute("SELECT to_regclass('cv.company_purge_context')").fetchone() == (
                None,
            )
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname = ANY(%s)",
                (list(NEW_FUNCTION_NAMES),),
            ).fetchone() == (0,)
            assert db.execute(
                "SELECT has_function_privilege("
                "'cv_runtime', 'cv.company_delete_v1(uuid,integer,uuid)', 'EXECUTE')"
            ).fetchone() == (True,)
            old_acl = _acl_snapshot(db)
            old_immutable = _function_defs(db, ("immutable_row()",))
            old_v1 = _function_defs(db, ("company_delete_v1(uuid,integer,uuid)",))

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert db.execute("SELECT to_regclass('cv.company_purge_context')").fetchone() != (
                None,
            )
            assert db.execute(
                "SELECT pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity, "
                "has_table_privilege('cv_runtime', c.oid, 'SELECT,INSERT,UPDATE,DELETE'), "
                "has_table_privilege('cv_public', c.oid, 'SELECT,INSERT,UPDATE,DELETE'), "
                "has_table_privilege('cv_probe', c.oid, 'SELECT,INSERT,UPDATE,DELETE'), "
                "has_table_privilege('cv_guard', c.oid, 'SELECT'), "
                "has_table_privilege('cv_guard', c.oid, 'INSERT'), "
                "has_table_privilege('cv_guard', c.oid, 'UPDATE'), "
                "has_table_privilege('cv_guard', c.oid, 'DELETE') "
                "FROM pg_class c WHERE c.oid='cv.company_purge_context'::regclass"
            ).fetchone() == (
                "cv_migrator",
                True,
                True,
                False,
                False,
                False,
                True,
                True,
                True,
                True,
            )
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname='company_delete_v1'"
            ).fetchone() == (0,)
            rows = db.execute(
                "SELECT n, pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig, "
                "has_function_privilege('public', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_runtime', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_public', p.oid, 'EXECUTE'), "
                "has_function_privilege('cv_probe', p.oid, 'EXECUTE') "
                "FROM unnest(%s::text[]) n JOIN pg_proc p ON p.oid=('cv.'||n)::regprocedure "
                "ORDER BY 1",
                (list((*NEW_FUNCTIONS, "immutable_row()")),),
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
                (
                    "immutable_row()",
                    "cv_guard",
                    True,
                    ["search_path=pg_catalog, cv"],
                    False,
                    False,
                    False,
                    False,
                ),
            ]
            for table in GRANTED_DELETE_TABLES:
                assert db.execute(
                    "SELECT has_table_privilege('cv_guard', %s, 'DELETE'), "
                    "has_table_privilege('cv_runtime', %s, 'DELETE'), "
                    "has_table_privilege('cv_public', %s, 'DELETE'), "
                    "has_table_privilege('cv_probe', %s, 'DELETE')",
                    (f"cv.{table}",) * 4,
                ).fetchone() == (True, False, False, False), table
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)
            new_defs = _function_defs(db, (*NEW_FUNCTIONS, "immutable_row()"))
            assert _function_defs(db, ("immutable_row()",)) != old_immutable
            new_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert db.execute("SELECT to_regclass('cv.company_purge_context')").fetchone() == (
                None,
            )
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND proname = ANY(%s)",
                (list(NEW_FUNCTION_NAMES),),
            ).fetchone() == (0,)
            assert _function_defs(db, ("company_delete_v1(uuid,integer,uuid)",)) == old_v1
            assert _function_defs(db, ("immutable_row()",)) == old_immutable
            assert _acl_snapshot(db) == old_acl
            assert db.execute(
                "SELECT has_table_privilege('cv_guard', 'cv.screening_run', 'DELETE'), "
                "has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False, False)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _function_defs(db, (*NEW_FUNCTIONS, "immutable_row()")) == new_defs
            assert _acl_snapshot(db) == new_acl
            assert db.execute(
                "SELECT has_schema_privilege('cv_guard', 'cv', 'CREATE')"
            ).fetchone() == (False,)


def test_0069_upgrade_keeps_existing_rows(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    agency_id = uuid4()
    admin_id = uuid4()
    company_id = uuid4()
    position_id = uuid4()
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-0069-upgrade", "SYNTHETIC 0069 upgrade agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id, id, login_name, credential_hash, active) "
                "VALUES(%s, %s, %s, %s, true)",
                (agency_id, admin_id, "synthetic-0069-admin", FAKE_HASH),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id, user_id, role, active, revision) "
                "VALUES(%s, %s, 'admin', true, 1)",
                (agency_id, admin_id),
            )
            db.execute(
                "INSERT INTO cv.company(tenant_id, id, name, revision) VALUES(%s, %s, %s, 1)",
                (agency_id, company_id, "SYNTHETIC existing company"),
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
                    Jsonb({"id": str(company_id), "name": "SYNTHETIC existing company"}),
                ),
            )
            db.execute(
                "INSERT INTO cv.position(tenant_id, id, company_id, title, revision) "
                "VALUES(%s, %s, %s, 'SYNTHETIC existing position', 1)",
                (agency_id, position_id, company_id),
            )
            db.commit()

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert db.execute(
                "SELECT (SELECT count(*) FROM cv.company),"
                "(SELECT count(*) FROM cv.position),"
                "(SELECT count(*) FROM cv.company_change)"
            ).fetchone() == (1, 1, 1)

        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)


def test_0069_legacy_advisory_manifest_refuses_without_losing_rows(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    agency_id = uuid4()
    admin_id = uuid4()
    session_id = uuid4()
    company_id = uuid4()
    position_id = uuid4()
    jd_id = uuid4()
    candidate_id = uuid4()
    scope_id = uuid4()
    profile_id = uuid4()
    application_id = uuid4()
    manifest_id = uuid4()
    proof = "synthetic-0069-advisory-" + uuid4().hex
    proof_digest = hashlib.sha256(proof.encode("utf-8")).hexdigest()
    digest = "a" * 64
    policies = {kind: uuid4() for kind in ("source", "consent", "retention", "erasure", "resource")}

    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            db.execute(
                "INSERT INTO cv.agency(id, realm_key, name) VALUES(%s, %s, %s)",
                (agency_id, "synthetic-0069-advisory", "SYNTHETIC 0069 advisory agency"),
            )
            db.execute(
                "INSERT INTO cv.staff_user(tenant_id, id, login_name, credential_hash, active) "
                "VALUES(%s, %s, %s, %s, true)",
                (agency_id, admin_id, "synthetic-0069-advisory-admin", FAKE_HASH),
            )
            db.execute(
                "INSERT INTO cv.membership(tenant_id, user_id, role, active, revision) "
                "VALUES(%s, %s, 'admin', true, 1)",
                (agency_id, admin_id),
            )
            db.execute(
                "INSERT INTO cv.staff_session(tenant_id, id, user_id, token_digest, expires_at) "
                "VALUES(%s, %s, %s, %s, clock_timestamp() + interval '1 hour')",
                (agency_id, session_id, admin_id, proof_digest),
            )
            inst_row = db.execute(
                "UPDATE cv.auth_installation SET state='initialized', tenant_id=%s, "
                "realm='local', realm_key='synthetic-0069-advisory' WHERE singleton "
                "RETURNING instance_id",
                (agency_id,),
            ).fetchone()
            assert inst_row is not None
            instance_id = inst_row[0]
            db.execute(
                "INSERT INTO cv.auth_session(tenant_id, session_id, instance_id) "
                "VALUES(%s, %s, %s)",
                (agency_id, session_id, instance_id),
            )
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
                "INSERT INTO cv.company(tenant_id, id, name, revision) VALUES(%s, %s, %s, 1)",
                (agency_id, company_id, "SYNTHETIC advisory company"),
            )
            db.execute(
                "INSERT INTO cv.position(tenant_id, id, company_id, title, revision) "
                "VALUES(%s, %s, %s, 'SYNTHETIC advisory position', 1)",
                (agency_id, position_id, company_id),
            )
            db.execute(
                "INSERT INTO cv.jd_version("
                "tenant_id, id, position_id, version, content, content_digest, author_id) "
                "VALUES(%s, %s, %s, 1, 'SYNTHETIC legacy JD', %s, %s)",
                (agency_id, jd_id, position_id, digest, admin_id),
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
                    uuid4(),
                    policies["source"],
                    policies["consent"],
                    policies["retention"],
                    policies["erasure"],
                    policies["resource"],
                ),
            )
            db.execute(
                "INSERT INTO cv.profile_revision("
                "tenant_id, scope_id, id, version, previous_id, factual_content, "
                "factual_digest, author_id, reason) "
                "VALUES(%s, %s, %s, 1, NULL, '{}'::jsonb, %s, %s, 'SYNTHETIC')",
                (agency_id, scope_id, profile_id, digest, admin_id),
            )
            db.execute(
                "INSERT INTO cv.application("
                "tenant_id, scope_id, id, candidate_id, position_id, stage, revision) "
                "VALUES(%s, %s, %s, %s, %s, 'received', 1)",
                (agency_id, scope_id, application_id, candidate_id, position_id),
            )
            db.execute(
                "INSERT INTO cv.advisory_manifest("
                "tenant_id, scope_id, id, application_id, position_id, profile_id, jd_id, "
                "input_digest, model_digest, tokenizer_digest, rule_digest, template_digest, "
                "config_digest, manifest_digest, definition, approved_by, expires_at) "
                "VALUES(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, '{}'::jsonb, "
                "%s, clock_timestamp() + interval '1 hour')",
                (
                    agency_id,
                    scope_id,
                    manifest_id,
                    application_id,
                    position_id,
                    profile_id,
                    jd_id,
                    digest,
                    digest,
                    digest,
                    digest,
                    digest,
                    digest,
                    digest,
                    admin_id,
                ),
            )
            db.commit()

            def snapshot() -> tuple[int, ...]:
                row = db.execute(
                    "SELECT (SELECT count(*) FROM cv.company),"
                    "(SELECT count(*) FROM cv.position),"
                    "(SELECT count(*) FROM cv.jd_version),"
                    "(SELECT count(*) FROM cv.application),"
                    "(SELECT count(*) FROM cv.advisory_manifest),"
                    "(SELECT count(*) FROM cv.candidate),"
                    "(SELECT count(*) FROM cv.privacy_scope),"
                    "(SELECT count(*) FROM cv.profile_revision),"
                    "(SELECT count(*) FROM cv.company_purge_context)"
                ).fetchone()
                assert row is not None
                return tuple(int(value) for value in row)

            before = snapshot()
            assert before == (1, 1, 1, 1, 1, 1, 1, 1, 0)

        with _connect(db_config, passwords, dbname, role="cv_runtime") as runtime_db:
            runtime_db.execute("SELECT cv.auth_bind(%s, %s)", (instance_id, proof))
            with pytest.raises(psycopg.Error, match="COMPANY_PURGE_UNSUPPORTED") as refused:
                runtime_db.execute(
                    "SELECT cv.company_delete_v2(%s,%s,%s,%s,%s)",
                    (company_id, 1, 1, 1, uuid4()),
                )
            assert refused.value.sqlstate == "P0712"
            runtime_db.rollback()

        with _connect(db_config, passwords, dbname) as db:
            after = db.execute(
                "SELECT (SELECT count(*) FROM cv.company),"
                "(SELECT count(*) FROM cv.position),"
                "(SELECT count(*) FROM cv.jd_version),"
                "(SELECT count(*) FROM cv.application),"
                "(SELECT count(*) FROM cv.advisory_manifest),"
                "(SELECT count(*) FROM cv.candidate),"
                "(SELECT count(*) FROM cv.privacy_scope),"
                "(SELECT count(*) FROM cv.profile_revision),"
                "(SELECT count(*) FROM cv.company_purge_context)"
            ).fetchone()
            assert after == before
