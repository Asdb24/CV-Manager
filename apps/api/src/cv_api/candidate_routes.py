"""Staff candidate operations use current server-verified account authority."""

from typing import Annotated
from uuid import UUID

from cv_foundation.candidate_contracts import (
    CandidateConsentRenew,
    CandidateCreate,
    CandidateDuplicates,
    CandidateEdit,
    CandidateErrorRecord,
    CandidateGuard,
    CandidateHistoryPage,
    CandidateHistoryQuery,
    CandidateMetadata,
    CandidateMetadataQuery,
    CandidatePage,
    CandidateQuery,
    CandidateRead,
    CandidateRecord,
    CandidateRestoreResult,
    CandidateResult,
)
from fastapi import APIRouter, Query

from cv_api.auth_routes import OperationKey, StaffProof
from cv_api.candidates import Candidates


def router(candidates: Candidates) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/candidates",
        tags=["staff"],
        responses={
            status: {"model": CandidateErrorRecord} for status in (401, 403, 404, 409, 422, 503)
        },
    )

    @routes.get("", response_model=CandidatePage, operation_id="listCandidates")
    def page(token: StaffProof, query: Annotated[CandidateQuery, Query()]) -> CandidatePage:
        return candidates.query(token, query)

    @routes.get("/metadata", response_model=CandidateMetadata, operation_id="candidateMetadata")
    def metadata(
        token: StaffProof, query: Annotated[CandidateMetadataQuery, Query()]
    ) -> CandidateMetadata:
        return candidates.metadata(token, query)

    @routes.post(
        "", response_model=CandidateResult, operation_id="createCandidate", status_code=201
    )
    def create(body: CandidateCreate, token: StaffProof, key: OperationKey) -> CandidateResult:
        return candidates.command("create", token, key, body)

    @routes.get("/{candidate_id}", response_model=CandidateRecord, operation_id="getCandidate")
    def get(
        candidate_id: UUID, token: StaffProof, query: Annotated[CandidateRead, Query()]
    ) -> CandidateRecord:
        return candidates.get(token, candidate_id)

    @routes.post("/{candidate_id}", response_model=CandidateResult, operation_id="editCandidate")
    def edit(
        candidate_id: UUID, body: CandidateEdit, token: StaffProof, key: OperationKey
    ) -> CandidateResult:
        return candidates.command("edit", token, key, body, candidate_id)

    @routes.post(
        "/{candidate_id}/archive", response_model=CandidateResult, operation_id="archiveCandidate"
    )
    def archive(
        candidate_id: UUID, body: CandidateGuard, token: StaffProof, key: OperationKey
    ) -> CandidateResult:
        return candidates.command("archive", token, key, body, candidate_id)

    @routes.post(
        "/{candidate_id}/restore",
        response_model=CandidateRestoreResult,
        operation_id="restoreCandidate",
    )
    def restore(
        candidate_id: UUID, body: CandidateGuard, token: StaffProof, key: OperationKey
    ) -> CandidateRestoreResult:
        return candidates.restore(token, key, candidate_id, body)

    @routes.post(
        "/{candidate_id}/withdraw", response_model=CandidateResult, operation_id="withdrawCandidate"
    )
    def withdraw(
        candidate_id: UUID, body: CandidateGuard, token: StaffProof, key: OperationKey
    ) -> CandidateResult:
        return candidates.command("withdraw", token, key, body, candidate_id)

    @routes.post(
        "/{candidate_id}/consent-renewal",
        response_model=CandidateResult,
        operation_id="renewCandidateConsent",
    )
    def renew_consent(
        candidate_id: UUID, body: CandidateConsentRenew, token: StaffProof, key: OperationKey
    ) -> CandidateResult:
        return candidates.renew(token, key, candidate_id, body)

    @routes.get(
        "/{candidate_id}/history",
        response_model=CandidateHistoryPage,
        operation_id="candidateHistory",
    )
    def history(
        candidate_id: UUID, token: StaffProof, query: Annotated[CandidateHistoryQuery, Query()]
    ) -> CandidateHistoryPage:
        return candidates.history(token, candidate_id, query)

    @routes.get(
        "/{candidate_id}/duplicates",
        response_model=CandidateDuplicates,
        operation_id="candidateDuplicates",
    )
    def duplicates(
        candidate_id: UUID, token: StaffProof, query: Annotated[CandidateRead, Query()]
    ) -> CandidateDuplicates:
        return candidates.duplicates(token, candidate_id)

    return routes
