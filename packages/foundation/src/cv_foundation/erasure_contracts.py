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

from pydantic import Field, StrictBool, StrictInt, StrictStr

from cv_foundation.settings import ClosedModel

ErasureStatus = Literal["requested", "database_purged", "files_pending", "verified"]


class ErasureDueItem(ClosedModel):
    """A candidate whose consent has ended. No name or contact: those close with consent."""

    candidate_id: UUID
    consent_status: Literal["expired", "withdrawn"]
    consent_ended_at: datetime
    applications: Annotated[StrictInt, Field(ge=0)]
    positions: list[StrictStr]
    # The candidate's erasure policy allows an erasure.
    erasure_allowed: StrictBool


class ErasureDue(ClosedModel):
    items: list[ErasureDueItem]
    # Erasures whose files are still being deleted (finished on the next maintenance pass).
    files_pending: Annotated[StrictInt, Field(ge=0)]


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
