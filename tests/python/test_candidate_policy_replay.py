"""The Phase11 schema extension cannot change a legacy policy command fingerprint."""

import hashlib
import hmac
import json

from cv_api.authentication import policy_command_payload
from cv_foundation.auth_contracts import PolicyActivate, PolicyRevoke, PurposeGrant


def test_legacy_policy_payload_keeps_its_original_hmac_identity() -> None:
    body = PolicyActivate.model_validate(
        {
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
    )
    payload = policy_command_payload(body)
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
            "kind": "purpose",
            "version": "synthetic-candidate-binding-v1",
            "expires_at": "2099-01-01T00:00:00Z",
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": "SYNTHETIC explicit candidate permission",
                "candidate_enabled": True,
            },
        }
    )
    enabled = policy_command_payload(body)
    assert enabled["definition"]["candidate_enabled"] is True
    disabled_raw = body.model_dump(mode="json", exclude_unset=True)
    disabled_raw["definition"]["candidate_enabled"] = False
    disabled = PolicyActivate.model_validate(disabled_raw)
    assert policy_command_payload(disabled)["definition"]["candidate_enabled"] is False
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
    assert policy_command_payload(grant) == {
        "user_id": "11111111-1111-4111-8111-111111111111",
        "purpose_id": "22222222-2222-4222-8222-222222222222",
        "active": True,
        "expected_revision": 0,
    }
