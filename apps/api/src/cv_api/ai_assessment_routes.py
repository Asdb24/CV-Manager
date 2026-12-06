"""Staff AI proposal endpoints. A proposal is advice; staff still write every assessment."""

from uuid import UUID

from cv_foundation.ai_proposal_contracts import AiAssessmentLatest, AiError, AiJob
from cv_foundation.contracts import SafeError
from fastapi import APIRouter

from cv_api.ai_assessments import AiAssessments
from cv_api.auth_routes import OperationKey, StaffProof


def router(service: AiAssessments) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 422, 503)},
    )

    @api.post(
        "/applications/{application_id}/ai-assessments",
        response_model=AiJob,
        operation_id="requestAiAssessment",
        status_code=202,
        # AI_UNAVAILABLE (with the readiness reason) or AI_BUSY; a job that runs and fails
        # is reported in the job, never as an HTTP error.
        responses={409: {"model": AiError}},
    )
    def request(application_id: UUID, token: StaffProof, key: OperationKey) -> AiJob:
        return service.create(token, key, application_id)

    @api.post(
        "/screening-runs/{run_id}/items/{application_id}/ai-assessments",
        response_model=AiJob,
        operation_id="requestRunAiAssessment",
        status_code=202,
        # As requestAiAssessment, on the run's rubric: for an application pinned to an older
        # rubric the proposal is an AI estimate on the run's board, never one staff score with.
        responses={409: {"model": AiError}},
    )
    def request_in_run(
        run_id: UUID, application_id: UUID, token: StaffProof, key: OperationKey
    ) -> AiJob:
        return service.create(token, key, application_id, run_id)

    @api.get(
        "/applications/{application_id}/ai-assessments/latest",
        response_model=AiAssessmentLatest,
        operation_id="getLatestAiAssessment",
    )
    def latest(application_id: UUID, token: StaffProof) -> AiAssessmentLatest:
        return service.latest(token, application_id)

    return api
