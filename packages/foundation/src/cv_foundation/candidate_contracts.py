"""Private candidate person/source/consent DTOs; no application or rating authority."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BeforeValidator, Field, field_validator, model_validator
from pydantic_core import PydanticCustomError

from cv_foundation.application_contracts import RestoreSummary
from cv_foundation.company_contracts import DisplayText
from cv_foundation.instants import utc_instant
from cv_foundation.position_contracts import Revision
from cv_foundation.settings import ClosedModel, Resources

SourceKind = Literal["staff_entry", "candidate_provided", "referral"]


def explicit_true(value: object) -> bool:
    if value is not True:
        raise PydanticCustomError("bool_type", "EXPLICIT_TRUE_REQUIRED")
    return True


def consent_instant(value: object) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}"
        r"(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-9]{2})",
        value,
    ):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            raise PydanticCustomError("datetime_format", "TIMESTAMP_INVALID") from None
    else:
        raise PydanticCustomError("datetime_format", "TIMESTAMP_INVALID")
    try:
        return utc_instant(parsed)
    except ValueError:
        raise PydanticCustomError("datetime_format", "TIMESTAMP_INVALID") from None


ExplicitTrue = Annotated[Literal[True], BeforeValidator(explicit_true)]
ConsentInstant = Annotated[datetime, BeforeValidator(consent_instant)]


def query_integer(value: object) -> int:
    if type(value) is int:
        return value
    if isinstance(value, str) and re.fullmatch(r"[1-9][0-9]*", value):
        try:
            return int(value)
        except ValueError:
            pass
    raise PydanticCustomError("int_type", "INTEGER_REQUIRED")


def query_boolean(value: object) -> bool:
    if type(value) is bool:
        return value
    if value in ("true", "false"):
        return value == "true"
    raise PydanticCustomError("bool_type", "BOOLEAN_REQUIRED")


QueryInteger = Annotated[int, BeforeValidator(query_integer), Field(gt=0, le=2147483647)]
QueryBoolean = Annotated[bool, BeforeValidator(query_boolean)]


class CandidateRead(ClosedModel):
    """Current account and record determine access; no selected purpose."""


class CandidateQuery(CandidateRead):
    after: UUID | None = None
    q: DisplayText | None = None
    limit: QueryInteger | None = None
    include_archived: QueryBoolean = False


class CandidateHistoryQuery(CandidateRead):
    after_revision: QueryInteger | None = None
    limit: QueryInteger | None = None


class CandidateMetadataQuery(ClosedModel):
    after: UUID | None = None
    limit: QueryInteger | None = None


class CandidateCreate(CandidateRead):
    display_name: DisplayText = Field(min_length=1)
    email: DisplayText | None
    phone: DisplayText | None
    source_kind: SourceKind
    source_description: DisplayText = Field(min_length=1)
    source_policy_id: UUID
    consent_policy_id: UUID
    retention_policy_id: UUID
    erasure_policy_id: UUID
    resource_policy_id: UUID
    consent_expires_at: ConsentInstant
    consent_confirmed: ExplicitTrue
    synthetic: ExplicitTrue

    @model_validator(mode="after")
    def contact_required(self) -> CandidateCreate:
        if not self.display_name or not self.source_description:
            raise ValueError("ASSERTION_REQUIRED")
        if self.email == "" or self.phone == "" or (self.email is None and self.phone is None):
            raise ValueError("CONTACT_REQUIRED")
        return self


class CandidateEdit(CandidateCreate):
    expected_revision: Revision
    correction_reason: DisplayText = Field(min_length=1)

    @field_validator("correction_reason")
    @classmethod
    def nonblank_reason(cls, value: str) -> str:
        if not value:
            raise ValueError("REASON_REQUIRED")
        return value


class CandidateGuard(CandidateRead):
    expected_revision: Revision
    reason: DisplayText = Field(min_length=1)

    @field_validator("reason")
    @classmethod
    def nonblank_reason(cls, value: str) -> str:
        if not value:
            raise ValueError("REASON_REQUIRED")
        return value


class CandidateConsentRenew(CandidateGuard):
    consent_expires_at: ConsentInstant
    consent_confirmed: ExplicitTrue
    contact: DisplayText | None

    @field_validator("contact")
    @classmethod
    def nonblank_contact(cls, value: str | None) -> str | None:
        if value == "":
            raise ValueError("CONTACT_INVALID")
        return value


class CandidatePolicyPin(ClosedModel):
    id: UUID
    kind: Literal["source", "consent", "retention", "erasure", "resource"]
    version: str
    owner_user_id: UUID
    owner_role: str
    expires_at: datetime
    synthetic_only: bool


class CandidatePolicyChoice(CandidatePolicyPin):
    description: str
    source_kinds: list[SourceKind]
    data_classes: list[str]


class CandidateEligibility(ClosedModel):
    can_edit: bool
    can_archive: bool
    can_restore: bool
    can_withdraw: bool
    can_renew: bool = False
    can_request_erasure: bool
    actual_erasure: Literal["later_owner_required"]


class CandidateRecord(ClosedModel):
    id: UUID
    scope_id: UUID
    revision: int
    privacy_epoch: UUID
    display_name: str | None
    email: str | None
    phone: str | None
    source_kind: SourceKind | None
    source_description: str | None
    policy_pins: list[CandidatePolicyPin]
    consent_expires_at: datetime
    consent_status: Literal["active", "expired", "withdrawn"]
    archived_at: datetime | None
    consent_max_seconds: int | None = None
    eligibility: CandidateEligibility
    score: None


class CandidateConstraints(ClosedModel):
    version: str
    name_characters: int = Field(gt=0)
    email_characters: int = Field(gt=0)
    phone_characters: int = Field(gt=0)
    source_characters: int = Field(gt=0)
    reason_characters: int = Field(gt=0)
    page_size: int = Field(gt=0)
    max_page_size: int = Field(gt=0)
    search_characters: int = Field(gt=0)
    duplicate_limit: int = Field(gt=0)

    @model_validator(mode="after")
    def ordered(self) -> CandidateConstraints:
        if self.page_size > self.max_page_size or self.duplicate_limit > self.max_page_size:
            raise ValueError("CANDIDATE_LIMITS_INVALID")
        return self


def candidate_constraints(resources: Resources) -> CandidateConstraints:
    """One validated definition for the API and explicit operator installation."""
    return CandidateConstraints(
        version=resources.policy_version,
        name_characters=resources.candidate_name_characters,
        email_characters=resources.candidate_email_characters,
        phone_characters=resources.candidate_phone_characters,
        source_characters=resources.candidate_source_characters,
        reason_characters=resources.candidate_reason_characters,
        page_size=resources.candidate_page_size,
        max_page_size=resources.candidate_max_page_size,
        search_characters=resources.candidate_search_characters,
        duplicate_limit=resources.candidate_duplicate_limit,
    )


class CandidatePage(ClosedModel):
    items: list[CandidateRecord]
    next_after: UUID | None
    limit: int
    constraints: CandidateConstraints


class CandidateResult(ClosedModel):
    candidate: CandidateRecord
    replayed: bool


class CandidateRestoreResult(CandidateResult):
    restore: RestoreSummary


class CandidateChange(ClosedModel):
    revision: int
    scope_id: UUID
    privacy_epoch: UUID
    actor_id: UUID
    action: Literal["create", "edit", "archive", "restore", "withdraw", "renew"]
    reason: str
    observed_at: datetime
    assertion_status: Literal["staff_assertion"]
    record: CandidateRecord


class CandidateHistoryPage(ClosedModel):
    items: list[CandidateChange]
    next_after_revision: int | None
    limit: int


class CandidateDuplicate(ClosedModel):
    id: UUID
    display_name: str
    matched_fields: list[Literal["email", "phone"]]


class CandidateDuplicates(ClosedModel):
    items: list[CandidateDuplicate]
    limit: int
    automatic_merge: Literal[False]


class CandidateMetadata(ClosedModel):
    policies: list[CandidatePolicyChoice]
    next_after: UUID | None
    limit: int
    constraints: CandidateConstraints
    source_kinds: list[SourceKind]
    actual_erasure: Literal["later_owner_required"]


CandidateField = Literal[
    "display_name",
    "email",
    "phone",
    "contact",
    "source_kind",
    "source_description",
    "source_policy_id",
    "consent_policy_id",
    "retention_policy_id",
    "erasure_policy_id",
    "resource_policy_id",
    "consent_expires_at",
    "consent_confirmed",
    "synthetic",
    "expected_revision",
    "correction_reason",
    "reason",
    "after",
    "q",
    "limit",
    "include_archived",
    "after_revision",
    "candidate_id",
    "idempotency_key",
]


class CandidateFieldError(ClosedModel):
    field: CandidateField | None
    code: Literal[
        "FIELD_REQUIRED",
        "VALUE_INVALID",
        "TYPE_INVALID",
        "TIMESTAMP_INVALID",
        "EXTRA_INPUT_FORBIDDEN",
        "REQUEST_INVALID",
    ]
    message: str


class CandidateErrorRecord(ClosedModel):
    code: str
    message: str
    field: CandidateField | None = None
    action: Literal["reload_current_revision", "retry_same_command"] | None = None
    errors: list[CandidateFieldError] = Field(default_factory=list)
