"""Which stored policies a workspace may keep using, and which are replaced."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from cv_api.default_policies import LIFETIME, RENEW_BEFORE, activation, choose
from cv_foundation.auth_contracts import ListedPolicy

NOW = datetime(2026, 12, 22, tzinfo=UTC)
SECOND = timedelta(seconds=1)


def policy(**changes: Any) -> ListedPolicy:
    body = activation("source", {"candidate_source_kinds": ["staff_entry"]}, NOW)
    return ListedPolicy.model_validate(
        {
            "policy_id": uuid4(),
            "kind": "source",
            "version": body.version,
            "owner_user_id": uuid4(),
            "owner_role": "admin",
            "activated_at": NOW,
            "expires_at": NOW + LIFETIME,
            "revoked": False,
            "definition": body.definition.model_dump(exclude_unset=True),
            **changes,
        }
    )


@pytest.mark.parametrize(
    "changes",
    [
        # Activated while the PC clock was ahead: it is not in force yet.
        {"activated_at": NOW + SECOND},
        {"expires_at": NOW + RENEW_BEFORE},
        {"revoked": True},
    ],
)
def test_a_policy_that_is_not_in_force_is_replaced(changes: dict[str, Any]) -> None:
    assert choose([policy(**changes)], NOW) == {}


def test_the_policy_in_force_that_lasts_longest_is_kept() -> None:
    short = policy(expires_at=NOW + RENEW_BEFORE + SECOND)
    kept = policy()
    later = policy(activated_at=NOW + SECOND, expires_at=NOW + 2 * LIFETIME)
    assert choose([short, kept, later], NOW) == {"source": kept.policy_id}
