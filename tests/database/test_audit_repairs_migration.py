"""Migration 0065_audit_repairs: upgrade, downgrade and re-upgrade on a scratch database."""

from __future__ import annotations

from cv_foundation.settings import DatabaseTestSettings

from .test_password_change_migration import (
    _acl_snapshot,
    _connect,
    _function_defs,
    _migrate,
    _revision,
    _scratch_database,
)

PREDECESSOR = "0064_password_change"
HEAD = "0065_audit_repairs"
NEW_FUNCTIONS = (
    "ai_job_times_v1()",
    "ai_proposal_times_v1()",
    "candidate_profile_current_v1(uuid,uuid)",
    "upload_openable_v1(uuid,uuid,uuid)",
)
REPLACED_FUNCTIONS = (
    "announcement_archive_v1(uuid,uuid)",
    "assessment_reviewable_v1(uuid,uuid)",
    "auth_login_begin(uuid,text)",
    "auth_login_finish_v2(uuid,uuid,text,cv.digest,boolean)",
    "auth_policy_list_v2(uuid)",
    "candidate_duplicates_v2(uuid,integer)",
    "candidate_page_v2(uuid,text,boolean,integer,jsonb)",
    "candidate_profile_guard_v2(uuid,uuid,boolean)",
    "erasure_authority_v1(uuid,uuid,timestamptz)",
    "erasure_due_v1(integer)",
    "fact_review_usable_v1(cv.fact_review)",
    "report_rows_v2(uuid,uuid,text,text,uuid,integer)",
    "screening_document_v2(uuid,uuid,cv.digest,cv.file_intent)",
    "support_thread_v1(uuid,uuid,boolean,uuid,boolean)",
)


def test_0065_audit_repairs_upgrade_downgrade_and_reupgrade(
    db_config: DatabaseTestSettings, passwords: dict[str, str]
) -> None:
    with _scratch_database(db_config, passwords) as dbname:
        _migrate(db_config, passwords, dbname, "upgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            old_definitions = _function_defs(db, REPLACED_FUNCTIONS)
            old_acl = _acl_snapshot(db)

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            new_definitions = _function_defs(db, REPLACED_FUNCTIONS)
            assert all(
                new != old for new, old in zip(new_definitions, old_definitions, strict=True)
            )
            new_acl = _acl_snapshot(db)
            # The replaced functions keep their callers; the new ones are internal.
            added = [row for row in new_acl if row not in old_acl]
            assert [row[1].removeprefix("cv.") for row in added] == list(NEW_FUNCTIONS)
            assert [row for row in new_acl if row not in added] == old_acl
            rows = db.execute(
                "SELECT pg_get_userbyid(p.proowner),p.prosecdef,p.proconfig,"
                "has_function_privilege('public',p.oid,'EXECUTE'),"
                "has_function_privilege('cv_runtime',p.oid,'EXECUTE'),"
                "has_function_privilege('cv_public',p.oid,'EXECUTE'),"
                "has_function_privilege('cv_probe',p.oid,'EXECUTE') "
                "FROM unnest(%s::text[]) n JOIN pg_proc p ON p.oid=('cv.'||n)::regprocedure",
                (list(NEW_FUNCTIONS),),
            ).fetchall()
            guarded = ("cv_guard", True, ["search_path=pg_catalog, cv"], False, False, False, False)
            assert rows == [guarded] * len(NEW_FUNCTIONS)

        _migrate(db_config, passwords, dbname, "downgrade", PREDECESSOR)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == PREDECESSOR
            assert _function_defs(db, REPLACED_FUNCTIONS) == old_definitions
            assert _acl_snapshot(db) == old_acl

        _migrate(db_config, passwords, dbname, "upgrade", HEAD)
        with _connect(db_config, passwords, dbname) as db:
            assert _revision(db) == HEAD
            assert _function_defs(db, REPLACED_FUNCTIONS) == new_definitions
            assert _acl_snapshot(db) == new_acl
