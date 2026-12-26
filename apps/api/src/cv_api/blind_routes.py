"""Staff read of one application's CV as the AI reads it (blind scoring)."""

from uuid import UUID

from cv_foundation.blind_contracts import BlindPagesReport
from cv_foundation.contracts import SafeError
from fastapi import APIRouter

from cv_api.auth_routes import StaffProof
from cv_api.blind import BlindPages


def router(service: BlindPages) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/applications/{application_id}",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )

    @api.get("/blind-pages", response_model=BlindPagesReport, operation_id="getBlindPages")
    def report(
        application_id: UUID,
        token: StaffProof,
        document_id: UUID | None = None,
    ) -> BlindPagesReport:
        return service.report(token, application_id, document_id)

    return api
