"""Time limits for work whose size grows with the stored data, not with the request."""

from __future__ import annotations

from cv_foundation.database import Transaction

# A run has no cap on its applications and a company none on its positions, so reading,
# copying or deleting a whole one can outlast the limit every other statement keeps.
# The desktop waits a little longer: LARGE_OPERATION_TIMEOUT_MS in packages/api-client.
LARGE_OPERATION_TIMEOUT_MS = 120_000


def allow_large_operation(tx: Transaction) -> None:
    """Raise the statement limit until this transaction ends."""
    tx.execute(
        "SELECT set_config('statement_timeout', %s, true)", (str(LARGE_OPERATION_TIMEOUT_MS),)
    )
