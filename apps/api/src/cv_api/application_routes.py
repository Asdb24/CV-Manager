"""Generated-client entry points for staff applications and stage history."""

from typing import Annotated
from uuid import UUID

from cv_foundation.application_contracts import (
    ApplicationCreate,
    ApplicationErrorRecord,
    ApplicationHistoryPage,
    ApplicationHistoryQuery,
    ApplicationMove,
    ApplicationPage,
    ApplicationQuery,
    ApplicationRead,
    ApplicationRecord,
    ApplicationResult,
)
from fastapi import APIRouter, Query

from cv_api.applications import Applications
from cv_api.auth_routes import OperationKey, StaffProof


def router(service: Applications) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/applications",
        tags=["staff"],
        responses={
            status: {"model": ApplicationErrorRecord} for status in (401, 403, 404, 409, 422, 503)
        },
    )

    @api.get("", response_model=ApplicationPage, operation_id="listApplications")
    def page(token: StaffProof, query: Annotated[ApplicationQuery, Query()]) -> ApplicationPage:
        return service.query(token, query)

    @api.post(
        "", response_model=ApplicationResult, operation_id="createApplication", status_code=201
    )
    def create(token: StaffProof, key: OperationKey, body: ApplicationCreate) -> ApplicationResult:
        return service.create(token, key, body)

    @api.get("/{application_id}", response_model=ApplicationRecord, operation_id="getApplication")
    def get(
        application_id: UUID, token: StaffProof, query: Annotated[ApplicationRead, Query()]
    ) -> ApplicationRecord:
        return service.get(token, application_id)

    @api.get(
        "/{application_id}/history",
        response_model=ApplicationHistoryPage,
        operation_id="listApplicationHistory",
    )
    def history(
        application_id: UUID, token: StaffProof, query: Annotated[ApplicationHistoryQuery, Query()]
    ) -> ApplicationHistoryPage:
        return service.history(token, application_id, query)

    @api.post(
        "/{application_id}/stage",
        response_model=ApplicationResult,
        operation_id="moveApplicationStage",
    )
    def move(
        application_id: UUID, token: StaffProof, key: OperationKey, body: ApplicationMove
    ) -> ApplicationResult:
        return service.move(token, key, application_id, body)

    return api
