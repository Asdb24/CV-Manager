"""Read-only Phase 12 backend proof reader for an exclusive evidence run."""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from scripts.verification.core import EvidenceError, contained, fail, project_root, read_json, sha
from scripts.verification.results import pytest_results
from scripts.verification.verify import verify

REQUIRED_TESTS = {
    "backend": {
        "test_fixture_smoke",
        "test_two_applications_keep_distinct_pins_stages_and_histories",
        "test_stage_rules_and_every_manual_path",
        "test_invalid_raw_requests_binding_and_nonstaff_are_atomic",
        "test_lost_response_retry_and_competing_revision",
        "test_simultaneous_same_key_create_and_stage_commit_once",
        "test_expired_revoked_inactive_and_foreign_agency_are_atomic",
        "test_wrong_realm_bearer_never_reads_or_mutates_local_application",
        "test_application_settings_validate_and_drive_two_http_profiles",
    },
    "migration": {
        "test_populated_0040_upgrade_retains_stage_history_and_never_invents_pins",
        "test_0041_refuses_ambiguous_legacy_application_identity_atomically",
        "test_empty_database_downgrade_reupgrade_lifecycle",
    },
    "restore": {
        "test_company_position_restore_retains_history_refuses_wrong_parent_and_replays",
        "test_candidate_restore_retains_history_and_refuses_withdrawn_or_erased_candidate",
        "test_candidate_restore_policy_and_current_authority_are_rechecked",
    },
    "transactions": {
        "test_current_legacy_intake_review_denied_without_writes",
        "test_sql_guards_deny_direct_writes_and_immutable_pin_history_changes",
        "test_http_failure_before_commit_rolls_back_receipt_event_and_audit",
        "test_http_final_expiry_rolls_back_provisional_stage[session]",
        "test_http_final_expiry_rolls_back_provisional_stage[consent]",
    },
}
HEAD = "0042_guard_legacy_intake"
PREDECESSOR = "0040_staff_role_business"
READBACK_NAMES = (
    "two-application-histories",
    "manual-stage-paths",
    "response-loss-and-concurrency",
    "concurrent-duplicate-commands",
    "company-position-restore",
    "candidate-restore-privacy",
    "populated-upgrade",
    "ambiguous-upgrade-refusal",
    "empty-migration-lifecycle",
    "sql-negative-guards",
    "before-commit-rollback",
    "final-session-expiry",
    "final-consent-expiry",
    "restore-policy-and-revocation",
    "legacy-intake-runtime-denial",
)


def matches(actual: dict[str, Any], expected: dict[str, Any]) -> bool:
    return all(
        key in actual and type(actual[key]) is type(value) and actual[key] == value
        for key, value in expected.items()
    )


