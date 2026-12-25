"""The message box between staff and the administrators, and the centre's announcements.

Each staff member has one thread with the administrators (made by its first message); staff
read and write their own, an administrator reads and answers every thread. A message is text
only and may point at one application the sender can open. Who reads it later sees that
application only as they may see it then: `reference.state` is `unavailable` (no id, no name)
for a reader who cannot open it now. An announcement is written by an administrator for every
account; everyone marks it read and administrators see who has.

Neither text goes to the AI, a report or a log. Messages and announcements are never edited;
an administrator may delete them, which leaves an audit entry without the text.
"""

from __future__ import annotations

import unicodedata
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    model_validator,
)

from cv_foundation.settings import ClosedModel

MESSAGE_CHARACTERS = 2000
ANNOUNCEMENT_TITLE_CHARACTERS = 160
ANNOUNCEMENT_BODY_CHARACTERS = 4000
# Messages in one page of a thread.
PAGE_LIMIT = 100
DEFAULT_PAGE = 50
# Announcements in one page of the list.
ANNOUNCEMENT_LIMIT = 100
DEFAULT_ANNOUNCEMENTS = 50
# Upper bound of a message number (a JavaScript client reads it as a number).
MAX_SEQ = 2**53 - 1

Seq = Annotated[StrictInt, Field(ge=1, le=MAX_SEQ)]


def _refused(character: str) -> bool:
    return unicodedata.category(character) in {"Cc", "Cf", "Cs"}


def multiline_text(value: str, limit: int, code: str) -> str:
    """NFC, CRLF as LF, trimmed; 1 to `limit` characters; no control or format character
    other than a newline or a tab."""
    text = unicodedata.normalize("NFC", value.replace("\r\n", "\n")).strip()
    if not 1 <= len(text) <= limit or any(_refused(c) and c not in "\n\t" for c in text):
        raise ValueError(code)
    return text


def line_text(value: str, limit: int, code: str) -> str:
    """NFC, trimmed, one line of 1 to `limit` characters, no control or format character."""
    text = unicodedata.normalize("NFC", value).strip()
    if not 1 <= len(text) <= limit or any(_refused(c) for c in text):
        raise ValueError(code)
    return text


MessageBody = Annotated[
    StrictStr,
    Field(json_schema_extra={"minLength": 1, "maxLength": MESSAGE_CHARACTERS}),
    AfterValidator(lambda v: multiline_text(v, MESSAGE_CHARACTERS, "SUPPORT_INPUT_INVALID")),
]
AnnouncementTitle = Annotated[
    StrictStr,
    Field(json_schema_extra={"minLength": 1, "maxLength": ANNOUNCEMENT_TITLE_CHARACTERS}),
    AfterValidator(
        lambda v: line_text(v, ANNOUNCEMENT_TITLE_CHARACTERS, "ANNOUNCEMENT_INPUT_INVALID")
    ),
]
AnnouncementBody = Annotated[
    StrictStr,
    Field(json_schema_extra={"minLength": 1, "maxLength": ANNOUNCEMENT_BODY_CHARACTERS}),
    AfterValidator(
        lambda v: multiline_text(v, ANNOUNCEMENT_BODY_CHARACTERS, "ANNOUNCEMENT_INPUT_INVALID")
    ),
]
SupportSide = Literal["staff", "admin"]
StaffRoleName = Literal["admin", "recruiter"]
Count = Annotated[StrictInt, Field(ge=0)]


class SupportMessageCreate(ClosedModel):
    body: MessageBody
    # An application the sender can open now; refused (SUPPORT_REFERENCE_NOT_FOUND) otherwise.
    application_id: UUID | None = None


class SupportReadMark(ClosedModel):
    # The newest message number the reader has shown (0: none).
    through_seq: Annotated[StrictInt, Field(ge=0, le=MAX_SEQ)]


class SupportReferenceVisible(ClosedModel):
    state: Literal["visible"]
    application_id: UUID
    candidate_id: UUID
    candidate_name: str | None
    position_title: str


