"""Staff-only position and immutable JD contracts. No scoring or publication authority."""

import re
import unicodedata
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BeforeValidator, Field
from pydantic_core import PydanticCustomError

from cv_foundation.application_contracts import RestoreSummary
from cv_foundation.company_contracts import DisplayText
from cv_foundation.settings import ClosedModel


def jd_text(value: str) -> str:
    value = value.replace("\r\n", "\n")
    if any(unicodedata.category(c) in {"Cc", "Cf", "Cs"} and c not in {"\n", "\t"} for c in value):
        raise ValueError("JD_TEXT_INVALID")
    value = unicodedata.normalize("NFC", value.strip())
    if not value:
        raise ValueError("JD_CONTENT_REQUIRED")
    return value


JDText = Annotated[str, AfterValidator(jd_text)]
Revision = Annotated[int, Field(gt=0, le=2147483647, strict=True)]


def reference_date(value: object) -> date | None:
    """Validate the transport before the date parser can coerce epochs or datetimes."""
    if value is None or type(value) is date:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        try:
            parsed = date.fromisoformat(value)
            if parsed.isoformat() == value:
                return parsed
        except ValueError:
            pass
    raise PydanticCustomError("date_format_invalid", "DATE_FORMAT_INVALID")


ReferenceDate = Annotated[date | None, BeforeValidator(reference_date)]
PositionField = Literal[
    "title",
    "expected_revision",
    "content",
    "source",
    "status",
    "reference_date",
    "previous_jd_id",
    "after",
    "q",
    "limit",
    "include_archived",
    "after_version",
    "company_id",
    "position_id",
    "jd_id",
    "idempotency_key",
]


class PositionFieldError(ClosedModel):
    field: PositionField | None
    code: Literal[
        "DATE_FORMAT_INVALID",
        "FIELD_REQUIRED",
        "VALUE_INVALID",
        "TYPE_INVALID",
        "EXTRA_INPUT_FORBIDDEN",
        "REQUEST_INVALID",
    ]
    message: str


class PositionCreate(ClosedModel):
    title: DisplayText = Field(min_length=1)


class PositionEdit(PositionCreate):
    expected_revision: Revision


class PositionGuard(ClosedModel):
    expected_revision: Revision


class JDCreate(PositionGuard):
    content: JDText
    source: DisplayText = Field(min_length=1)
    status: Literal["draft", "approved"]
    reference_date: ReferenceDate
    # Explicit lineage. Approval creates another version, never changes the draft.
    previous_jd_id: UUID | None


class PositionQuery(ClosedModel):
    after: UUID | None = None
    q: DisplayText | None = None
    limit: int | None = Field(default=None, gt=0, le=1000)
    include_archived: bool = False


class PositionRead(ClosedModel):
    """Closed query with no caller-selected authorization context."""


class JDPageQuery(PositionRead):
    after_version: int | None = Field(default=None, gt=0, le=2147483647)
    limit: int | None = Field(default=None, gt=0, le=1000)


class PositionReadiness(ClosedModel):
    authored_requirements: Literal["absent", "draft", "approved", "legacy_unclassified"]
    rubric_id: UUID | None
    recommendation_policy_id: UUID | None
    rating_contract: Literal["ordinal-1-5-unknown-v1"]
    rubric_binding: Literal["unbound", "defined_unqualified"]
    ai_execution: Literal["unavailable"]
    total_out_of_5: None


class PositionRecord(ClosedModel):
    id: UUID
    company_id: UUID
    title: str
    revision: int
    archived_at: datetime | None
    current_jd_id: UUID | None
    readiness: PositionReadiness


class PositionListRecord(PositionRecord):
    company_name: str
    company_archived_at: datetime | None


class JDRecord(ClosedModel):
    id: UUID
    position_id: UUID
    version: int
    content: str
    content_digest: str
    definition_digest: str | None
    author_id: UUID
    created_at: datetime
    source: str | None
    status: Literal["draft", "approved"] | None
    approved_by: UUID | None
    reference_date: date | None
    previous_jd_id: UUID | None


class PositionConstraints(ClosedModel):
    version: str
    title_characters: int
    jd_content_characters: int
    jd_source_characters: int
    rubric_text_characters: int
    page_size: int
    max_page_size: int
    search_characters: int


class PositionPage(ClosedModel):
    items: list[PositionRecord]
    next_after: UUID | None
    limit: int
    constraints: PositionConstraints


class PositionListPage(ClosedModel):
    items: list[PositionListRecord]
    next_after: UUID | None
    limit: int
    constraints: PositionConstraints


class JDPage(ClosedModel):
    items: list[JDRecord]
    next_after_version: int | None
    limit: int


class PositionResult(ClosedModel):
    position: PositionRecord
    jd: JDRecord | None
    replayed: bool


class PositionRestoreResult(ClosedModel):
    position: PositionRecord
    replayed: bool
    restore: RestoreSummary


class PositionErrorRecord(ClosedModel):
    code: str
    message: str
    field: str | None = None
    action: str | None = None
    errors: list[PositionFieldError] = Field(default_factory=list)
