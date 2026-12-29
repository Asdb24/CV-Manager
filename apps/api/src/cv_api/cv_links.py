"""Authenticated staff read of web links inside an admitted candidate PDF."""

from __future__ import annotations

import threading
from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.link_contracts import CvLinkItem, CvLinksReport
from cv_foundation.settings import Resources
from cv_worker import cv_links as scan
from cv_worker.cv_links import CvLinks
from cv_worker.pdf_extract import ExtractionError
from fastapi import APIRouter

from cv_api.auth_boundary import pdf_byte_limit
from cv_api.auth_routes import StaffProof
from cv_api.documents import DocumentError, Documents
from cv_api.pdf_routes import Revision, admitted_pdf_storage

SLOT_WAIT_SECONDS = 10.0


class CvLinkReader:
    """Read and scan an admitted candidate PDF for web links under staff authority."""

    def __init__(self, documents: Documents | None, resources: Resources) -> None:
        self._documents = documents
        self._resources = resources
        self._byte_limit = pdf_byte_limit(resources)
        concurrency = min(
            resources.worker_concurrency,
            resources.temp_capacity_bytes // self._byte_limit,
        )
        self._slots = threading.BoundedSemaphore(concurrency)

    def read(self, token: str, candidate: UUID, revision: int, document: UUID) -> CvLinks:
        service = admitted_pdf_storage(self._documents)
        initial = service.pdf_record(token, candidate, revision, document)
        if (
            initial.removed_at is not None
            or initial.invalidated_at is not None
            or initial.security_state != "not_required"
        ):
            raise DocumentError("STORAGE_UNAVAILABLE")
        if initial.byte_count > self._byte_limit:
            raise DocumentError("PDF_UPLOAD_LIMIT")
        if not self._slots.acquire(timeout=SLOT_WAIT_SECONDS):
            raise DocumentError("PDF_EXTRACTION_BUSY")
        try:
            data = service.read(
                token,
                candidate,
                revision,
                document,
                admitted_pdf=True,
                max_read_bytes=self._byte_limit,
            )
            found = scan.run_link_scan(
                data,
                max_pages=self._resources.max_pdf_pages,
                max_characters=self._resources.max_text_characters,
                timeout_ms=self._resources.worker_task_timeout_ms,
            )
            del data
        except ExtractionError:
            raise DocumentError("PDF_LINKS_UNAVAILABLE") from None
        finally:
            self._slots.release()
        # Re-verify current consent, access, lifecycle and file integrity before returning.
        service.with_verified_pdf(
            token, candidate, revision, document, lambda _tx: None, max_bytes=self._byte_limit
        )
        return found


def router(reader: CvLinkReader) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/candidates/{candidate_id}/pdfs/{document_id}",
        tags=["staff"],
        responses={code: {"model": SafeError} for code in (401, 403, 404, 409, 422, 503)},
    )

    @routes.get("/links", operation_id="candidatePdfLinks")
    def links(
        candidate_id: UUID,
        document_id: UUID,
        revision: Revision,
        token: StaffProof,
    ) -> CvLinksReport:
        found = reader.read(token, candidate_id, revision, document_id)
        return CvLinksReport(
            document_id=document_id,
            links=[
                CvLinkItem(
                    kind=item.kind,
                    url=item.url,
                    page=item.page,
                    account=item.account,
                )
                for item in found.links
            ],
            omitted=found.omitted,
            unread_pages=found.unread_pages,
        )

    return routes
