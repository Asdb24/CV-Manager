"""Origin, transport and bounded-body admission before private route execution."""

import asyncio
import re

from cv_foundation.assessment_contracts import EVIDENCE_PER_CRITERION_MAX
from cv_foundation.settings import Profile, Resources, Settings
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from cv_api.pdf_validation import MAX_PDF_INPUT_BYTES

# Set on every staff and public response, in place of what the route wrote.
GUARDED_HEADERS = {b"cache-control": b"no-store", b"x-content-type-options": b"nosniff"}
_EARLY_HEADERS = {
    name.decode("ascii"): value.decode("ascii") for name, value in GUARDED_HEADERS.items()
}
PDF_CONTENT_PATH = re.compile(r"/staff/v1/candidates/[^/]+/pdfs/[^/]+/content\Z")
PDF_BODY_PATH = re.compile(r"/staff/v1/candidates/[^/]+/pdfs/uploads/[^/]+/bytes\Z")
# A dropped CV read in memory to prefill the batch intake; its route bounds the body itself.
INTAKE_PREVIEW_PATH = "/staff/v1/intake/preview"
PDF_EXTRACTION_PATH = re.compile(
    r"/staff/v1/candidates/[^/]+/pdfs/[^/]+/extraction(?:/(?:pages|assertions)/[^/]+)?\Z"
)
RUBRIC_DEFINITIONS_PATH = re.compile(
    r"/staff/v1/companies/[^/]+/positions/[^/]+/rubric-definitions\Z"
)
JD_VERSIONS_PATH = re.compile(r"/staff/v1/companies/[^/]+/positions/[^/]+/jd-versions\Z")
JOB_SOURCES_PATH = re.compile(r"/staff/v1/companies/[^/]+/positions/[^/]+/job-source-versions\Z")
ASSESSMENTS_PATH = re.compile(r"/staff/v1/applications/[^/]+/assessments\Z")
# Requests that carry every company selected for deletion.
COMPANY_SELECTION_PATH = re.compile(
    r"/staff/v1/(?:companies/delete-preview|candidates/[^/]+/erasure)\Z"
)
UTF8_CHARACTER_BYTES = 4
# The free texts of a rubric (title, engine profile) and of one criterion (title, description,
# evidence requirement, five level descriptions); each is bounded by rubric_text_characters.
RUBRIC_TEXTS = 2
CRITERION_TEXTS = 8
# The free texts of a job source version (title, content, provenance, license).
SOURCE_TEXTS = 4
# An id in a JSON list, with its quotes, comma and spacing.
LISTED_ID_BYTES = 40
# Body-size guard for a malformed company selection (enough for 100,000 ids); the contract
# places no cap on the selection count.
COMPANY_SELECTION_BODY_IDS = 100_000
# What else one criterion or one policy interval holds: field names, keys, exact decimals.
RUBRIC_ENTRY_BYTES = 4096
# What else one assessment rating holds: field names, criterion key, booleans, level.
ASSESSMENT_ENTRY_BYTES = 512


def pdf_byte_limit(resources: Resources) -> int:
    return min(resources.max_pdf_bytes, resources.temp_capacity_bytes, MAX_PDF_INPUT_BYTES)


def rubric_byte_limit(resources: Resources) -> int:
    """Bytes the largest rubric the settings allow adds to an ordinary request. The rubric's own
    limits refuse a larger one with a message about the field; this only bounds what is read."""
    criteria = resources.rubric_criteria_limit
    texts = RUBRIC_TEXTS + criteria * CRITERION_TEXTS
    return (
        texts * resources.rubric_text_characters * UTF8_CHARACTER_BYTES
        + criteria * resources.rubric_source_limit * LISTED_ID_BYTES
        + (criteria + resources.rubric_interval_limit) * RUBRIC_ENTRY_BYTES
    )


def jd_byte_limit(resources: Resources) -> int:
    """Bytes the largest JD version the settings allow adds to an ordinary request."""
    characters = resources.jd_content_characters + resources.jd_source_characters
    return characters * UTF8_CHARACTER_BYTES


