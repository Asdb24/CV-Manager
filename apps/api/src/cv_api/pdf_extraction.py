"""Authenticated staff PDF extraction with a database-bound run lease."""

from hashlib import sha256
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.database import Transaction
from cv_foundation.settings import ClosedModel, Resources
from cv_worker.pdf_extract import (
    ExtractionError,
    canonical_result,
    definition_digest,
    parser_definition,
    run_pdf_extraction,
)
from cv_worker.pdf_normalization import Assertion, Coverage
from cv_worker.pdf_text import Page
from fastapi import APIRouter, Path
from pydantic import ValidationError

from cv_api.auth_boundary import pdf_byte_limit
from cv_api.auth_routes import StaffProof
from cv_api.documents import DocumentError, Documents
from cv_api.pdf_routes import Revision

Item = Annotated[int, Path(ge=1, le=10_000)]


def _validated[Output: ClosedModel](model: type[Output], body: object) -> Output:
    try:
        return model.model_validate(body)
    except ValidationError:
        raise DocumentError("PDF_EXTRACTION_UNAVAILABLE") from None


class ExtractionStatus(ClosedModel):
    document_id: UUID
    version_number: int
    content_digest: str
    definition_digest: str
    result_digest: str | None
    state: Literal["pending", "running", "complete", "partial", "unreadable", "failed"]
    page_count: int
    assertion_count: int
    coverage: Coverage | None
    error_code: str | None


class ExtractionPage(ClosedModel):
    document_id: UUID
    version_number: int
    page: Page


class ExtractionAssertion(ClosedModel):
    document_id: UUID
    version_number: int
    assertion: Assertion


class Claim(ClosedModel):
    state: Literal["cached", "busy", "claimed"]
    lease: UUID | None = None
    timeout_ms: int | None = None
    content_digest: str | None = None
    reusable_digest: str | None = None


def router(configured: Documents | None, resources: Resources) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction",
        tags=["staff"],
        responses={code: {"model": SafeError} for code in (401, 403, 404, 409, 422, 503)},
    )
    definition = definition_digest(
        parser_definition(resources.max_pdf_pages, resources.max_text_characters)
    )
    byte_limit = pdf_byte_limit(resources)
    cap = min(resources.worker_concurrency, resources.temp_capacity_bytes // byte_limit)

    def storage() -> Documents:
        if configured is None:
            raise DocumentError("PDF_STORAGE_DISABLED")
        if configured.policy.scanner_required:
            raise DocumentError("STORAGE_SECURITY_CHECK_REQUIRED")
        return configured

    def read(
        token: str, candidate: UUID, revision: int, document: UUID, part: str, item: int | None
    ) -> object:
        service = storage()

        def read_current(tx: Transaction) -> object:
            return service._one(
                tx,
                "SELECT cv.staff_pdf_parse_read_v1(%s,%s,%s,%s,%s::cv.digest,%s,%s)",
                service.realm,
                candidate,
                revision,
                document,
                definition,
                part,
                item,
            )

        return service.with_verified_pdf(
            token, candidate, revision, document, read_current, max_bytes=byte_limit
        )

    @routes.get("", operation_id="candidatePdfExtractionStatus")
    def status(
        candidate_id: UUID, document_id: UUID, revision: Revision, token: StaffProof
    ) -> ExtractionStatus:
        return _validated(
            ExtractionStatus, read(token, candidate_id, revision, document_id, "status", None)
        )

    @routes.get("/pages/{item}", operation_id="candidatePdfExtractionPage")
    def page(
        candidate_id: UUID, document_id: UUID, item: Item, revision: Revision, token: StaffProof
    ) -> ExtractionPage:
        return _validated(
            ExtractionPage, read(token, candidate_id, revision, document_id, "page", item)
        )

    @routes.get("/assertions/{item}", operation_id="candidatePdfExtractionAssertion")
    def assertion(
        candidate_id: UUID, document_id: UUID, item: Item, revision: Revision, token: StaffProof
    ) -> ExtractionAssertion:
        return _validated(
            ExtractionAssertion, read(token, candidate_id, revision, document_id, "assertion", item)
        )

    @routes.post("", operation_id="runCandidatePdfExtraction")
    def run(
        candidate_id: UUID, document_id: UUID, revision: Revision, token: StaffProof
    ) -> ExtractionStatus:
        started = monotonic()
        service = storage()
        args = (service.realm, candidate_id, revision, document_id)
        with service._staff(token) as tx:
            claim = Claim.model_validate(
                service._one(
                    tx,
                    "SELECT cv.staff_pdf_parse_claim_v1(%s,%s,%s,%s,%s::cv.digest,%s,%s)",
                    *args,
                    definition,
                    resources.worker_task_timeout_ms,
                    cap,
                )
            )
        if claim.state == "busy":
            raise DocumentError("PDF_EXTRACTION_BUSY")
        if claim.state == "cached":
            return status(candidate_id, document_id, revision, token)
        if claim.lease is None or claim.content_digest is None or claim.timeout_ms is None:
            raise DocumentError("PDF_EXTRACTION_UNAVAILABLE")
        payload = digest = error = None
        try:
            data = service.read(
                token,
                candidate_id,
                revision,
                document_id,
                admitted_pdf=True,
                max_read_bytes=byte_limit,
            )
            remaining = claim.timeout_ms - int((monotonic() - started) * 1000)
            if remaining <= 0:
                raise ExtractionError("EXTRACTION_TIMEOUT")
            digest = claim.reusable_digest
            if digest is None:
                result = run_pdf_extraction(
                    data,
                    content_digest=claim.content_digest,
                    max_pages=resources.max_pdf_pages,
                    max_characters=resources.max_text_characters,
                    timeout_ms=remaining,
                    expected_definition=definition,
                )
                encoded = canonical_result(result)
                payload = encoded.decode("utf-8")
                digest = sha256(encoded).hexdigest()
        except ExtractionError as exc:
            error = str(exc)
        except DocumentError as exc:
            if str(exc) not in {"STORAGE_UNAVAILABLE", "PDF_UPLOAD_LIMIT"}:
                raise
            error = "EXTRACTION_SOURCE_UNAVAILABLE"

        def finish(tx: Transaction, failure: str | None, verification: str | None = None) -> None:
            tx.execute(
                "SELECT cv.staff_pdf_parse_finish_v1("
                "%s,%s,%s,%s,%s,%s::cv.digest,%s::cv.digest,%s,%s,%s::cv.digest)",
                (
                    *args,
                    claim.lease,
                    definition,
                    digest if failure is None else None,
                    payload if failure is None else None,
                    failure,
                    verification,
                ),
            )

        if error is None:
            if digest is None:
                raise DocumentError("PDF_EXTRACTION_UNAVAILABLE")
            try:
                service.finish_verified_pdf(
                    token,
                    candidate_id,
                    revision,
                    document_id,
                    claim.lease,
                    definition,
                    digest,
                    lambda tx, proof: finish(tx, None, proof),
                    max_bytes=byte_limit,
                )
            except DocumentError as exc:
                if str(exc) != "STORAGE_UNAVAILABLE":
                    raise
                error = "EXTRACTION_SOURCE_UNAVAILABLE"
        if error is not None:
            with service._staff(token) as tx:
                finish(tx, error)
        if error == "EXTRACTION_SOURCE_UNAVAILABLE":
            raise DocumentError("STORAGE_UNAVAILABLE")
        return status(candidate_id, document_id, revision, token)

    return routes
