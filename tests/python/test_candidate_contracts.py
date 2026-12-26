"""Transport/validation tests use only synthetic values and no database."""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from cv_api.candidate_validation import project_validation
from cv_foundation.candidate_contracts import (
    CandidateChange,
    CandidateConsentRenew,
    CandidateCreate,
    CandidateEdit,
    CandidateEligibility,
    CandidateQuery,
    CandidateRecord,
)
from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError


def valid() -> dict[str, Any]:
    return {
        "display_name": "  Hồ sơ MẪU  ",
        "email": "SYNTHETIC@example.invalid",
        "phone": None,
        "source_kind": "staff_entry",
        "source_description": "Nguồn mẫu do nhân viên nhập",
        **{
            name: str(uuid4())
            for name in (
                "source_policy_id",
                "consent_policy_id",
                "retention_policy_id",
                "erasure_policy_id",
                "resource_policy_id",
            )
        },
        "consent_expires_at": (datetime.now(UTC) + timedelta(minutes=15)).isoformat(),
        "consent_confirmed": True,
        "synthetic": True,
    }


def test_display_preserved_without_becoming_a_verified_fact() -> None:
    body = CandidateCreate.model_validate(valid())
    assert body.display_name == "Hồ sơ MẪU"
    assert body.email == "SYNTHETIC@example.invalid"
    assert body.phone is None
    assert "verified" not in body.model_dump()


@pytest.mark.parametrize(
    "instant",
    [
        0,
        1.5,
        True,
        "2026-10-24",
        "2026-10-24T12:00:00",
        "infinity",
        None,
        "2026-02-30T12:00:00Z",
        "2026-10-24 12:00:00Z",
        "2026-10-24T12:00:00.1234567Z",
    ],
)
def test_raw_timestamp_contract_rejects_coercion(instant: object) -> None:
    with pytest.raises(ValidationError):
        CandidateCreate.model_validate({**valid(), "consent_expires_at": instant})


