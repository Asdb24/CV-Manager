"""Migration 0063_rubric_health lifecycle, ACL, visibility, and Unknown SQL tests."""

from __future__ import annotations

import hashlib
import json
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from alembic import command
from alembic.config import Config
from cv_foundation.report_contracts import RubricHealthAggregate
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.rubric_health import analyze_rubric_health
from cv_foundation.scoring import score as score_rubric
from cv_foundation.settings import DatabaseTestSettings
from psycopg import sql
from psycopg.types.json import Jsonb
from sqlalchemy import URL, create_engine
from sqlalchemy.pool import NullPool

PREDECESSOR = "0062_staff_sessions"
HEAD = "0063_rubric_health"
FAKE_HASH = "$argon2id$v=19$m=65536,t=3,p=4$c3ludGhldGlj$c3ludGhldGlj"
DIGEST = "a" * 64


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _connect_db(
    config: DatabaseTestSettings, passwords: dict[str, str], dbname: str, role: str
) -> psycopg.Connection[Any]:
    return psycopg.connect(
        host=config.host,
        port=config.port,
        dbname=dbname,
        user=role,
        password=passwords[role],
        connect_timeout=config.connect_timeout_seconds,
        options=f"-c statement_timeout={config.statement_timeout_ms} "
        f"-c lock_timeout={config.lock_timeout_ms}",
    )


def _migrate(
    config: DatabaseTestSettings,
    passwords: dict[str, str],
    dbname: str,
    direction: str,
    revision: str,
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
        poolclass=NullPool,
        hide_parameters=True,
    )
    try:
        with engine.begin() as connection:
            alembic_cfg = Config("apps/api/alembic.ini")
            alembic_cfg.attributes.update(connection=connection, direction=direction)
            if direction == "upgrade":
                command.upgrade(alembic_cfg, revision)
            else:
                command.downgrade(alembic_cfg, revision)
    finally:
        engine.dispose()


@contextmanager
def disposable_db(
    db_config: DatabaseTestSettings,
    passwords: dict[str, str],
    *,
    revision: str = HEAD,
) -> Iterator[str]:
    suffix = secrets.token_hex(8).translate(str.maketrans("0123456789", "ghijklmnop"))
    dbname = "cv_phase03_rh_" + suffix
    admin = psycopg.connect(
        host=db_config.host,
        port=db_config.port,
        dbname="postgres",
        user="cv_cluster_admin",
        password=passwords["cv_cluster_admin"],
        autocommit=True,
    )
    admin.execute(sql.SQL("CREATE DATABASE {} OWNER cv_migrator").format(sql.Identifier(dbname)))
    try:
        _migrate(db_config, passwords, dbname, "upgrade", revision)
        yield dbname
    finally:
        admin.execute(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
            "WHERE datname=%s AND pid<>pg_backend_pid()",
            (dbname,),
        )
        admin.execute(sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(dbname)))
        admin.close()


