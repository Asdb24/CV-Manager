"""Role cutover transport refusals preserve the remaining privacy boundaries."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from cv_foundation.auth_contracts import LegacyPolicyDefinition, PolicyActivate
from cv_foundation.candidate_contracts import CandidateQuery
from cv_foundation.company_contracts import CompanyCreate, CompanyOwnerQuery, CompanyQuery
from cv_foundation.position_contracts import PositionCreate, PositionQuery
from pydantic import BaseModel, ValidationError


@pytest.mark.parametrize(
    "model,values",
    [
        (CompanyCreate, {"name": "SYNTHETIC company"}),
        (CompanyQuery, {}),
        (CompanyOwnerQuery, {}),
        (PositionCreate, {"title": "SYNTHETIC position"}),
        (PositionQuery, {}),
        (CandidateQuery, {}),
    ],
)
def test_staff_transport_rejects_obsolete_purpose_context(
    model: type[BaseModel], values: dict[str, Any]
) -> None:
    model.model_validate(values)
    with pytest.raises(ValidationError) as caught:
        model.model_validate({**values, "purpose_id": str(uuid4())})
    assert any(error["type"] == "extra_forbidden" for error in caught.value.errors())


def policy(kind: str, fields: dict[str, Any]) -> dict[str, Any]:
    return {
        "kind": kind,
        "version": "SYNTHETIC role-policy-contract",
        "expires_at": datetime.now(UTC) + timedelta(hours=1),
        "definition": {
            "synthetic_only": True,
            "production_approval": False,
            "clock": "database-utc",
            "description": "SYNTHETIC contract test; no onboarding approval",
            "candidate_policy_format": "candidate-role-v2",
            **fields,
        },
    }


@pytest.mark.parametrize(
    "kind,fields",
    [
        ("source", {"candidate_source_kinds": ["staff_entry"]}),
        ("consent", {"candidate_consent_required": True}),
        (
            "retention",
            {
                "retention_seconds": 60,
                "candidate_restore_allowed": True,
                "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
            },
        ),
        ("erasure", {"candidate_erasure_allowed": True}),
        (
            "resource",
            {
                "public_submission_quota": 1,
                "max_pdf_bytes": 1024,
                "contact_max_characters": 100,
                "candidate_max_page_size": 10,
                "candidate_duplicate_limit": 2,
                "candidate_search_characters": 20,
            },
        ),
    ],
)
def test_new_privacy_policy_requires_its_typed_fields_without_purpose(
    kind: str, fields: dict[str, Any]
) -> None:
    body = policy(kind, fields)
    accepted = PolicyActivate.model_validate(body)
    assert accepted.definition.candidate_policy_format == "candidate-role-v2"
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(
            {**body, "definition": {**body["definition"], "candidate_purpose_ids": [str(uuid4())]}}
        )
    incomplete = dict(body["definition"])
    incomplete.pop(next(key for key in fields if key.startswith("candidate_")))
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate({**body, "definition": incomplete})


def test_legacy_policy_can_be_read_but_cannot_be_reactivated_as_new_authority() -> None:
    old = policy("source", {"candidate_source_kinds": ["staff_entry"]})
    old["definition"].pop("candidate_policy_format")
    old["definition"]["candidate_purpose_ids"] = [str(uuid4())]
    LegacyPolicyDefinition.model_validate(old["definition"])
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(old)
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(policy("purpose", {"candidate_enabled": True}))
