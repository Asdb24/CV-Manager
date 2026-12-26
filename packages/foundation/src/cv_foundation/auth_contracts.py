"""Versioned staff identity contracts. Public client never imports this graph."""

import unicodedata
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    BeforeValidator,
    Field,
    SecretStr,
    StrictBool,
    StrictStr,
    field_validator,
    model_validator,
)

from cv_foundation.application_contracts import Revision
from cv_foundation.instants import utc_instant
from cv_foundation.settings import ClosedModel


def valid_unicode(value: str) -> str:
    # PostgreSQL text cannot hold a NUL character.
    if "\x00" in value:
        raise ValueError("TEXT_INVALID")
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError("TEXT_INVALID") from None
    return value


UTF8Text = Annotated[str, AfterValidator(valid_unicode)]
# The account form hands this pattern to the browser, which reads it in the regular expression
# "v" mode: a hyphen inside a class must be escaped there, or the whole rule is ignored.
LoginName = Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[a-z0-9][a-z0-9._\-]*$")]
StaffRole = Literal["admin", "recruiter"]

# Absolute parser ceiling; the active policy applies the narrower password range.
PASSWORD_PARSER_CHARACTERS = 1024


def bounded_secret(value: SecretStr) -> SecretStr:
    secret = value.get_secret_value()
    if not 1 <= len(secret) <= PASSWORD_PARSER_CHARACTERS:
        raise ValueError("PASSWORD_INVALID")
    try:
        secret.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError("PASSWORD_INVALID") from None
    return value


BoundedSecret = Annotated[SecretStr, AfterValidator(bounded_secret)]

DISPLAY_NAME_MAX = 80
# Control, format, surrogate, private-use, unassigned, line and paragraph separator
# characters: none belongs in a name shown on one line. A format character can reorder what is
# displayed around it; a private-use or unassigned one shows as nothing or as a box.
_REFUSED_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"})
# Nonspacing and enclosing marks in a row: more than this stacks marks over the line above and
# below. After NFC a Vietnamese name has none.
_MARK_CATEGORIES = frozenset({"Mn", "Me"})
DISPLAY_NAME_MARK_RUN = 4


def valid_display_name(value: str) -> str:
    """NFC, trimmed, one line of 1 to 80 characters, no control, format, private-use or
    unassigned character, at most 4 combining marks in a row."""
    text = unicodedata.normalize("NFC", value).strip()
    if not 1 <= len(text) <= DISPLAY_NAME_MAX:
        raise ValueError("DISPLAY_NAME_INVALID")
    run = 0
    for character in text:
        category = unicodedata.category(character)
        if category in _REFUSED_CATEGORIES:
            raise ValueError("DISPLAY_NAME_INVALID")
        run = run + 1 if category in _MARK_CATEGORIES else 0
        if run > DISPLAY_NAME_MARK_RUN:
            raise ValueError("DISPLAY_NAME_INVALID")
    return text


def _blank_to_none(value: object) -> object:
    return None if isinstance(value, str) and not value.strip() else value


DisplayName = Annotated[StrictStr, AfterValidator(valid_display_name)]
# An empty or blank name means "no display name": the login name is shown.
OptionalDisplayName = Annotated[DisplayName | None, BeforeValidator(_blank_to_none)]
SessionEndReason = Literal[
    "logout",
    "revoked",
    "password_reset",
    "password_change",
    "account_changed",
    "replaced",
    "restore",
]


class AuthenticationPolicy(ClosedModel):
    version: str = Field(min_length=1, max_length=100)
    owner: Literal["workspace-admin", "server-operator"]
    startup_ttl_seconds: int = Field(gt=0, le=900, strict=True)
    session_ttl_seconds: int = Field(gt=0, le=86400, strict=True)
    attempt_window_seconds: int = Field(gt=0, le=3600, strict=True)
    account_attempt_limit: int = Field(gt=0, le=100, strict=True)
    global_attempt_limit: int = Field(gt=0, le=10000, strict=True)
    session_limit: int = Field(gt=0, le=20, strict=True)
    staff_limit: int = Field(gt=0, le=1000, strict=True)
    page_size: int = Field(gt=0, le=100, strict=True)
    password_min_characters: int = Field(ge=15, le=64, strict=True)
    password_max_characters: int = Field(ge=64, le=PASSWORD_PARSER_CHARACTERS, strict=True)
    argon_memory_kib: int = Field(ge=19456, le=262144, strict=True)
    argon_time_cost: int = Field(ge=2, le=10, strict=True)
    argon_parallelism: int = Field(ge=1, le=8, strict=True)
    hash_concurrency: int = Field(ge=1, le=8, strict=True)
    hash_wait_seconds: int = Field(gt=0, le=30, strict=True)
    request_max_bytes: int = Field(ge=4096, le=1048576, strict=True)

    @model_validator(mode="after")
    def coherent(self) -> "AuthenticationPolicy":
        if self.account_attempt_limit > self.global_attempt_limit:
            raise ValueError("AUTH_LIMIT_INVALID")
        if self.password_min_characters > self.password_max_characters:
            raise ValueError("PASSWORD_LIMIT_INVALID")
        return self


