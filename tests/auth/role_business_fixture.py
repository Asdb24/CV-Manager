"""Owned synthetic role-business fixtures; no purpose route or current grant seed."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
from alembic import command
from alembic.config import Config
from conftest import AuthWorkspace
from cv_api import candidates, companies, positions
from cv_foundation import database
from cv_foundation.candidate_contracts import candidate_constraints
from psycopg import sql
from psycopg.pq import TransactionStatus
from psycopg.types.json import Jsonb
from sqlalchemy import URL, create_engine
from sqlalchemy.pool import NullPool

HEAD = "0040_staff_role_business"
PREDECESSOR = "0039_staff_role_access"
FROZEN0040_SQL_SHA256 = "b147bc4342c1a619079fa8edd50977a7ae37e28c769b73a45095f0d08ef3e10f"
FAILED0040_FILES_SHA256 = {
    "0040_staff_role_business.py": (
        "3b9c897dc76f5200dcd4a8187e668d15ef9ef4a972f36dc607851f64e37b9d2c"
    ),
    "0040_staff_role_business.sql": FROZEN0040_SQL_SHA256,
    "0040_staff_role_business_down.sql": (
        "ed294fdb4ffabd7b508616d7328c7f9c4cdb30de2e2099c897c32008831be0b6"
    ),
    "BUSINESS0040_SMOKE_FREEZE_01.json": (
        "712c2731407dd4f97c780325e49b298be69050b11c1612d3eb6b99a1533774d4"
    ),
}


def failed0040_fixture_files() -> list[Path]:
    folder = Path(__file__).resolve().parent / "fixtures/role_access/failed0040_attempt01"
    manifest = json.loads((folder / "SHA256SUMS.json").read_bytes())
    assert manifest == {
        "kind": "FAILED_UNAPPLIED_0040_EXACT_BYTES",
        "files_sha256": FAILED0040_FILES_SHA256,
    }
    files = [folder / name for name in FAILED0040_FILES_SHA256]
    for path in files:
        assert hashlib.sha256(path.read_bytes()).hexdigest() == FAILED0040_FILES_SHA256[path.name]
    return files


def failed0040_fixture_sql() -> str:
    files = failed0040_fixture_files()
    source = next(p for p in files if p.name == "0040_staff_role_business.sql")
    return source.read_bytes().decode("utf-8")


def execute_failed0040_fixture(w: AuthWorkspace) -> None:
    """Historical failed SQL is evidence, never the active Alembic upgrade."""
    source = failed0040_fixture_sql()
    with w.connect("cv_migrator") as db:
        try:
            assert db.execute("SELECT session_user,current_user").fetchone() == (
                "cv_migrator",
                "cv_migrator",
            )
            db.execute(source, prepare=False)
        finally:
            # Also roll back if an unexpected success would otherwise advance DDL.
            db.rollback()
            assert db.info.transaction_status == TransactionStatus.IDLE


def headers(session: dict[str, Any], key: str | None = None) -> dict[str, str]:
    return {
        "Authorization": "Bearer " + str(session["token"]),
        "Idempotency-Key": key or str(uuid4()),
    }


def definitions(w: AuthWorkspace) -> dict[str, dict[str, Any]]:
    return {
        "source": {"candidate_source_kinds": ["staff_entry", "candidate_provided", "referral"]},
        "consent": {"candidate_consent_required": True},
        "retention": {
            "retention_seconds": 1800,
            "candidate_restore_allowed": True,
            "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
        },
        "erasure": {"candidate_erasure_allowed": True},
        "resource": {
            "contact_max_characters": 2000,
            "public_submission_quota": w.settings.resources.public_submission_quota,
            "max_pdf_bytes": w.settings.resources.max_pdf_bytes,
            "candidate_max_page_size": w.settings.resources.candidate_max_page_size,
            "candidate_duplicate_limit": w.settings.resources.candidate_duplicate_limit,
            "candidate_search_characters": w.settings.resources.candidate_search_characters,
        },
    }


def policy_body(kind: str, extra: dict[str, Any], *, legacy: bool = False) -> dict[str, Any]:
    return {
        "kind": kind,
        "version": "synthetic-role-" + uuid4().hex,
        "expires_at": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
        "definition": {
            "synthetic_only": True,
            "production_approval": False,
            "clock": "database-utc",
            "description": "SYNTHETIC role migration; no real onboarding approval",
            **({} if legacy else {"candidate_policy_format": "candidate-role-v2"}),
            **extra,
        },
    }


@dataclass(repr=False)
class BusinessFixture:
    admin: dict[str, Any]
    recruiter: dict[str, Any]
    body: dict[str, Any]


def bootstrap_business(w: AuthWorkspace) -> BusinessFixture:
    w.bootstrap()
    admin = w.login()
    login = "synthetic-business-" + uuid4().hex
    response = w.client.post(
        "/staff/v1/users",
        headers=headers(admin),
        json={"login_name": login, "password": w.password, "role": "recruiter"},
    )
    assert response.status_code == 200, response.json().get("code")
    recruiter = w.login(login)
    pins: dict[str, str] = {}
    for kind, extra in definitions(w).items():
        response = w.client.post(
            "/staff/v1/policies", headers=headers(admin), json=policy_body(kind, extra)
        )
        assert response.status_code == 200, response.json().get("code")
        pins[kind + "_policy_id"] = str(response.json()["policy_id"])
    return BusinessFixture(
        admin,
        recruiter,
        {
            "display_name": "Ứng viên SYNTHETIC",
            "email": "synthetic-role@example.invalid",
            "phone": "+84 (00) 123-456",
            "source_kind": "staff_entry",
            "source_description": "SYNTHETIC attributed source assertion",
            **pins,
            "consent_confirmed": True,
            "synthetic": True,
            "consent_expires_at": (datetime.now(UTC) + timedelta(minutes=15)).isoformat(),
        },
    )


def create_candidate(w: AuthWorkspace, f: BusinessFixture, **changes: Any) -> dict[str, Any]:
    response = w.client.post(
        "/staff/v1/candidates", headers=headers(f.recruiter), json={**f.body, **changes}
    )
    assert response.status_code == 201, response.json().get("code")
    return dict(response.json()["candidate"])


LEGACY_TABLES = (
    "candidate",
    "candidate_context",
    "candidate_assertion",
    "candidate_normalization",
    "candidate_change",
    "candidate_command",
    "privacy_scope",
    "contact_revision",
    "policy_version",
    "policy_revocation",
    "purpose_grant",
    "auth_grant_revision",
    "command_result",
    "company_change",
    "position_change",
    "rubric_change",
    "auth_command",
    "auth_audit",
)


def legacy_snapshot(w: AuthWorkspace) -> dict[str, Any]:
    result: dict[str, Any] = {}
    with w.connect() as db:
        for table in LEGACY_TABLES:
            row = db.execute(
                sql.SQL(
                    "SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),'["
                    "]'::jsonb) FROM {} x"
                ).format(sql.Identifier("cv", table))
            ).fetchone()
            assert row is not None
            result[table] = row[0]
    return result


def catalog_snapshot(w: AuthWorkspace) -> dict[str, Any]:
    """Stable logical catalogs/ACLs; omit statistics that change during reads."""
    queries = {
        "revision": "SELECT version_num FROM public.alembic_version ORDER BY version_num",
        "namespace": "SELECT nspname,pg_get_userbyid(nspowner),nspacl::text "
        "FROM pg_namespace WHERE nspname='cv'",
        "relations": "SELECT c.relname,c.relkind,pg_get_userbyid(c.relowner),c.relacl::text,"
        "c.relrowsecurity,c.relforcerowsecurity,c.relpersistence FROM pg_class c "
        "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='cv' ORDER BY c.relname",
        "columns": "SELECT c.relname,a.attname,a.attnum,a.attnotnull,"
        "format_type(a.atttypid,a.atttypmod),pg_get_expr(d.adbin,d.adrelid) "
        "FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid "
        "JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d "
        "ON (d.adrelid,d.adnum)=(a.attrelid,a.attnum) "
        "WHERE n.nspname='cv' AND a.attnum>0 AND NOT a.attisdropped "
        "ORDER BY c.relname,a.attnum",
        "functions": "SELECT p.oid::regprocedure::text,pg_get_userbyid(p.proowner),"
        "p.proacl::text,pg_get_functiondef(p.oid) FROM pg_proc p "
        "JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='cv' "
        "ORDER BY p.oid::regprocedure::text",
        "constraints": "SELECT c.conrelid::regclass::text,c.conname,c.convalidated,"
        "pg_get_constraintdef(c.oid) FROM pg_constraint c "
        "JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='cv' "
        "ORDER BY c.conrelid::regclass::text,c.conname",
        "policies": "SELECT p.polrelid::regclass::text,p.polname,p.polcmd,p.polpermissive,"
        "p.polroles::text,pg_get_expr(p.polqual,p.polrelid),"
        "pg_get_expr(p.polwithcheck,p.polrelid) FROM pg_policy p "
        "JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname='cv' ORDER BY p.polrelid::regclass::text,p.polname",
        "triggers": "SELECT t.tgrelid::regclass::text,t.tgname,t.tgenabled,"
        "pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid "
        "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='cv' "
        "ORDER BY t.tgrelid::regclass::text,t.tgname",
        "indexes": "SELECT i.indexrelid::regclass::text,i.indisvalid,i.indisready,"
        "pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid "
        "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='cv' "
        "ORDER BY i.indexrelid::regclass::text",
    }
    with w.connect() as db:
        return {name: db.execute(query).fetchall() for name, query in queries.items()}


def migration_lock_preconditions(w: AuthWorkspace) -> dict[str, Any]:
    # Exact source-owned relations from the frozen0040 LOCK. Read-only privileges;
    # neither change role grants nor retry the failed statement here.
    tables = [
        "candidate",
        "candidate_assertion",
        "candidate_change",
        "candidate_command",
        "candidate_context",
        "candidate_normalization",
        "contact_revision",
        "policy_version",
        "privacy_scope",
    ]
    with w.connect("cv_migrator") as db:
        identity = db.execute(
            "SELECT session_user,current_user,current_setting('server_version'),"
            "current_setting('lock_timeout'),current_setting('statement_timeout')"
        ).fetchone()
        rows = db.execute(
            "SELECT c.relname,pg_get_userbyid(c.relowner),c.relacl::text,"
            "has_table_privilege('cv_guard',c.oid,'SELECT'),"
            "has_table_privilege('cv_guard',c.oid,'INSERT'),"
            "has_table_privilege('cv_guard',c.oid,'UPDATE'),"
            "has_table_privilege('cv_guard',c.oid,'DELETE'),"
            "has_table_privilege('cv_guard',c.oid,'TRUNCATE'),"
            "has_table_privilege('cv_migrator',c.oid,'UPDATE'),"
            "has_table_privilege('cv_migrator',c.oid,'DELETE'),"
            "has_table_privilege('cv_migrator',c.oid,'TRUNCATE') "
            "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
            "WHERE n.nspname='cv' AND c.relname=ANY(%s) ORDER BY c.relname",
            (tables,),
        ).fetchall()
        db.execute("SET LOCAL ROLE cv_guard")
        guard = db.execute("SELECT session_user,current_user").fetchone()
    assert identity is not None and guard is not None and len(rows) == len(tables)
    return {"migration_identity": identity, "guard_identity": guard, "table_privileges": rows}


def upgrade(w: AuthWorkspace, revision: str = HEAD) -> None:
    # Explicit owned-fixture migration connection, bounded by its installed timeouts.
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=w.credentials["cv_migrator"],
            host=w.configuration.host,
            port=w.configuration.port,
            database=w.configuration.database,
        ),
        poolclass=NullPool,
        hide_parameters=True,
        connect_args={
            "options": f"-c statement_timeout={w.configuration.statement_timeout_ms} "
            f"-c lock_timeout={w.configuration.lock_timeout_ms}"
        },
    )
    try:
        with engine.begin() as connection:
            config = Config("apps/api/alembic.ini")
            config.attributes.update(connection=connection, direction="upgrade")
            command.upgrade(config, revision)
    finally:
        engine.dispose()


def split_frozen0040_first_create(w: AuthWorkspace) -> dict[str, Any]:
    """Execute exact source slices and ALWAYS rollback, never continue past error."""
    source = failed0040_fixture_sql()
    first = "CREATE TABLE cv.candidate_profile_v2 ("
    second = "CREATE TABLE cv.candidate_legacy_lineage_v2 ("
    assert source.count(first) == source.count(second) == 1
    start, end = source.index(first), source.index(second)
    assert start < end
    prefix, create = source[:start], source[start:end]
    assert prefix.rstrip().endswith("END $$;") and create.rstrip().endswith(");")
    assert prefix + create == source[:end]
    report: dict[str, Any] = {
        "source_sha256": FROZEN0040_SQL_SHA256,
        "prefix_sha256": hashlib.sha256(prefix.encode("utf-8")).hexdigest(),
        "first_create_sha256": hashlib.sha256(create.encode("utf-8")).hexdigest(),
        "prefix_byte_count": len(prefix.encode("utf-8")),
        "first_create_byte_count": len(create.encode("utf-8")),
        "prefix_completed": False,
        "first_create_completed": False,
        "error": None,
    }
    phase = "prefix"
    with w.connect("cv_migrator") as db:
        try:
            # No rewritten role/lock/DDL, added grants or ignored SQL failures.
            db.execute(prefix, prepare=False)
            report["prefix_completed"] = True
            report["prefix_identity"] = db.execute(
                "SELECT session_user,current_user,current_setting('lock_timeout'),"
                "current_setting('statement_timeout')"
            ).fetchone()
            report["prefix_locks"] = db.execute(
                "SELECT c.relname,l.mode,l.granted FROM pg_locks l "
                "JOIN pg_class c ON c.oid=l.relation "
                "JOIN pg_namespace n ON n.oid=c.relnamespace "
                "WHERE l.pid=pg_backend_pid() AND n.nspname='cv' "
                "AND l.mode='ShareRowExclusiveLock' ORDER BY c.relname"
            ).fetchall()
            report["references_privileges"] = db.execute(
                "SELECT c.relname,pg_get_userbyid(c.relowner),"
                "has_table_privilege(current_user,c.oid,'REFERENCES'),"
                "has_table_privilege('cv_migrator',c.oid,'REFERENCES') "
                "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                "WHERE n.nspname='cv' AND c.relname IN ('candidate','privacy_scope') "
                "ORDER BY c.relname"
            ).fetchall()
            phase = "first_create"
            db.execute(create, prepare=False)
            report["first_create_completed"] = True
        except psycopg.Error as error:
            # The test must require the exact phase/state/error, or fail. Capture
            # diagnostics first so independent rollback readbacks still execute.
            report["error"] = {
                "phase": phase,
                "sqlstate": error.sqlstate,
                "message_primary": error.diag.message_primary,
                "statement_position": error.diag.statement_position,
                "context": error.diag.context,
                "source_function": error.diag.source_function,
                "transaction_status": db.info.transaction_status.name,
            }
        finally:
            db.rollback()
            report["rollback_transaction_status"] = db.info.transaction_status.name
            assert db.info.transaction_status == TransactionStatus.IDLE
        report["identity_after_rollback"] = db.execute(
            "SELECT session_user,current_user"
        ).fetchone()
    return report


def assert_business_ownership_acl(w: AuthWorkspace) -> None:
    """Inspect every new relation/function against the intended owner and ACL boundary."""
    entrypoints = [
        "staff_require_v2",
        "company_authorize_v2",
        "company_owners_v2",
        "company_write_v2",
        "position_write_v2",
        "rubric_write_v2",
        "candidate_get_v2",
        "candidate_page_v2",
        "candidate_history_v2",
        "candidate_duplicates_v2",
        "candidate_metadata_v2",
        "candidate_write_v2",
        "command_resolve_legacy_v2",
        "auth_policy_list_v2",
        "auth_policy_write_v2",
    ]
    internal = [
        "candidate_history_record_v2",
        "candidate_policy_definition_v2",
        "candidate_policy_pins_v2",
        "candidate_profile_guard_v2",
        "candidate_read_cap_v2",
        "candidate_read_record_v2",
        "candidate_record_v2",
        "command_begin_v2",
        "command_finish_v2",
        "lock_scope_v2",
        "policy_read_obligation_v2",
        "policy_reads_validate_v2",
        "role_final_trigger_v2",
        "staff_role_obligation_v2",
        "staff_validate_final_v2",
    ]
    invoker = {
        "candidate_history_record_v2",
        "candidate_policy_definition_v2",
        "candidate_policy_pins_v2",
    }
    with w.connect() as db:
        functions = db.execute(
            "SELECT p.proname,pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,"
            "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
            "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
            "EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a "
            "WHERE a.grantee=0 AND a.privilege_type='EXECUTE') "
            "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
            "WHERE n.nspname='cv' AND p.proname=ANY(%s) ORDER BY p.proname",
            (entrypoints + internal,),
        ).fetchall()
        assert len(functions) == len(entrypoints) + len(internal) == 30
        for name, owner, definer, configuration, runtime, public, probe, everyone in functions:
            assert owner == "cv_guard", name
            assert definer is (name not in invoker), name
            assert "search_path=pg_catalog, cv" in configuration, name
            assert (runtime, public, probe, everyone) == (
                name in entrypoints,
                False,
                False,
                False,
            ), name
        tables = db.execute(
            "SELECT c.relname,pg_get_userbyid(c.relowner),c.relrowsecurity,c.relforcerowsecurity,"
            "has_table_privilege('cv_guard',c.oid,'SELECT') AND "
            "has_table_privilege('cv_guard',c.oid,'INSERT') AND "
            "has_table_privilege('cv_guard',c.oid,'UPDATE') AND "
            "has_table_privilege('cv_guard',c.oid,'DELETE'),"
            "has_table_privilege('cv_guard',c.oid,'REFERENCES'),"
            "has_table_privilege('cv_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRUNCATE'),"
            "has_table_privilege('cv_public',c.oid,'SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRUNCATE'),"
            "has_table_privilege('cv_probe',c.oid,'SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRUNCATE'),"
            "EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a "
            "WHERE a.grantee=0) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
            "WHERE n.nspname='cv' AND c.relname=ANY(%s) ORDER BY c.relname",
            (
                [
                    "candidate_profile_v2",
                    "candidate_legacy_lineage_v2",
                    "candidate_change_v2",
                    "command_result_v2",
                ],
            ),
        ).fetchall()
        assert len(tables) == 4
        for name, *properties in tables:
            assert properties == [
                "cv_migrator",
                True,
                True,
                True,
                False,
                False,
                False,
                False,
                False,
            ], name
        assert db.execute(
            "SELECT has_table_privilege('cv_guard','cv.candidate','REFERENCES'),"
            "has_table_privilege('cv_guard','cv.privacy_scope','REFERENCES')"
        ).fetchone() == (False, False)
        for table in ("candidate_context", "candidate_change", "candidate_command"):
            assert db.execute(
                "SELECT has_table_privilege('cv_runtime',%s,'SELECT')", ("cv." + table,)
            ).fetchone() == (False,)


def select_head(monkeypatch: Any) -> None:
    # Test-only predecessor harness pins are moved to the actual applied revision.
    for module in (database, companies, positions, candidates):
        monkeypatch.setattr(module, "SCHEMA_REVISION", HEAD)


@dataclass(repr=False)
class LegacyFixture:
    session: dict[str, Any]
    body: dict[str, Any]
    candidate: dict[str, Any]
    key: UUID


def seed_legacy(w: AuthWorkspace) -> LegacyFixture:
    """Exercise frozen0039 SQL, not the intentionally retired HTTP grant route."""
    w.bootstrap()
    admin = w.login()

    def old_policy(op: str, body: dict[str, Any]) -> dict[str, Any]:
        digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
        with w.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, admin["token"]))
            row = db.execute(
                "SELECT cv.auth_policy_write(%s,%s,%s,%s)", (op, uuid4(), digest, Jsonb(body))
            ).fetchone()
            assert row is not None
            db.execute("SET CONSTRAINTS ALL IMMEDIATE")
            db.execute("SELECT cv.auth_validate_transaction()")
        return dict(row[0])

    purpose = old_policy(
        "policy-activate", policy_body("purpose", {"candidate_enabled": True}, legacy=True)
    )["policy_id"]
    old_policy(
        "purpose-grant",
        {
            "user_id": admin["identity"]["user_id"],
            "purpose_id": purpose,
            "active": True,
            "expected_revision": 0,
        },
    )
    pins = {
        kind + "_policy_id": old_policy(
            "policy-activate",
            policy_body(kind, {**extra, "candidate_purpose_ids": [purpose]}, legacy=True),
        )["policy_id"]
        for kind, extra in definitions(w).items()
    }
    body = {
        "display_name": "SYNTHETIC preserved legacy",
        "email": "legacy@example.invalid",
        "phone": None,
        "source_kind": "staff_entry",
        "source_description": "SYNTHETIC actual legacy SQL writer",
        **pins,
        "consent_confirmed": True,
        "synthetic": True,
        "consent_expires_at": (datetime.now(UTC) + timedelta(minutes=15)).isoformat(),
    }
    key = uuid4()
    with w.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, admin["token"]))
        row = db.execute(
            "SELECT cv.candidate_write_v1('create',NULL,NULL,%s,%s,%s,%s)",
            (
                purpose,
                key,
                Jsonb(body),
                Jsonb(candidate_constraints(w.settings.resources).model_dump()),
            ),
        ).fetchone()
        assert row is not None
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    return LegacyFixture(admin, {**body, "purpose_id": purpose}, dict(row[0]["candidate"]), key)


def add_second_legacy_context(w: AuthWorkspace, f: LegacyFixture) -> None:
    """Operator-only synthetic ambiguity; all old rows remain byte-identical."""
    tenant = f.session["identity"]["tenant_id"]
    scope, contact, purpose, epoch = uuid4(), uuid4(), uuid4(), uuid4()
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.policy_version SELECT tenant_id,%s,kind,version||'-se"
            "cond',owner_user_id,"
            "owner_role,synthetic_only,activated_at,expires_at,definition FROM cv"
            ".policy_version WHERE id=%s",
            (purpose, f.body["purpose_id"]),
        )
        db.execute(
            "INSERT INTO cv.privacy_scope SELECT tenant_id,%s,candidate_id,%s,%s,"
            "source_policy_id,consent_policy_id,"
            "retention_policy_id,erasure_policy_id,resource_policy_id,consent_at,"
            "consent_expires_at,revoked_at,synthetic,created_at "
            "FROM cv.privacy_scope WHERE id=%s",
            (scope, purpose, epoch, f.candidate["scope_id"]),
        )
        db.execute(
            "INSERT INTO cv.contact_revision SELECT tenant_id,%s,%s,version,displ"
            "ay_name,email,phone,author_id "
            "FROM cv.contact_revision WHERE scope_id=%s",
            (scope, contact, f.candidate["scope_id"]),
        )
        db.execute(
            "INSERT INTO cv.candidate_assertion SELECT tenant_id,%s,%s,source_kin"
            "d,source_description,actor_id,created_at "
            "FROM cv.candidate_assertion WHERE scope_id=%s",
            (scope, contact, f.candidate["scope_id"]),
        )
        db.execute(
            "INSERT INTO cv.candidate_normalization SELECT tenant_id,%s,%s,name_k"
            "ey,email_key,phone_key,definition "
            "FROM cv.candidate_normalization WHERE scope_id=%s",
            (scope, contact, f.candidate["scope_id"]),
        )
        db.execute(
            "INSERT INTO cv.candidate_context VALUES(%s,%s,%s,%s,1,NULL)",
            (tenant, f.candidate["id"], purpose, scope),
        )
        db.execute(
            "INSERT INTO cv.candidate_change SELECT tenant_id,%s,candidate_id,%s,"
            "revision,actor_id,action,reason,%s,"
            "record||jsonb_build_object('scope_id',%s::uuid,'purpose_id',%s::uuid"
            ",'privacy_epoch',%s::uuid),observed_at "
            "FROM cv.candidate_change WHERE candidate_id=%s AND purpose_id=%s",
            (scope, purpose, epoch, scope, purpose, epoch, f.candidate["id"], f.body["purpose_id"]),
        )


def legacy_inventory(
    db: psycopg.Connection[Any], *, after: tuple[UUID, UUID] | None, limit: int
) -> list[dict[str, Any]]:
    """Protected, bounded ID/count inventory. No contacts, writes or guessed limits."""
    if db.execute("SELECT session_user").fetchone() != ("cv_migrator",):
        raise ValueError("MIGRATION_OPERATOR_REQUIRED")
    if type(limit) is not int or limit < 1:
        raise ValueError("EXPLICIT_POSITIVE_PAGE_REQUIRED")
    with db.transaction():
        db.execute("SET LOCAL ROLE cv_guard")
        rows = db.execute(
            "SELECT tenant_id,candidate_id,count(*) FROM cv.candidate_context "
            "WHERE (%s::uuid IS NULL OR (tenant_id,candidate_id)>(%s::uuid,%s::uuid)) "
            "GROUP BY tenant_id,candidate_id HAVING count(*)>1 ORDER BY tenant_id"
            ",candidate_id LIMIT %s",
            (
                after[0] if after else None,
                after[0] if after else None,
                after[1] if after else None,
                limit,
            ),
        ).fetchall()
        db.execute("RESET ROLE")
    return [{"tenant_id": str(t), "candidate_id": str(c), "context_count": n} for t, c, n in rows]
