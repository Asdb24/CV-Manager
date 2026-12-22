"""Current account-role permissions and non-secret staff UI constraints."""

from typing import Literal

from pydantic import Field, model_validator

from cv_foundation.auth_contracts import StaffIdentity, StaffRole
from cv_foundation.settings import ClosedModel

StaffPermission = Literal[
    "staff.manage",
    "company.read",
    "company.write",
    "position.read",
    "position.write",
    "candidate.read",
    "candidate.write",
    # 0061: the message box with the administrators and the centre's announcements.
    "support.read",
    "support.write",
    "announcement.read",
    "support.manage",
    "announcement.manage",
]


class StaffRoleChoice(ClosedModel):
    value: StaffRole
    label: str = Field(min_length=1)


class StaffAccessConstraints(ClosedModel):
    password_min_characters: int = Field(gt=0, strict=True)
    password_max_characters: int = Field(gt=0, strict=True)
    login_min_characters: int = Field(gt=0, strict=True)
    login_max_characters: int = Field(gt=0, strict=True)
    login_pattern: str = Field(min_length=1)
    page_size: int = Field(gt=0, strict=True)
    staff_limit: int = Field(gt=0, strict=True)

    @model_validator(mode="after")
    def ordered(self) -> "StaffAccessConstraints":
        if (
            self.password_min_characters > self.password_max_characters
            or self.login_min_characters > self.login_max_characters
        ):
            raise ValueError("STAFF_ACCESS_CONSTRAINTS_INVALID")
        return self


class StaffAccess(ClosedModel):
    identity: StaffIdentity
    permissions: list[StaffPermission]
    assignable_roles: list[StaffRoleChoice]
    constraints: StaffAccessConstraints

    @model_validator(mode="after")
    def coherent_permissions(self) -> "StaffAccess":
        roles = [choice.value for choice in self.assignable_roles]
        if len(set(self.permissions)) != len(self.permissions) or len(set(roles)) != len(roles):
            raise ValueError("STAFF_ACCESS_DUPLICATE_DEFINITION")
        if self.assignable_roles and "staff.manage" not in self.permissions:
            raise ValueError("STAFF_ASSIGNMENT_PERMISSION_REQUIRED")
        return self