@pytest.mark.parametrize(
    "changes",
    [
        {"consent_confirmed": 1},
        {"synthetic": 1},
        {"consent_confirmed": "true"},
        {"consent_confirmed": False},
        {"synthetic": False},
        {"display_name": "\u200b"},
        {"display_name": "\t"},
        {"display_name": 12},
        {"email": ""},
        {"email": None, "phone": None},
        {"email": {"value": "secret"}},
        {"source_kind": "verified"},
        {"source_description": "\u00a0"},
        {"tenant_id": "caller-controlled"},
        {"score": 5},
    ],
)
def test_invalid_types_authority_and_blank_values(changes: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        CandidateCreate.model_validate({**valid(), **changes})


@pytest.mark.parametrize("revision", [True, 1.2, "1", 0, None, 2147483648])
def test_edit_revision_cannot_be_coerced(revision: object) -> None:
    with pytest.raises(ValidationError):
        CandidateEdit.model_validate(
            {**valid(), "expected_revision": revision, "correction_reason": "Mẫu"}
        )


@pytest.mark.parametrize("value", ["1.0", "01", "-1", "true", True, 1.2, "1e2"])
def test_query_limit_raw_format(value: object) -> None:
    with pytest.raises(ValidationError):
        CandidateQuery.model_validate({"limit": value})


def test_query_only_declared_transport_spellings() -> None:
    result = CandidateQuery.model_validate({"limit": "2", "include_archived": "false"})
    assert result.limit == 2 and result.include_archived is False


def test_error_projection_never_echoes_private_values_or_unknown_names() -> None:
    routes = APIRouter()
    routes.add_api_route(
        "/synthetic", lambda: None, methods=["POST"], operation_id="createCandidate"
    )
    private_marker = "PRIVATE_SYNTHETIC_MARKER"
    error = RequestValidationError(
        [
            {
                "type": "extra_forbidden",
                "loc": ("body", private_marker),
                "input": private_marker,
                "ctx": {"private": private_marker},
            },
            {
                "type": "datetime_format",
                "loc": ("body", "consent_expires_at"),
                "input": private_marker,
            },
        ]
    )
    result = project_validation(routes.routes[0], error, 2)
    assert result is not None and len(result.errors) == 2
    assert private_marker not in result.model_dump_json()
    assert {e.field for e in result.errors} == {None, "consent_expires_at"}
    assert result.errors[0].code == "TIMESTAMP_INVALID"
    assert result.errors[0].message == "Chọn ngày giờ hợp lệ."
    assert "RFC3339" not in result.model_dump_json()
    assert project_validation(object(), error, 2) is None


def test_consent_renewal_contract_and_history_defaults() -> None:
    future = (datetime.now(UTC) + timedelta(minutes=20)).isoformat()
    base_renew: dict[str, Any] = {
        "expected_revision": 1,
        "reason": "  Ứng viên xác nhận gia hạn  ",
        "consent_expires_at": future,
        "consent_confirmed": True,
        "contact": None,
    }
    parsed = CandidateConsentRenew.model_validate(base_renew)
    assert parsed.reason == "Ứng viên xác nhận gia hạn" and parsed.contact is None
    with_contact = CandidateConsentRenew.model_validate(
        {**base_renew, "contact": "  syn@example.invalid  "}
    )
    assert with_contact.contact == "syn@example.invalid"

    for invalid in (
        {k: v for k, v in base_renew.items() if k != "contact"},
        {**base_renew, "contact": ""},
        {**base_renew, "contact": "   "},
        {**base_renew, "consent_confirmed": False},
        {**base_renew, "consent_confirmed": 1},
        {k: v for k, v in base_renew.items() if k != "consent_confirmed"},
        {**base_renew, "reason": "   "},
        {**base_renew, "consent_expires_at": "2026-10-24"},
        {**base_renew, "extra": True},
    ):
        with pytest.raises(ValidationError):
            CandidateConsentRenew.model_validate(invalid)

    # Pre-0067 history rows omit can_renew and consent_max_seconds and must still parse.
    eligibility = CandidateEligibility.model_validate(
        {
            "can_edit": True,
            "can_archive": True,
            "can_restore": False,
            "can_withdraw": True,
            "can_request_erasure": False,
            "actual_erasure": "later_owner_required",
        }
    )
    assert eligibility.can_renew is False
    record = CandidateRecord.model_validate(
        {
            "id": str(uuid4()),
            "scope_id": str(uuid4()),
            "revision": 1,
            "privacy_epoch": str(uuid4()),
            "display_name": "Ứng viên mẫu",
            "email": "syn@example.invalid",
            "phone": None,
            "source_kind": "staff_entry",
            "source_description": "Nguồn mẫu",
            "policy_pins": [],
            "consent_expires_at": future,
            "consent_status": "active",
            "archived_at": None,
            "eligibility": eligibility.model_dump(),
            "score": None,
        }
    )
    assert record.consent_max_seconds is None
    change = CandidateChange.model_validate(
        {
            "revision": 2,
            "scope_id": str(record.scope_id),
            "privacy_epoch": str(record.privacy_epoch),
            "actor_id": str(uuid4()),
            "action": "renew",
            "reason": "Gia hạn mẫu",
            "observed_at": future,
            "assertion_status": "staff_assertion",
            "record": record.model_dump(mode="json"),
        }
    )
    assert change.action == "renew"

    routes = APIRouter()
    routes.add_api_route(
        "/synthetic", lambda: None, methods=["POST"], operation_id="renewCandidateConsent"
    )
    typed_contact = "PRIVATE_CONTACT_SYNTHETIC@example.invalid"
    error = RequestValidationError(
        [
            {
                "type": "value_error",
                "loc": ("body", "contact"),
                "input": typed_contact,
                "ctx": {"error": ValueError("CONTACT_INVALID")},
            }
        ]
    )
    projected = project_validation(routes.routes[0], error, 5)
    assert projected is not None
    assert projected.field == "contact"
    assert projected.errors[0].field == "contact"
    assert typed_contact not in projected.model_dump_json()
