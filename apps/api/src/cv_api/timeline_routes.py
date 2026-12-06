"""Staff read of one application's CV timeline (interview prompts, never a score)."""

from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.timeline_contracts import TimelineReport
from fastapi import APIRouter

from cv_api.auth_routes import StaffProof
from cv_api.timeline import CvTimeline


def router(service: CvTimeline) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/applications/{application_id}",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )

    @api.get("/timeline", response_model=TimelineReport, operation_id="getCvTimeline")
    def report(application_id: UUID, token: StaffProof) -> TimelineReport:
        return service.report(token, application_id)

    return api
