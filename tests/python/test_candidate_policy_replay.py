"""The Phase11 schema extension cannot change a legacy policy command fingerprint."""

import hashlib
import hmac
import json
from typing import Any

import pytest
from cv_api.authentication import policy_command_payload
from cv_foundation.auth_contracts import (
    LegacyPolicyDefinition,
    PolicyActivate,
    PolicyRevoke,
    PurposeGrant,
)
from pydantic import ValidationError


def test_legacy_policy_payload_keeps_its_original_hmac_identity() -> None:
    raw = {
        "kind": "purpose",
        "version": "synthetic-legacy-replay-v1",
        "expires_at": "2099-01-01T00:00:00Z",
        "definition": {
            "synthetic_only": True,
            "production_approval": False,
            "clock": "database-utc",
            "description": "SYNTHETIC legacy command identity",
        },
    }
    legacy = LegacyPolicyDefinition.model_validate(raw["definition"])
    payload: dict[str, Any] = {
        **raw,
        "definition": {
            name: value
            for name, value in legacy.model_dump(mode="json").items()
            if not name.startswith("candidate_")
        },
    }
    with pytest.raises(ValidationError):
        PolicyActivate.model_validate(raw)
    # This expected digest comes from the exact entry-matched legacy schema's
    # eight-field serialization, independently reproduced before this repair.
    digest = hmac.new(
        b"synthetic-unit-key-only",
        json.dumps(payload, sort_keys=True, ensure_ascii=False).encode(),
        hashlib.sha256,
    ).hexdigest()
    assert digest == "282e4bd747d1af85f91e16602442f7f941aebd1247a9da0fe78b4da721da29ef"
    assert payload["definition"]["retention_seconds"] is None
    assert not any(name.startswith("candidate_") for name in payload["definition"])


def test_explicit_candidate_policy_values_are_retained_in_command_identity() -> None:
    body = PolicyActivate.model_validate(
        {
            "kind": "source",
            "version": "synthetic-candidate-binding-v1",
            "expires_at": "2099-01-01T00:00:00Z",
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": "SYNTHETIC explicit candidate permission",
                "candidate_policy_format": "candidate-role-v2",
                "candidate_source_kinds": ["staff_entry"],
            },
        }
    )
    enabled = policy_command_payload(body)
    assert enabled["definition"]["candidate_source_kinds"] == ["staff_entry"]
    disabled_raw = body.model_dump(mode="json", exclude_unset=True)
    disabled_raw["definition"]["candidate_source_kinds"] = ["referral"]
    disabled = PolicyActivate.model_validate(disabled_raw)
    assert policy_command_payload(disabled)["definition"]["candidate_source_kinds"] == ["referral"]
    assert enabled != policy_command_payload(disabled)


def test_other_authentication_command_payloads_keep_their_existing_protocol() -> None:
    revoke = PolicyRevoke(reason="SYNTHETIC withdrawal")
    assert policy_command_payload(revoke) == {"reason": "SYNTHETIC withdrawal"}
    grant = PurposeGrant.model_validate(
        {
            "user_id": "11111111-1111-4111-8111-111111111111",
            "purpose_id": "22222222-2222-4222-8222-222222222222",
            "active": True,
            "expected_revision": 0,
        }
    )
    # Historical wire serialization remains readable; no active grant helper is invoked.
    assert grant.model_dump(mode="json") == {
        "user_id": "11111111-1111-4111-8111-111111111111",
        "purpose_id": "22222222-2222-4222-8222-222222222222",
        "active": True,
        "expected_revision": 0,
    }
