"""Private company API contracts; display data never grants authority."""

import re
import unicodedata
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, field_validator

from cv_foundation.application_contracts import RestoreSummary
from cv_foundation.settings import ClosedModel, Resources


def display_text(value: str) -> str:
    # Check raw input before trimming: control-only values cannot disappear.
    if any(unicodedata.category(character) in {"Cc", "Cf", "Cs"} for character in value):
        raise ValueError("COMPANY_TEXT_INVALID")
    return unicodedata.normalize("NFC", value.strip())


DisplayText = Annotated[str, AfterValidator(display_text)]


class CompanyValues(ClosedModel):
    name: DisplayText = Field(min_length=1)
    office_location: DisplayText | None = None
    contact_email: DisplayText | None = None
    contact_phone: DisplayText | None = None
    recruiter_owner_id: UUID | None = None

    @field_validator("name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        if not value:
            raise ValueError("COMPANY_NAME_REQUIRED")
        return value

    @field_validator("office_location", "contact_email", "contact_phone")
    @classmethod
    def explicit_optional_value(cls, value: str | None) -> str | None:
        if value == "":
            raise ValueError("COMPANY_OPTIONAL_TEXT_INVALID")
        return value


class CompanyCreate(CompanyValues):
    """Values authorized by the current server account, with no selected purpose."""


class CompanyUpdate(CompanyCreate):
    expected_revision: int = Field(gt=0, le=2147483647, strict=True)


class CompanyArchive(ClosedModel):
    expected_revision: int = Field(gt=0, le=2147483647, strict=True)


class CompanyDelete(ClosedModel):
    expected_revision: int = Field(gt=0, le=2147483647, strict=True)
    positions: int = Field(ge=0, le=2147483647, strict=True)
    applications: int = Field(ge=0, le=2147483647, strict=True)


class CompanyDeletePreviewRequest(ClosedModel):
    company_ids: list[UUID] = Field(min_length=1)


class CompanyDeleteItem(ClosedModel):
    id: UUID
    name: str
    revision: int
    positions: int
    applications: int
    unsupported: bool


class CompanyDeleteTotals(ClosedModel):
    positions: int
    applications: int
    screening_runs: int
    assessments: int
    ai_proposals: int
    messages: int
    people: int


class CompanyDeleteLeaving(ClosedModel):
    id: UUID
    revision: int


class CompanyDeletePreview(ClosedModel):
    companies: list[CompanyDeleteItem]
    totals: CompanyDeleteTotals
    leaving: list[CompanyDeleteLeaving]


class CompanyRecord(ClosedModel):
    # Reads preserve historical display values; input canonicalization belongs to writes.
    name: str
    office_location: str | None
    contact_email: str | None
    contact_phone: str | None
    recruiter_owner_id: UUID | None
    id: UUID
    revision: int
    archived_at: datetime | None


class CompanyConstraints(ClosedModel):
    version: str
    name_characters: int
    location_characters: int
    email_characters: int
    phone_characters: int
    page_size: int
    max_page_size: int
    search_characters: int
    duplicate_limit: int


class CompanyPage(ClosedModel):
    items: list[CompanyRecord]
    next_after: UUID | None
    limit: int
    constraints: CompanyConstraints


class CompanyQuery(ClosedModel):
    after: UUID | None = None
    q: DisplayText | None = None
    limit: int | None = Field(default=None, gt=0, le=1000)
    include_archived: bool = False


class CompanyReadQuery(ClosedModel):
    """Closed empty query rejects obsolete authority fields."""


class CompanyDuplicate(ClosedModel):
    id: UUID
    name: str
    office_location: str | None
    reason: Literal["same_normalized_name"]


class CompanyCommandResult(ClosedModel):
    company: CompanyRecord
    duplicate_suggestions: list[CompanyDuplicate]
    replayed: bool


class CompanyRestoreResult(ClosedModel):
    company: CompanyRecord
    replayed: bool
    restore: RestoreSummary


class CompanyDeleteResult(ClosedModel):
    id: UUID
    replayed: bool


class CompanyErrorRecord(ClosedModel):
    code: str
    message: str
    field: str | None = None
    action: str | None = None


class CompanyOwner(ClosedModel):
    id: UUID
    login_name: str
    role: Literal["admin", "recruiter"]


class CompanyOwnerPage(ClosedModel):
    items: list[CompanyOwner]
    limit: int
    next_after: UUID | None
    max_items: int


class CompanyMetadataQuery(ClosedModel):
    after: UUID | None = None


class CompanyOwnerQuery(CompanyMetadataQuery):
    """Same-agency staff directory cursor, authorized by current role."""


def validate_values(body: CompanyValues, resources: Resources) -> None:
    for key, bound in (
        ("name", resources.company_name_characters),
        ("office_location", resources.company_location_characters),
        ("contact_email", resources.company_email_characters),
        ("contact_phone", resources.company_phone_characters),
    ):
        value = getattr(body, key)
        if value is not None and len(value) > bound:
            raise ValueError(key)
    if body.contact_email is not None and not re.fullmatch(
        r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@"
        r"(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}",
        body.contact_email,
    ):
        raise ValueError("contact_email")
    if body.contact_phone is not None and (
        not re.fullmatch(r"\+?[0-9(). -]+", body.contact_phone)
        or not any(character.isdigit() for character in body.contact_phone)
    ):
        raise ValueError("contact_phone")
