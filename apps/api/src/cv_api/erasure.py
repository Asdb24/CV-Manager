"""Admin erasure of a candidate, and the list of candidates due for it.

An erasure runs cv.candidate_erase_v2 (every privacy scope of the candidate through
cv.erase_scope, after checking the expected profile revision) in one transaction, then storage
maintenance (Documents.reconcile) until it has nothing left, which deletes the erased PDFs from
disk and marks each request verified. Reading the due list also finishes any maintenance an
earlier erasure left (the API stopped between the two, say). Maintenance needs a staff session,
so it runs only inside these admin requests.

Once the first transaction has committed, the data is gone and nothing can undo it, so
whatever happens next the request answers with a receipt: maintenance stops after a time
budget, and a status that cannot be read is reported as files still pending, never as a failed
erasure.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any
from uuid import UUID

from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.erasure_contracts import ErasureDue, ErasureReceipt, ErasureRequestState

from cv_api.authentication import Authentication
from cv_api.documents import DocumentError, Documents
from cv_api.errors import (
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    STATUS_MESSAGES,
    classify,
    session_lost,
)
from cv_api.integrity import IntegrityError

logger = logging.getLogger(__name__)

DUE_LIMIT = 200
# Maximum ids accepted per cv.erasure_status_v1 call (0058_candidate_erasure.sql).
STATUS_BATCH = 100
# Final request states: files deleted and checked (verified), or none to delete
# (database_purged).
DONE = frozenset({"verified", "database_purged"})
# Maintenance passes per request; each deletes up to the storage policy's batch of files.
MAINTENANCE_PASSES = 20
# Maintenance stops after this long, well inside the desktop's request deadline; what is left
# is finished the next time an admin opens the due list.
MAINTENANCE_BUDGET_S = 4.0

ERRORS: dict[str, tuple[int, str]] = {
    "CANDIDATE_NOT_FOUND": (
        404,
        "Không tìm thấy ứng viên, hoặc dữ liệu của ứng viên đã được xóa.",
    ),
    "CANDIDATE_REVISION_CONFLICT": (
        409,
        "Hồ sơ này vừa được thay đổi. Tải lại rồi xem lại trước khi xóa.",
    ),
    "CANDIDATE_APPLIED_ELSEWHERE": (
        409,
        "Người này không còn chỉ ứng tuyển vào công ty đang xóa nên được giữ lại.",
    ),
    "STAFF_ACCESS_DENIED": (403, "Chỉ quản trị viên được xóa dữ liệu ứng viên."),
    "ERASURE_POLICY_REQUIRED": (
        409,
        "Chính sách xóa dữ liệu của hồ sơ không cho phép xóa lúc này.",
    ),
    "ERASURE_AUTH_REVOKED": (
        409,
        "Chính sách xóa dữ liệu của hồ sơ không cho phép xóa lúc này.",
    ),
    "SCOPE_DENIED": (409, "Dữ liệu của ứng viên vừa thay đổi; tải lại rồi thử lại."),
    "ERASURE_INPUT_INVALID": (422, "Yêu cầu xóa dữ liệu không hợp lệ."),
}


class Erasure:
    def __init__(self, authentication: Authentication, documents: Documents | None) -> None:
        self.authentication = authentication
        self.documents = documents

    @contextmanager
    def transaction(self, proof: str) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise IntegrityError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
                    )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise IntegrityError("AUTH_DENIED", 401, STATUS_MESSAGES[401]) from None
            # A guarded function's own reason travels in `detail` under ACCESS_DENIED (42501).
            for code in (str(error), error.detail):
                if code in ERRORS:
                    status, message = ERRORS[code]
                    raise IntegrityError(code, status, message) from None
            status, public = classify(error)
            if status == 403:
                raise IntegrityError(
                    "STAFF_ACCESS_DENIED", *ERRORS["STAFF_ACCESS_DENIED"]
                ) from None
            raise IntegrityError(public, status, STATUS_MESSAGES[status]) from None

    @staticmethod
    def value(tx: Transaction, statement: str, parameters: tuple[Any, ...]) -> Any:
        row = tx.execute(statement, parameters).fetchone()
        if row is None or row[0] is None:
            raise IntegrityError("DATABASE_UNAVAILABLE", 503, STATUS_MESSAGES[503])
        return row[0]

    def maintain(self, proof: str) -> bool:
        """Storage maintenance until nothing is left; False if it could not finish in the
        passes and time it has."""
        if self.documents is None:
            return False
        deadline = time.monotonic() + MAINTENANCE_BUDGET_S
        for _ in range(MAINTENANCE_PASSES):
            try:
                if self.documents.reconcile(proof) == 0:
                    return True
            except DocumentError:
                return False
            if time.monotonic() >= deadline:
                return False
        return False

    def due(self, proof: str) -> ErasureDue:
        self.maintain(proof)
        with self.transaction(proof) as tx:
            due = self.value(tx, "SELECT cv.erasure_due_v1(%s)", (DUE_LIMIT,))
        return ErasureDue.model_validate(due)

    def erase(
        self,
        proof: str,
        candidate: UUID,
        expected_revision: int,
        only_in_companies: Sequence[UUID] | None = None,
    ) -> ErasureReceipt:
        with self.transaction(proof) as tx:
            if only_in_companies is not None:
                self.value(
                    tx,
                    "SELECT cv.candidate_only_in_companies_v1(%s,%s)",
                    (candidate, list(only_in_companies)),
                )
            erased = self.value(
                tx, "SELECT cv.candidate_erase_v2(%s,%s)", (candidate, expected_revision)
            )
        requests = [UUID(str(request)) for request in erased["requests"]]
        # Committed: from here on the answer is a receipt, whatever fails.
        try:
            self.maintain(proof)
            states: list[ErasureRequestState] = []
            with self.transaction(proof) as tx:
                for start in range(0, len(requests), STATUS_BATCH):
                    batch = requests[start : start + STATUS_BATCH]
                    states.extend(
                        ErasureRequestState.model_validate(state)
                        for state in self.value(tx, "SELECT cv.erasure_status_v1(%s)", (batch,))
                    )
        except Exception as error:
            # Also a lost session or a database that went away: the erasure itself stands.
            logger.warning("ERASURE_STATUS_UNREAD error=%s", type(error).__name__)
            states = [
                ErasureRequestState(id=request, status="files_pending") for request in requests
            ]
        return ErasureReceipt(
            candidate_id=candidate,
            requests=states,
            complete=len(states) == len(requests) and all(state.status in DONE for state in states),
        )
