"""Staff-only authoring routes, separate from public graphs and scoring."""

from typing import Annotated, cast
from uuid import UUID

from cv_foundation.position_contracts import PositionRead
from cv_foundation.rubric_contracts import (
    DefinitionPage,
    RubricErrorRecord,
    RubricQuery,
    RubricRecord,
    RubricResult,
    RubricWrite,
    SourcePage,
    SourceWrite,
)
from fastapi import APIRouter, Query

from cv_api.auth_routes import OperationKey, StaffProof
from cv_api.rubrics import Rubrics


def router(service: Rubrics) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/companies/{company_id}/positions/{position_id}",
        tags=["staff"],
        responses={code: {"model": RubricErrorRecord} for code in [401, 403, 404, 409, 422, 503]},
    )

    @routes.get(
        "/rubric-definitions", response_model=DefinitionPage, operation_id="listRubricDefinitions"
    )
    def definitions(
        company_id: UUID,
        position_id: UUID,
        token: StaffProof,
        query: Annotated[RubricQuery, Query()],
    ) -> DefinitionPage:
        return cast(
            DefinitionPage, service.page("definition", token, company_id, position_id, query)
        )

    @routes.get(
        "/rubric-definitions/{rubric_id}",
        response_model=RubricRecord,
        operation_id="getRubricDefinition",
    )
    def definition(
        company_id: UUID,
        position_id: UUID,
        rubric_id: UUID,
        token: StaffProof,
        query: Annotated[PositionRead, Query()],
    ) -> RubricRecord:
        return service.get(token, company_id, position_id, rubric_id)

    @routes.post(
        "/rubric-definitions",
        response_model=RubricResult,
        operation_id="writeRubricDefinition",
        status_code=201,
    )
    def write(
        company_id: UUID, position_id: UUID, body: RubricWrite, token: StaffProof, key: OperationKey
    ) -> RubricResult:
        return service.write("definition", token, key, company_id, position_id, body)

    @routes.get(
        "/job-source-versions", response_model=SourcePage, operation_id="listJobSourceVersions"
    )
    def sources(
        company_id: UUID,
        position_id: UUID,
        token: StaffProof,
        query: Annotated[RubricQuery, Query()],
    ) -> SourcePage:
        return cast(SourcePage, service.page("source", token, company_id, position_id, query))

    @routes.post(
        "/job-source-versions",
        response_model=RubricResult,
        operation_id="writeJobSourceVersion",
        status_code=201,
    )
    def source(
        company_id: UUID, position_id: UUID, body: SourceWrite, token: StaffProof, key: OperationKey
    ) -> RubricResult:
        return service.write("source", token, key, company_id, position_id, body)

    return routes
