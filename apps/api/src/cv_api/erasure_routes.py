"""Admin erasure routes: the candidates due for erasure, and erasing one."""

from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.erasure_contracts import CandidateErase, ErasureDue, ErasureReceipt
from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute

from cv_api.auth_routes import StaffProof
from cv_api.erasure import ERRORS, Erasure

ERASURE_OPERATIONS = frozenset({"listErasureDue", "eraseCandidate"})


def validation_record(route: object, _exc: RequestValidationError) -> dict[str, str] | None:
    operation = route.operation_id if isinstance(route, APIRoute) else None
    if operation not in ERASURE_OPERATIONS:
        return None
    return {"code": "ERASURE_INPUT_INVALID", "message": ERRORS["ERASURE_INPUT_INVALID"][1]}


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
    def erase(candidate_id: UUID, body: CandidateErase, token: StaffProof) -> ErasureReceipt:
        return service.erase(token, candidate_id, body.expected_revision)

    return api
