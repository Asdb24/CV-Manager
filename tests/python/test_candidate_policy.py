"""Candidate policy extensions preserve legacy admission and reject partial authority."""

import copy
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from cv_foundation.auth_contracts import LegacyPolicyDefinition, PolicyActivate
from pydantic import ValidationError


def declaration(kind: str, *, candidate: bool) -> dict[str, Any]:
    base: dict[str, Any] = {
        "synthetic_only": True,
        "production_approval": False,
        "clock": "database-utc",
        "description": "SYNTHETIC typed policy admission",
    }
    if kind == "retention":
        base["retention_seconds"] = 1200
    if kind == "resource":
        base.update(public_submission_quota=3, max_pdf_bytes=4096, contact_max_characters=200)
    if candidate:
        additions: dict[str, dict[str, Any]] = {
            "purpose": {"candidate_enabled": True},
            "source": {"candidate_source_kinds": ["staff_entry", "candidate_provided", "referral"]},
            "consent": {"candidate_consent_required": True},
            "retention": {
                "candidate_restore_allowed": True,
                "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
            },
            "erasure": {"candidate_erasure_allowed": True},
            "resource": {
                "candidate_max_page_size": 10,
                "candidate_duplicate_limit": 3,
                "candidate_search_characters": 80,
            },
        }
        base.update(additions[kind])
        if kind != "purpose":
            base["candidate_policy_format"] = "candidate-role-v2"
    return {
        "kind": kind,
        "version": "synthetic-candidate-policy-v1",
        "expires_at": (datetime.now(UTC) + timedelta(minutes=10)).isoformat(),
        "definition": base,
    }


@pytest.mark.parametrize(
    "kind", ["source", "purpose", "consent", "retention", "erasure", "resource"]
)
@pytest.mark.parametrize("candidate", [False, True])
def test_legacy_and_complete_candidate_policy_groups_are_distinct_valid_inputs(
    kind: str, candidate: bool
) -> None:
    body = declaration(kind, candidate=candidate)
    if not candidate or kind == "purpose":
        legacy = LegacyPolicyDefinition.model_validate(body["definition"])
        assert legacy.synthetic_only is True and legacy.production_approval is False
        with pytest.raises(ValidationError):
            PolicyActivate.model_validate(body)
    else:
        result = PolicyActivate.model_validate(body)
        assert result.kind == kind
        assert result.definition.synthetic_only is True
        assert result.definition.production_approval is False
        assert result.definition.candidate_policy_format == "candidate-role-v2"


@pytest.mark.parametrize(
    "kind", ["source", "purpose", "consent", "retention", "erasure", "resource"]
)
def test_partial_group_or_explicit_null_does_not_grant_candidate_authority(kind: str) -> None:
    body = declaration(kind, candidate=True)
    field = next(name for name in body["definition"] if name.startswith("candidate_"))
    body["definition"][field] = None
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(body)


@pytest.mark.parametrize("kind", ["source", "consent", "retention", "erasure", "resource"])
def test_candidate_policy_requires_explicit_current_format(kind: str) -> None:
    body = declaration(kind, candidate=True)
    del body["definition"]["candidate_policy_format"]
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(body)


@pytest.mark.parametrize("bad", [None, False, 1, 0, "true", "false", [], {}])
def test_candidate_consent_cannot_be_coerced(bad: object) -> None:
    body = declaration("consent", candidate=True)
    body["definition"]["candidate_consent_required"] = bad
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(body)


@pytest.mark.parametrize(
    "field", ["candidate_enabled", "candidate_restore_allowed", "candidate_erasure_allowed"]
)
@pytest.mark.parametrize("bad", [1, "true", None])
def test_candidate_boolean_fields_reject_raw_malformed_values(field: str, bad: object) -> None:
    kind = {
        "candidate_enabled": "purpose",
        "candidate_restore_allowed": "retention",
        "candidate_erasure_allowed": "erasure",
    }[field]
    body = declaration(kind, candidate=True)
    body["definition"][field] = bad
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(body)


@pytest.mark.parametrize(
    "field", ["candidate_purpose_ids", "candidate_source_kinds", "candidate_data_classes"]
)
def test_policy_scope_and_class_lists_reject_duplicate_values(field: str) -> None:
    kind = {
        "candidate_purpose_ids": "source",
        "candidate_source_kinds": "source",
        "candidate_data_classes": "retention",
    }[field]
    body = declaration(kind, candidate=True)
    if field == "candidate_purpose_ids":
        body["definition"][field] = [str(uuid4())]
    values = body["definition"][field]
    values[-1] = values[0] if len(values) > 1 else values[-1]
    if len(values) == 1:
        values.append(values[0])
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(body)


def test_candidate_extension_does_not_waive_legacy_resource_requirements() -> None:
    value = declaration("resource", candidate=True)
    for field in ("public_submission_quota", "max_pdf_bytes", "contact_max_characters"):
        body = copy.deepcopy(value)
        del body["definition"][field]
        with pytest.raises(ValidationError):
            PolicyActivate.model_validate(body)


def test_candidate_policy_rejects_cross_kind_fields_and_incompatible_limits() -> None:
    source = declaration("source", candidate=True)
    source["definition"]["candidate_enabled"] = True
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(source)
    limits = declaration("resource", candidate=True)
    limits["definition"]["candidate_duplicate_limit"] = 11
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(limits)