class PasswordInput(ClosedModel):
    password: BoundedSecret


class Credentials(PasswordInput):
    instance_id: UUID
    login_name: LoginName


class LoginRequest(Credentials):
    # At the session limit, close the account's oldest live session instead of refusing.
    # Honoured only after the password is proven; the replacement is audited.
    replace_oldest_session: StrictBool = False


class BootstrapCreate(Credentials):
    agency_name: UTF8Text = Field(min_length=1, max_length=200)


class PasswordLimits(ClosedModel):
    password_min_characters: int = Field(gt=0, strict=True)
    password_max_characters: int = Field(gt=0, strict=True)


class InstanceStatus(ClosedModel):
    version: Literal["auth-v1"] = "auth-v1"
    instance_id: UUID
    realm: Literal["local", "server"]
    realm_key: str
    state: Literal["new", "initialized", "closed"]
    # From the installed policy. A forced password change reads them here, because
    # /staff/v1/access is refused until the password is changed.
    password_limits: PasswordLimits | None = None


class StaffIdentity(ClosedModel):
    instance_id: UUID
    tenant_id: UUID
    user_id: UUID
    session_id: UUID
    login_name: str
    role: StaffRole
    expires_at: datetime
    # Absent from identities issued before 0062; None shows the login name.
    display_name: str | None = None
    # Absent from identities issued before 0064.
    password_change_required: bool = False


class LoginResult(ClosedModel):
    # The wire response necessarily carries a token; never log this model.
    token: str = Field(repr=False)
    identity: StaffIdentity
    password_change_required: bool = False


class StaffRecord(ClosedModel):
    user_id: UUID
    login_name: str
    role: StaffRole
    active: bool
    revision: int
    # Absent from receipts made before 0062; None shows the login name.
    display_name: str | None = None


class StaffListed(StaffRecord):
    """A staff account in the directory with its session summary.

    Derived from cv.staff_sessions_v1, which returns only live sessions and sessions that ended
    or expired within the last 7 days; last_sign_in_at is None when there is none in that window.
    """

    signed_in: bool
    last_sign_in_at: datetime | None


class StaffCreate(PasswordInput):
    login_name: LoginName
    role: StaffRole
    display_name: OptionalDisplayName = None


class StaffUpdate(ClosedModel):
    expected_revision: Revision
    role: StaffRole
    active: bool = Field(strict=True)
    # Three states: absent keeps the stored name, null clears it, a value sets it.
    display_name: OptionalDisplayName = None


class StaffPasswordReset(PasswordInput):
    """An administrator's new password for another account; never logged or shown back."""

    expected_revision: Revision


class StaffPasswordChange(ClosedModel):
    """A staff member's current and replacement passwords; never logged or shown back."""

    current_password: BoundedSecret
    new_password: BoundedSecret


class StaffSessionRecord(ClosedModel):
    """One session as an administrator sees it: no address, machine or device."""

    session_id: UUID
    created_at: datetime
    expires_at: datetime
    state: Literal["active", "expired", "ended"]
    ended_at: datetime | None
    end_reason: SessionEndReason | None
    current: bool


class StaffSessionList(ClosedModel):
    user_id: UUID
    sessions: list[StaffSessionRecord] = Field(max_length=100)
    as_of: datetime


class StaffSessionsRevoked(ClosedModel):
    user_id: UUID
    revoked: int = Field(ge=0)


class SessionRevoke(ClosedModel):
    session_id: UUID


class Confirmed(ClosedModel):
    committed: Literal[True] = True


