"""Authenticated staff read of web links inside an admitted candidate PDF."""

from __future__ import annotations

import threading
from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.link_contracts import CvLinkItem, CvLinksReport
from cv_foundation.settings import Resources
from cv_worker import cv_links as scan
from cv_worker.pdf_extract import ExtractionError
from fastapi import APIRouter

from cv_api.auth_boundary import pdf_byte_limit
from cv_api.auth_routes import StaffProof
from cv_api.documents import DocumentError, Documents
from cv_api.pdf_routes import Revision, admitted_pdf_storage


def router(configured: Documents | None, resources: Resources) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/candidates/{candidate_id}/pdfs/{document_id}",
        tags=["staff"],
        responses={code: {"model": SafeError} for code in (401, 403, 404, 409, 422, 503)},
    )
    byte_limit = pdf_byte_limit(resources)
    slots = threading.BoundedSemaphore(resources.worker_concurrency)

    @routes.get("/links", operation_id="candidatePdfLinks")
    def links(
        candidate_id: UUID,
        document_id: UUID,
        revision: Revision,
        token: StaffProof,
    ) -> CvLinksReport:
        service = admitted_pdf_storage(configured)
        data = service.read(
            token,
            candidate_id,
            revision,
            document_id,
            admitted_pdf=True,
            max_read_bytes=byte_limit,
        )
        if not slots.acquire(blocking=False):
            raise DocumentError("PDF_EXTRACTION_BUSY")
        try:
            found = scan.run_link_scan(
                data,
                max_pages=resources.max_pdf_pages,
                max_characters=resources.max_text_characters,
                timeout_ms=resources.worker_task_timeout_ms,
            )
        except ExtractionError:
            raise DocumentError("PDF_LINKS_UNAVAILABLE") from None
        finally:
            slots.release()
        # Re-verify current consent, access and CV lifecycle before returning scanned URLs.
        record = service.pdf_record(token, candidate_id, revision, document_id)
        if (
            record.removed_at is not None
            or record.invalidated_at is not None
            or record.security_state != "not_required"
        ):
            raise DocumentError("STORAGE_UNAVAILABLE")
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
        )

    return routes
