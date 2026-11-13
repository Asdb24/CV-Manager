"""Explicit legacy0-4 DB history for preservation checks, never model or product defaults."""

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from conftest import AuthWorkspace
from psycopg import sql
from psycopg.types.json import Jsonb
from test_companies import Authority

HISTORY_TABLES = (
    "application",
    "evaluation",
    "evaluation_component",
    "evaluation_occurrence",
    "engine_definition",
    "rubric_version",
    "rubric_criterion",
)


def snapshot(workspace: AuthWorkspace) -> dict[str, Any]:
    with workspace.connect() as db:
        return {
            table: db.execute(
                sql.SQL("SELECT to_jsonb(t) FROM cv.{} t ORDER BY id").format(sql.Identifier(table))
            ).fetchall()
            for table in HISTORY_TABLES
            if table not in {"evaluation_component", "rubric_criterion"}
        } | {
            table: db.execute(
                sql.SQL("SELECT to_jsonb(t) FROM cv.{} t ORDER BY criterion_key").format(
                    sql.Identifier(table)
                )
            ).fetchall()
            for table in ["evaluation_component", "rubric_criterion"]
        }


def add_legacy_history(
    w: AuthWorkspace, a: Authority, position: str, jd: str, rubric: UUID
) -> dict[str, Any]:
    candidate, scope, profile, application = (uuid4() for _ in range(4))
    policies = {kind: uuid4() for kind in ["source", "consent", "retention", "erasure", "resource"]}
    with w.connect() as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (w.instance_id, a.token))
        for kind, policy in policies.items():
            db.execute(
                "INSERT INTO cv.policy_version(tenant_id,id,kind,version,owner_user_id,owner_role,"
                "synthetic_only,activated_at,expires_at,definition) "
                "SELECT %s,%s,%s,%s,%s,'workspace-admin',true,statement_timestamp(),expires_at,%s "
                "FROM cv.policy_version WHERE (tenant_id,id)=(%s,%s)",
                (
                    a.tenant,
                    policy,
                    kind,
                    str(policy),
                    a.user,
                    Jsonb(
                        {
                            "synthetic_only": True,
                            "production_approval": False,
                            "clock": "database-utc",
                            "owner": "synthetic-test",
                        }
                    ),
                    a.tenant,
                    a.purpose,
                ),
            )
        db.execute(
            "INSERT INTO cv.candidate(tenant_id,id,revision) VALUES(%s,%s,1)", (a.tenant, candidate)
        )
        db.execute(
            "INSERT INTO cv.privacy_scope(tenant_id,id,candidate_id,purpose_id,privacy_epoch,"
            "source_policy_id,consent_policy_id,retention_policy_id,erasure_policy_id,"
            "resource_policy_id,"
            "consent_at,consent_expires_at,synthetic) "
            "SELECT %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,statement_timestamp(),expires_at,true "
            "FROM cv.policy_version WHERE (tenant_id,id)=(%s,%s)",
            (
                a.tenant,
                scope,
                candidate,
                a.purpose,
                uuid4(),
                *policies.values(),
                a.tenant,
                a.purpose,
            ),
        )
        facts = Jsonb({"synthetic_fact": "Python"})
        db.execute(
            "INSERT INTO cv.profile_revision(tenant_id,scope_id,id,version,factual_content,"
            "factual_digest,author_id,reason,created_at) "
            "VALUES(%s,%s,%s,1,%s,cv.canonical_digest_v1(%s),%s,'SYNTHETIC legacy fixture',"
            "clock_timestamp())",
            (a.tenant, scope, profile, facts, facts, a.user),
        )
        factory_spec = spec_from_file_location(
            "phase09_legacy_source_factory", Path(__file__).parents[1] / "database/conftest.py"
        )
        assert factory_spec is not None and factory_spec.loader is not None
        factory = module_from_spec(factory_spec)
        factory_spec.loader.exec_module(factory)
        _, _, document = factory.synthetic_source(
            db, UUID(a.tenant), scope, profile, "SYNTHETIC legacy source bytes"
        )
        db.execute(
            "INSERT INTO cv.application(tenant_id,scope_id,id,candidate_id,position_id,stage,"
            "revision) VALUES(%s,%s,%s,%s,%s,'received',1)",
            (a.tenant, scope, application, candidate, position),
        )
        row = db.execute(
            "SELECT cv.claim_evaluation(p.scope_id,r.position_id,r.id,r.jd_id,r.engine_id,"
            "cv.canonical_digest_v1(p.factual_content),"
            "cv.canonical_digest_v1(cv.calculation_snapshot_v2(p.tenant_id,p.scope_id,r.id,p.id)),"
            "cv.calculation_snapshot_v2(p.tenant_id,p.scope_id,r.id,p.id),p.id) "
            "FROM cv.profile_revision p JOIN cv.rubric_version r ON r.tenant_id=p.tenant_id "
            "WHERE p.id=%s AND r.id=%s",
            (profile, rubric),
        ).fetchone()
        assert row is not None
        evaluation = row[0]
        db.execute(
            "INSERT INTO cv.evaluation_component(tenant_id,scope_id,evaluation_id,rubric_id,"
            "criterion_key,rating,weight,mandatory_status) VALUES(%s,%s,%s,%s,"
            "'explicit-legacy-fixture',4,100,'pass')",
            (a.tenant, scope, evaluation, rubric),
        )
        db.execute(
            "UPDATE cv.evaluation SET state='complete',exact_total=100,total=100,"
            "mandatory_status='pass' WHERE id=%s",
            (evaluation,),
        )
        db.execute(
            "INSERT INTO cv.evaluation_occurrence(tenant_id,scope_id,id,evaluation_id,"
            "application_id,profile_id,document_id,actor_id) VALUES(%s,%s,%s,%s,%s,%s,%s,%s)",
            (a.tenant, scope, uuid4(), evaluation, application, profile, document, a.user),
        )
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        assert db.execute(
            "SELECT jd_id,total FROM cv.evaluation WHERE id=%s", (evaluation,)
        ).fetchone() == (UUID(jd), 100)
    return snapshot(w)