class PrivacyPolicyDefinition(ClosedModel):
    synthetic_only: Literal[True]
    production_approval: Literal[False]
    clock: Literal["database-utc"]
    description: UTF8Text = Field(min_length=1, max_length=2000)
    retention_seconds: int | None = Field(default=None, gt=0, le=604800, strict=True)
    public_submission_quota: int | None = Field(default=None, gt=0, le=10000, strict=True)
    max_pdf_bytes: int | None = Field(default=None, gt=0, le=1073741824, strict=True)
    contact_max_characters: int | None = Field(default=None, gt=0, le=2000, strict=True)
    candidate_source_kinds: (
        list[Literal["staff_entry", "candidate_provided", "referral"]] | None
    ) = Field(default=None, min_length=1, max_length=3)
    candidate_consent_required: Literal[True] | None = None
    candidate_restore_allowed: bool | None = Field(default=None, strict=True)
    candidate_data_classes: (
        list[Literal["contact", "source_assertion", "consent", "history"]] | None
    ) = Field(default=None, min_length=4, max_length=4)
    candidate_erasure_allowed: bool | None = Field(default=None, strict=True)
    candidate_max_page_size: int | None = Field(default=None, gt=0, le=1000, strict=True)
    candidate_duplicate_limit: int | None = Field(default=None, gt=0, le=100, strict=True)
    candidate_search_characters: int | None = Field(default=None, gt=0, le=1000, strict=True)

    @field_validator("candidate_consent_required", mode="before")
    @classmethod
    def explicit_candidate_consent(cls, value: object) -> object:
        if value is not None and value is not True:
            raise ValueError("CANDIDATE_POLICY_EXPLICIT_CONSENT_REQUIRED")
        return value


class LegacyPolicyDefinition(PrivacyPolicyDefinition):
    """Read-only historical definition; these fields confer no current authority."""

    candidate_enabled: bool | None = Field(default=None, strict=True)
    candidate_purpose_ids: list[UUID] | None = Field(default=None, min_length=1)


class PolicyDefinition(PrivacyPolicyDefinition):
    candidate_policy_format: Literal["candidate-role-v2"]


class PolicyActivate(ClosedModel):
    kind: Literal["source", "consent", "retention", "erasure", "resource"]
    version: UTF8Text = Field(min_length=1, max_length=100)
    expires_at: Annotated[datetime, AfterValidator(utc_instant)]
    definition: PolicyDefinition

    @model_validator(mode="after")
    def complete_definition(self) -> "PolicyActivate":
        if self.kind == "retention" and self.definition.retention_seconds is None:
            raise ValueError("RETENTION_REQUIRED")
        if self.kind == "resource" and any(
            value is None
            for value in (
                self.definition.public_submission_quota,
                self.definition.max_pdf_bytes,
                self.definition.contact_max_characters,
            )
        ):
            raise ValueError("RESOURCE_LIMITS_REQUIRED")
        candidate_fields = {
            "source": {"candidate_source_kinds"},
            "consent": {"candidate_consent_required"},
            "retention": {
                "candidate_restore_allowed",
                "candidate_data_classes",
            },
            "erasure": {"candidate_erasure_allowed"},
            "resource": {
                "candidate_max_page_size",
                "candidate_duplicate_limit",
                "candidate_search_characters",
            },
        }
        fields = self.definition.model_fields_set & (
            set().union(*candidate_fields.values()) | {"candidate_policy_format"}
        )
        if fields:
            required = candidate_fields[self.kind] | {"candidate_policy_format"}
            if fields != required or any(getattr(self.definition, name) is None for name in fields):
                raise ValueError("CANDIDATE_POLICY_DEFINITION_INCOMPLETE")
            sources = self.definition.candidate_source_kinds
            classes = self.definition.candidate_data_classes
            if any(
                value is not None and len(set(value)) != len(value) for value in (sources, classes)
            ):
                raise ValueError("CANDIDATE_POLICY_DUPLICATE_VALUE")
            if self.kind == "consent" and self.definition.candidate_consent_required is not True:
                raise ValueError("CANDIDATE_POLICY_CONSENT_REQUIRED")
            if (
                self.kind == "resource"
                and self.definition.candidate_duplicate_limit is not None
                and self.definition.candidate_max_page_size is not None
                and self.definition.candidate_duplicate_limit
                > self.definition.candidate_max_page_size
            ):
                raise ValueError("CANDIDATE_POLICY_LIMITS_INCOMPATIBLE")
        return self


class PolicyRevoke(ClosedModel):
    reason: UTF8Text = Field(min_length=1, max_length=1000)


class PurposeGrant(ClosedModel):
    user_id: UUID
    purpose_id: UUID
    active: bool = Field(strict=True)
    expected_revision: int = Field(ge=0, strict=True)


class PolicyRecord(ClosedModel):
    policy_id: UUID
    kind: str
    version: str
    owner_user_id: UUID
    owner_role: str
    expires_at: datetime
    revoked: bool
    definition: PolicyDefinition | LegacyPolicyDefinition


class ListedPolicy(PolicyRecord):
    """A stored policy; it confers nothing before activated_at (the PC clock may be set back)."""

    activated_at: datetime
