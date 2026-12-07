"""Staff fairness checks of one application's CV (never a score)."""

from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.fairness_contracts import FairnessCheck, FairnessCheckRequest, FairnessHistory
from fastapi import APIRouter

from cv_api.auth_routes import StaffProof
from cv_api.fairness import FairnessChecks


def router(service: FairnessChecks) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/applications/{application_id}/fairness-checks",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )

    @api.post("", response_model=FairnessCheck, operation_id="createFairnessCheck")
    def create(
        application_id: UUID, body: FairnessCheckRequest, token: StaffProof
    ) -> FairnessCheck:
        return service.create(token, application_id, body)

    @api.get("", response_model=FairnessHistory, operation_id="listFairnessChecks")
    def history(application_id: UUID, token: StaffProof) -> FairnessHistory:
        return service.history(token, application_id)

    @api.get("/{task_id}", response_model=FairnessCheck, operation_id="getFairnessCheck")
    def state(application_id: UUID, task_id: UUID, token: StaffProof) -> FairnessCheck:
        return service.state(token, application_id, task_id)

    return api
