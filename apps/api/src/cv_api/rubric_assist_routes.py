"""Staff rubric assistant routes. A draft is advice; nothing here writes to the database."""

from uuid import UUID

from cv_foundation.rubric_assist_contracts import (
    RubricAssistError,
    RubricDraftAccepted,
    RubricDraftRequest,
    RubricDraftState,
)
from fastapi import APIRouter

from cv_api.auth_routes import StaffProof
from cv_api.rubric_assist import RubricAssist


def router(service: RubricAssist) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/companies/{company_id}/positions/{position_id}/rubric-drafts",
        tags=["staff"],
        responses={code: {"model": RubricAssistError} for code in [401, 403, 404, 422, 503]},
    )

    @routes.post(
        "",
        response_model=RubricDraftAccepted,
        operation_id="requestRubricDraft",
        status_code=202,
        # RUBRIC_ASSIST_UNAVAILABLE (with the readiness reason), RUBRIC_DRAFT_BUSY,
        # RUBRIC_DRAFT_PREVIOUS_UNAVAILABLE, POSITION_ARCHIVED or POSITION_PARENT_ARCHIVED; a
        # draft that runs and fails is reported in its state, never as an HTTP error.
        responses={409: {"model": RubricAssistError}},
    )
    def request(
        company_id: UUID, position_id: UUID, body: RubricDraftRequest, token: StaffProof
    ) -> RubricDraftAccepted:
        return service.create(token, company_id, position_id, body)

    @routes.get(
        "/{draft_id}",
        response_model=RubricDraftState,
        operation_id="getRubricDraft",
    )
    def state(
        company_id: UUID, position_id: UUID, draft_id: UUID, token: StaffProof
    ) -> RubricDraftState:
        return service.state(token, company_id, position_id, draft_id)

    return routes
