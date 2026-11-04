"""Real purpose-free business SQL/API acceptance on explicitly owned fixtures."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest
from conftest import AuthWorkspace, make_workspace
from role_business_fixture import (
    HEAD,
    PREDECESSOR,
    assert_business_ownership_acl,
    bootstrap_business,
    catalog_snapshot,
    create_candidate,
    execute_failed0040_fixture,
    failed0040_fixture_files,
    headers,
    legacy_snapshot,
    migration_lock_preconditions,
    seed_legacy,
    split_frozen0040_first_create,
)


@pytest.fixture(params=["local", "server"])
def business_workspace(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    request: pytest.FixtureRequest,
    tmp_path: Path,
) -> Iterator[AuthWorkspace]:
    with make_workspace(
        pytestconfig, monkeypatch, str(request.param), tmp_path, migration_revision=HEAD
    ) as value:
        yield value


def test_role_business_smoke_no_purpose(business_workspace: AuthWorkspace) -> None:
    w = business_workspace
    assert_business_ownership_acl(w)
    f = bootstrap_business(w)
    for session in (f.admin, f.recruiter):
        access = w.client.get("/staff/v1/access", headers=headers(session))
        assert access.status_code == 200, access.json().get("code")
        assert "candidate.write" in access.json()["permissions"]
        owners = w.client.get("/staff/v1/company-owners", headers=headers(session))
        assert owners.status_code == 200, owners.json().get("code")
    company = w.client.post(
        "/staff/v1/companies",
        headers=headers(f.recruiter),
        json={"name": "SYNTHETIC role business"},
    )
    assert company.status_code == 201, company.json().get("code")
    record = create_candidate(w, f)
    assert record["score"] is None
    assert record["email"] == f.body["email"] and "purpose_id" not in record
    assert {p["kind"] for p in record["policy_pins"]} == {
        "source",
        "consent",
        "retention",
        "erasure",
        "resource",
    }
    metadata = w.client.get("/staff/v1/candidates/metadata", headers=headers(f.recruiter))
    assert metadata.status_code == 200, metadata.json().get("code")
    assert "purposes" not in metadata.json()
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.purpose_grant").fetchone() == (0,)
        assert db.execute(
            "SELECT count(*) FROM cv.policy_version WHERE kind='purpose'"
        ).fetchone() == (0,)
        assert db.execute(
            "SELECT purpose_id FROM cv.privacy_scope WHERE id=%s", (record["scope_id"],)
        ).fetchone() == (None,)
        assert db.execute("SELECT count(*) FROM cv.command_result_v2").fetchone() == (2,)


@pytest.mark.parametrize("realm", ["local", "server"])
def test_frozen0040_failed_apply_rolls_back_exact0039(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
) -> None:
    """Diagnostic PASS means reproduced refusal+rollback, never business/migration PASS."""
    migration_files = failed0040_fixture_files()
    frozen = {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in migration_files}
    with make_workspace(
        pytestconfig, monkeypatch, realm, tmp_path, migration_revision=PREDECESSOR
    ) as w:
        seed = seed_legacy(w)
        old_rows = legacy_snapshot(w)
        assert len(old_rows["candidate_context"]) == 1
        assert old_rows["candidate_change"][0]["record"]["id"] == seed.candidate["id"]
        catalog_before = catalog_snapshot(w)
        assert catalog_before["revision"] == [(PREDECESSOR,)]
        preconditions = migration_lock_preconditions(w)
        assert preconditions["migration_identity"][:2] == ("cv_migrator", "cv_migrator")
        assert preconditions["guard_identity"] == ("cv_migrator", "cv_guard")
        with pytest.raises(psycopg.errors.InsufficientPrivilege) as failure:
            execute_failed0040_fixture(w)
        original = failure.value
        assert original.sqlstate == "42501"
        assert original.diag.message_primary == "permission denied for table candidate"
        # The exact historical fixture always rolls back before returning error;
        # these are independent connections, before make_workspace drops its DB.
        catalog_after = catalog_snapshot(w)
        assert catalog_after == catalog_before
        assert legacy_snapshot(w) == old_rows
        assert migration_lock_preconditions(w) == preconditions
        with w.connect() as db:
            assert db.execute("SELECT version_num FROM public.alembic_version").fetchone() == (
                PREDECESSOR,
            )
            assert db.execute(
                "SELECT to_regclass('cv.candidate_profile_v2'),"
                "to_regclass('cv.candidate_legacy_lineage_v2'),"
                "to_regclass('cv.candidate_change_v2'),to_regclass('cv.command_result_v2'),"
                "to_regprocedure('cv.staff_require_v2(text)'),"
                "to_regprocedure('cv.auth_policy_write_v2(text,uuid,cv.digest,jsonb)')"
            ).fetchone() == (None, None, None, None, None, None)

        def digest(value: object) -> str:
            return hashlib.sha256(
                json.dumps(value, sort_keys=True, default=str).encode()
            ).hexdigest()

        report = {
            "kind": "EXPECTED_FAILED_APPLY_AND_EXACT_ROLLBACK_ONLY",
            "realm": realm,
            "predecessor": PREDECESSOR,
            "attempted_revision": HEAD,
            "sqlstate": original.sqlstate,
            "safe_error": original.diag.message_primary,
            "before_catalog_sha256": digest(catalog_before),
            "after_catalog_sha256": digest(catalog_after),
            "before_rows_sha256": digest(old_rows),
            "after_rows_sha256": digest(legacy_snapshot(w)),
            "migration_preconditions": preconditions,
            "no_partial_v2_objects": True,
            "catalog_and_acl_exact": True,
            "rows_exact": True,
            "readback_before_fixture_cleanup": True,
            "business_test_executed": False,
            "sql_file_sha256": frozen,
        }
        # Coordinator stdout is retained even when a later assertion fails.
        print("ROLE0040_ROLLBACK_READBACK=" + json.dumps(report, sort_keys=True, default=str))
    assert {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in migration_files} == frozen


@pytest.mark.parametrize("realm", ["local", "server"])
def test_frozen0040_split_prefix_then_first_create(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    realm: str,
) -> None:
    """Locate the first failed statement; successful prefix is not migration PASS."""
    with make_workspace(
        pytestconfig, monkeypatch, realm, tmp_path, migration_revision=PREDECESSOR
    ) as w:
        seed_legacy(w)
        before_rows, before_catalog = legacy_snapshot(w), catalog_snapshot(w)
        assert before_catalog["revision"] == [(PREDECESSOR,)]
        before_privileges = migration_lock_preconditions(w)
        observed = split_frozen0040_first_create(w)
        # Read every rollback boundary before assertions on expected failure phase,
        # so a different failure still has evidence before owned fixture cleanup.
        after_catalog, after_rows = catalog_snapshot(w), legacy_snapshot(w)
        after_privileges = migration_lock_preconditions(w)

        def digest(value: object) -> str:
            return hashlib.sha256(
                json.dumps(value, sort_keys=True, default=str).encode()
            ).hexdigest()

        report = {
            "kind": "FROZEN_SQL_STATEMENT_LOCALIZATION_AND_ROLLBACK_ONLY",
            "realm": realm,
            "observed": observed,
            "before_catalog_sha256": digest(before_catalog),
            "after_catalog_sha256": digest(after_catalog),
            "before_rows_sha256": digest(before_rows),
            "after_rows_sha256": digest(after_rows),
            "catalog_and_acl_exact": before_catalog == after_catalog,
            "rows_exact": before_rows == after_rows,
            "privileges_exact": before_privileges == after_privileges,
            "revision_after": after_catalog["revision"],
            "readback_before_fixture_cleanup": True,
            "business_test_executed": False,
            "migration_succeeded": False,
        }
        print("ROLE0040_SPLIT_READBACK=" + json.dumps(report, sort_keys=True, default=str))
        assert before_catalog == after_catalog and before_rows == after_rows
        assert before_privileges == after_privileges
        assert observed["prefix_completed"] is True
        assert observed["prefix_identity"][:2] == ("cv_migrator", "cv_guard")
        assert observed["prefix_locks"] == [
            (name, "ShareRowExclusiveLock", True)
            for name in (
                "candidate",
                "candidate_assertion",
                "candidate_change",
                "candidate_command",
                "candidate_context",
                "candidate_normalization",
                "contact_revision",
                "policy_version",
                "privacy_scope",
            )
        ]
        assert observed["first_create_completed"] is False
        assert observed["error"] is not None
        assert observed["error"]["phase"] == "first_create"
        assert observed["error"]["sqlstate"] == "42501"
        assert observed["error"]["message_primary"] == "permission denied for table candidate"
        assert observed["error"]["transaction_status"] == "INERROR"
        assert observed["rollback_transaction_status"] == "IDLE"
        assert observed["identity_after_rollback"] == ("cv_migrator", "cv_migrator")
        assert observed["references_privileges"] == [
            ("candidate", "cv_migrator", False, True),
            ("privacy_scope", "cv_migrator", False, True),
        ]
        with w.connect() as db:
            assert db.execute("SELECT to_regclass('cv.candidate_profile_v2')").fetchone() == (None,)