def source_byte_limit(resources: Resources) -> int:
    """Bytes the largest job source version the settings allow adds to an ordinary request."""
    return SOURCE_TEXTS * resources.rubric_text_characters * UTF8_CHARACTER_BYTES


def assessment_byte_limit(resources: Resources) -> int:
    """Bytes the largest assessment the settings allow adds to an ordinary request."""
    criteria = resources.rubric_criteria_limit
    return (
        1 + criteria
    ) * resources.application_reason_characters * UTF8_CHARACTER_BYTES + criteria * (
        EVIDENCE_PER_CRITERION_MAX * LISTED_ID_BYTES + ASSESSMENT_ENTRY_BYTES
    )


def pdf_slots(resources: Resources) -> asyncio.Semaphore:
    return asyncio.Semaphore(
        min(
            resources.worker_concurrency, resources.temp_capacity_bytes // pdf_byte_limit(resources)
        )
    )


class AuthenticationBoundary:
    def __init__(
        self, app: ASGIApp, settings: Settings, max_bytes: int, pdf_requests: asyncio.Semaphore
    ) -> None:
        self.app = app
        self.settings = settings
        self.max_bytes = max_bytes
        self.rubric_max_bytes = max_bytes + rubric_byte_limit(settings.resources)
        self.jd_max_bytes = max_bytes + jd_byte_limit(settings.resources)
        self.source_max_bytes = max_bytes + source_byte_limit(settings.resources)
        self.assessment_max_bytes = max_bytes + assessment_byte_limit(settings.resources)
        self.selection_max_bytes = max_bytes + COMPANY_SELECTION_BODY_IDS * LISTED_ID_BYTES
        self.pdf_requests = pdf_requests
        self.waiting_pdf_reads = 0
        self.pdf_queue_size = settings.resources.worker_queue_size

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope["path"]
        private = path.startswith(("/auth/", "/staff/"))
        public = path.startswith("/public/")
        headers = {key.lower(): value for key, value in scope["headers"]}
        origins = [
            value.decode("latin-1") for key, value in scope["headers"] if key.lower() == b"origin"
        ]
        code = None
        if private:
            allowed: set[str] = set()
            if self.settings.realm == "local":
                if self.settings.profile in {Profile.DEVELOPMENT, Profile.TEST}:
                    allowed = {
                        self.settings.network.desktop_origin,
                        self.settings.network.native_desktop_origin,
                    }
                elif self.settings.profile == Profile.STANDALONE:
                    # The installed copy has one client: its own WebView. No development
                    # server origin is accepted there.
                    allowed = {self.settings.network.native_desktop_origin}
            # Connected staff uses the native typed HTTPS transport, never public-web CORS.
            if len(origins) > 1 or any(origin and origin not in allowed for origin in origins):
                code = "ORIGIN_DENIED"
            if self.settings.profile == Profile.SERVER and scope.get("scheme") != "https":
                code = "HTTPS_REQUIRED"
            if path == "/auth/v1/bootstrap" and self.settings.realm != "local":
                code = "BOOTSTRAP_DENIED"
            if b"cookie" in headers:
                code = "COOKIE_AUTH_FORBIDDEN"
        if public and (b"authorization" in headers or b"x-bootstrap-authority" in headers):
            code = "PUBLIC_AUTHORITY_ISOLATED"
        if private or public:
            if any(name in headers for name in (b"x-tenant-id", b"x-agency-id", b"x-workspace-id")):
                code = "CLIENT_SCOPE_FORBIDDEN"
        if code:
            await JSONResponse(
                {"code": code, "message": "Yêu cầu không có quyền truy cập hợp lệ."},
                status_code=403,
                headers=_EARLY_HEADERS,
            )(scope, receive, send)
            return
        pdf_upload = (scope["method"] == "PUT" and PDF_BODY_PATH.fullmatch(path) is not None) or (
            scope["method"] == "POST" and path == INTAKE_PREVIEW_PATH
        )
        pdf_read = (
            scope["method"] == "GET"
            and (
                PDF_CONTENT_PATH.fullmatch(path) is not None
                or PDF_EXTRACTION_PATH.fullmatch(path) is not None
            )
        ) or (scope["method"] == "POST" and PDF_EXTRACTION_PATH.fullmatch(path) is not None)
        if pdf_read:
            waiting = self.pdf_requests.locked()
            if waiting and self.waiting_pdf_reads >= self.pdf_queue_size:
                await self._busy(receive, send, scope)
                return
            if waiting:
                self.waiting_pdf_reads += 1
            try:
                await asyncio.wait_for(
                    self.pdf_requests.acquire(), self.settings.network.request_timeout_ms / 1000
                )
            except TimeoutError:
                await self._busy(receive, send, scope)
                return
            finally:
                if waiting:
                    self.waiting_pdf_reads -= 1
            try:
                await self._dispatch(scope, receive, send, private, public)
            finally:
                self.pdf_requests.release()
            return
        await self._dispatch(scope, receive, send, private, public, buffer_body=not pdf_upload)

    @staticmethod
    async def _busy(receive: Receive, send: Send, scope: Scope) -> None:
        await JSONResponse(
            {"code": "PDF_UPLOAD_BUSY", "message": "Đang xử lý tài liệu khác. Hãy thử lại."},
            status_code=503,
            headers=_EARLY_HEADERS,
        )(scope, receive, send)

    def _body_limit(self, path: str) -> int:
        if RUBRIC_DEFINITIONS_PATH.fullmatch(path):
            return self.rubric_max_bytes
        if JD_VERSIONS_PATH.fullmatch(path):
            return self.jd_max_bytes
        if JOB_SOURCES_PATH.fullmatch(path):
            return self.source_max_bytes
        if ASSESSMENTS_PATH.fullmatch(path):
            return self.assessment_max_bytes
        if COMPANY_SELECTION_PATH.fullmatch(path):
            return self.selection_max_bytes
        return self.max_bytes

    async def _dispatch(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
        private: bool,
        public: bool,
        *,
        buffer_body: bool = True,
    ) -> None:
        replay = receive
        if buffer_body and private and scope["method"] in {"POST", "PUT", "PATCH"}:
            limit = self._body_limit(scope["path"])
            data = bytearray()
            deadline = (
                asyncio.get_running_loop().time() + self.settings.network.request_timeout_ms / 1000
            )
            while True:
                try:
                    message = await asyncio.wait_for(
                        receive(), max(0, deadline - asyncio.get_running_loop().time())
                    )
                except TimeoutError:
                    await JSONResponse(
                        {"code": "REQUEST_TIMEOUT", "message": "Hết thời gian nhận yêu cầu."},
                        status_code=408,
                        headers=_EARLY_HEADERS,
                    )(scope, receive, send)
                    return
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                if len(data) + len(chunk) > limit:
                    await JSONResponse(
                        {"code": "REQUEST_LIMIT", "message": "Yêu cầu vượt giới hạn kích thước."},
                        status_code=413,
                        headers=_EARLY_HEADERS,
                    )(scope, receive, send)
                    return
                data.extend(chunk)
                if not message.get("more_body", False):
                    break
            payload: bytes | None = bytes(data)
            del data

            async def body_receive() -> Message:
                nonlocal payload
                if payload is not None:
                    body = payload
                    payload = None
                    return {"type": "http.request", "body": body, "more_body": False}
                return await receive()

            replay = body_receive

        async def guarded_send(message: Message) -> None:
            if message["type"] == "http.response.start" and (private or public):
                message = {
                    **message,
                    "headers": [
                        header
                        for header in message.get("headers", [])
                        if header[0].lower() not in GUARDED_HEADERS
                    ]
                    + list(GUARDED_HEADERS.items()),
                }
            await send(message)

        await self.app(scope, replay, guarded_send)
