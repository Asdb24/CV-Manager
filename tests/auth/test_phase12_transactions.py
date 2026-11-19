"""Owned SQL negatives and real HTTP rollback at the final transaction boundary."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from cv_foundation.database import SCHEMA_REVISION
from phase12_fixture import evidence, rows, snapshot
from psycopg import sql
from role_business_fixture import create_candidate
from role_business_matrix_fixture import accept, bind, digest, public_database, public_fixture
from test_phase12_backend import Recruitment, checked, move, recruitment

__all__ = ["recruitment"]


def test_current_legacy_intake_review_denied_without_writes(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    w = r.workspace
    publication = public_fixture(w, r.business)
    with public_database(w).public_transaction() as tx:
        receipt = accept(tx, publication, uuid4())
    with w.connect() as db:
        assert db.execute("SELECT version_num FROM public.alembic_version").fetchone() == (
            SCHEMA_REVISION,
        )
        intake = db.execute(
            "SELECT scope_id,id,revision,state FROM cv.intake WHERE receipt=%s", (receipt,)
        ).fetchone()
        assert intake is not None
        scope_id, intake_id, revision, state = intake
        assert (revision, state) == (1, "pending")
        # Explicit SQL fixture state. Physical file processing is a later owner.
        finalized = db.execute(
            "UPDATE cv.file_intent SET state='finalized',revision=revision+1 "
            "WHERE scope_id=%s RETURNING state",
            (scope_id,),
        ).fetchall()
        assert finalized == [("finalized",)]
        acl = db.execute(
            "SELECT f.oid IS NOT NULL, has_function_privilege('cv_runtime',f.oid,'EXECUTE') "
            "FROM (SELECT to_regprocedure("
            "'cv.review_intake(uuid,uuid,integer,text,uuid,text,uuid)') AS oid) f"
        ).fetchone()
        assert acl is not None and acl == (True, False)
    before = snapshot(w)
    [scope] = rows(w, "privacy_scope", id=str(scope_id))
    assert scope["candidate_id"] is None
    assert len(before["candidate"]) == len(before["intake"]) == 1
    assert not before["application"] and not before["stage_event"] and not before["intake_review"]
    observed = []
    for session in (r.business.admin, r.business.recruiter):
        for decision, candidate_id in (("create", None), ("link", UUID(r.candidate["id"]))):
            key = uuid4()
            with w.connect("cv_runtime") as db:
                bind(db, w, session)
                assert db.execute(
                    "SELECT cv.staff_require_v2('candidate.write')->>'role'"
                ).fetchone() == (session["identity"]["role"],)
                with pytest.raises(psycopg.errors.InsufficientPrivilege) as error, db.transaction():
                    db.execute(
                        "SELECT cv.review_intake(%s,%s,%s,%s,%s,%s,%s)",
                        (
                            scope_id,
                            intake_id,
                            revision,
                            decision,
                            candidate_id,
                            "SYNTHETIC explicit intake review",
                            key,
                        ),
                    )
                assert error.value.sqlstate == "42501"
                assert (
                    error.value.diag.message_primary
                    == "permission denied for function review_intake"
                )
                db.rollback()
            assert not rows(w, "command_result_v2", operation_key=str(key))
            assert snapshot(w) == before
            observed.append(error.value.sqlstate)
    after = snapshot(w)
    evidence(
        "legacy-intake-runtime-denial",
        head=SCHEMA_REVISION,
        sqlstate=observed[0],
        sqlstates=observed,
        retained_function=acl[0],
        effective_runtime_execute=acl[1],
        authenticated_roles=["admin", "recruiter"],
        decisions=["create", "link"],
        finalized_source=finalized == [("finalized",)],
        pending_intake_rows=len(after["intake"]),
        application_rows=len(after["application"]),
        stage_event_rows=len(after["stage_event"]),
        intake_review_rows=len(after["intake_review"]),
        rejected_side_effects=0,
        before_sha256=digest(before),
        after_sha256=digest(after),
    )


def test_sql_guards_deny_direct_writes_and_immutable_pin_history_changes(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    w = r.workspace
    app = r.create()["application"]
    before = snapshot(w)
    for role in ("cv_runtime", "cv_public", "cv_probe"):
        for statement, parameters in (
            ("UPDATE cv.application SET revision=revision+1 WHERE id=%s", (app["id"],)),
            ("DELETE FROM cv.stage_event WHERE application_id=%s", (app["id"],)),
            ("INSERT INTO cv.command_result_v2 SELECT * FROM cv.command_result_v2", ()),
            (
                "SELECT cv.candidate_write_base_v2('restore',%s,1,%s,'{}','{}')",
                (r.candidate["id"], uuid4()),
            ),
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                with w.connect(role) as db:
                    db.execute(statement, parameters)
    for role in ("cv_public", "cv_probe"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with w.connect(role) as db:
                db.execute("SELECT cv.application_get_v1(%s)", (app["id"],))
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with w.connect("cv_runtime") as db:
            db.execute("SELECT cv.application_get_v1(%s)", (app["id"],))
    for column, value in (
        ("id", str(uuid4())),
        ("jd_id", None),
        ("rubric_definition_id", None),
        ("candidate_id", str(uuid4())),
    ):
        with pytest.raises(psycopg.errors.CheckViolation, match="APPLICATION_BINDING_IMMUTABLE"):
            with w.connect() as db:
                db.execute(
                    sql.SQL("UPDATE cv.application SET {}=%s WHERE id=%s").format(
                        sql.Identifier(column)
                    ),
                    (value, app["id"]),
                )
    with pytest.raises(psycopg.errors.CheckViolation, match="IMMUTABLE_HISTORY"):
        with w.connect() as db:
            db.execute(
                "UPDATE cv.stage_event SET reason='SYNTHETIC invalid' WHERE application_id=%s",
                (app["id"],),
            )
    assert snapshot(w) == before
    evidence(
        "sql-negative-guards",
        denied_roles=3,
        immutable_pin_cases=4,
        immutable_history_cases=1,
        rejected_side_effects=0,
    )


def test_http_failure_before_commit_rolls_back_receipt_event_and_audit(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    w = r.workspace
    app = r.create()["application"]
    key = str(uuid4())
    # This failure trigger belongs only to this disposable synthetic database.
    with w.connect() as db:
        db.execute(
            """
            CREATE FUNCTION cv.phase12_b_commit_failure() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN
              IF NEW.action='application.stage' THEN
                RAISE EXCEPTION 'SYNTHETIC_PHASE12_BEFORE_COMMIT' USING ERRCODE='P0001';
              END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER phase12_b_commit_failure BEFORE INSERT ON cv.audit_event
            FOR EACH ROW EXECUTE FUNCTION cv.phase12_b_commit_failure();
        """,
            prepare=False,
        )
    before = snapshot(w)
    response = move(r, app["id"], 1, "evaluating", key=key)
    # An unclassified SQL failure is a server defect (500), never "retry later" (503);
    # nothing committed, so resending the same key below still succeeds.
    assert response.status_code == 500
    assert "SYNTHETIC_PHASE12_BEFORE_COMMIT" not in response.text
    assert snapshot(w) == before
    with w.connect() as db:
        db.execute("DROP TRIGGER phase12_b_commit_failure ON cv.audit_event")
        db.execute("DROP FUNCTION cv.phase12_b_commit_failure()")
    result = checked(move(r, app["id"], 1, "evaluating", key=key))
    assert result["replayed"] is False and result["application"]["revision"] == 2
    assert len(rows(w, "command_result_v2", operation_key=key)) == 1
    assert len(rows(w, "stage_event", application_id=app["id"])) == 2
    evidence(
        "before-commit-rollback",
        rejected_side_effects=0,
        recovery_revision=2,
        stage_receipts=1,
        history_rows=2,
    )


@pytest.mark.parametrize("expiry", ["session", "consent"])
def test_http_final_expiry_rolls_back_provisional_stage(
    recruitment: Recruitment,
    expiry: str,
) -> None:
    r = recruitment
    w = r.workspace
    key = str(uuid4())
    with w.connect() as db:
        instant = db.execute("SELECT clock_timestamp()+interval '5 seconds'").fetchone()
        assert instant is not None
        expires: datetime = instant[0]
    if expiry == "consent":
        r.candidate = create_candidate(w, r.business, consent_expires_at=expires.isoformat())
    app = r.create()["application"]
    if expiry == "session":
        with w.connect() as db:
            db.execute(
                "UPDATE cv.staff_session SET expires_at=%s WHERE (tenant_id,id)=(%s,%s)",
                (expires, r.recruiter.tenant, r.business.recruiter["identity"]["session_id"]),
            )
    before = snapshot(w)
    blocker = w.connect()
    try:
        blocker.execute("LOCK TABLE cv.audit_event IN SHARE MODE")
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(move, r, app["id"], 1, "evaluating", key=key)
            try:
                deadline = time.monotonic() + w.configuration.connect_timeout_seconds
                waiting: list[Any] = []
                while not waiting:
                    with w.connect() as db:
                        waiting = db.execute(
                            "SELECT a.pid FROM pg_stat_activity a JOIN pg_locks l ON l.pid=a.pid "
                            "WHERE a.datname=current_database() AND a.usename='cv_runtime' "
                            "AND l.relation='cv.audit_event'::regclass AND NOT l.granted"
                        ).fetchall()
                    assert not pending.done(), "HTTP command completed before the audit barrier"
                    assert time.monotonic() < deadline, "HTTP did not reach the audit barrier"
                    if not waiting:
                        time.sleep(0.02)
                assert len(waiting) == 1
                while True:
                    with w.connect() as db:
                        now = db.execute("SELECT clock_timestamp()").fetchone()
                    assert now is not None
                    if now[0] >= expires:
                        break
                    time.sleep(0.03)
            finally:
                blocker.rollback()
            response = pending.result(timeout=w.configuration.connect_timeout_seconds)
        assert response.status_code in (401, 403)
        assert not rows(w, "command_result_v2", operation_key=key)
        assert snapshot(w) == before
    finally:
        blocker.close()
    evidence(
        f"final-{expiry}-expiry",
        audit_barrier_observed=True,
        rejection_status=response.status_code,
        rejected_side_effects=0,
        application_revision=rows(w, "application", id=app["id"])[0]["revision"],
    )
