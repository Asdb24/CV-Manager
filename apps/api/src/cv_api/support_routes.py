"""Routes of the message box with the administrators and of the centre's announcements.

A thread is addressed by its staff member's user id, so no thread id is exposed: a staff member
uses their own id, an administrator the id of the staff member it answers. Deletions are POSTs
(`.../delete`), as every other change of this API. No text is ever put in a URL: a page of a
thread is asked for by message number, a page of the announcements by the time and id of the
last one of the page before.
"""

from typing import Annotated
from uuid import UUID

from cv_foundation.contracts import SafeError
from cv_foundation.support_contracts import (
    ANNOUNCEMENT_LIMIT,
    DEFAULT_ANNOUNCEMENTS,
    DEFAULT_PAGE,
    MAX_SEQ,
    PAGE_LIMIT,
    AnnouncementCreate,
    AnnouncementDeletion,
    AnnouncementList,
    AnnouncementReceipts,
    AnnouncementRecord,
    AnnouncementResult,
    SupportDeletion,
    SupportMessageCreate,
    SupportMessagePage,
    SupportMessageSent,
    SupportReadMark,
    SupportReadState,
    SupportThreadList,
    SupportUnread,
)
from fastapi import APIRouter, Query
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import AwareDatetime

from cv_api.auth_routes import OperationKey, StaffProof
from cv_api.support import ERRORS, Support

MESSAGE_OPERATIONS = frozenset(
    {
        "listSupportThreads",
        "listSupportMessages",
        "sendSupportMessage",
        "markSupportThreadRead",
        "getSupportUnread",
        "deleteSupportMessage",
    }
)
ANNOUNCEMENT_OPERATIONS = frozenset(
    {
        "listAnnouncements",
        "createAnnouncement",
        "archiveAnnouncement",
        "deleteAnnouncement",
        "markAnnouncementRead",
        "listAnnouncementReceipts",
    }
)


GENERIC_MESSAGE = "Kiểm tra các trường bắt buộc và định dạng dữ liệu."
# The fields of a request body that hold text; a refusal there gets the text's own rules.
TEXT_FIELDS = {"sendSupportMessage": {"body"}, "createAnnouncement": {"title", "body"}}


def validation_record(route: object, exc: RequestValidationError) -> dict[str, str] | None:
    """The refusal of a malformed request to these routes: a code and a message, never the
    input (which may be a message's text). The message names the text's rules only when the
    text (or the whole body) is what failed; a bad key, path id or query gets the plain one."""
    operation = route.operation_id if isinstance(route, APIRoute) else None
    if operation in MESSAGE_OPERATIONS:
        code = "SUPPORT_INPUT_INVALID"
    elif operation in ANNOUNCEMENT_OPERATIONS:
        code = "ANNOUNCEMENT_INPUT_INVALID"
    else:
        return None
    fields = TEXT_FIELDS.get(operation or "", set())
    text = bool(fields) and any(
        loc[:1] == ("body",) and (len(loc) == 1 or loc[1] in fields)
        for loc in (tuple(error.get("loc", ())) for error in exc.errors())
    )
    return {"code": code, "message": ERRORS[code][1] if text else GENERIC_MESSAGE}


