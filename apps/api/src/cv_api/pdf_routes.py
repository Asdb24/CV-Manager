"""Staff PDF transport over the guarded document service."""

import asyncio
import hashlib
import re
import unicodedata
from typing import Annotated
from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.settings import ClosedModel, Resources
from fastapi import APIRouter, Header, Query, Request
from pydantic import Field, field_validator
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect
from starlette.responses import JSONResponse, Response

from cv_api.auth_boundary import pdf_byte_limit
from cv_api.auth_routes import OperationKey, StaffProof
from cv_api.authentication import token_digest
from cv_api.documents import DocumentError, DocumentReceipt, Documents, PdfPage, PdfRecord
from cv_api.errors import (
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    IDEMPOTENCY_CONFLICT_MESSAGE,
    ROLE_COMMAND_RECONCILIATION_MESSAGE,
    STATUS_MESSAGES,
)
from cv_api.pdf_validation import validate_pdf

Revision = Annotated[int, Query(ge=1, le=2**31 - 1)]
PdfRange = Annotated[str | None, Header(alias="Range")]
PDF = "application/pdf"
_RANGE = re.compile(r"bytes=([0-9]{0,19})-([0-9]{0,19})\Z")


class PdfReservation(ClosedModel):
    file_name: str = Field(min_length=1, max_length=255)
    byte_count: int = Field(strict=True, gt=0)
    content_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    allow_duplicate: bool = Field(default=False, strict=True)

    @field_validator("file_name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        return unicodedata.normalize("NFC", value) if isinstance(value, str) else value

    @field_validator("file_name")
    @classmethod
    def validate_name(cls, name: str) -> str:
        if name != name.strip() or any(
            char in "/\\" or unicodedata.category(char).startswith("C") for char in name
        ):
            raise ValueError("PDF_FILENAME_INVALID")
        return name


class PdfLimits(ClosedModel):
    max_bytes: int
    queue_size: int


class PdfUploadProgress(ClosedModel):
    received_bytes: int


class PdfLifecycle(ClosedModel):
    document_revision: int = Field(strict=True, ge=1, le=2**31 - 1)


_ERRORS = {
    "AUTH_DENIED": (401, STATUS_MESSAGES[401]),
    "DATABASE_UNAVAILABLE": (503, STATUS_MESSAGES[503]),
    "DATABASE_MIGRATIONS_REQUIRED": (503, DATABASE_MIGRATIONS_REQUIRED_MESSAGE),
    "INTERNAL_ERROR": (500, STATUS_MESSAGES[500]),
    "STORAGE_BUSY": (503, "Kho tài liệu đang bận. Hãy thử lại sau ít phút."),
    "STORAGE_IO_FAILED": (503, "Không đọc hoặc ghi được kho tài liệu. Liên hệ quản trị viên."),
    "STORAGE_ACCESS_DENIED": (503, "Máy chủ không có quyền truy cập kho tài liệu."),
    "STORAGE_INTEGRITY_FAILED": (
        409,
        "Tệp đã lưu không khớp dữ liệu kiểm tra. Liên hệ quản trị viên trước khi dùng tiếp.",
    ),
    "STORAGE_MISSING": (409, "Không tìm thấy tệp đã lưu. Liên hệ quản trị viên."),
    "STORAGE_DENIED": (403, "Bạn không có quyền với tài liệu này."),
    "STORAGE_NOT_FOUND": (404, "Không tìm thấy tài liệu trong hồ sơ này."),
    "STORAGE_CONFLICT": (409, "Hồ sơ hoặc thao tác đã thay đổi. Hãy tải lại rồi thử lại."),
    "STORAGE_UNAVAILABLE": (409, "Tài liệu chưa khả dụng. Hãy tải lại trạng thái."),
    "STORAGE_SECURITY_CHECK_REQUIRED": (403, "Tài liệu đang chờ kiểm tra bảo mật."),
    "STORAGE_INPUT_INVALID": (422, "Thông tin tệp hoặc thao tác không hợp lệ."),
    "STORAGE_ROOT_MISMATCH": (503, "Kho tài liệu đang dùng không khớp cấu hình đã đăng ký."),
    "STORAGE_SPACE_INSUFFICIENT": (503, "Kho tài liệu không đủ chỗ trống."),
    "STORAGE_CAPACITY_EXCEEDED": (503, "Vùng tạm tải tệp đang đầy. Hãy thử lại sau ít phút."),
    "PDF_DUPLICATE_REVIEW": (409, "Hồ sơ đã có tài liệu trùng nội dung. Hãy kiểm tra bản hiện có."),
    "PDF_MEDIA_TYPE_INVALID": (415, "Yêu cầu tải lên phải gửi dữ liệu PDF."),
    "PDF_UPLOAD_LIMIT": (413, "Tệp vượt giới hạn kích thước cho phép."),
    "PDF_UPLOAD_TIMEOUT": (408, "Hết thời gian nhận tệp. Hãy thử lại."),
    "PDF_UPLOAD_INTERRUPTED": (400, "Lần tải tệp đã bị ngắt. Hãy thử lại."),
    "PDF_UPLOAD_BUSY": (503, "Lần tải tệp này đang được xử lý. Hãy thử lại."),
    "PDF_UPLOAD_MISMATCH": (422, "Dữ liệu nhận được không khớp kích thước hoặc mã kiểm tra."),
    "PDF_SIGNATURE_INVALID": (422, "Dữ liệu tệp không có chữ ký định dạng PDF hợp lệ."),
    "PDF_CORRUPT": (422, "Tệp PDF bị hỏng hoặc chưa đầy đủ."),
    "PDF_ENCRYPTED": (422, "Tệp PDF được mã hóa. Hãy chọn bản không đặt mật khẩu."),
    "PDF_NO_TEXT": (422, "Không tìm thấy chữ đọc được. Hãy chọn PDF có lớp văn bản."),
    "PDF_PAGE_LIMIT": (422, "Tệp PDF vượt giới hạn số trang."),
    "PDF_UNSUPPORTED": (
        422,
        "Tệp PDF có biểu mẫu, liên kết không an toàn hoặc nội dung tương tác nên chưa nhận được. "
        "Hãy mở CV, chọn In → Microsoft Print to PDF để lưu thành bản PDF mới, "
        "rồi tải bản đó lên lại.",
    ),
    "PDF_COMPLEXITY_LIMIT": (422, "Tệp PDF vượt giới hạn xử lý nội dung."),
    "PDF_STORAGE_DISABLED": (503, "Kho PDF chưa được cấu hình."),
    "PDF_EXTRACTION_BUSY": (503, "Đang đọc CV khác. Hãy thử lại."),
    "PDF_EXTRACTION_UNAVAILABLE": (503, "Hiện chưa thể đọc CV."),
    "PDF_LINKS_UNAVAILABLE": (503, "Hiện chưa tìm được đường dẫn trong CV."),
    "FACT_EXTRACTION_REQUIRED": (409, "CV chưa được đọc. Hãy đọc CV trước."),
    "FACT_INPUT_INVALID": (422, "Kiểm tra quyết định, giá trị sửa và ghi chú."),
    "FACT_NOT_FOUND": (404, "Không tìm thấy thông tin này trong bản đọc CV hiện tại."),
    "FACT_REVISION_CONFLICT": (
        409,
        "Thông tin trong CV vừa được người khác xác nhận. Hãy tải lại.",
    ),
    "FACT_NOTE_REQUIRED": (422, "Nhập ghi chú khi đổi quyết định đã có."),
    "IDEMPOTENCY_CONFLICT": (409, IDEMPOTENCY_CONFLICT_MESSAGE),
    "ROLE_COMMAND_RECONCILIATION_REQUIRED": (409, ROLE_COMMAND_RECONCILIATION_MESSAGE),
}


def admitted_pdf_storage(configured: Documents | None) -> Documents:
    """Return configured storage ready for admitted PDF reads (scanner check satisfied)."""
    if configured is None:
        raise DocumentError("PDF_STORAGE_DISABLED")
    if configured.policy.scanner_required:
        raise DocumentError("STORAGE_SECURITY_CHECK_REQUIRED")
    return configured


async def pdf_error(_: Request, exc: Exception) -> JSONResponse:
    code = str(exc)
    if code not in _ERRORS:
        # Never mislabel an unclassified failure as missing configuration.
        code = "INTERNAL_ERROR"
    status, message = _ERRORS[code]
    return JSONResponse(status_code=status, content={"code": code, "message": message})


def byte_range(value: str, length: int) -> tuple[int, int] | None:
    if length <= 0:
        return None
    match = _RANGE.fullmatch(value)
    if match is None:
        return None
    first, last = match.groups()
    if not first:
        if not last or int(last) == 0:
            return None
        return max(0, length - int(last)), length - 1
    start = int(first)
    end = min(int(last), length - 1) if last else length - 1
    return (start, end) if start <= end else None


def pdf_content(data: bytes, range_value: str | None, download: bool) -> Response:
    disposition = "attachment" if download else "inline"
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": f'{disposition}; filename="tai-lieu.pdf"',
        "Content-Security-Policy": "sandbox; default-src 'none'",
    }
    if range_value is None:
        return Response(data, media_type=PDF, headers=headers)
    bounds = byte_range(range_value, len(data))
    if bounds is None:
        return JSONResponse(
            {"code": "PDF_RANGE_INVALID", "message": "Phạm vi đọc tài liệu không hợp lệ."},
            status_code=416,
            headers={"Content-Range": f"bytes */{len(data)}", "Accept-Ranges": "bytes"},
        )
    start, end = bounds
    headers["Content-Range"] = f"bytes {start}-{end}/{len(data)}"
    return Response(data[start : end + 1], status_code=206, media_type=PDF, headers=headers)


