"""Migration 0071_visible_work: upgrade, downgrade and re-upgrade on a scratch database."""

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

PREDECESSOR = "0070_ai_pace"
HEAD = "0071_visible_work"
REPLACED_FUNCTIONS = (
    "ai_assessment_source_v1(uuid,cv.digest)",
    "ai_job_claim_v1(uuid,bytea)",
    "ai_job_complete_v1(uuid,bytea,jsonb)",
    "ai_job_create_v1(uuid,uuid,uuid,cv.digest)",
    "ai_job_held_v1(uuid[],bytea[])",
    "ai_job_running_v1(uuid[],bytea[])",
    "assessment_context_v1(uuid)",
    "assessment_reviewable_v1(uuid,uuid)",
    "assessment_write_v1(uuid,integer,uuid,jsonb,integer)",
    "candidate_duplicates_v2(uuid,integer)",
    "fact_review_usable_v1(cv.fact_review)",
    "fairness_check_add_v1(uuid,uuid,jsonb)",
    "fairness_source_live_v1(uuid,uuid)",
    "integrity_file_v1(uuid,cv.application,cv.digest)",
    "integrity_source_v1(uuid,cv.digest)",
    "rubric_write_v2(text,uuid,uuid,integer,uuid,jsonb)",
    "screening_board_v4(uuid,cv.digest)",
    "screening_position_v1(uuid,uuid)",
    "storage_require_candidate_erasure_v1()",
    "support_thread_record_v1(cv.support_thread,uuid)",
)
# The new functions, and whether the API calls them itself.
NEW_FUNCTIONS = {
    "ai_job_live_v1(cv.ai_assessment_job)": False,
    "application_parents_lock_v1(cv.application)": False,
    "fairness_source_live_v2(uuid,uuid,uuid)": True,
    "integrity_file_v2(uuid,cv.application,cv.digest,uuid)": False,
    "integrity_source_v2(uuid,cv.digest,uuid)": True,
}
# The API calls another function instead from 0071 on.
WITHDRAWN = ("fairness_source_live_v1(uuid,uuid)", "screening_consent_v1(uuid)")
INDEXES = {
    "application_position",
    "assessment_rubric",
    "ai_assessment_job_position_rubric",
    "ai_assessment_proposal_position_rubric",
    "fairness_check_rubric",
    "position_change_position",
    "rubric_change_position",
    "rubric_source_reference_source",
}


def indexes(db: psycopg.Connection[Any]) -> set[str]:
    rows = db.execute("SELECT indexname FROM pg_indexes WHERE schemaname='cv'").fetchall()
    return {str(name) for (name,) in rows}


def owned(db: psycopg.Connection[Any], function: str) -> tuple[Any, ...] | None:
    """Owner, definer, search path, then who may call it: everyone, the API, the two others."""
    return db.execute(
        "SELECT pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,"
        "has_function_privilege('public',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
        "has_function_privilege('cv_probe',p.oid,'EXECUTE') "
        "FROM pg_proc p WHERE p.oid=to_regprocedure(%s)",
        (f"cv.{function}",),
    ).fetchone()


def guard_owned(*, runtime: bool) -> tuple[Any, ...]:
    return ("cv_guard", True, ["search_path=pg_catalog, cv"], False, runtime, False, False)


def test_0071_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            old_definitions, old_indexes = _function_defs(db, REPLACED_FUNCTIONS), indexes(db)
            old_owners = [owned(db, function) for function in REPLACED_FUNCTIONS]
            old_acl = _acl_snapshot(db)
            for function in WITHDRAWN:
                assert owned(db, function) == guard_owned(runtime=True), function
            assert INDEXES.isdisjoint(old_indexes)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            new_definitions = _function_defs(db, REPLACED_FUNCTIONS)
            assert all(
                new != old for new, old in zip(new_definitions, old_definitions, strict=True)
            )
            # The replaced functions keep their owner and callers.
            assert [owned(db, function) for function in REPLACED_FUNCTIONS] == [
                guard_owned(runtime=False) if function in WITHDRAWN else before
                for function, before in zip(REPLACED_FUNCTIONS, old_owners, strict=True)
            ]
            for function, runtime in NEW_FUNCTIONS.items():
                assert owned(db, function) == guard_owned(runtime=runtime), function
            for function in WITHDRAWN:
                assert owned(db, function) == guard_owned(runtime=False), function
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
            assert indexes(db) == old_indexes

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _function_defs(db, REPLACED_FUNCTIONS) == new_definitions
            assert _acl_snapshot(db) == new_acl