class SupportReferenceUnavailable(ClosedModel):
    """The reader cannot open the application now (consent withdrawn or ended, record
    archived or removed, or no permission). The desktop shows "Hồ sơ không còn trong phạm vi
    của bạn"; nothing says which application it was."""

    state: Literal["unavailable"]


SupportReference = Annotated[
    SupportReferenceVisible | SupportReferenceUnavailable, Field(discriminator="state")
]


class SupportMessageRecord(ClosedModel):
    id: UUID
    # The message's number in its thread, from 1; pages and read marks use it.
    seq: Seq
    author_id: UUID
    author_login_name: str
    # Whether the staff member of the thread or an administrator wrote it.
    author_side: SupportSide
    body: str
    reference: SupportReference | None
    created_at: datetime


class SupportMessageSent(ClosedModel):
    message: SupportMessageRecord
    # True when the same Idempotency-Key and content were sent before: the stored message.
    replayed: StrictBool


class SupportMessagePage(ClosedModel):
    """Messages oldest first; `next_before` (when `has_more`) asks for the page before."""

    staff_user_id: UUID
    items: list[SupportMessageRecord]
    has_more: StrictBool
    next_before: Seq | None


class SupportThreadSummary(ClosedModel):
    staff_user_id: UUID
    login_name: str
    # The staff member's account is still active.
    active: StrictBool
    created_at: datetime
    last_seq: Count
    last_message_at: datetime | None
    last_message_side: SupportSide | None
    # The first characters of the newest message, for the list.
    last_message_preview: str | None
    # How far the caller has read, and what it has not read from the other side.
    read_seq: Count
    unread: Count


class SupportThreadList(ClosedModel):
    items: list[SupportThreadSummary]


class SupportReadState(ClosedModel):
    staff_user_id: UUID
    read_seq: Count
    unread: Count


class SupportUnread(ClosedModel):
    """What the caller has not read, for polling: messages from the other side and
    announcements in force that someone else wrote."""

    messages: Count
    announcements: Count
    total: Count


class SupportDeletion(ClosedModel):
    id: UUID
    replayed: StrictBool


class AnnouncementCreate(ClosedModel):
    title: AnnouncementTitle
    body: AnnouncementBody


class AnnouncementRecord(ClosedModel):
    id: UUID
    title: str
    body: str
    author_id: UUID
    author_login_name: str
    created_at: datetime
    archived_at: datetime | None
    # When the caller read it (null: not yet).
    read_at: datetime | None
    # For an administrator: how many of the active accounts other than the author have read
    # it, out of how many. Null for staff.
    read_count: Count | None
    recipient_count: Count | None


class AnnouncementResult(ClosedModel):
    announcement: AnnouncementRecord
    replayed: StrictBool


class AnnouncementCursor(ClosedModel):
    """Where a page of announcements ended: the last one's `created_at` and `id`. Sent back as
    `before_at` and `before_id`, it asks for the older ones after it."""

    at: AwareDatetime
    id: UUID


class AnnouncementList(ClosedModel):
    """Announcements newest first; `next_before` is set exactly when `has_more` and asks for
    the next page."""

    items: list[AnnouncementRecord]
    has_more: StrictBool
    next_before: AnnouncementCursor | None

    @model_validator(mode="after")
    def _cursor(self) -> AnnouncementList:
        if self.has_more != (self.next_before is not None):
            raise ValueError("ANNOUNCEMENT_CURSOR_MISMATCH")
        return self


class AnnouncementReceipt(ClosedModel):
    user_id: UUID
    login_name: str
    role: StaffRoleName
    read_at: datetime | None


class AnnouncementReceipts(ClosedModel):
    """Every active account but the author, those who have not read it first."""

    announcement_id: UUID
    items: list[AnnouncementReceipt]


class AnnouncementDeletion(ClosedModel):
    id: UUID
    replayed: StrictBool
