"""Backend gate refuses missing, contradictory or merely labelled readbacks."""

from copy import deepcopy
from typing import Any

import pytest

from scripts.phase12_backend_verify import HEAD, PREDECESSOR, verify_readbacks
from scripts.verification.core import EvidenceError


def observed() -> dict[str, dict[str, Any]]:
    return {
        "two-application-histories": dict(
            application_rows=2,
            first_stage="evaluating",
            first_revision=2,
            sibling_stage="received",
            sibling_revision=1,
            first_history_rows=2,
            sibling_history_rows=1,
            rejected_and_replayed_side_effects=0,
            evaluation_rows=0,
            intake_rows=0,
        ),
        "manual-stage-paths": dict(
            final_stage="received",
            final_revision=9,
            history_rows=9,
            evaluation_rows=0,
            rejected_side_effects=0,
        ),
        "response-loss-and-concurrency": dict(
            final_revision=3,
            history_rows=3,
            lost_response_receipts=1,
            concurrent_successes=1,
            concurrent_conflicts=1,
            replay_side_effects=0,
        ),
        "concurrent-duplicate-commands": dict(
            application_rows=1,
            history_rows=2,
            create_receipts=1,
            stage_receipts=1,
            final_revision=2,
        ),
        "company-position-restore": dict(
            archived_positions=1,
            archived_applications=1,
            company_restore_audits=1,
            position_restore_audits=1,
            rejected_and_replayed_side_effects=0,
        ),
        "candidate-restore-privacy": dict(
            attributed_restore_events=1,
            archived_applications=1,
            erased_profile_rows=0,
            erased_application_rows=0,
            erased_candidate_history_rows=0,
            erasure_status="database_purged",
            rejected_and_replayed_side_effects=0,
        ),
        "populated-upgrade": dict(
            predecessor=PREDECESSOR,
            head=HEAD,
            application_rows=1,
            legacy_jd_pin=None,
            legacy_rubric_pin=None,
            replay_side_effects=0,
            populated_downgrade_refused=True,
            preserved_stage_events=2,
            preserved_candidate_events=1,
            preserved_audits=2,
        ),
        "ambiguous-upgrade-refusal": dict(
            predecessor=PREDECESSOR,
            application_rows=2,
            partial_upgrade_functions=0,
            installed_revision=PREDECESSOR,
        ),
        "empty-migration-lifecycle": dict(
            upgraded_revision=HEAD,
            frozen_authority_base_downgrade_refused=True,
            empty_downgrade_revision=PREDECESSOR,
            application_restore_revision="0041_application_restore",
            reupgraded_revision=HEAD,
            legacy_intake_review_grant_restored_at_0041=True,
            legacy_intake_review_revoked=True,
            agency_rows=0,
            application_rows=0,
        ),
        "sql-negative-guards": dict(
            denied_roles=3,
            immutable_pin_cases=4,
            immutable_history_cases=1,
            rejected_side_effects=0,
        ),
        "before-commit-rollback": dict(
            rejected_side_effects=0,
            recovery_revision=2,
            stage_receipts=1,
            history_rows=2,
        ),
        "final-session-expiry": dict(
            audit_barrier_observed=True,
            rejected_side_effects=0,
            application_revision=1,
            rejection_status=401,
        ),
        "final-consent-expiry": dict(
            audit_barrier_observed=True,
            rejected_side_effects=0,
            application_revision=1,
            rejection_status=403,
        ),
        "restore-policy-and-revocation": dict(
            policy_restore_refused=True,
            recruiter_attributed_restore_events=1,
            recruiter_restore_revision=3,
            rejected_side_effects=0,
            revoked_replay_status=403,
        ),
        "legacy-intake-runtime-denial": dict(
            head=HEAD,
            sqlstate="42501",
            sqlstates=["42501"] * 4,
            retained_function=True,
            effective_runtime_execute=False,
            authenticated_roles=["admin", "recruiter"],
            decisions=["create", "link"],
            finalized_source=True,
            pending_intake_rows=1,
            application_rows=0,
            stage_event_rows=0,
            intake_review_rows=0,
            rejected_side_effects=0,
            before_sha256="1" * 64,
            after_sha256="1" * 64,
        ),
    }


def test_consistent_backend_readbacks_are_admitted() -> None:
    verify_readbacks(observed())


@pytest.mark.parametrize("name", list(observed()))
def test_a_pass_label_cannot_replace_a_required_readback(name: str) -> None:
    raw = observed()
    raw[name] = {"outcome": "PASS"}
    with pytest.raises(EvidenceError):
        verify_readbacks(raw)


@pytest.mark.parametrize(
    ("name", "field", "value"),
    [
        ("two-application-histories", "sibling_revision", 2),
        ("manual-stage-paths", "history_rows", 8),
        ("response-loss-and-concurrency", "lost_response_receipts", 2),
        ("concurrent-duplicate-commands", "stage_receipts", True),
        ("company-position-restore", "archived_positions", 0),
        ("candidate-restore-privacy", "erased_profile_rows", 1),
        ("populated-upgrade", "preserved_stage_events", 0),
        ("populated-upgrade", "legacy_rubric_pin", "invented"),
        ("ambiguous-upgrade-refusal", "installed_revision", HEAD),
        ("empty-migration-lifecycle", "agency_rows", False),
        ("final-session-expiry", "rejection_status", 200),
        ("final-consent-expiry", "application_revision", 2),
        ("legacy-intake-runtime-denial", "effective_runtime_execute", True),
        ("legacy-intake-runtime-denial", "after_sha256", "2" * 64),
    ],
)
def test_changed_observations_refuse_despite_pass_label(name: str, field: str, value: Any) -> None:
    raw = deepcopy(observed())
    raw[name][field] = value
    raw[name]["outcome"] = "PASS"
    with pytest.raises(EvidenceError):
        verify_readbacks(raw)
