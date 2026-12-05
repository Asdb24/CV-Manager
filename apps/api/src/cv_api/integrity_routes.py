"""Staff read of one application's CV integrity signals (review hints, never a score)."""

from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.integrity_contracts import IntegrityReport
from fastapi import APIRouter

from cv_api.auth_routes import StaffProof
from cv_api.integrity import IntegritySignals


def router(service: IntegritySignals) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/applications/{application_id}",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )

    @api.get("/integrity", response_model=IntegrityReport, operation_id="getIntegrityReport")
    def report(application_id: UUID, token: StaffProof) -> IntegrityReport:
        return service.report(token, application_id)

    return api
