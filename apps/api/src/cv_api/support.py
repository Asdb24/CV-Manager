"""The message box between staff and the administrators, and the centre's announcements.

Every rule lives in the database functions of migration 0061 (cv.support_* and
cv.announcement*): who reaches which thread, which application a message may point at and how
each reader sees it, who writes and archives announcements. This service only opens the staff
transaction, calls them and maps their refusals to Vietnamese messages.

Message and announcement text is never logged, never put in an error and never sent to the AI:
no logger here receives anything but codes, and no module of the AI imports this one.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import Any
from uuid import UUID

from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.support_contracts import (
    ANNOUNCEMENT_BODY_CHARACTERS,
    ANNOUNCEMENT_TITLE_CHARACTERS,
    MESSAGE_CHARACTERS,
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

from cv_api.authentication import Authentication
from cv_api.errors import (
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    IDEMPOTENCY_CONFLICT_MESSAGE,
    STATUS_MESSAGES,
    classify,
    session_lost,
)
from cv_api.integrity import IntegrityError

SUPPORT_FORBIDDEN = "SUPPORT_ACCESS_DENIED"
ANNOUNCEMENT_FORBIDDEN = "ANNOUNCEMENT_ACCESS_DENIED"

ERRORS: dict[str, tuple[int, str]] = {
    "SUPPORT_INPUT_INVALID": (
        422,
        f"Kiểm tra tin nhắn (từ 1 đến {MESSAGE_CHARACTERS} ký tự, không có ký tự điều khiển) "
        "và các trường bắt buộc.",
    ),
    "SUPPORT_THREAD_NOT_FOUND": (404, "Không tìm thấy hộp thư của nhân viên này."),
    "SUPPORT_MESSAGE_NOT_FOUND": (404, "Không tìm thấy tin nhắn, hoặc tin nhắn đã bị xóa."),
    "SUPPORT_REFERENCE_NOT_FOUND": (
        404,
        "Hồ sơ đính kèm không tồn tại hoặc không còn trong phạm vi của bạn.",
    ),
    "ANNOUNCEMENT_INPUT_INVALID": (
        422,
        f"Thông báo cần tiêu đề (tối đa {ANNOUNCEMENT_TITLE_CHARACTERS} ký tự, một dòng) "
        f"và nội dung (tối đa {ANNOUNCEMENT_BODY_CHARACTERS} ký tự).",
    ),
    "ANNOUNCEMENT_NOT_FOUND": (404, "Không tìm thấy thông báo, hoặc thông báo đã bị xóa."),
    "IDEMPOTENCY_CONFLICT": (409, IDEMPOTENCY_CONFLICT_MESSAGE),
    # The consent of an attached record ended while the request ran.
    "SCOPE_DENIED": (409, "Hồ sơ đính kèm vừa thay đổi; tải lại rồi thử lại."),
    SUPPORT_FORBIDDEN: (403, "Tài khoản hiện tại không có quyền với hộp thư này."),
    ANNOUNCEMENT_FORBIDDEN: (
        403,
        "Chỉ quản trị viên được đăng, lưu trữ, xóa hoặc xem người đã đọc thông báo.",
    ),
}
# The same change seen by another check: cv.candidate_validate_final runs before the scope check
# at commit, so an attached record whose consent ended fails there first. It is not a lack of
# right to the mailbox.
ALIASES = {"CANDIDATE_ACCESS_DENIED": "SCOPE_DENIED"}


def refusal(code: str) -> IntegrityError:
    status, message = ERRORS[code]
    return IntegrityError(code, status, message)


class Support:
    def __init__(self, authentication: Authentication) -> None:
        self.authentication = authentication

    @contextmanager
    def transaction(self, proof: str, forbidden: str = SUPPORT_FORBIDDEN) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise IntegrityError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
                    )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise IntegrityError("AUTH_DENIED", 401, STATUS_MESSAGES[401]) from None
            # A guarded function's own reason travels in `detail` under ACCESS_DENIED (42501).
            for found in (str(error), error.detail):
                code = ALIASES.get(found or "", found)
                if code in ERRORS:
                    raise refusal(code) from None
            status, public = classify(error)
            if status == 403:
                raise refusal(forbidden) from None
            raise IntegrityError(public, status, STATUS_MESSAGES[status]) from None

    @staticmethod
    def value(tx: Transaction, statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        row = tx.execute(statement, parameters).fetchone()
        if row is None or row[0] is None:
            raise IntegrityError("DATABASE_UNAVAILABLE", 503, STATUS_MESSAGES[503])
        return row[0]

    # Messages.

    def threads(self, proof: str) -> SupportThreadList:
        with self.transaction(proof) as tx:
            result = self.value(tx, "SELECT cv.support_threads_v1()")
        return SupportThreadList.model_validate(result)

    def messages(
        self, proof: str, staff_user: UUID, before: int | None, limit: int
    ) -> SupportMessagePage:
        with self.transaction(proof) as tx:
            result = self.value(
                tx, "SELECT cv.support_messages_v1(%s,%s,%s)", (staff_user, before, limit)
            )
        return SupportMessagePage.model_validate(result)

    def send(
        self, proof: str, staff_user: UUID, key: UUID, message: SupportMessageCreate
    ) -> SupportMessageSent:
        with self.transaction(proof) as tx:
            result = self.value(
                tx,
                "SELECT cv.support_message_send_v1(%s,%s,%s,%s)",
                (staff_user, message.body, message.application_id, key),
            )
        return SupportMessageSent.model_validate(result)

    def mark_read(self, proof: str, staff_user: UUID, mark: SupportReadMark) -> SupportReadState:
        with self.transaction(proof) as tx:
            result = self.value(
                tx, "SELECT cv.support_thread_read_v1(%s,%s)", (staff_user, mark.through_seq)
            )
        return SupportReadState.model_validate(result)

    def unread(self, proof: str) -> SupportUnread:
        with self.transaction(proof) as tx:
            result = self.value(tx, "SELECT cv.support_unread_totals_v1()")
        return SupportUnread.model_validate(result)

    def delete_message(self, proof: str, message: UUID, key: UUID) -> SupportDeletion:
        with self.transaction(proof) as tx:
            result = self.value(tx, "SELECT cv.support_message_delete_v1(%s,%s)", (message, key))
        return SupportDeletion.model_validate(result)

    # Announcements.

    def announcements(
        self,
        proof: str,
        include_archived: bool,
        limit: int,
        before: tuple[datetime, UUID] | None = None,
    ) -> AnnouncementList:
        """A page of announcements, newest first: the first one, or the one after the page
        whose `next_before` was (`created_at`, `id`)."""
        before_at, before_id = before if before is not None else (None, None)
        with self.transaction(proof, ANNOUNCEMENT_FORBIDDEN) as tx:
            result = self.value(
                tx,
                "SELECT cv.announcements_v1(%s,%s,%s,%s)",
                (include_archived, limit, before_at, before_id),
            )
        return AnnouncementList.model_validate(result)

    def publish(
        self, proof: str, key: UUID, announcement: AnnouncementCreate
    ) -> AnnouncementResult:
        with self.transaction(proof, ANNOUNCEMENT_FORBIDDEN) as tx:
            result = self.value(
                tx,
                "SELECT cv.announcement_create_v1(%s,%s,%s)",
                (announcement.title, announcement.body, key),
            )
        return AnnouncementResult.model_validate(result)

    def archive(self, proof: str, announcement: UUID, key: UUID) -> AnnouncementResult:
        with self.transaction(proof, ANNOUNCEMENT_FORBIDDEN) as tx:
            result = self.value(tx, "SELECT cv.announcement_archive_v1(%s,%s)", (announcement, key))
        return AnnouncementResult.model_validate(result)

    def delete_announcement(
        self, proof: str, announcement: UUID, key: UUID
    ) -> AnnouncementDeletion:
        with self.transaction(proof, ANNOUNCEMENT_FORBIDDEN) as tx:
            result = self.value(tx, "SELECT cv.announcement_delete_v1(%s,%s)", (announcement, key))
        return AnnouncementDeletion.model_validate(result)

    def mark_announcement_read(self, proof: str, announcement: UUID) -> AnnouncementRecord:
        with self.transaction(proof, ANNOUNCEMENT_FORBIDDEN) as tx:
            result = self.value(tx, "SELECT cv.announcement_read_v1(%s)", (announcement,))
        return AnnouncementRecord.model_validate(result)

    def receipts(self, proof: str, announcement: UUID) -> AnnouncementReceipts:
        with self.transaction(proof, ANNOUNCEMENT_FORBIDDEN) as tx:
            result = self.value(tx, "SELECT cv.announcement_receipts_v1(%s)", (announcement,))
        return AnnouncementReceipts.model_validate(result)