def router(service: Support) -> APIRouter:
    api = APIRouter(
        prefix="/staff/v1",
        tags=["staff"],
        responses={status: {"model": SafeError} for status in (401, 403, 404, 409, 422, 503)},
    )

    @api.get(
        "/support/threads", response_model=SupportThreadList, operation_id="listSupportThreads"
    )
    def threads(token: StaffProof) -> SupportThreadList:
        return service.threads(token)

    @api.get(
        "/support/threads/{staff_user_id}/messages",
        response_model=SupportMessagePage,
        operation_id="listSupportMessages",
    )
    def messages(
        staff_user_id: UUID,
        token: StaffProof,
        limit: Annotated[int, Query(ge=1, le=PAGE_LIMIT)] = DEFAULT_PAGE,
        before: Annotated[int | None, Query(ge=1, le=MAX_SEQ)] = None,
    ) -> SupportMessagePage:
        return service.messages(token, staff_user_id, before, limit)

    @api.post(
        "/support/threads/{staff_user_id}/messages",
        response_model=SupportMessageSent,
        status_code=201,
        operation_id="sendSupportMessage",
    )
    def send(
        staff_user_id: UUID, body: SupportMessageCreate, token: StaffProof, key: OperationKey
    ) -> SupportMessageSent:
        return service.send(token, staff_user_id, key, body)

    @api.post(
        "/support/threads/{staff_user_id}/read",
        response_model=SupportReadState,
        operation_id="markSupportThreadRead",
    )
    def mark_read(
        staff_user_id: UUID, body: SupportReadMark, token: StaffProof
    ) -> SupportReadState:
        return service.mark_read(token, staff_user_id, body)

    @api.get("/support/unread", response_model=SupportUnread, operation_id="getSupportUnread")
    def unread(token: StaffProof) -> SupportUnread:
        return service.unread(token)

    @api.post(
        "/support/messages/{message_id}/delete",
        response_model=SupportDeletion,
        operation_id="deleteSupportMessage",
    )
    def delete_message(message_id: UUID, token: StaffProof, key: OperationKey) -> SupportDeletion:
        return service.delete_message(token, message_id, key)

    @api.get("/announcements", response_model=AnnouncementList, operation_id="listAnnouncements")
    def announcements(
        token: StaffProof,
        include_archived: bool = False,
        limit: Annotated[int, Query(ge=1, le=ANNOUNCEMENT_LIMIT)] = DEFAULT_ANNOUNCEMENTS,
        before_at: AwareDatetime | None = None,
        before_id: UUID | None = None,
    ) -> AnnouncementList:
        # The page after another: both parts of its `next_before`, or neither for the first.
        if (before_at is None) != (before_id is None):
            missing = "before_id" if before_id is None else "before_at"
            raise RequestValidationError(
                [{"type": "missing", "loc": ("query", missing), "msg": "Field required"}]
            )
        cursor = None if before_at is None or before_id is None else (before_at, before_id)
        return service.announcements(token, include_archived, limit, cursor)

    @api.post(
        "/announcements",
        response_model=AnnouncementResult,
        status_code=201,
        operation_id="createAnnouncement",
    )
    def publish(
        body: AnnouncementCreate, token: StaffProof, key: OperationKey
    ) -> AnnouncementResult:
        return service.publish(token, key, body)

    @api.post(
        "/announcements/{announcement_id}/archive",
        response_model=AnnouncementResult,
        operation_id="archiveAnnouncement",
    )
    def archive(announcement_id: UUID, token: StaffProof, key: OperationKey) -> AnnouncementResult:
        return service.archive(token, announcement_id, key)

    @api.post(
        "/announcements/{announcement_id}/delete",
        response_model=AnnouncementDeletion,
        operation_id="deleteAnnouncement",
    )
    def delete_announcement(
        announcement_id: UUID, token: StaffProof, key: OperationKey
    ) -> AnnouncementDeletion:
        return service.delete_announcement(token, announcement_id, key)

    @api.post(
        "/announcements/{announcement_id}/read",
        response_model=AnnouncementRecord,
        operation_id="markAnnouncementRead",
    )
    def mark_announcement_read(announcement_id: UUID, token: StaffProof) -> AnnouncementRecord:
        return service.mark_announcement_read(token, announcement_id)

    @api.get(
        "/announcements/{announcement_id}/receipts",
        response_model=AnnouncementReceipts,
        operation_id="listAnnouncementReceipts",
    )
    def receipts(announcement_id: UUID, token: StaffProof) -> AnnouncementReceipts:
        return service.receipts(token, announcement_id)

    return api
