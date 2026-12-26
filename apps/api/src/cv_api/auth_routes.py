"""Staff-only versioned routes and restricted local bootstrap interface."""

from typing import Annotated
from uuid import UUID

from cv_foundation.auth_contracts import (
    BootstrapCreate,
    Confirmed,
    InstanceStatus,
    ListedPolicy,
    LoginRequest,
    LoginResult,
    PolicyActivate,
    PolicyRecord,
    PolicyRevoke,
    SessionRevoke,
    StaffCreate,
    StaffIdentity,
    StaffListed,
    StaffPasswordChange,
    StaffPasswordReset,
    StaffRecord,
    StaffSessionList,
    StaffSessionsRevoked,
    StaffUpdate,
)
from cv_foundation.contracts import SafeError
from cv_foundation.staff_access_contracts import StaffAccess
from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from cv_api.authentication import Authentication
from cv_api.default_policies import DefaultPolicies

bearer = HTTPBearer(auto_error=False)


def proof(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> str:
    if credentials is None or not 1 <= len(credentials.credentials) <= 256:
        raise HTTPException(status_code=401, detail="AUTH_DENIED")
    return credentials.credentials


StaffProof = Annotated[str, Depends(proof)]
OperationKey = Annotated[UUID, Header(alias="Idempotency-Key")]


def router(authentication: Authentication) -> APIRouter:
    routes = APIRouter(
        tags=["staff"],
        responses={401: {"model": SafeError}, 403: {"model": SafeError}, 409: {"model": SafeError}},
    )

    @routes.get("/auth/v1/instance", operation_id="authInstance", response_model=InstanceStatus)
    def instance() -> InstanceStatus:
        return authentication.status()

    @routes.post("/auth/v1/bootstrap", operation_id="localBootstrap", response_model=Confirmed)
    def bootstrap(
        body: BootstrapCreate,
        startup: Annotated[
            str, Header(alias="X-Bootstrap-Authority", min_length=1, max_length=256)
        ],
    ) -> Confirmed:
        authentication.bootstrap(body, startup)
        return Confirmed()

    @routes.post("/auth/v1/login", operation_id="staffLogin", response_model=LoginResult)
    def login(body: LoginRequest) -> LoginResult:
        return authentication.login(body)

    @routes.get("/auth/v1/session", operation_id="currentSession", response_model=StaffIdentity)
    def current(token: StaffProof) -> StaffIdentity:
        return authentication.current(token)

    @routes.get("/staff/v1/access", operation_id="staffAccess", response_model=StaffAccess)
    def access(token: StaffProof) -> StaffAccess:
        return authentication.access(token)

    @routes.post("/auth/v1/logout", operation_id="staffLogout", response_model=Confirmed)
    def logout(token: StaffProof) -> Confirmed:
        authentication.logout(token)
        return Confirmed()

    @routes.post(
        "/auth/v1/password",
        operation_id="changeOwnPassword",
        response_model=StaffIdentity,
    )
    def change_password(
        body: StaffPasswordChange, token: StaffProof, key: OperationKey
    ) -> StaffIdentity:
        return authentication.change_password(token, key, body)

    @routes.post("/auth/v1/revoke", operation_id="revokeSession", response_model=Confirmed)
    def revoke(body: SessionRevoke, token: StaffProof) -> Confirmed:
        authentication.revoke(token, body.session_id)
        return Confirmed()

    @routes.get("/staff/v1/users", operation_id="listStaff", response_model=list[StaffListed])
    def users(token: StaffProof, after: UUID | None = None) -> list[StaffListed]:
        return authentication.list_staff(token, after)

    @routes.post("/staff/v1/users", operation_id="createStaff", response_model=StaffRecord)
    def create_user(body: StaffCreate, token: StaffProof, key: OperationKey) -> StaffRecord:
        return authentication.write_staff(token, key, body)

    @routes.post(
        "/staff/v1/users/{user_id}", operation_id="updateStaff", response_model=StaffRecord
    )
    def update_user(
        user_id: UUID, body: StaffUpdate, token: StaffProof, key: OperationKey
    ) -> StaffRecord:
        return authentication.write_staff(token, key, body, user_id)

    @routes.get(
        "/staff/v1/users/{user_id}/sessions",
        operation_id="listStaffSessions",
        response_model=StaffSessionList,
        responses={404: {"model": SafeError}},
    )
    def user_sessions(user_id: UUID, token: StaffProof) -> StaffSessionList:
        return authentication.list_sessions(token, user_id)

    @routes.post(
        "/staff/v1/users/{user_id}/sessions/revoke",
        operation_id="revokeStaffSessions",
        response_model=StaffSessionsRevoked,
        responses={404: {"model": SafeError}},
    )
    def revoke_user_sessions(
        user_id: UUID, token: StaffProof, key: OperationKey
    ) -> StaffSessionsRevoked:
        return authentication.revoke_sessions(token, key, user_id)

    @routes.post(
        "/staff/v1/users/{user_id}/password",
        operation_id="resetStaffPassword",
        response_model=StaffRecord,
        responses={404: {"model": SafeError}},
    )
    def reset_password(
        user_id: UUID, body: StaffPasswordReset, token: StaffProof, key: OperationKey
    ) -> StaffRecord:
        return authentication.reset_password(token, key, user_id, body)

    @routes.get(
        "/staff/v1/policies", operation_id="listPolicies", response_model=list[ListedPolicy]
    )
    def policies(token: StaffProof, after: UUID | None = None) -> list[ListedPolicy]:
        return authentication.list_policies(token, after)

    @routes.post("/staff/v1/policies", operation_id="activatePolicy", response_model=PolicyRecord)
    def activate(body: PolicyActivate, token: StaffProof, key: OperationKey) -> PolicyRecord:
        return PolicyRecord.model_validate(authentication.policy_command(token, key, body))

    @routes.post(
        "/staff/v1/policies/defaults",
        operation_id="ensureDefaultPolicies",
        response_model=DefaultPolicies,
    )
    def default_policies(token: StaffProof) -> DefaultPolicies:
        return authentication.ensure_default_policies(token)

    @routes.post(
        "/staff/v1/policies/{policy_id}/revoke",
        operation_id="revokePolicy",
        response_model=Confirmed,
    )
    def revoke_policy(
        policy_id: UUID, body: PolicyRevoke, token: StaffProof, key: OperationKey
    ) -> Confirmed:
        return Confirmed.model_validate(authentication.policy_command(token, key, body, policy_id))

    return routes