def verify_readbacks(observed: dict[str, dict[str, Any]]) -> None:
    """Reconcile observed values alongside the independently normalized tests."""
    fail("PHASE12_READBACK_SET_INVALID", set(observed) == set(READBACK_NAMES))
    first = observed["two-application-histories"]
    expected = {
        "application_rows": 2,
        "first_stage": "evaluating",
        "first_revision": 2,
        "sibling_stage": "received",
        "sibling_revision": 1,
        "first_history_rows": 2,
        "sibling_history_rows": 1,
        "rejected_and_replayed_side_effects": 0,
        "evaluation_rows": 0,
        "intake_rows": 0,
    }
    fail("PHASE12_APPLICATION_READBACK_INVALID", matches(first, expected))
    stages = observed["manual-stage-paths"]
    revision = stages.get("final_revision")
    fail(
        "PHASE12_STAGE_READBACK_INVALID",
        stages.get("final_stage") == "received"
        and type(revision) is int
        and revision > 5
        and stages.get("history_rows") == revision
        and stages.get("evaluation_rows") == 0
        and stages.get("rejected_side_effects") == 0,
    )
    expected_by_name: dict[str, dict[str, Any]] = {
        "response-loss-and-concurrency": {
            "final_revision": 3,
            "history_rows": 3,
            "lost_response_receipts": 1,
            "concurrent_successes": 1,
            "concurrent_conflicts": 1,
            "replay_side_effects": 0,
        },
        "concurrent-duplicate-commands": {
            "application_rows": 1,
            "history_rows": 2,
            "create_receipts": 1,
            "stage_receipts": 1,
            "final_revision": 2,
        },
        "company-position-restore": {
            "archived_positions": 1,
            "archived_applications": 1,
            "company_restore_audits": 1,
            "position_restore_audits": 1,
            "rejected_and_replayed_side_effects": 0,
        },
        "candidate-restore-privacy": {
            "attributed_restore_events": 1,
            "archived_applications": 1,
            "erased_profile_rows": 0,
            "erased_application_rows": 0,
            "erased_candidate_history_rows": 0,
            "erasure_status": "database_purged",
            "rejected_and_replayed_side_effects": 0,
        },
        "populated-upgrade": {
            "predecessor": PREDECESSOR,
            "head": HEAD,
            "application_rows": 1,
            "legacy_jd_pin": None,
            "legacy_rubric_pin": None,
            "replay_side_effects": 0,
            "populated_downgrade_refused": True,
        },
        "ambiguous-upgrade-refusal": {
            "predecessor": PREDECESSOR,
            "application_rows": 2,
            "partial_upgrade_functions": 0,
            "installed_revision": PREDECESSOR,
        },
        "empty-migration-lifecycle": {
            "upgraded_revision": HEAD,
            "frozen_authority_base_downgrade_refused": True,
            "empty_downgrade_revision": PREDECESSOR,
            "application_restore_revision": "0041_application_restore",
            "reupgraded_revision": HEAD,
            "legacy_intake_review_grant_restored_at_0041": True,
            "legacy_intake_review_revoked": True,
            "agency_rows": 0,
            "application_rows": 0,
        },
        "sql-negative-guards": {
            "denied_roles": 3,
            "immutable_pin_cases": 4,
            "immutable_history_cases": 1,
            "rejected_side_effects": 0,
        },
        "before-commit-rollback": {
            "rejected_side_effects": 0,
            "recovery_revision": 2,
            "stage_receipts": 1,
            "history_rows": 2,
        },
        "restore-policy-and-revocation": {
            "policy_restore_refused": True,
            "recruiter_attributed_restore_events": 1,
            "recruiter_restore_revision": 3,
            "rejected_side_effects": 0,
            "revoked_replay_status": 403,
        },
        "legacy-intake-runtime-denial": {
            "head": HEAD,
            "sqlstate": "42501",
            "sqlstates": ["42501"] * 4,
            "retained_function": True,
            "effective_runtime_execute": False,
            "authenticated_roles": ["admin", "recruiter"],
            "decisions": ["create", "link"],
            "finalized_source": True,
            "pending_intake_rows": 1,
            "application_rows": 0,
            "stage_event_rows": 0,
            "intake_review_rows": 0,
            "rejected_side_effects": 0,
        },
    }
    for name, expected in expected_by_name.items():
        actual = observed[name]
        fail("PHASE12_READBACK_INVALID:" + name, matches(actual, expected))
    denied_intake = observed["legacy-intake-runtime-denial"]
    before = denied_intake.get("before_sha256")
    fail(
        "PHASE12_LEGACY_INTAKE_ROLLBACK_READBACK_INVALID",
        isinstance(before, str)
        and bool(re.fullmatch(r"[a-f0-9]{64}", before))
        and denied_intake.get("after_sha256") == before,
    )
    populated = observed["populated-upgrade"]
    for key in ("preserved_stage_events", "preserved_candidate_events", "preserved_audits"):
        fail(
            "PHASE12_HISTORY_READBACK_MISSING",
            type(populated.get(key)) is int and populated[key] > 0,
        )
    for name in ("final-session-expiry", "final-consent-expiry"):
        expired = observed[name]
        fail(
            "PHASE12_FINAL_AUTHORITY_READBACK_INVALID",
            matches(
                expired,
                {
                    "audit_barrier_observed": True,
                    "rejected_side_effects": 0,
                    "application_revision": 1,
                },
            )
            and type(expired.get("rejection_status")) is int
            and expired["rejection_status"] in {401, 403},
        )


def verify_backend(root: Path, run_name: str, settings: Path, *, sealed: bool) -> dict[str, Any]:
    result = verify(root, run_name, settings, sealed=sealed)
    folder = contained(root, run_name)
    declared = read_json(folder / "run.json")["requirements_sha256"]
    canonical = root / "docs/verification/phase-12/BACKEND_ACCEPTANCE.json"
    fail("PHASE12_ACCEPTANCE_DECLARATION_MISMATCH", sha(canonical.read_bytes()) == declared)
    attempts = list((folder / "commands/backend-http-postgresql").glob("attempt-*"))
    fail("PHASE12_BACKEND_ATTEMPT_COUNT_INVALID", len(attempts) == 1)
    artifacts = attempts[0] / "artifacts"
    tests = pytest_results(read_json(artifacts / "raw/pytest.json"))
    actual = {row["test_id"] for row in tests if row["status"] == "passed"}
    required = {
        f"tests/auth/test_phase12_{module}.py::{name}"
        for module, names in REQUIRED_TESTS.items()
        for name in names
    }
    fail("PHASE12_MANDATORY_BACKEND_EXECUTION_MISSING", required <= actual)
    observed = {
        name: read_json(artifacts / f"phase12-readback/{name}.json") for name in READBACK_NAMES
    }
    verify_readbacks(observed)
    return {
        **result,
        "schema": "cv-phase12-backend-verification/v1",
        "backend_test_identities": len(required),
        "database_readbacks": list(READBACK_NAMES),
        "scope": "Backend checkpoint before desktop implementation",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--run", required=True)
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--sealed", action="store_true")
    args = parser.parse_args()
    try:
        result = verify_backend(
            project_root(args.root), args.run, args.settings, sealed=args.sealed
        )
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (EvidenceError, OSError, KeyError, TypeError, ValueError) as error:
        code = str(error) if isinstance(error, EvidenceError) else "PHASE12_BACKEND_PROOF_INVALID"
        print(json.dumps({"verified": False, "code": code}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
