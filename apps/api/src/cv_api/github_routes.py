"""Staff public GitHub profile lookup and local AI summary routes.

Nothing here writes to the database or disk. Outbound requests happen only when staff press the
button, and send only the GitHub account name already present in the open CV and the names of its
public repositories."""

from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.github_contracts import GithubReport, GithubRequest, GithubSummaryState
from fastapi import APIRouter, Response

from cv_api.auth_routes import StaffProof
from cv_api.github import GithubReader
from cv_api.pdf_routes import Revision


def router(service: GithubReader) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/github",
        tags=["staff"],
        responses={code: {"model": SafeError} for code in (401, 403, 404, 409, 422, 503)},
    )

    @routes.post("", response_model=GithubReport, operation_id="readCandidateGithub")
    def read(
        candidate_id: UUID,
        document_id: UUID,
        revision: Revision,
        body: GithubRequest,
        token: StaffProof,
    ) -> GithubReport:
        return service.read(token, candidate_id, revision, document_id, body)

    @routes.get(
        "/summaries/{summary_id}",
        response_model=GithubSummaryState,
        operation_id="getGithubSummary",
    )
    def summary(
        candidate_id: UUID,
        document_id: UUID,
        summary_id: UUID,
        revision: Revision,
        token: StaffProof,
    ) -> GithubSummaryState:
        return service.summary(token, candidate_id, revision, document_id, summary_id)

    @routes.delete(
        "/summaries/{summary_id}",
        status_code=204,
        response_class=Response,
        operation_id="cancelGithubSummary",
    )
    def cancel(
        candidate_id: UUID,
        document_id: UUID,
        summary_id: UUID,
        revision: Revision,
        token: StaffProof,
    ) -> Response:
        service.cancel_summary(token, candidate_id, revision, document_id, summary_id)
        return Response(status_code=204)

    return routes
