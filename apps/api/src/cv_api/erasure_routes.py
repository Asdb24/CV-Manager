"""Admin erasure routes: the candidates due for erasure, and erasing one."""

from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.erasure_contracts import ErasureDue, ErasureReceipt
from fastapi import APIRouter

from cv_api.auth_routes import StaffProof
from cv_api.erasure import Erasure


def router(service: Erasure) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )

    @api.get("/erasure/due", response_model=ErasureDue, operation_id="listErasureDue")
    def due(token: StaffProof) -> ErasureDue:
        return service.due(token)

    @api.post(
        "/candidates/{candidate_id}/erasure",
        response_model=ErasureReceipt,
        operation_id="eraseCandidate",
    )
    def erase(candidate_id: UUID, token: StaffProof) -> ErasureReceipt:
        return service.erase(token, candidate_id)

    return api
