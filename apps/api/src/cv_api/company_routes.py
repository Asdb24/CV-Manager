"""Staff-only company endpoints; scope is resolved after authentication."""

from typing import Annotated
from uuid import UUID

from cv_foundation.company_contracts import (
    CompanyArchive,
    CompanyCommandResult,
    CompanyCreate,
    CompanyDelete,
    CompanyDeletePreview,
    CompanyDeletePreviewRequest,
    CompanyDeleteResult,
    CompanyErrorRecord,
    CompanyOwnerPage,
    CompanyOwnerQuery,
    CompanyPage,
    CompanyQuery,
    CompanyReadQuery,
    CompanyRecord,
    CompanyRestoreResult,
    CompanyUpdate,
)
from fastapi import APIRouter, Query

from cv_api.auth_routes import OperationKey, StaffProof
from cv_api.companies import Companies


def router(companies: Companies) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/companies",
        tags=["staff"],
        responses={
            401: {"model": CompanyErrorRecord},
            403: {"model": CompanyErrorRecord},
            404: {"model": CompanyErrorRecord},
            409: {"model": CompanyErrorRecord},
            422: {"model": CompanyErrorRecord},
            503: {"model": CompanyErrorRecord},
        },
    )

    @routes.get("", response_model=CompanyPage, operation_id="listCompanies")
    def page(token: StaffProof, query: Annotated[CompanyQuery, Query()]) -> CompanyPage:
        return companies.query(token, query)

    @routes.post(
        "", response_model=CompanyCommandResult, operation_id="createCompany", status_code=201
    )
    def create(body: CompanyCreate, token: StaffProof, key: OperationKey) -> CompanyCommandResult:
        return companies.command("create", token, key, body)

    @routes.post(
        "/delete-preview",
        response_model=CompanyDeletePreview,
        operation_id="previewCompanyDelete",
    )
    def delete_preview(
        body: CompanyDeletePreviewRequest, token: StaffProof
    ) -> CompanyDeletePreview:
        return companies.delete_preview(token, body)

    @routes.get("/{company_id}", response_model=CompanyRecord, operation_id="getCompany")
    def get(
        company_id: UUID, token: StaffProof, query: Annotated[CompanyReadQuery, Query()]
    ) -> CompanyRecord:
        return companies.get(token, company_id)

    @routes.post("/{company_id}", response_model=CompanyCommandResult, operation_id="updateCompany")
    def update(
        company_id: UUID, body: CompanyUpdate, token: StaffProof, key: OperationKey
    ) -> CompanyCommandResult:
        return companies.command("update", token, key, body, company_id)

    @routes.post(
        "/{company_id}/archive", response_model=CompanyCommandResult, operation_id="archiveCompany"
    )
    def archive(
        company_id: UUID, body: CompanyArchive, token: StaffProof, key: OperationKey
    ) -> CompanyCommandResult:
        return companies.command("archive", token, key, body, company_id)

    @routes.post(
        "/{company_id}/restore", response_model=CompanyRestoreResult, operation_id="restoreCompany"
    )
    def restore(
        company_id: UUID, body: CompanyArchive, token: StaffProof, key: OperationKey
    ) -> CompanyRestoreResult:
        return companies.restore(token, key, company_id, body)

    @routes.post(
        "/{company_id}/delete", response_model=CompanyDeleteResult, operation_id="deleteCompany"
    )
    def delete(
        company_id: UUID, body: CompanyDelete, token: StaffProof, key: OperationKey
    ) -> CompanyDeleteResult:
        return companies.delete(token, key, company_id, body)

    return routes


def metadata_router(companies: Companies) -> APIRouter:
    routes = APIRouter(
        tags=["staff"],
        responses={
            401: {"model": CompanyErrorRecord},
            403: {"model": CompanyErrorRecord},
            422: {"model": CompanyErrorRecord},
            503: {"model": CompanyErrorRecord},
        },
    )

    @routes.get(
        "/staff/v1/company-owners", response_model=CompanyOwnerPage, operation_id="companyOwners"
    )
    def owners(token: StaffProof, query: Annotated[CompanyOwnerQuery, Query()]) -> CompanyOwnerPage:
        return companies.owners(token, query.after)

    return routes
