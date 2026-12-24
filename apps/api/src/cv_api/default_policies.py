"""The five privacy policies a new workspace needs before it can record a candidate.

A candidate pins one policy of each kind (source, consent, retention, erasure, resource).
Development seeds them with scripts/dev_seed.py; an installed copy has no seed, so its first
administrator asks for them once from the setup screen, and again to renew them before they
end. The resource limits come from this API's own settings, which the stored candidate limits
must equal, so the screen never has to know them.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID, uuid4

from cv_foundation.auth_contracts import ListedPolicy, PolicyActivate
from cv_foundation.settings import ClosedModel, Resources

Kind = Literal["source", "consent", "retention", "erasure", "resource"]
KINDS: tuple[Kind, ...] = ("source", "consent", "retention", "erasure", "resource")
# How long a default policy lasts, and how close to its end it is replaced. A candidate keeps
# the versions it pinned; a renewal only gives new records newer versions.
LIFETIME = timedelta(days=365)
RENEW_BEFORE = timedelta(days=30)


class DefaultPolicies(ClosedModel):
    source: UUID
    consent: UUID
    retention: UUID
    erasure: UUID
    resource: UUID
    created: list[Kind]


def definitions(resources: Resources) -> dict[Kind, dict[str, Any]]:
    return {
        "source": {"candidate_source_kinds": ["staff_entry", "candidate_provided", "referral"]},
        "consent": {"candidate_consent_required": True},
        "retention": {
            "retention_seconds": 7 * 24 * 3600,  # the contract maximum
            "candidate_restore_allowed": True,
            "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
        },
        "erasure": {"candidate_erasure_allowed": True},
        "resource": {
            "contact_max_characters": 2000,
            "public_submission_quota": resources.public_submission_quota,
            "max_pdf_bytes": resources.max_pdf_bytes,
            "candidate_max_page_size": resources.candidate_max_page_size,
            "candidate_duplicate_limit": resources.candidate_duplicate_limit,
            "candidate_search_characters": resources.candidate_search_characters,
        },
    }


def activation(kind: Kind, extra: dict[str, Any], now: datetime) -> PolicyActivate:
    return PolicyActivate.model_validate(
        {
            "kind": kind,
            "version": f"default-{kind}-{now:%Y%m%d}-{uuid4().hex[:8]}",
            "expires_at": (now + LIFETIME).isoformat(),
            "definition": {
                "synthetic_only": True,
                "production_approval": False,
                "clock": "database-utc",
                "description": "Chính sách mặc định của bản cài, chỉ dùng cho dữ liệu tổng hợp",
                "candidate_policy_format": "candidate-role-v2",
                **extra,
            },
        }
    )


def usable(record: ListedPolicy, kind: Kind, now: datetime) -> bool:
    return (
        record.kind == kind
        and not record.revoked
        and record.activated_at <= now
        and record.expires_at > now + RENEW_BEFORE
        and getattr(record.definition, "candidate_policy_format", None) == "candidate-role-v2"
    )


def choose(records: list[ListedPolicy], now: datetime) -> dict[Kind, UUID]:
    """For each kind, the live policy that lasts longest, if one lasts long enough."""
    chosen: dict[Kind, ListedPolicy] = {}
    for record in records:
        for kind in KINDS:
            if usable(record, kind, now) and (
                kind not in chosen or record.expires_at > chosen[kind].expires_at
            ):
                chosen[kind] = record
    return {kind: record.policy_id for kind, record in chosen.items()}


def now_utc() -> datetime:
    return datetime.now(UTC)
