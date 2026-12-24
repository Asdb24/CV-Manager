"""Staff position/JD operations, across companies or nested within an existing company."""

from typing import Annotated
from uuid import UUID

from cv_foundation.position_contracts import (
    JDCreate,
    JDPage,
    JDPageQuery,
    JDRecord,
    PositionCreate,
    PositionEdit,
    PositionErrorRecord,
    PositionGuard,
    PositionListPage,
    PositionPage,
    PositionQuery,
    PositionRead,
    PositionRecord,
    PositionRestoreResult,
    PositionResult,
)
from fastapi import APIRouter, Query

from cv_api.auth_routes import OperationKey, StaffProof
from cv_api.positions import Positions


def router(positions: Positions) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1",
        tags=["staff"],
        responses={
            status: {"model": PositionErrorRecord} for status in [401, 403, 404, 409, 422, 503]
        },
    )

    @routes.get("/positions", response_model=PositionListPage, operation_id="listAllPositions")
    def page_all(
        token: StaffProof, query: Annotated[PositionQuery, Query()]
    ) -> PositionListPage:
        return positions.query_all(token, query)

    @routes.get(
        "/companies/{company_id}/positions",
        response_model=PositionPage,
        operation_id="listPositions",
    )
    def page(
        company_id: UUID, token: StaffProof, query: Annotated[PositionQuery, Query()]
    ) -> PositionPage:
        return positions.query(token, company_id, query)

    @routes.post(
        "/companies/{company_id}/positions",
        response_model=PositionResult,
        operation_id="createPosition",
        status_code=201,
    )
    def create(
        company_id: UUID, body: PositionCreate, token: StaffProof, key: OperationKey
    ) -> PositionResult:
        return positions.command("create", token, key, company_id, body)

    @routes.get(
        "/companies/{company_id}/positions/{position_id}",
        response_model=PositionRecord,
        operation_id="getPosition",
    )
    def get(
        company_id: UUID,
        position_id: UUID,
        token: StaffProof,
        query: Annotated[PositionRead, Query()],
    ) -> PositionRecord:
        return positions.get(token, company_id, position_id)

    @routes.post(
        "/companies/{company_id}/positions/{position_id}",
        response_model=PositionResult,
        operation_id="editPosition",
    )
    def edit(
        company_id: UUID,
        position_id: UUID,
        body: PositionEdit,
        token: StaffProof,
        key: OperationKey,
    ) -> PositionResult:
        return positions.command("edit", token, key, company_id, body, position_id)

    @routes.post(
        "/companies/{company_id}/positions/{position_id}/archive",
        response_model=PositionResult,
        operation_id="archivePosition",
    )
    def archive(
        company_id: UUID,
        position_id: UUID,
        body: PositionGuard,
        token: StaffProof,
        key: OperationKey,
    ) -> PositionResult:
        return positions.command("archive", token, key, company_id, body, position_id)

    @routes.post(
        "/companies/{company_id}/positions/{position_id}/restore",
        response_model=PositionRestoreResult,
        operation_id="restorePosition",
    )
    def restore(
        company_id: UUID,
        position_id: UUID,
        body: PositionGuard,
        token: StaffProof,
        key: OperationKey,
    ) -> PositionRestoreResult:
        return positions.restore(token, key, company_id, position_id, body)

    @routes.get(
        "/companies/{company_id}/positions/{position_id}/jd-versions",
        response_model=JDPage,
        operation_id="listJDVersions",
    )
    def jds(
        company_id: UUID,
        position_id: UUID,
        token: StaffProof,
        query: Annotated[JDPageQuery, Query()],
    ) -> JDPage:
        return positions.jds(token, company_id, position_id, query)

    @routes.get(
        "/companies/{company_id}/positions/{position_id}/jd-versions/{jd_id}",
        response_model=JDRecord,
        operation_id="getJDVersion",
    )
    def jd(
        company_id: UUID,
        position_id: UUID,
        jd_id: UUID,
        token: StaffProof,
        query: Annotated[PositionRead, Query()],
    ) -> JDRecord:
        return positions.jd(token, company_id, position_id, jd_id)

    @routes.post(
        "/companies/{company_id}/positions/{position_id}/jd-versions",
        response_model=PositionResult,
        operation_id="createJDVersion",
        status_code=201,
    )
    def write_jd(
        company_id: UUID, position_id: UUID, body: JDCreate, token: StaffProof, key: OperationKey
    ) -> PositionResult:
        return positions.command("jd", token, key, company_id, body, position_id)

    return routes
