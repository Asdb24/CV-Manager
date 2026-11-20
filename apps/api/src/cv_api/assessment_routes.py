"""Staff assessment endpoints. Clients send levels; the server computes totals."""

from uuid import UUID

from cv_foundation.assessment_contracts import (
    AssessmentContext,
    AssessmentResult,
    AssessmentWrite,
)
from cv_foundation.contracts import SafeError
from fastapi import APIRouter

from cv_api.assessments import Assessments
from cv_api.auth_routes import OperationKey, StaffProof


def router(service: Assessments) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/applications/{application_id}",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )

    @api.get("/assessments", response_model=AssessmentContext, operation_id="getAssessmentContext")
    def context(application_id: UUID, token: StaffProof) -> AssessmentContext:
        return service.context(token, application_id)

    @api.post(
        "/assessments",
        response_model=AssessmentResult,
        operation_id="writeAssessment",
        status_code=201,
    )
    def write(
        application_id: UUID, token: StaffProof, key: OperationKey, body: AssessmentWrite
    ) -> AssessmentResult:
        return service.write(token, key, application_id, body)

    return api
