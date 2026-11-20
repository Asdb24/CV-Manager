"""Staff AI proposal endpoints. A proposal is advice; staff still write every assessment."""

from uuid import UUID

from cv_foundation.ai_proposal_contracts import AiAssessmentLatest, AiError, AiJob
from cv_foundation.contracts import SafeError
from fastapi import APIRouter

from cv_api.ai_assessments import AiAssessments
from cv_api.auth_routes import OperationKey, StaffProof


def router(service: AiAssessments) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/applications/{application_id}/ai-assessments",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 422, 503)},
    )

    @api.post(
        "",
        response_model=AiJob,
        operation_id="requestAiAssessment",
        status_code=202,
        # AI_UNAVAILABLE (with the readiness reason) or AI_BUSY; a job that runs and fails
        # is reported in the job, never as an HTTP error.
        responses={409: {"model": AiError}},
    )
    def request(application_id: UUID, token: StaffProof, key: OperationKey) -> AiJob:
        return service.create(token, key, application_id)

    @api.get(
        "/latest",
        response_model=AiAssessmentLatest,
        operation_id="getLatestAiAssessment",
    )
    def latest(application_id: UUID, token: StaffProof) -> AiAssessmentLatest:
        return service.latest(token, application_id)

    return api