def router(
    documents: Documents | None, resources: Resources, timeout_ms: int, slots: asyncio.Semaphore
) -> APIRouter:
    routes = APIRouter(
        prefix="/staff/v1/candidates/{candidate_id}/pdfs",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )
    max_bytes = pdf_byte_limit(resources)
    # Only a currently authorized reservation with a slot can create an entry.
    # Every exit removes the entry.
    inflight: dict[tuple[UUID, int, UUID, str], int] = {}

    def storage() -> Documents:
        if documents is None:
            raise DocumentError("PDF_STORAGE_DISABLED")
        return documents

    @routes.get("/limits", operation_id="candidatePdfLimits")
    def limits(candidate_id: UUID, revision: Revision, token: StaffProof) -> PdfLimits:
        storage().pdf_page(token, candidate_id, revision)
        return PdfLimits(max_bytes=max_bytes, queue_size=resources.worker_queue_size)

    @routes.post(
        "/uploads", operation_id="reserveCandidatePdf", responses={413: {"model": SafeError}}
    )
    def reserve(
        candidate_id: UUID,
        revision: Revision,
        token: StaffProof,
        key: OperationKey,
        body: PdfReservation,
    ) -> DocumentReceipt:
        if body.byte_count > max_bytes:
            raise DocumentError("PDF_UPLOAD_LIMIT")
        return storage().reserve(
            token,
            candidate_id,
            revision,
            key,
            body.byte_count,
            body.content_digest,
            pdf_source=(body.file_name, body.allow_duplicate),
        )

    def accept(
        token: str,
        candidate: UUID,
        revision: int,
        operation: UUID,
        data: bytes,
        intent: DocumentReceipt,
    ) -> PdfRecord:
        service = storage()
        if (len(data), hashlib.sha256(data).hexdigest()) != (
            intent.byte_count,
            intent.content_digest,
        ):
            raise DocumentError("PDF_UPLOAD_MISMATCH")
        pages = validate_pdf(data, resources.max_pdf_pages, resources.max_text_characters)
        service.stage(token, candidate, revision, operation, (data,))
        final = service.finalize(token, candidate, revision, operation, pdf_pages=pages)
        if final.document_id is None:
            raise DocumentError("STORAGE_UNAVAILABLE")
        return service.pdf_record(token, candidate, revision, final.document_id)

    @routes.put(
        "/uploads/{operation}/bytes",
        operation_id="uploadCandidatePdfBytes",
        responses={status: {"model": SafeError} for status in (400, 408, 413, 415)},
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    PDF: {"schema": {"type": "string", "format": "binary"}},
                },
            }
        },
    )
    async def upload(
        candidate_id: UUID,
        revision: Revision,
        operation: UUID,
        token: StaffProof,
        request: Request,
    ) -> PdfRecord:
        media = request.headers.getlist("Content-Type")
        if (
            len(media) != 1
            or media[0].lower() != PDF
            or request.headers.getlist("Content-Encoding")
        ):
            raise DocumentError("PDF_MEDIA_TYPE_INVALID")
        service = storage()
        key = (candidate_id, revision, operation, token_digest(token))
        intent = await run_in_threadpool(
            service.pending_pdf, token, candidate_id, revision, operation
        )
        if key in inflight or slots.locked():
            raise DocumentError("PDF_UPLOAD_BUSY")
        await slots.acquire()
        inflight[key] = 0
        try:
            data = bytearray()
            try:
                async with asyncio.timeout(timeout_ms / 1000):
                    async for chunk in request.stream():
                        size = len(data) + len(chunk)
                        if size > max_bytes:
                            raise DocumentError("PDF_UPLOAD_LIMIT")
                        if size > intent.byte_count:
                            raise DocumentError("PDF_UPLOAD_MISMATCH")
                        data.extend(chunk)
                        inflight[key] = size
            except TimeoutError:
                raise DocumentError("PDF_UPLOAD_TIMEOUT") from None
            except ClientDisconnect:
                raise DocumentError("PDF_UPLOAD_INTERRUPTED") from None
            payload = bytes(data)
            del data
            return await run_in_threadpool(
                accept, token, candidate_id, revision, operation, payload, intent
            )
        finally:
            del inflight[key]
            slots.release()

    @routes.get("/uploads/{operation}/progress", operation_id="candidatePdfUploadProgress")
    async def progress(
        candidate_id: UUID, revision: Revision, operation: UUID, token: StaffProof
    ) -> PdfUploadProgress:
        service = storage()
        key = (candidate_id, revision, operation, token_digest(token))
        await run_in_threadpool(service.pending_pdf, token, candidate_id, revision, operation)
        return PdfUploadProgress(received_bytes=inflight.get(key, 0))

    @routes.get("", operation_id="listCandidatePdfs")
    def pdfs(
        candidate_id: UUID,
        revision: Revision,
        token: StaffProof,
        after: Annotated[int | None, Query(ge=1, le=2**31 - 1)] = None,
    ) -> PdfPage:
        return storage().pdf_page(token, candidate_id, revision, after)

    @routes.get(
        "/{document_id}/content",
        operation_id="readCandidatePdf",
        response_class=Response,
        responses={
            200: {"content": {PDF: {"schema": {"type": "string", "format": "binary"}}}},
            206: {"content": {PDF: {"schema": {"type": "string", "format": "binary"}}}},
            416: {"model": SafeError},
        },
    )
    def content(
        candidate_id: UUID,
        revision: Revision,
        document_id: UUID,
        token: StaffProof,
        request: Request,
        range_value: PdfRange = None,
        if_range: Annotated[str | None, Header(alias="If-Range")] = None,
        download: bool = False,
    ) -> Response:
        data = storage().read(
            token, candidate_id, revision, document_id, admitted_pdf=True, max_read_bytes=max_bytes
        )
        if len(request.headers.getlist("Range")) > 1:
            return pdf_content(data, "", download)
        if range_value is not None and len(range_value) > 64:
            return pdf_content(data, "", download)
        # This no-store representation has no conditional range validator.
        return pdf_content(data, None if if_range is not None else range_value, download)

    @routes.post("/{document_id}/remove", operation_id="removeCandidatePdf")
    def remove(
        candidate_id: UUID,
        revision: Revision,
        document_id: UUID,
        token: StaffProof,
        body: PdfLifecycle,
    ) -> PdfRecord:
        service = storage()
        service.pdf_record(token, candidate_id, revision, document_id)
        service.remove(token, candidate_id, revision, document_id, body.document_revision)
        return service.pdf_record(token, candidate_id, revision, document_id)

    @routes.post("/{document_id}/restore", operation_id="restoreCandidatePdf")
    def restore(
        candidate_id: UUID,
        revision: Revision,
        document_id: UUID,
        token: StaffProof,
        body: PdfLifecycle,
    ) -> PdfRecord:
        service = storage()
        service.pdf_record(token, candidate_id, revision, document_id)
        service.restore(token, candidate_id, revision, document_id, body.document_revision)
        return service.pdf_record(token, candidate_id, revision, document_id)

    return routes
