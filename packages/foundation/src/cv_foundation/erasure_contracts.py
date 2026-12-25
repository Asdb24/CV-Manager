"""Admin erasure of a candidate's personal data.

A candidate's data lives in privacy scopes; erasing a scope removes everything in it at once
(cv.erase_scope) and storage maintenance then deletes its files. The owner chose (2026-12-08)
that an admin reviews the candidates whose consent has expired or been withdrawn and erases
them after confirmation; nothing is purged automatically. Erasure cannot be undone.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StrictBool, StrictInt, StrictStr, model_validator

from cv_foundation.position_contracts import Revision
from cv_foundation.settings import ClosedModel

ErasureStatus = Literal["requested", "database_purged", "files_pending", "verified"]


class CandidateErase(ClosedModel):
    """Required revision guard for permanent erasure so a stale list or page cannot erase
    a candidate whose consent was renewed or whose record changed.

    `only_in_companies` is given when the candidate leaves with companies being deleted: the
    erasure is refused when the candidate also applied to any other company."""

    expected_revision: Revision
    only_in_companies: Annotated[list[UUID], Field(min_length=1)] | None = None


class ErasureDueItem(ClosedModel):
    """A candidate due for admin erasure: consent expired or withdrawn, a policy pinned on the
    record no longer in force (`policy_ended`), or one that has not started because the PC clock
    is behind (`policy_not_started`); the last two have no end date. `openable` is true only while
    every pinned policy is still live, matching `candidate_profile_guard_v2`. No name or contact:
    those close with the record."""

    candidate_id: UUID
    revision: Revision
    consent_status: Literal["expired", "withdrawn", "policy_ended", "policy_not_started"]
    consent_ended_at: datetime | None
    applications: Annotated[StrictInt, Field(ge=0)]
    positions: list[StrictStr]
    # The candidate's erasure policy allows an erasure.
    erasure_allowed: StrictBool
    # Whether staff can still open the candidate's page (all pinned policies are live).
    openable: StrictBool


class ErasureDue(ClosedModel):
    items: list[ErasureDueItem]
    # Uncapped count of candidates due for erasure; may exceed len(items) at DUE_LIMIT.
    total: Annotated[StrictInt, Field(ge=0)]
    # Erasures whose files are still being deleted (finished on the next maintenance pass).
    files_pending: Annotated[StrictInt, Field(ge=0)]

    @model_validator(mode="after")
    def total_covers_items(self) -> ErasureDue:
        if self.total < len(self.items):
            raise ValueError("ERASURE_TOTAL_INCONSISTENT")
        return self


class ErasureRequestState(ClosedModel):
    id: UUID
    status: ErasureStatus


class ErasureReceipt(ClosedModel):
    """What an erasure did: one request per privacy scope of the candidate. `complete` once
    every request is final: `verified` (its files deleted and checked) or `database_purged`
    (it had no files). `files_pending` means the files are still to be deleted."""

    candidate_id: UUID
    requests: list[ErasureRequestState]
    complete: StrictBool
