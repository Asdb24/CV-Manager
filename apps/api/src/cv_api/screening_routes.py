"""Generated-client entry points for batch screening and the intake preview."""

import asyncio
from typing import Annotated
from uuid import UUID

from cv_foundation.screening_contracts import (
    IntakeLimits,
    IntakePreview,
    ScreeningBoard,
    ScreeningErrorRecord,
    ScreeningItemAdd,
    ScreeningItemResult,
    ScreeningItemState,
    ScreeningRescore,
    ScreeningRescoreResult,
    ScreeningRunCreate,
    ScreeningRunList,
    ScreeningRunQuery,
    ScreeningRunResult,
)
from fastapi import APIRouter, Query, Request
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from cv_api.auth_boundary import pdf_byte_limit
from cv_api.auth_routes import OperationKey, StaffProof
from cv_api.documents import DocumentError
from cv_api.pdf_routes import PDF
from cv_api.screening import Screening


def router(service: Screening, timeout_ms: int, slots: asyncio.Semaphore) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1",
        tags=["staff"],
        responses={
            status: {"model": ScreeningErrorRecord} for status in (401, 403, 404, 409, 422, 503)
        },
    )
    max_bytes = pdf_byte_limit(service.resources)

    @api.post(
        "/screening-runs",
        response_model=ScreeningRunResult,
        operation_id="createScreeningRun",
        status_code=201,
    )
    def create(
        token: StaffProof, key: OperationKey, body: ScreeningRunCreate
    ) -> ScreeningRunResult:
        return service.create_run(token, key, body)

    @api.get("/screening-runs", response_model=ScreeningRunList, operation_id="listScreeningRuns")
    def runs(token: StaffProof, query: Annotated[ScreeningRunQuery, Query()]) -> ScreeningRunList:
        return service.list_runs(token, query.position_id)

    @api.post(
        "/screening-runs/{run_id}/items",
        response_model=ScreeningItemResult,
        operation_id="addScreeningItem",
    )
    def add(
        run_id: UUID, token: StaffProof, key: OperationKey, body: ScreeningItemAdd
    ) -> ScreeningItemResult:
        return service.add_item(token, key, run_id, body)

    @api.post(
        "/screening-runs/{run_id}/rescore",
        response_model=ScreeningRescoreResult,
        operation_id="rescoreScreeningRun",
        status_code=201,
    )
    def rescore(
        run_id: UUID, token: StaffProof, key: OperationKey, body: ScreeningRescore
    ) -> ScreeningRescoreResult:
        return service.rescore(token, key, run_id, body)

    @api.get(
        "/screening-runs/{run_id}/board",
        response_model=ScreeningBoard,
        operation_id="getScreeningBoard",
    )
    def board(run_id: UUID, token: StaffProof) -> ScreeningBoard:
        return service.board(token, run_id)

    @api.get(
        "/screening-runs/{run_id}/items/{application_id}",
        response_model=ScreeningItemState,
        operation_id="getScreeningItemState",
    )
    def item_state(run_id: UUID, application_id: UUID, token: StaffProof) -> ScreeningItemState:
        # An application outside the run, or one the caller may not read, is `item: null`.
        return service.item_state(token, run_id, application_id)

    @api.get("/intake/limits", response_model=IntakeLimits, operation_id="getIntakeLimits")
    def limits(token: StaffProof) -> IntakeLimits:
        service.authorize_preview(token)
        return IntakeLimits(max_bytes=max_bytes)

    @api.post(
        "/intake/preview",
        response_model=IntakePreview,
        operation_id="previewIntakePdf",
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {PDF: {"schema": {"type": "string", "format": "binary"}}},
            }
        },
    )
    async def preview(token: StaffProof, request: Request) -> IntakePreview:
        media = request.headers.getlist("Content-Type")
        if (
            len(media) != 1
            or media[0].lower() != PDF
            or request.headers.getlist("Content-Encoding")
        ):
            raise DocumentError("PDF_MEDIA_TYPE_INVALID")
        await run_in_threadpool(service.authorize_preview, token)
        # The same slots as uploads and extraction bound the memory held by PDF bytes. Like
        # the upload route, a busy slot answers at once instead of queueing: a waiting
        # preview would take the slot ahead of a running batch's uploads, which never wait.
        if slots.locked():
            raise DocumentError("PDF_UPLOAD_BUSY")
        await slots.acquire()
        try:
            data = bytearray()
            try:
                async with asyncio.timeout(timeout_ms / 1000):
                    async for chunk in request.stream():
                        if len(data) + len(chunk) > max_bytes:
                            raise DocumentError("PDF_UPLOAD_LIMIT")
                        data.extend(chunk)
            except TimeoutError:
                raise DocumentError("PDF_UPLOAD_TIMEOUT") from None
            except ClientDisconnect:
                raise DocumentError("PDF_UPLOAD_INTERRUPTED") from None
            payload = bytes(data)
            del data
            return await run_in_threadpool(service.preview, payload)
        finally:
            slots.release()

    return api
