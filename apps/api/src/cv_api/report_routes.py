"""Generated-client entry points for staff reports and the CSV export.

The authentication boundary marks every /staff response Cache-Control: no-store.
"""

from datetime import UTC, datetime
from typing import Annotated

from cv_foundation.report_contracts import (
    ReportCsvQuery,
    ReportErrorRecord,
    ReportFilter,
    ReportPage,
    ReportRowsQuery,
    ReportSummary,
    RubricHealthQuery,
    RubricHealthReport,
)
from fastapi import APIRouter, Query
from fastapi.responses import Response

from cv_api.auth_routes import StaffProof
from cv_api.reports import Reports


def router(service: Reports) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1/reports",
        tags=["staff"],
        responses={
            status: {"model": ReportErrorRecord} for status in (401, 403, 404, 409, 422, 503)
        },
    )

    @api.get("/summary", response_model=ReportSummary, operation_id="getReportSummary")
    def summary(token: StaffProof, query: Annotated[ReportFilter, Query()]) -> ReportSummary:
        return service.summary(token, query)

    @api.get("/applications", response_model=ReportPage, operation_id="listReportApplications")
    def rows(token: StaffProof, query: Annotated[ReportRowsQuery, Query()]) -> ReportPage:
        return service.rows(token, query)

    @api.get(
        "/applications.csv",
        operation_id="exportReportApplicationsCsv",
        response_class=Response,
        responses={200: {"content": {"text/csv": {"schema": {"type": "string"}}}}},
    )
    def export(token: StaffProof, query: Annotated[ReportCsvQuery, Query()]) -> Response:
        content = service.csv(token, query)
        stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="bao-cao-ho-so-{stamp}.csv"',
                "X-Content-Type-Options": "nosniff",
            },
        )

    @api.get(
        "/rubric-health",
        response_model=RubricHealthReport,
        operation_id="getRubricHealth",
    )
    def rubric_health(
        token: StaffProof, query: Annotated[RubricHealthQuery, Query()]
    ) -> RubricHealthReport:
        return service.rubric_health(token, query)

    return api