def _acl_snapshot(db: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    return db.execute(
        "SELECT p.oid::regprocedure::text,pg_get_userbyid(p.proowner),p.prosecdef,"
        "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
        "has_function_privilege('public',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_probe',p.oid,'EXECUTE') "
        "FROM pg_proc p WHERE p.pronamespace='cv'::regnamespace ORDER BY 1"
    ).fetchall()


def test_0063_upgrade_downgrade_reupgrade_and_acl(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with disposable_db(db_config, passwords, revision=PREDECESSOR) as dbname:
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            before_acl = _acl_snapshot(db)
        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            assert db.execute("SELECT version_num FROM public.alembic_version").fetchone() == (
                HEAD,
            )
            fn = db.execute(
                "SELECT pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,"
                "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
                "has_function_privilege('public',p.oid,'EXECUTE'),"
                "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
                "has_function_privilege('cv_probe',p.oid,'EXECUTE'),"
                "has_schema_privilege('cv_guard','cv','CREATE') "
                "FROM pg_proc p WHERE p.oid='cv.rubric_health_v1(uuid)'::regprocedure"
            ).fetchone()
            assert fn is not None
            owner, secdef, cfg, rt, pub, web, probe, create_priv = fn
            assert owner == "cv_guard" and secdef is True
            assert cfg and "search_path=pg_catalog, cv" in cfg
            assert (rt, pub, web, probe, create_priv) == (True, False, False, False, False)
            fn_def = db.execute(
                "SELECT pg_get_functiondef('cv.rubric_health_v1(uuid)'::regprocedure)"
            ).fetchone()
            assert fn_def is not None and "staff_require_v2('candidate.read')" in fn_def[0]
            head_acl = _acl_snapshot(db)

        # Item 14: CREATE FUNCTION (not OR REPLACE) must fail if applied twice without downgrade.
        sql_0063 = Path("apps/api/migrations/versions/0063_rubric_health.sql").read_text("utf-8")
        with _connect_db(db_config, passwords, dbname, "cv_migrator") as db:
            with pytest.raises(psycopg.Error) as dup_err:
                db.execute(sql_0063)
            assert dup_err.value.sqlstate == "42723"
            db.rollback()

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            assert db.execute("SELECT version_num FROM public.alembic_version").fetchone() == (
                PREDECESSOR,
            )
            assert db.execute(
                "SELECT count(*) FROM pg_proc "
                "WHERE pronamespace='cv'::regnamespace AND proname='rubric_health_v1'"
            ).fetchone() == (0,)
            assert _acl_snapshot(db) == before_acl

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            assert db.execute("SELECT version_num FROM public.alembic_version").fetchone() == (
                HEAD,
            )
            assert _acl_snapshot(db) == head_acl


def _rubric_definition(jd_id: UUID, title: str) -> dict[str, Any]:
    levels = [{"level": n, "description": f"Mức {n}", "duration": None} for n in range(1, 6)]
    return {
        "title": title,
        "jd_id": str(jd_id),
        "calculation": "ordinal-1-5-unknown-v1",
        "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
        "rounding": "half_up_once_two_decimal_places",
        "criteria": [
            {
                "key": "backend",
                "title": "Kỹ năng Backend",
                "description": "Xây dựng dịch vụ máy chủ",
                "feature_kind": "job_requirement",
                "weight": "60",
                "levels": levels,
                "evidence_requirement": "Dự án thực tế trên CV",
                "source_ids": [],
                "mandatory": {"kind": "minimum_level", "level": 3},
            },
            {
                "key": "sql",
                "title": "PostgreSQL",
                "description": "Thiết kế lược đồ và truy vấn",
                "feature_kind": "job_requirement",
                "weight": "40",
                "levels": levels,
                "evidence_requirement": "Kinh nghiệm cơ sở dữ liệu",
                "source_ids": [],
                "mandatory": None,
            },
        ],
        "policy": {
            "intervals": [
                {
                    "lower": "1",
                    "upper": "2.5",
                    "lower_closed": True,
                    "upper_closed": False,
                    "recommendation": "loai",
                },
                {
                    "lower": "2.5",
                    "upper": "4",
                    "lower_closed": True,
                    "upper_closed": False,
                    "recommendation": "xem_xet",
                },
                {
                    "lower": "4",
                    "upper": "5",
                    "lower_closed": True,
                    "upper_closed": True,
                    "recommendation": "tot",
                },
            ],
            "mandatory_fail": "loai",
            "mandatory_unknown": "pending",
            "weighted_unknown": "pending",
            "missing_policy": "pending",
            "precedence": "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
        },
        "declared_engine": None,
    }


def _seed_tenant(
    db: psycopg.Connection[Any],
    *,
    label: str,
    instance_id: UUID | None = None,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    end = now + timedelta(days=7)
    tenant = uuid4()
    user = uuid4()
    admin_user = uuid4()
    session_id = uuid4()
    admin_session_id = uuid4()
    proof = f"synthetic-proof-{label}-{uuid4().hex}"
    admin_proof = f"synthetic-admin-{label}-{uuid4().hex}"
    db.execute(
        "INSERT INTO cv.agency VALUES(%s,%s,%s,%s)",
        (tenant, f"synthetic-{label}", f"SYNTHETIC Agency {label}", now),
    )
    db.execute(
        "INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active,created_at) "
        "VALUES(%s,%s,%s,%s,true,%s),(%s,%s,%s,%s,true,%s)",
        (
            tenant,
            user,
            f"synthetic-{label}",
            FAKE_HASH,
            now,
            tenant,
            admin_user,
            f"synthetic-admin-{label}",
            FAKE_HASH,
            now,
        ),
    )
    db.execute(
        "INSERT INTO cv.membership VALUES(%s,%s,'recruiter',true,1),(%s,%s,'admin',true,1)",
        (tenant, user, tenant, admin_user),
    )
    db.execute(
        "INSERT INTO cv.staff_session(tenant_id,id,user_id,token_digest,expires_at,created_at) "
        "VALUES(%s,%s,%s,%s,%s,%s),(%s,%s,%s,%s,%s,%s)",
        (
            tenant,
            session_id,
            user,
            _sha256(proof),
            end,
            now,
            tenant,
            admin_session_id,
            admin_user,
            _sha256(admin_proof),
            end,
            now,
        ),
    )
    if instance_id is not None:
        db.execute(
            "UPDATE cv.auth_installation SET instance_id=%s,tenant_id=%s,state='initialized',"
            "policy=%s WHERE singleton",
            (
                instance_id,
                tenant,
                Jsonb({"staff_limit": 20, "session_limit": 5, "session_ttl_seconds": 3600}),
            ),
        )
        db.execute(
            "INSERT INTO cv.auth_session(tenant_id,session_id,instance_id) "
            "VALUES(%s,%s,%s),(%s,%s,%s)",
            (tenant, session_id, instance_id, tenant, admin_session_id, instance_id),
        )
    policies: dict[str, UUID] = {}
    for kind in ("purpose", "source", "consent", "retention", "erasure", "resource"):
        pid = uuid4()
        policies[kind] = pid
        db.execute(
            "INSERT INTO cv.policy_version VALUES(%s,%s,%s,%s,%s,%s,true,%s,%s,%s)",
            (
                tenant,
                pid,
                kind,
                "synthetic-v1",
                user,
                "workspace-admin",
                now,
                end,
                Jsonb(
                    {"synthetic": True, "candidate_erasure_allowed": True}
                    if kind == "erasure"
                    else {"synthetic": True}
                ),
            ),
        )
    db.execute(
        "INSERT INTO cv.purpose_grant VALUES(%s,%s,%s,true),(%s,%s,%s,true)",
        (tenant, user, policies["purpose"], tenant, admin_user, policies["purpose"]),
    )
    company = uuid4()
    position = uuid4()
    jd = uuid4()
    rubric_v1 = uuid4()
    rubric_v2 = uuid4()
    db.execute(
        "INSERT INTO cv.company(tenant_id,id,name,revision,removed_at) VALUES(%s,%s,%s,1,NULL)",
        (tenant, company, f"Công ty Mẫu {label} (hư cấu)"),
    )
    db.execute(
        "INSERT INTO cv.position(tenant_id,id,company_id,title,revision,removed_at) "
        "VALUES(%s,%s,%s,%s,1,NULL)",
        (tenant, position, company, "Kỹ sư Backend"),
    )
    db.execute(
        "INSERT INTO cv.jd_version(tenant_id,id,position_id,version,content,content_digest,"
        "author_id,created_at,source,status,approved_by,definition_digest) "
        "VALUES(%s,%s,%s,1,%s,%s,%s,%s,'synthetic','approved',%s,%s)",
        (tenant, jd, position, "JD tổng hợp", _sha256("jd"), user, now, user, _sha256("jd-def")),
    )
    for rid, ver, prev, title in (
        (rubric_v1, 1, None, "Bộ tiêu chí v1"),
        (rubric_v2, 2, rubric_v1, "Bộ tiêu chí v2"),
    ):
        defn = _rubric_definition(jd, title)
        db.execute(
            "INSERT INTO cv.rubric_definition(tenant_id,id,position_id,version,previous_id,"
            "jd_id,policy_id,definition,definition_digest,reviewed_warnings,status,author_id,"
            "approved_by,created_at) VALUES(%s,%s,%s,%s,%s,%s,NULL,%s,%s,'[]'::jsonb,'approved',"
            "%s,%s,%s)",
            (tenant, rid, position, ver, prev, jd, Jsonb(defn), _sha256(title), user, user, now),
        )
    db.execute(
        "UPDATE cv.position SET current_jd_id=%s,current_rubric_definition_id=%s "
        "WHERE (tenant_id,id)=(%s,%s)",
        (jd, rubric_v2, tenant, position),
    )
    return {
        "tenant": tenant,
        "user": user,
        "proof": proof,
        "admin_proof": admin_proof,
        "session_id": session_id,
        "policies": policies,
        "company": company,
        "position": position,
        "jd": jd,
        "rubric_v1": rubric_v1,
        "rubric_v2": rubric_v2,
    }


def _add_application(
    db: psycopg.Connection[Any],
    env: dict[str, Any],
    *,
    name: str,
    rubric_id: UUID,
    removed: bool = False,
    archived_candidate: bool = False,
    revoked_consent: bool = False,
    expired_consent: bool = False,
) -> tuple[UUID, UUID, UUID]:
    now = datetime.now(UTC)
    consent_at = now - timedelta(hours=2) if expired_consent else now
    end = now - timedelta(minutes=5) if expired_consent else now + timedelta(days=6)
    t = env["tenant"]
    u = env["user"]
    p = env["policies"]
    cand, scope, app_id, contact = uuid4(), uuid4(), uuid4(), uuid4()
    db.execute("INSERT INTO cv.candidate VALUES(%s,%s,1,NULL)", (t, cand))
    db.execute(
        "INSERT INTO cv.privacy_scope(tenant_id,id,candidate_id,purpose_id,privacy_epoch,"
        "source_policy_id,consent_policy_id,retention_policy_id,erasure_policy_id,"
        "resource_policy_id,consent_at,consent_expires_at,revoked_at,synthetic) "
        "VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,true)",
        (
            t,
            scope,
            cand,
            p["purpose"],
            uuid4(),
            p["source"],
            p["consent"],
            p["retention"],
            p["erasure"],
            p["resource"],
            consent_at,
            end,
            now if revoked_consent else None,
        ),
    )
    db.execute(
        "INSERT INTO cv.contact_revision VALUES(%s,%s,%s,1,%s,%s,NULL,%s)",
        (t, scope, contact, name, f"{cand.hex[:8]}@example.invalid", u),
    )
    db.execute(
        "INSERT INTO cv.candidate_assertion(tenant_id,scope_id,contact_id,"
        "source_kind,source_description,actor_id) VALUES(%s,%s,%s,'staff_entry','synthetic',%s)",
        (t, scope, contact, u),
    )
    db.execute(
        "INSERT INTO cv.candidate_profile_v2(tenant_id,candidate_id,current_scope_id,"
        "archived_at,revision) VALUES(%s,%s,%s,%s,1)",
        (t, cand, scope, now if archived_candidate else None),
    )
    db.execute(
        "INSERT INTO cv.application(tenant_id,scope_id,id,candidate_id,position_id,"
        "stage,revision,removed_at,jd_id,rubric_definition_id) "
        "VALUES(%s,%s,%s,%s,%s,'evaluating',1,%s,%s,%s)",
        (t, scope, app_id, cand, env["position"], now if removed else None, env["jd"], rubric_id),
    )
    return cand, scope, app_id


def _add_proposal(
    db: psycopg.Connection[Any],
    env: dict[str, Any],
    scope: UUID,
    app_id: UUID,
    rubric_id: UUID,
    levels: dict[str, int | None],
    *,
    secret_quote: str,
) -> UUID:
    now = datetime.now(UTC)
    t = env["tenant"]
    job_id, prop_id = uuid4(), uuid4()
    db.execute(
        "INSERT INTO cv.ai_assessment_job(tenant_id,scope_id,id,application_id,position_id,"
        "rubric_definition_id,source_document_id,source_version,state,error_code,runner_id,"
        "runner_digest,created_by,created_at,started_at,finished_at) "
        "VALUES(%s,%s,%s,%s,%s,%s,%s,1,'completed',NULL,%s,%s,%s,%s,%s,%s)",
        (
            t,
            scope,
            job_id,
            app_id,
            env["position"],
            rubric_id,
            uuid4(),
            uuid4(),
            DIGEST,
            env["user"],
            now,
            now,
            now,
        ),
    )
    criteria = []
    for key in ("backend", "sql"):
        lvl = levels[key]
        criteria.append(
            {
                "criterion_key": key,
                "level": lvl,
                "reason": "scored" if lvl is not None else "no_quotes",
                "status": "MATCH" if lvl is not None else "NOT_SHOWN",
                "probabilities": (
                    {"1": 0.1, "2": 0.1, "3": 0.2, "4": 0.5, "5": 0.1} if lvl is not None else None
                ),
                "quotes": (
                    [
                        {
                            "page": 1,
                            "start": 0,
                            "end": len(secret_quote),
                            "text": secret_quote,
                            "kind": "SUPPORTED",
                        }
                    ]
                    if lvl is not None
                    else []
                ),
                "jd_keywords": [],
                "explanation_vi": secret_quote,
                "missing_vi": "",
                "suggested_review_ids": [],
            }
        )
    db.execute(
        "INSERT INTO cv.ai_assessment_proposal(tenant_id,scope_id,id,job_id,application_id,"
        "position_id,rubric_definition_id,runtime_tag,manifest_digest,criteria,summary_vi,"
        "verify_items_vi,interview_questions_vi,rejected_quotes,created_at) "
        "VALUES(%s,%s,%s,%s,%s,%s,%s,'test-v1',%s,%s,%s,'[]'::jsonb,'[]'::jsonb,0,%s)",
        (
            t,
            scope,
            prop_id,
            job_id,
            app_id,
            env["position"],
            rubric_id,
            DIGEST,
            Jsonb(criteria),
            secret_quote,
            now,
        ),
    )
    return prop_id


def _add_assessment(
    db: psycopg.Connection[Any],
    env: dict[str, Any],
    scope: UUID,
    app_id: UUID,
    rubric_id: UUID,
    *,
    revision: int,
    previous_id: UUID | None,
    levels: dict[str, int | None],
    proposal_id: UUID | None = None,
    ai_levels: dict[str, int | None] | None = None,
) -> UUID:
    t = env["tenant"]
    aid = uuid4()
    backend_lvl = levels["backend"]
    mandatory_backend = (
        "unknown" if backend_lvl is None else ("pass" if backend_lvl >= 3 else "fail")
    )
    mandatory = {"backend": mandatory_backend, "sql": "not_required"}
    if levels["backend"] is None or levels["sql"] is None:
        total_num = None
        exact = None
        rec = "pending"
    else:
        num = 60 * levels["backend"] + 40 * levels["sql"]
        total_num = round(num / 100, 2)
        exact = f"{num}/100"
        rec = "loai" if mandatory_backend == "fail" else ("tot" if num >= 400 else "xem_xet")
    db.execute(
        "INSERT INTO cv.assessment(tenant_id,scope_id,id,application_id,revision,previous_id,"
        "position_id,rubric_definition_id,exact_total,total,recommendation,mandatory,reasons,"
        "actor_id,reason,ai_proposal_id) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'[]'::jsonb,"
        "%s,%s,%s)",
        (
            t,
            scope,
            aid,
            app_id,
            revision,
            previous_id,
            env["position"],
            rubric_id,
            exact,
            total_num,
            rec,
            Jsonb(mandatory),
            env["user"],
            None if revision == 1 else "Cập nhật đánh giá",
            proposal_id,
        ),
    )
    for key in ("backend", "sql"):
        lvl = levels[key]
        if proposal_id is None:
            source = "staff"
            override_reason = None
        else:
            assert ai_levels is not None
            same = lvl == ai_levels[key]
            source = "ai_confirmed" if same else "ai_overridden"
            override_reason = None if same else "Nhân viên điều chỉnh theo CV"
        db.execute(
            "INSERT INTO cv.assessment_rating(tenant_id,scope_id,assessment_id,criterion_key,"
            "level,source,evidence_confirmed,override_reason) VALUES(%s,%s,%s,%s,%s,%s,%s,%s)",
            (t, scope, aid, key, lvl, source, lvl is not None, override_reason),
        )
    return aid


def _call_rubric_health(
    db_config: DatabaseTestSettings,
    passwords: dict[str, str],
    dbname: str,
    proof: str,
    rubric_id: UUID | None,
) -> Any:
    with _connect_db(db_config, passwords, dbname, "cv_runtime") as rt:
        rt.execute("SELECT cv.bind_session(%s)", (proof,))
        row = rt.execute("SELECT cv.rubric_health_v1(%s)", (rubric_id,)).fetchone()
        rt.execute("SET CONSTRAINTS ALL IMMEDIATE")
        rt.execute("SELECT cv.validate_transaction()")
    assert row is not None
    return row[0]


def test_rubric_health_v1_unknown_cases_latest_revision_visibility_and_no_pii(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    sentinel_name = "Trần Thị Bí Mật (hư cấu)"
    sentinel_quote = "ĐOẠN_CV_TUYỆT_MẬT_KHÔNG_ĐƯỢC_LỘ"
    with disposable_db(db_config, passwords, revision=HEAD) as dbname:
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            instance_id = uuid4()
            env_a = _seed_tenant(db, label="a", instance_id=instance_id)
            env_b = _seed_tenant(db, label="b")
            # Bind tenant B's session to auth_session so cv_runtime can test cross-tenant refusal.
            # Notice auth_installation is singleton for tenant A; tenant B's rubric_v2 is tested
            # by tenant A calling rubric_health_v1(env_b["rubric_v2"]).

            # 1) App 1: rev 1 (backend=1, sql=1) superseded by rev 2 (AI 4/4 -> staff 4/4 confirmed)
            _, s1, a1 = _add_application(
                db, env_a, name=sentinel_name, rubric_id=env_a["rubric_v2"]
            )
            p1 = _add_proposal(
                db,
                env_a,
                s1,
                a1,
                env_a["rubric_v2"],
                {"backend": 4, "sql": 4},
                secret_quote=sentinel_quote,
            )
            r1_id = _add_assessment(
                db,
                env_a,
                s1,
                a1,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )
            _add_assessment(
                db,
                env_a,
                s1,
                a1,
                env_a["rubric_v2"],
                revision=2,
                previous_id=r1_id,
                levels={"backend": 4, "sql": 4},
                proposal_id=p1,
                ai_levels={"backend": 4, "sql": 4},
            )

            # 2) App 2: AI NULL/NULL -> staff NULL/NULL (agreed Unknown => ai_confirmed)
            _, s2, a2 = _add_application(
                db, env_a, name="Ứng viên Mẫu 2", rubric_id=env_a["rubric_v2"]
            )
            p2 = _add_proposal(
                db,
                env_a,
                s2,
                a2,
                env_a["rubric_v2"],
                {"backend": None, "sql": None},
                secret_quote=sentinel_quote,
            )
            _add_assessment(
                db,
                env_a,
                s2,
                a2,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": None, "sql": None},
                proposal_id=p2,
                ai_levels={"backend": None, "sql": None},
            )

            # 3) App 3: AI NULL -> staff 3 (backend), AI 3 -> staff NULL (sql)
            # Both are overridden AND involve Unknown.
            _, s3, a3 = _add_application(
                db, env_a, name="Ứng viên Mẫu 3", rubric_id=env_a["rubric_v2"]
            )
            p3 = _add_proposal(
                db,
                env_a,
                s3,
                a3,
                env_a["rubric_v2"],
                {"backend": None, "sql": 3},
                secret_quote=sentinel_quote,
            )
            _add_assessment(
                db,
                env_a,
                s3,
                a3,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 3, "sql": None},
                proposal_id=p3,
                ai_levels={"backend": None, "sql": 3},
            )

            # 4) App 4: AI 4 -> staff 2 (both numeric, different: overridden, NOT involving Unknown)
            _, s4, a4 = _add_application(
                db, env_a, name="Ứng viên Mẫu 4", rubric_id=env_a["rubric_v2"]
            )
            p4 = _add_proposal(
                db,
                env_a,
                s4,
                a4,
                env_a["rubric_v2"],
                {"backend": 4, "sql": 2},
                secret_quote=sentinel_quote,
            )
            _add_assessment(
                db,
                env_a,
                s4,
                a4,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 2, "sql": 5},
                proposal_id=p4,
                ai_levels={"backend": 4, "sql": 2},
            )

            # 5) App 5: manual-only (no AI proposal): backend=5, sql=4
            _, s5, a5 = _add_application(
                db, env_a, name="Ứng viên Mẫu 5", rubric_id=env_a["rubric_v2"]
            )
            _add_assessment(
                db,
                env_a,
                s5,
                a5,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 5, "sql": 4},
            )

            # 6) Unassessed application on v2 -> counted in applications_count, NOT assessed_count
            _add_application(db, env_a, name="Ứng viên Chưa Chấm", rubric_id=env_a["rubric_v2"])

            # 7) Application on rubric_v1 -> MUST NOT leak into rubric_v2 counts
            _, sv1, av1 = _add_application(
                db, env_a, name="Ứng viên V1", rubric_id=env_a["rubric_v1"]
            )
            _add_assessment(
                db,
                env_a,
                sv1,
                av1,
                env_a["rubric_v1"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )

            # 8) Excluded on rubric_v2: removed, archived candidate, revoked consent, erased
            _, s_rem, a_rem = _add_application(
                db, env_a, name="Ứng viên Đã Gỡ", rubric_id=env_a["rubric_v2"], removed=True
            )
            _add_assessment(
                db,
                env_a,
                s_rem,
                a_rem,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )
            _, s_arc, a_arc = _add_application(
                db,
                env_a,
                name="Ứng viên Lưu Trữ",
                rubric_id=env_a["rubric_v2"],
                archived_candidate=True,
            )
            _add_assessment(
                db,
                env_a,
                s_arc,
                a_arc,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )
            _, s_rev, a_rev = _add_application(
                db,
                env_a,
                name="Ứng viên Rút Đồng Ý",
                rubric_id=env_a["rubric_v2"],
                revoked_consent=True,
            )
            _add_assessment(
                db,
                env_a,
                s_rev,
                a_rev,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )
            _, s_era, a_era = _add_application(
                db, env_a, name="Ứng viên Bị Xóa", rubric_id=env_a["rubric_v2"]
            )
            _add_assessment(
                db,
                env_a,
                s_era,
                a_era,
                env_a["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )
            db.commit()

        # Erase privacy scope via the real cv.erase_scope command as admin.
        with _connect_db(db_config, passwords, dbname, "cv_runtime") as rt:
            rt.execute("SELECT cv.bind_session(%s)", (env_a["admin_proof"],))
            rt.execute("SELECT cv.erase_scope(%s,%s)", (s_era, uuid4()))
            rt.execute("SET CONSTRAINTS ALL IMMEDIATE")
            rt.execute("SELECT cv.validate_transaction()")
            rt.commit()

        raw = _call_rubric_health(db_config, passwords, dbname, env_a["proof"], env_a["rubric_v2"])
        serialized = json.dumps(raw, ensure_ascii=False)
        assert sentinel_name not in serialized
        assert sentinel_quote not in serialized
        assert "@example.invalid" not in serialized

        aggregate = RubricHealthAggregate.model_validate(raw)
        report = analyze_rubric_health(aggregate)
        assert report.applications_count == 6
        assert report.assessed_count == 5
        assert report.ai_assisted_count == 4
        assert report.sample_status == "sufficient"
        assert [c.criterion_key for c in report.criteria] == ["backend", "sql"]

        backend = report.criteria[0]
        # App1=4, App2=NULL, App3=3, App4=2, App5=5 (rev1=1 ignored, v1/excluded ignored)
        assert backend.level_histogram == {"1": 0, "2": 1, "3": 1, "4": 1, "5": 1}
        assert backend.unknown_count == 1
        assert (
            backend.mandatory_pass_count,
            backend.mandatory_fail_count,
            backend.mandatory_unknown_count,
        ) == (
            3,
            1,
            1,
        )
        # AI compared=4: App1(4==4 confirmed), App2(NULL==NULL confirmed),
        # App3(NULL->3 overridden+unknown), App4(4->2 overridden)
        assert (
            backend.ai_compared_count,
            backend.ai_confirmed_count,
            backend.ai_overridden_count,
            backend.ai_overridden_unknown_count,
        ) == (4, 2, 2, 1)

        sql_crit = report.criteria[1]
        # App1=4, App2=NULL, App3=NULL, App4=5, App5=4
        assert sql_crit.level_histogram == {"1": 0, "2": 0, "3": 0, "4": 2, "5": 1}
        assert sql_crit.unknown_count == 2
        assert (
            sql_crit.mandatory_pass_count,
            sql_crit.mandatory_fail_count,
            sql_crit.mandatory_unknown_count,
        ) == (
            0,
            0,
            0,
        )
        # AI compared=4: App1(4==4 confirmed), App2(NULL==NULL confirmed),
        # App3(3->NULL overridden+unknown), App4(2->5 overridden)
        assert (
            sql_crit.ai_compared_count,
            sql_crit.ai_confirmed_count,
            sql_crit.ai_overridden_count,
            sql_crit.ai_overridden_unknown_count,
        ) == (4, 2, 2, 1)

        # Rubric v1 has strictly its own 1 assessed application -> sample_status insufficient.
        raw_v1 = _call_rubric_health(
            db_config, passwords, dbname, env_a["proof"], env_a["rubric_v1"]
        )
        report_v1 = analyze_rubric_health(RubricHealthAggregate.model_validate(raw_v1))
        assert (
            report_v1.applications_count,
            report_v1.assessed_count,
            report_v1.sample_status,
        ) == (
            1,
            1,
            "insufficient",
        )

        # Foreign tenant rubric -> P1802 (REPORT_FILTER_NOT_FOUND).
        with pytest.raises(psycopg.Error) as foreign_err:
            _call_rubric_health(db_config, passwords, dbname, env_a["proof"], env_b["rubric_v2"])
        assert foreign_err.value.sqlstate == "P1802"

        # NULL rubric -> P1801 (REPORT_INPUT_INVALID).
        with pytest.raises(psycopg.Error) as null_err:
            _call_rubric_health(db_config, passwords, dbname, env_a["proof"], None)
        assert null_err.value.sqlstate == "P1801"

        # Archiving the position makes its rubric return P1802 (REPORT_FILTER_NOT_FOUND).
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            db.execute(
                "UPDATE cv.position SET removed_at=clock_timestamp() WHERE (tenant_id,id)=(%s,%s)",
                (env_a["tenant"], env_a["position"]),
            )
            db.commit()
        with pytest.raises(psycopg.Error) as archived_err:
            _call_rubric_health(db_config, passwords, dbname, env_a["proof"], env_a["rubric_v2"])
        assert archived_err.value.sqlstate == "P1802"


def test_cross_rubric_latest_revision_does_not_revive_stale_v1(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Attack 1: App rev 1 on v1 superseded by rev 2 on v2 must NOT revive rev 1 in v1 health."""
    with disposable_db(db_config, passwords, revision=HEAD) as dbname:
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            env = _seed_tenant(db, label="xrubric", instance_id=uuid4())
            _, scope, app_id = _add_application(
                db, env, name="Ứng viên Đổi Tiêu Chí (hư cấu)", rubric_id=env["rubric_v1"]
            )
            rev1 = _add_assessment(
                db,
                env,
                scope,
                app_id,
                env["rubric_v1"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )
            _add_assessment(
                db,
                env,
                scope,
                app_id,
                env["rubric_v2"],
                revision=2,
                previous_id=rev1,
                levels={"backend": 5, "sql": 4},
            )
            db.commit()

        raw_v1 = _call_rubric_health(db_config, passwords, dbname, env["proof"], env["rubric_v1"])
        rep_v1 = analyze_rubric_health(RubricHealthAggregate.model_validate(raw_v1))
        assert rep_v1.applications_count == 1
        assert rep_v1.assessed_count == 0
        assert rep_v1.sample_status == "insufficient"
        for crit in rep_v1.criteria:
            assert crit.assessed_count == 0
            assert crit.level_histogram == {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0}
            assert crit.unknown_count == 0
            assert crit.mandatory_fail_count == 0

        raw_v2 = _call_rubric_health(db_config, passwords, dbname, env["proof"], env["rubric_v2"])
        rep_v2 = analyze_rubric_health(RubricHealthAggregate.model_validate(raw_v2))
        assert rep_v2.assessed_count == 1
        assert rep_v2.criteria[0].level_histogram == {"1": 0, "2": 0, "3": 0, "4": 0, "5": 1}
        assert rep_v2.criteria[1].level_histogram == {"1": 0, "2": 0, "3": 0, "4": 1, "5": 0}


def test_no_join_fanout_multiple_proposals_and_manual_after_ai(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Attack 2 & 3: Multiple AI proposals never fan out; manual rev ignores prior proposals."""
    with disposable_db(db_config, passwords, revision=HEAD) as dbname:
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            env = _seed_tenant(db, label="fanout", instance_id=uuid4())

            # App 1: 3 completed AI proposals; rev 1 used P1, rev 2 used P3 (latest).
            quote_text = "Trích dẫn tổng hợp kiểm thử fan-out"
            _, s1, a1 = _add_application(
                db, env, name="Ứng viên Nhiều Đề Xuất 1", rubric_id=env["rubric_v2"]
            )
            p1 = _add_proposal(
                db,
                env,
                s1,
                a1,
                env["rubric_v2"],
                {"backend": 1, "sql": 1},
                secret_quote=quote_text,
            )
            _add_proposal(
                db,
                env,
                s1,
                a1,
                env["rubric_v2"],
                {"backend": 2, "sql": 2},
                secret_quote=quote_text,
            )
            p3 = _add_proposal(
                db,
                env,
                s1,
                a1,
                env["rubric_v2"],
                {"backend": 4, "sql": None},
                secret_quote=quote_text,
            )
            r1 = _add_assessment(
                db,
                env,
                s1,
                a1,
                env["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
                proposal_id=p1,
                ai_levels={"backend": 1, "sql": 1},
            )
            _add_assessment(
                db,
                env,
                s1,
                a1,
                env["rubric_v2"],
                revision=2,
                previous_id=r1,
                levels={"backend": 4, "sql": 3},
                proposal_id=p3,
                ai_levels={"backend": 4, "sql": None},
            )

            # App 2: 2 completed AI proposals exist, but staff submitted a manual rev 1.
            _, s2, a2 = _add_application(
                db, env, name="Ứng viên Chấm Thủ Công 2", rubric_id=env["rubric_v2"]
            )
            _add_proposal(
                db,
                env,
                s2,
                a2,
                env["rubric_v2"],
                {"backend": 5, "sql": 5},
                secret_quote=quote_text,
            )
            _add_proposal(
                db,
                env,
                s2,
                a2,
                env["rubric_v2"],
                {"backend": 1, "sql": 1},
                secret_quote=quote_text,
            )
            _add_assessment(
                db,
                env,
                s2,
                a2,
                env["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 3, "sql": 4},
                proposal_id=None,
            )

            # App 3: rev 1 AI-assisted, superseded by rev 2 manual (ai_proposal_id IS NULL).
            _, s3, a3 = _add_application(
                db, env, name="Ứng viên Thủ Công Sau AI 3", rubric_id=env["rubric_v2"]
            )
            p3_a3 = _add_proposal(
                db,
                env,
                s3,
                a3,
                env["rubric_v2"],
                {"backend": 2, "sql": 2},
                secret_quote=quote_text,
            )
            r3_1 = _add_assessment(
                db,
                env,
                s3,
                a3,
                env["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 2, "sql": 2},
                proposal_id=p3_a3,
                ai_levels={"backend": 2, "sql": 2},
            )
            _add_assessment(
                db,
                env,
                s3,
                a3,
                env["rubric_v2"],
                revision=2,
                previous_id=r3_1,
                levels={"backend": 5, "sql": 5},
                proposal_id=None,
            )
            db.commit()

        raw = _call_rubric_health(db_config, passwords, dbname, env["proof"], env["rubric_v2"])
        rep = analyze_rubric_health(RubricHealthAggregate.model_validate(raw))
        assert rep.applications_count == 3
        assert rep.assessed_count == 3
        # Strictly 1 AI-assisted assessment (App 1 rev 2); ZERO fan-out from 6 total proposals.
        assert rep.ai_assisted_count == 1
        backend, sql_crit = rep.criteria
        assert backend.assessed_count == 3
        assert backend.level_histogram == {"1": 0, "2": 0, "3": 1, "4": 1, "5": 1}
        # App 1 rev 2 vs P3: backend AI=4, staff=4 -> confirmed
        assert (
            backend.ai_compared_count,
            backend.ai_confirmed_count,
            backend.ai_overridden_count,
            backend.ai_overridden_unknown_count,
        ) == (1, 1, 0, 0)
        # App 1 rev 2 vs P3: sql AI=NULL, staff=3 -> overridden + involving Unknown
        assert (
            sql_crit.ai_compared_count,
            sql_crit.ai_confirmed_count,
            sql_crit.ai_overridden_count,
            sql_crit.ai_overridden_unknown_count,
        ) == (1, 0, 1, 1)


def test_sql_mandatory_counts_match_scoring_py_all_kinds(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Attack 4: SQL mandatory_pass/fail/unknown counts match cv_foundation.scoring.score()."""
    with disposable_db(db_config, passwords, revision=HEAD) as dbname:
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            env = _seed_tenant(db, label="mand", instance_id=uuid4())
            now = datetime.now(UTC)
            levels = [
                {"level": n, "description": f"Mức {n}", "duration": None} for n in range(1, 6)
            ]
            defn_dict: dict[str, Any] = {
                "title": "Bộ tiêu chí đối chiếu mandatory SQL",
                "jd_id": str(env["jd"]),
                "calculation": "ordinal-1-5-unknown-v1",
                "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
                "rounding": "half_up_once_two_decimal_places",
                "criteria": [
                    {
                        "key": "min_c",
                        "title": "Mức tối thiểu 3",
                        "description": "Kỹ năng chính",
                        "feature_kind": "job_requirement",
                        "weight": "50",
                        "levels": levels,
                        "evidence_requirement": "Dự án thực tế",
                        "source_ids": [],
                        "mandatory": {"kind": "minimum_level", "level": 3},
                    },
                    {
                        "key": "ev_c",
                        "title": "Có bằng chứng",
                        "description": "Chứng chỉ nghề",
                        "feature_kind": "job_requirement",
                        "weight": "30",
                        "levels": levels,
                        "evidence_requirement": "Bản sao chứng chỉ",
                        "source_ids": [],
                        "mandatory": {"kind": "evidence_present"},
                    },
                    {
                        "key": "opt_c",
                        "title": "Tùy chọn",
                        "description": "Kỹ năng cộng thêm",
                        "feature_kind": "job_requirement",
                        "weight": "20",
                        "levels": levels,
                        "evidence_requirement": "Dự án phụ",
                        "source_ids": [],
                        "mandatory": None,
                    },
                ],
                "policy": _rubric_definition(env["jd"], "tmp")["policy"],
                "declared_engine": None,
            }
            rubric_id = uuid4()
            db.execute(
                "INSERT INTO cv.rubric_definition(tenant_id,id,position_id,version,previous_id,"
                "jd_id,policy_id,definition,definition_digest,reviewed_warnings,status,author_id,"
                "approved_by,created_at) VALUES(%s,%s,%s,3,%s,%s,NULL,%s,%s,'[]'::jsonb,'approved',"
                "%s,%s,%s)",
                (
                    env["tenant"],
                    rubric_id,
                    env["position"],
                    env["rubric_v2"],
                    env["jd"],
                    Jsonb(defn_dict),
                    _sha256("mand-v3"),
                    env["user"],
                    env["user"],
                    now,
                ),
            )
            rubric_model = RubricDefinition.model_validate(defn_dict)
            rating_matrix: list[dict[str, int | None]] = [
                {"min_c": 1, "ev_c": 4, "opt_c": 5},
                {"min_c": 2, "ev_c": 1, "opt_c": 3},
                {"min_c": 2, "ev_c": None, "opt_c": 2},
                {"min_c": 3, "ev_c": 3, "opt_c": 4},
                {"min_c": 4, "ev_c": 5, "opt_c": None},
                {"min_c": None, "ev_c": None, "opt_c": None},
                {"min_c": 1, "ev_c": 2, "opt_c": 1},
            ]
            expected_counts: dict[str, dict[str, int]] = {
                k: {"pass": 0, "fail": 0, "unknown": 0} for k in ("min_c", "ev_c", "opt_c")
            }
            for idx, r_map in enumerate(rating_matrix):
                ev_map = {k: (v is not None) for k, v in r_map.items()}
                scored = score_rubric(rubric_model, r_map, ev_map)
                for k, st in scored.mandatory.items():
                    if st in expected_counts[k]:
                        expected_counts[k][st] += 1
                _, scope, app_id = _add_application(
                    db, env, name=f"Ứng viên Mandatory {idx}", rubric_id=rubric_id
                )
                aid = uuid4()
                db.execute(
                    "INSERT INTO cv.assessment(tenant_id,scope_id,id,application_id,revision,"
                    "previous_id,position_id,rubric_definition_id,exact_total,total,"
                    "recommendation,mandatory,reasons,actor_id,reason,ai_proposal_id) "
                    "VALUES(%s,%s,%s,%s,1,NULL,%s,%s,%s,%s,%s,%s,'[]'::jsonb,%s,NULL,NULL)",
                    (
                        env["tenant"],
                        scope,
                        aid,
                        app_id,
                        env["position"],
                        rubric_id,
                        scored.exact_total_text,
                        scored.total,
                        scored.recommendation,
                        Jsonb(scored.mandatory),
                        env["user"],
                    ),
                )
                for k, lvl in r_map.items():
                    db.execute(
                        "INSERT INTO cv.assessment_rating(tenant_id,scope_id,assessment_id,"
                        "criterion_key,level,source,evidence_confirmed,override_reason) "
                        "VALUES(%s,%s,%s,%s,%s,'staff',%s,NULL)",
                        (env["tenant"], scope, aid, k, lvl, lvl is not None),
                    )
            db.commit()

        raw = _call_rubric_health(db_config, passwords, dbname, env["proof"], rubric_id)
        rep = analyze_rubric_health(RubricHealthAggregate.model_validate(raw))
        for crit in rep.criteria:
            exp = expected_counts[crit.criterion_key]
            assert crit.mandatory_pass_count == exp["pass"]
            assert crit.mandatory_fail_count == exp["fail"]
            assert crit.mandatory_unknown_count == exp["unknown"]


def test_50_applications_20_criteria_stress_all_unknown_and_draft_rubric(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Attack 5: 50-app x 20-criterion stress, all-Unknown N=10, and draft empty/populated."""
    with disposable_db(db_config, passwords, revision=HEAD) as dbname:
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            env = _seed_tenant(db, label="stress", instance_id=uuid4())
            now = datetime.now(UTC)
            levels = [
                {"level": n, "description": f"Mức {n}", "duration": None} for n in range(1, 6)
            ]
            # 1) 20-criterion approved rubric with Unicode & SQL metacharacters.
            twenty_criteria = [
                {
                    "key": f"c_{i:02d}",
                    "title": f"Tiêu chí {i} — 'quoted'; -- %_\\",
                    "description": f"Mô tả tiêu chí {i}",
                    "feature_kind": "job_requirement",
                    "weight": "5",
                    "levels": levels,
                    "evidence_requirement": "Bằng chứng",
                    "source_ids": [],
                    "mandatory": {"kind": "minimum_level", "level": 3} if i == 0 else None,
                }
                for i in range(20)
            ]
            stress_defn = {
                **_rubric_definition(env["jd"], "Bộ 20 tiêu chí tải nặng"),
                "criteria": twenty_criteria,
            }
            stress_rubric = uuid4()
            db.execute(
                "INSERT INTO cv.rubric_definition(tenant_id,id,position_id,version,previous_id,"
                "jd_id,policy_id,definition,definition_digest,reviewed_warnings,status,author_id,"
                "approved_by,created_at) VALUES(%s,%s,%s,3,%s,%s,NULL,%s,%s,'[]'::jsonb,'approved',"
                "%s,%s,%s)",
                (
                    env["tenant"],
                    stress_rubric,
                    env["position"],
                    env["rubric_v2"],
                    env["jd"],
                    Jsonb(stress_defn),
                    _sha256("stress-20"),
                    env["user"],
                    env["user"],
                    now,
                ),
            )
            # 50 assessed applications + 5 unassessed applications on stress_rubric.
            # Pattern per app i in 0..49:
            # - c_00: level = (i % 5) + 1 (10 each of 1..5 -> mandatory_fail=20, pass=30)
            # - c_01: level = None for all 50 (all-Unknown -> 50/50 HIGH_UNKNOWN, 0 scored)
            # - c_02..c_19: level = 3 for first 45 apps, 4 for last 5 -> 45/50 LOW_DISCRIMINATION
            for i in range(50):
                _, scope, app_id = _add_application(
                    db, env, name=f"Ứng viên Stress {i}", rubric_id=stress_rubric
                )
                c0_lvl = (i % 5) + 1
                aid = uuid4()
                mandatory_map = {
                    f"c_{j:02d}": (
                        ("pass" if c0_lvl >= 3 else "fail") if j == 0 else "not_required"
                    )
                    for j in range(20)
                }
                db.execute(
                    "INSERT INTO cv.assessment(tenant_id,scope_id,id,application_id,revision,"
                    "previous_id,position_id,rubric_definition_id,exact_total,total,"
                    "recommendation,mandatory,reasons,actor_id,reason,ai_proposal_id) "
                    "VALUES(%s,%s,%s,%s,1,NULL,%s,%s,NULL,NULL,'pending',%s,'[]'::jsonb,%s,"
                    "NULL,NULL)",
                    (
                        env["tenant"],
                        scope,
                        aid,
                        app_id,
                        env["position"],
                        stress_rubric,
                        Jsonb(mandatory_map),
                        env["user"],
                    ),
                )
                for j in range(20):
                    if j == 0:
                        lvl: int | None = c0_lvl
                    elif j == 1:
                        lvl = None
                    else:
                        lvl = 3 if i < 45 else 4
                    db.execute(
                        "INSERT INTO cv.assessment_rating(tenant_id,scope_id,assessment_id,"
                        "criterion_key,level,source,evidence_confirmed,override_reason) "
                        "VALUES(%s,%s,%s,%s,%s,'staff',%s,NULL)",
                        (env["tenant"], scope, aid, f"c_{j:02d}", lvl, lvl is not None),
                    )
            for u_idx in range(5):
                _add_application(
                    db, env, name=f"Ứng viên Chưa Chấm {u_idx}", rubric_id=stress_rubric
                )

            # 2) Draft rubric with 0 criteria (allowed by 0031_rubric_json_structure.sql).
            draft_rubric = uuid4()
            draft_defn = {**_rubric_definition(env["jd"], "Bản nháp rỗng"), "criteria": []}
            db.execute(
                "INSERT INTO cv.rubric_definition(tenant_id,id,position_id,version,previous_id,"
                "jd_id,policy_id,definition,definition_digest,reviewed_warnings,status,author_id,"
                "approved_by,created_at) VALUES(%s,%s,%s,4,%s,%s,NULL,%s,%s,'[]'::jsonb,'draft',"
                "%s,NULL,%s)",
                (
                    env["tenant"],
                    draft_rubric,
                    env["position"],
                    stress_rubric,
                    env["jd"],
                    Jsonb(draft_defn),
                    _sha256("draft-empty"),
                    env["user"],
                    now,
                ),
            )
            db.commit()

        raw_stress = _call_rubric_health(db_config, passwords, dbname, env["proof"], stress_rubric)
        rep_stress = analyze_rubric_health(RubricHealthAggregate.model_validate(raw_stress))
        assert rep_stress.applications_count == 55
        assert rep_stress.assessed_count == 50
        assert rep_stress.sample_status == "sufficient"
        assert len(rep_stress.criteria) == 20
        assert [c.criterion_key for c in rep_stress.criteria] == [f"c_{i:02d}" for i in range(20)]
        # c_00: balanced 10 each of 1..5, 30 pass / 20 fail -> no flags
        assert rep_stress.criteria[0].level_histogram == {
            "1": 10,
            "2": 10,
            "3": 10,
            "4": 10,
            "5": 10,
        }
        assert rep_stress.criteria[0].mandatory_pass_count == 30
        assert rep_stress.criteria[0].mandatory_fail_count == 20
        assert rep_stress.criteria[0].flags == []
        # c_01: 50/50 Unknown (0 scored) -> HIGH_UNKNOWN ONLY, no ZeroDivisionError / LOW_DISCRIM
        assert rep_stress.criteria[1].unknown_count == 50
        assert rep_stress.criteria[1].level_histogram == {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0}
        assert rep_stress.criteria[1].flags == ["HIGH_UNKNOWN"]
        # c_02..c_19: 45/50 at level 3 -> LOW_DISCRIMINATION
        for idx in range(2, 20):
            assert rep_stress.criteria[idx].level_histogram == {
                "1": 0,
                "2": 0,
                "3": 45,
                "4": 5,
                "5": 0,
            }
            assert rep_stress.criteria[idx].flags == ["LOW_DISCRIMINATION"]

        raw_draft = _call_rubric_health(db_config, passwords, dbname, env["proof"], draft_rubric)
        rep_draft = analyze_rubric_health(RubricHealthAggregate.model_validate(raw_draft))
        assert rep_draft.rubric_status == "draft"
        assert rep_draft.assessed_count == 0
        assert rep_draft.sample_status == "insufficient"
        assert rep_draft.criteria == []


def test_acl_non_runtime_roles_unbound_session_and_full_visibility_boundaries(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    """Attack 6: cv_public/cv_probe denied, unbound cv_runtime denied, expired/removed hidden."""
    with disposable_db(db_config, passwords, revision=HEAD) as dbname:
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            env = _seed_tenant(db, label="acl", instance_id=uuid4())
            now = datetime.now(UTC)

            # 1) Visible app -> must be the ONLY counted app.
            _, s_ok, a_ok = _add_application(
                db, env, name="Ứng viên Hợp Lệ", rubric_id=env["rubric_v2"]
            )
            _add_assessment(
                db,
                env,
                s_ok,
                a_ok,
                env["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 4, "sql": 4},
            )

            # 2) Expired consent -> MUST be excluded by application_visible_v1 / scope_allowed.
            _, s_exp, a_exp = _add_application(
                db,
                env,
                name="Ứng viên Hết Hạn Đồng Ý",
                rubric_id=env["rubric_v2"],
                expired_consent=True,
            )
            _add_assessment(
                db,
                env,
                s_exp,
                a_exp,
                env["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )

            # 3) Soft-removed candidate row -> MUST be excluded.
            c_del, s_del, a_del = _add_application(
                db, env, name="Ứng viên Bị Gỡ Bảng Candidate", rubric_id=env["rubric_v2"]
            )
            db.execute(
                "UPDATE cv.candidate SET removed_at=%s WHERE (tenant_id,id)=(%s,%s)",
                (now, env["tenant"], c_del),
            )
            _add_assessment(
                db,
                env,
                s_del,
                a_del,
                env["rubric_v2"],
                revision=1,
                previous_id=None,
                levels={"backend": 1, "sql": 1},
            )
            db.commit()

        # Direct call as non-cv_runtime roles -> 42501 insufficient_privilege.
        for role in ("cv_public", "cv_probe"):
            with _connect_db(db_config, passwords, dbname, role) as conn:
                with pytest.raises(psycopg.Error) as role_err:
                    conn.execute("SELECT cv.rubric_health_v1(%s)", (env["rubric_v2"],))
                assert role_err.value.sqlstate == "42501"

        # Unbound cv_runtime (no bind_session) -> 42501.
        with _connect_db(db_config, passwords, dbname, "cv_runtime") as rt:
            with pytest.raises(psycopg.Error) as unbound_err:
                rt.execute("SELECT cv.rubric_health_v1(%s)", (env["rubric_v2"],))
            assert unbound_err.value.sqlstate == "42501"

        # Only the 1 valid app is counted (expired consent & removed candidate excluded).
        raw = _call_rubric_health(db_config, passwords, dbname, env["proof"], env["rubric_v2"])
        rep = analyze_rubric_health(RubricHealthAggregate.model_validate(raw))
        assert rep.applications_count == 1
        assert rep.assessed_count == 1
        assert rep.criteria[0].level_histogram == {"1": 0, "2": 0, "3": 0, "4": 1, "5": 0}

        # Soft-removing the parent company -> P1802 (REPORT_FILTER_NOT_FOUND).
        with _connect_db(db_config, passwords, dbname, "cv_cluster_admin") as db:
            db.execute(
                "UPDATE cv.company SET removed_at=clock_timestamp() WHERE (tenant_id,id)=(%s,%s)",
                (env["tenant"], env["company"]),
            )
            db.commit()
        with pytest.raises(psycopg.Error) as comp_err:
            _call_rubric_health(db_config, passwords, dbname, env["proof"], env["rubric_v2"])
        assert comp_err.value.sqlstate == "P1802"
