"""Populated, owned predecessor upgrade and transactional refusal checks."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from conftest import AuthWorkspace
from cv_foundation.database import SCHEMA_REVISION
from phase12_fixture import PREDECESSOR, evidence, network_workspace, rows, snapshot
from role_business_fixture import catalog_snapshot, create_candidate
from role_business_matrix_fixture import bind, finish
from sqlalchemy import URL, create_engine
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.pool import NullPool
from test_phase12_backend import APPLICATIONS, Recruitment, checked, move, setup_recruitment

APPLICATION_RESTORE_REVISION = "0041_application_restore"


def legacy_review_executable(workspace: AuthWorkspace) -> bool:
    with workspace.connect() as db:
        result = db.execute(
            "SELECT has_function_privilege('cv_runtime',"
            "'cv.review_intake(uuid,uuid,integer,text,uuid,text,uuid)','EXECUTE')"
        ).fetchone()
    assert result is not None and type(result[0]) is bool
    return result[0]


def migrate(workspace: AuthWorkspace, direction: str, target: str) -> None:
    config = workspace.configuration
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=workspace.credentials["cv_migrator"],
            host=config.host,
            port=config.port,
            database=config.database,
        ),
        hide_parameters=True,
        poolclass=NullPool,
        connect_args={
            "options": f"-c statement_timeout={config.statement_timeout_ms} "
            f"-c lock_timeout={config.lock_timeout_ms}"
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


def legacy_application(r: Recruitment, application: str, candidate: str) -> str:
    w = r.workspace
    [profile] = rows(w, "candidate_profile_v2", candidate_id=candidate)
    scope = str(profile["current_scope_id"])
    tenant = r.admin.tenant
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.application"
            "(tenant_id,scope_id,id,candidate_id,position_id,stage,revision)"
            " VALUES(%s,%s,%s,%s,%s,'received',1)",
            (tenant, scope, application, candidate, r.position["position_id"]),
        )
        db.execute(
            "INSERT INTO cv.stage_event"
            "(tenant_id,scope_id,id,application_id,to_stage,revision,actor_id)"
            " VALUES(%s,%s,%s,%s,'received',1,%s)",
            (tenant, scope, uuid4(), application, r.recruiter.user),
        )
    return scope


def migration_revision(workspace: AuthWorkspace) -> str:
    with workspace.connect() as db:
        result = db.execute("SELECT version_num FROM public.alembic_version").fetchone()
    assert result is not None
    return str(result[0])


def test_populated_0040_upgrade_retains_stage_history_and_never_invents_pins(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path, revision=PREDECESSOR) as w:
        assert migration_revision(w) == PREDECESSOR
        r = setup_recruitment(w)
        application = str(uuid4())
        scope = legacy_application(r, application, r.candidate["id"])
        stage_key = str(uuid4())
        reason = "SYNTHETIC predecessor staff move"
        with w.connect("cv_runtime") as db:
            bind(db, w, r.business.recruiter)
            event = db.execute(
                "SELECT cv.move_stage(%s,%s,1,'evaluating',%s,%s)",
                (scope, application, reason, stage_key),
            ).fetchone()
            assert event is not None
            finish(db)
        before = snapshot(w)
        definitions = {table: rows(w, table) for table in ("jd_version", "rubric_definition")}
        migrate(w, "upgrade", APPLICATION_RESTORE_REVISION)
        assert migration_revision(w) == APPLICATION_RESTORE_REVISION
        assert legacy_review_executable(w)
        after = snapshot(w)
        assert after.pop("application") == [
            {**before.pop("application")[0], "jd_id": None, "rubric_definition_id": None}
        ]
        assert after == before
        assert {table: rows(w, table) for table in definitions} == definitions
        application_restore_rows = snapshot(w)
        migrate(w, "upgrade", SCHEMA_REVISION)
        assert migration_revision(w) == SCHEMA_REVISION
        assert not legacy_review_executable(w)
        assert snapshot(w) == application_restore_rows
        assert {table: rows(w, table) for table in definitions} == definitions
        detail = checked(
            w.client.get(f"{APPLICATIONS}/{application}", headers=r.recruiter.headers())
        )
        assert (
            detail["stage"],
            detail["revision"],
            detail["jd_id"],
            detail["rubric_definition_id"],
            detail["score"],
        ) == ("evaluating", 2, None, None, None)
        retry = checked(move(r, application, 1, "evaluating", reason=reason, key=stage_key))
        assert retry["replayed"] is True and retry["event"]["id"] == str(event[0])
        assert retry["application"] == detail
        assert snapshot(w)["stage_event"] == before["stage_event"]
        assert snapshot(w)["audit_event"] == before["audit_event"]
        preserved = snapshot(w)
        with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
            migrate(w, "downgrade", "base")
        assert migration_revision(w) == SCHEMA_REVISION and snapshot(w) == preserved
        evidence(
            "populated-upgrade",
            predecessor=PREDECESSOR,
            application_restore_revision=APPLICATION_RESTORE_REVISION,
            head=SCHEMA_REVISION,
            legacy_intake_review_revoked=True,
            application_rows=len(preserved["application"]),
            preserved_stage_events=len(before["stage_event"]),
            preserved_candidate_events=len(before["candidate_change_v2"]),
            preserved_audits=len(before["audit_event"]),
            legacy_jd_pin=None,
            legacy_rubric_pin=None,
            replay_side_effects=0,
            populated_downgrade_refused=True,
        )


def test_0041_refuses_ambiguous_legacy_application_identity_atomically(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path, revision=PREDECESSOR) as w:
        r = setup_recruitment(w)
        second = create_candidate(w, r.business, display_name="SYNTHETIC ambiguous identity")
        legacy_id = str(uuid4())
        first_scope = legacy_application(r, legacy_id, r.candidate["id"])
        second_scope = legacy_application(r, legacy_id, second["id"])
        assert first_scope != second_scope
        before = snapshot(w)
        assert len(before["application"]) == 2
        with pytest.raises(IntegrityError, match="application_tenant_id_key"):
            migrate(w, "upgrade", APPLICATION_RESTORE_REVISION)
        assert migration_revision(w) == PREDECESSOR
        assert snapshot(w) == before
        with w.connect() as db:
            assert db.execute(
                "SELECT to_regprocedure('cv.application_get_v1(uuid)')"
            ).fetchone() == (None,)
        evidence(
            "ambiguous-upgrade-refusal",
            predecessor=PREDECESSOR,
            application_rows=len(before["application"]),
            preserved_rows=True,
            partial_upgrade_functions=0,
            installed_revision=migration_revision(w),
        )


def test_empty_database_downgrade_reupgrade_lifecycle(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        assert migration_revision(workspace) == SCHEMA_REVISION
        assert not legacy_review_executable(workspace)
        with workspace.connect() as db:
            assert db.execute("SELECT count(*) FROM cv.agency").fetchone() == (0,)
            assert db.execute("SELECT state,tenant_id FROM cv.auth_installation").fetchone() == (
                "new",
                None,
            )
        assert all(not value for value in snapshot(workspace).values())
        original_catalog = catalog_snapshot(workspace)
        with pytest.raises(DBAPIError, match="FORWARD_ONLY_ROLE_AUTHORITY"):
            migrate(workspace, "downgrade", "base")
        assert migration_revision(workspace) == SCHEMA_REVISION
        assert catalog_snapshot(workspace) == original_catalog
        migrate(workspace, "downgrade", APPLICATION_RESTORE_REVISION)
        assert migration_revision(workspace) == APPLICATION_RESTORE_REVISION
        assert legacy_review_executable(workspace)
        migrate(workspace, "downgrade", PREDECESSOR)
        assert migration_revision(workspace) == PREDECESSOR
        assert legacy_review_executable(workspace)
        with workspace.connect() as db:
            assert db.execute(
                "SELECT to_regprocedure('cv.application_get_v1(uuid)')"
            ).fetchone() == (None,)
            assert db.execute("SELECT count(*) FROM cv.agency").fetchone() == (0,)
            assert (
                db.execute(
                    "SELECT column_name FROM information_schema.columns WHERE table_schema='cv' "
                    "AND table_name='application' "
                    "AND column_name IN ('jd_id','rubric_definition_id')"
                ).fetchall()
                == []
            )
            assert db.execute(
                "SELECT count(*) FROM pg_trigger WHERE tgrelid='cv.application'::regclass "
                "AND tgname='application_pin_immutable'"
            ).fetchone() == (0,)
        migrate(workspace, "upgrade", APPLICATION_RESTORE_REVISION)
        assert migration_revision(workspace) == APPLICATION_RESTORE_REVISION
        assert legacy_review_executable(workspace)
        migrate(workspace, "upgrade", SCHEMA_REVISION)
        assert migration_revision(workspace) == SCHEMA_REVISION
        assert not legacy_review_executable(workspace)
        with workspace.connect() as db:
            assert db.execute("SELECT count(*) FROM cv.agency").fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM cv.application").fetchone() == (0,)
            assert db.execute(
                "SELECT to_regprocedure('cv.application_get_v1(uuid)') IS NOT NULL"
            ).fetchone() == (True,)
            assert {
                value
                for (value,) in db.execute(
                    "SELECT column_name FROM information_schema.columns WHERE table_schema='cv' "
                    "AND table_name='application' "
                    "AND column_name IN ('jd_id','rubric_definition_id')"
                )
            } == {"jd_id", "rubric_definition_id"}
            assert db.execute(
                "SELECT count(*) FROM pg_trigger WHERE tgrelid='cv.application'::regclass "
                "AND tgname='application_pin_immutable'"
            ).fetchone() == (1,)
        assert all(not value for value in snapshot(workspace).values())
        evidence(
            "empty-migration-lifecycle",
            upgraded_revision=SCHEMA_REVISION,
            frozen_authority_base_downgrade_refused=True,
            base_refusal_catalog_unchanged=True,
            pin_columns_removed_then_restored=2,
            pin_trigger_removed_then_restored=True,
            empty_downgrade_revision=PREDECESSOR,
            application_restore_revision=APPLICATION_RESTORE_REVISION,
            reupgraded_revision=SCHEMA_REVISION,
            legacy_intake_review_grant_restored_at_0041=True,
            legacy_intake_review_revoked=True,
            agency_rows=0,
            application_rows=0,
        )
