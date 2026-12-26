"""Trusted authentication service; no raw DB handle or credential crosses HTTP."""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from threading import BoundedSemaphore
from typing import Any
from uuid import UUID, uuid4

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError
from cv_foundation.auth_contracts import (
    AuthenticationPolicy,
    BootstrapCreate,
    InstanceStatus,
    ListedPolicy,
    LoginRequest,
    LoginResult,
    PasswordLimits,
    PolicyActivate,
    PolicyRecord,
    PolicyRevoke,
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
from cv_foundation.database import Database, PersistenceError, Transaction
from cv_foundation.settings import Settings
from cv_foundation.staff_access_contracts import StaffAccess
from psycopg.types.json import Jsonb

from cv_api import default_policies
from cv_api.default_policies import DefaultPolicies


class AuthenticationError(RuntimeError):
    """Only stable safe codes, never an underlying diagnostic."""


def token_digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def policy_command_payload(body: PolicyActivate | PolicyRevoke) -> dict[str, Any]:
    """Keep legacy command identity when a policy extension was not supplied."""
    payload = body.model_dump(mode="json")
    if isinstance(body, PolicyActivate):
        for name in type(body.definition).model_fields:
            if name.startswith("candidate_") and name not in body.definition.model_fields_set:
                payload["definition"].pop(name, None)
    return payload


def staff_session_summary(sessions: StaffSessionList) -> tuple[bool, datetime | None]:
    """Derive directory sign-in status from one account's 7-day session list."""
    signed_in = any(item.state == "active" for item in sessions.sessions)
    last_sign_in_at = max((item.created_at for item in sessions.sessions), default=None)
    return signed_in, last_sign_in_at


class Passwords:
    def __init__(self, policy: AuthenticationPolicy) -> None:
        self.policy = policy
        self.hasher = PasswordHasher(
            time_cost=policy.argon_time_cost,
            memory_cost=policy.argon_memory_kib,
            parallelism=policy.argon_parallelism,
            type=Type.ID,
        )
        self.slots = BoundedSemaphore(policy.hash_concurrency)
        # Random non-account hash supports the same expensive verification for absent users.
        self.dummy = self.hash(secrets.token_urlsafe(32))

    @contextmanager
    def admitted(self) -> Iterator[None]:
        if not self.slots.acquire(timeout=self.policy.hash_wait_seconds):
            raise AuthenticationError("AUTH_BUSY")
        try:
            yield
        finally:
            self.slots.release()

    def validate(self, value: str) -> None:
        self.validate_unicode(value)
        if (
            not self.policy.password_min_characters
            <= len(value)
            <= self.policy.password_max_characters
        ):
            raise AuthenticationError("PASSWORD_POLICY")
        if any(ord(character) < 32 or ord(character) == 127 for character in value):
            raise AuthenticationError("PASSWORD_POLICY")

    @staticmethod
    def validate_unicode(value: str) -> None:
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            raise AuthenticationError("PASSWORD_POLICY") from None

    def hash(self, value: str) -> str:
        self.validate_unicode(value)
        with self.admitted():
            return self.hasher.hash(value)

    def verify(self, encoded: str | None, value: str) -> bool:
        self.validate_unicode(value)
        with self.admitted():
            try:
                correct = self.hasher.verify(encoded or self.dummy, value)
            except (VerificationError, InvalidHashError):
                return False
        return correct and encoded is not None


class Authentication:
    def __init__(self, database: Database | None, settings: Settings) -> None:
        self.database = database
        self.settings = settings
        self.policy = AuthenticationPolicy.model_validate_json(
            Path(settings.dependencies.authentication_policy_file).read_text(encoding="utf-8")
        )
        expected_owner = "workspace-admin" if settings.realm == "local" else "server-operator"
        if self.policy.owner != expected_owner:
            raise AuthenticationError("AUTH_POLICY_OWNER_MISMATCH")
        self.passwords = Passwords(self.policy)
        # Procedures a later migration adds; remembered once present.
        self._procedures: set[str] = set()

    @contextmanager
    def transaction(self) -> Iterator[Transaction]:
        if self.database is None or self.database.settings.user != "cv_runtime":
            raise AuthenticationError("AUTH_UNAVAILABLE")
        # Service owns completion. Failed-password counters commit before HTTP denial.
        with self.database._connection() as connection:
            tx = Transaction(connection)
            try:
                yield tx
            finally:
                tx._close()

    def descriptor(self, tx: Transaction) -> InstanceStatus:
        row = tx.execute(
            "SELECT cv.auth_descriptor(%s,%s)", (self.settings.realm_key, self.settings.realm)
        ).fetchone()
        if row is None:
            raise AuthenticationError("AUTH_UNAVAILABLE")
        return InstanceStatus.model_validate(row[0])

    def configuration(self, tx: Transaction) -> bytes:
        row = tx.execute(
            "SELECT cv.auth_private_configuration(%s,%s)",
            (self.settings.realm_key, self.settings.realm),
        ).fetchone()
        if row is None or row[0]["policy"] != self.policy.model_dump(mode="json"):
            raise AuthenticationError("AUTH_POLICY_MISMATCH")
        secret = row[0]["command_secret"]
        if not isinstance(secret, str) or len(secret) < 43:
            raise AuthenticationError("AUTH_UNAVAILABLE")
        return secret.encode("utf-8")

    def status(self) -> InstanceStatus:
        with self.transaction() as tx:
            result = self.descriptor(tx)
        return result.model_copy(
            update={
                "password_limits": PasswordLimits(
                    password_min_characters=self.policy.password_min_characters,
                    password_max_characters=self.policy.password_max_characters,
                )
            }
        )

    def bootstrap(self, body: BootstrapCreate, proof: str) -> None:
        if self.settings.realm != "local":
            raise AuthenticationError("BOOTSTRAP_DENIED")
        with self.transaction() as tx:
            self.configuration(tx)
            if self.descriptor(tx).instance_id != body.instance_id:
                raise AuthenticationError("BOOTSTRAP_DENIED")
            try:
                tx.execute("SELECT cv.auth_bootstrap_admit(%s,%s)", (body.instance_id, proof))
                self.passwords.validate(body.password.get_secret_value())
                credential = self.passwords.hash(body.password.get_secret_value())
                tx.execute(
                    "SELECT cv.auth_bootstrap(%s,%s,%s,%s,%s)",
                    (body.instance_id, proof, body.agency_name, body.login_name, credential),
                )
            except PersistenceError as error:
                # A wrong, expired or used proof, or a workspace that already has its
                # administrator: say so, so the setup screen can ask for a fresh proof or
                # move on to sign-in, instead of a bare ACCESS_DENIED.
                if error.detail in {"BOOTSTRAP_DENIED", "BOOTSTRAP_CLOSED"}:
                    raise AuthenticationError("BOOTSTRAP_DENIED") from None
                raise

    def login(self, body: LoginRequest) -> LoginResult:
        result = None
        proof = secrets.token_urlsafe(32)
        # Transaction 1 admits the attempt and commits its counters. It holds the
        # installation lock only for these statements, not for the password hash.
        with self.transaction() as tx:
            self.configuration(tx)
            status = self.descriptor(tx)
            if status.instance_id != body.instance_id:
                raise AuthenticationError("AUTH_DENIED")
            row = tx.execute(
                "SELECT cv.auth_login_begin(%s,%s)", (body.instance_id, body.login_name)
            ).fetchone()
        reservation: dict[str, Any] | None = row[0] if row else None
        candidate = reservation.get("credential") if reservation else None
        valid = limited = False
        if reservation and reservation.get("admitted") is True:
            # Argon2 runs with no database lock held, so it cannot stall other staff.
            valid = self.passwords.verify(
                candidate["credential_hash"] if candidate else None,
                body.password.get_secret_value(),
            )
        if valid and candidate:
            # Transaction 2: auth_login_finish re-checks installation state, account,
            # membership and that the verified hash is still the current credential.
            with self.transaction() as tx:
                finish = (
                    body.instance_id,
                    UUID(candidate["user_id"]),
                    candidate["credential_hash"],
                    token_digest(proof),
                )
                if self._procedure_available(
                    tx, "cv.auth_login_finish_v2(uuid,uuid,text,cv.digest,boolean)"
                ):
                    row = tx.execute(
                        "SELECT cv.auth_login_finish_v2(%s,%s,%s,%s,%s)",
                        (*finish, body.replace_oldest_session),
                    ).fetchone()
                else:
                    row = tx.execute("SELECT cv.auth_login_finish(%s,%s,%s,%s)", finish).fetchone()
                # NULL arrives only after every account check passed: the session limit.
                limited = row is not None and row[0] is None
                if row and row[0]:
                    identity = StaffIdentity.model_validate(row[0])
                    result = LoginResult(
                        token=proof,
                        identity=identity,
                        password_change_required=identity.password_change_required,
                    )
                    self._bind_restricted(tx, body.instance_id, proof)
                    tx.validate_constraints()
                    tx.execute("SELECT cv.auth_validate_transaction()")
        if result is None:
            # Only a caller who proved the password learns about the limit.
            raise AuthenticationError("AUTH_SESSION_LIMIT" if limited else "AUTH_DENIED")
        return result

    def _procedure_available(self, tx: Transaction, signature: str) -> bool:
        """Older schemas lack procedures that later migrations add (0047, 0049)."""
        if signature in self._procedures:
            return True
        row = tx.execute("SELECT to_regprocedure(%s) IS NOT NULL", (signature,)).fetchone()
        # Remember only a positive answer, so a later upgrade is picked up.
        if row and row[0]:
            self._procedures.add(signature)
            return True
        return False

    def _bind_restricted(self, tx: Transaction, instance_id: UUID, proof: str) -> None:
        """Bind a session that may still owe a password change (0064); older schemas know none."""
        if self._procedure_available(tx, "cv.auth_bind_restricted_v1(uuid,text)"):
            tx.execute("SELECT cv.auth_bind_restricted_v1(%s,%s)", (instance_id, proof))
        else:
            tx.execute("SELECT cv.auth_bind(%s,%s)", (instance_id, proof))

    @contextmanager
    def staff(self, proof: str, *, administration: bool = False) -> Iterator[Transaction]:
        if self.database is None:
            raise AuthenticationError("AUTH_DENIED")
        try:
            with self.transaction() as tx:
                instance = self.descriptor(tx)
                self.configuration(tx)
                if administration and self._procedure_available(tx, "cv.auth_lock_installation()"):
                    # Take the write lock first; never upgrade auth_bind's shared lock.
                    tx.execute("SELECT cv.auth_lock_installation()")
                tx.execute("SELECT cv.auth_bind(%s,%s)", (instance.instance_id, proof))
                yield tx
                tx.validate_constraints()
                tx.execute("SELECT cv.auth_validate_transaction()")
        except PersistenceError as error:
            if str(error) == "PASSWORD_CHANGE_REQUIRED":
                raise AuthenticationError("PASSWORD_CHANGE_REQUIRED") from None
            raise

    @contextmanager
    def staff_restricted(
        self, proof: str, *, administration: bool = False
    ) -> Iterator[Transaction]:
        if self.database is None:
            raise AuthenticationError("AUTH_DENIED")
        with self.transaction() as tx:
            instance = self.descriptor(tx)
            self.configuration(tx)
            if administration and self._procedure_available(tx, "cv.auth_lock_installation()"):
                # Take the write lock first; never upgrade auth_bind's shared lock.
                tx.execute("SELECT cv.auth_lock_installation()")
            self._bind_restricted(tx, instance.instance_id, proof)
            yield tx
            tx.validate_constraints()
            tx.execute("SELECT cv.auth_validate_transaction()")

    def current(self, proof: str) -> StaffIdentity:
        with self.staff_restricted(proof) as tx:
            row = tx.execute("SELECT cv.auth_current()").fetchone()
            if row is None:
                raise AuthenticationError("AUTH_DENIED")
            result = StaffIdentity.model_validate(row[0])
        return result

    def access(self, proof: str) -> StaffAccess:
        """Read role permissions from the DB and limits from its verified policy."""
        with self.staff(proof) as tx:
            row = tx.execute("SELECT cv.staff_access()").fetchone()
            if row is None or not isinstance(row[0], dict):
                raise AuthenticationError("ACCESS_DENIED")
            login = StaffCreate.model_json_schema()["properties"]["login_name"]
            result = StaffAccess.model_validate(
                {
                    **row[0],
                    "constraints": {
                        "password_min_characters": self.policy.password_min_characters,
                        "password_max_characters": self.policy.password_max_characters,
                        "login_min_characters": login["minLength"],
                        "login_max_characters": login["maxLength"],
                        "login_pattern": login["pattern"],
                        "page_size": self.policy.page_size,
                        "staff_limit": self.policy.staff_limit,
                    },
                }
            )
        return result

    def logout(self, proof: str) -> None:
        with self.transaction() as tx:
            instance = self.descriptor(tx)
            self._bind_restricted(tx, instance.instance_id, proof)
            tx.validate_constraints()
            tx.execute("SELECT cv.auth_logout()")
            # No response/caller work after self-revocation and before commit.

    def change_password(self, proof: str, key: UUID, body: StaffPasswordChange) -> StaffIdentity:
        current_pw = body.current_password.get_secret_value()
        new_pw = body.new_password.get_secret_value()
        # Transaction 1: bind restricted session, validate new password, check idempotency,
        # and commit attempt counters before Argon2id runs outside any DB lock.
        with self.staff_restricted(proof, administration=True) as tx:
            self.passwords.validate(new_pw)
            if new_pw == current_pw:
                raise AuthenticationError("PASSWORD_UNCHANGED")
            fingerprint = self._fingerprint(
                tx, {"current_password": current_pw, "new_password": new_pw}
            )
            row = tx.execute(
                "SELECT cv.staff_password_change_begin_v1(%s,%s)", (key, fingerprint)
            ).fetchone()
            if row is None or not isinstance(row[0], dict):
                raise AuthenticationError("AUTH_DENIED")
            begin: dict[str, Any] = row[0]
        if begin.get("replayed") is True:
            return StaffIdentity.model_validate(begin["result"])
        if not begin.get("admitted"):
            raise AuthenticationError("PASSWORD_CHANGE_THROTTLED")
        candidate = begin.get("credential")
        observed_hash = candidate["credential_hash"] if isinstance(candidate, dict) else None
        # Argon2id runs with no database transaction or lock held.
        valid = self.passwords.verify(observed_hash, current_pw)
        if not valid:
            raise AuthenticationError("CURRENT_PASSWORD_INVALID")
        credential = self.passwords.hash(new_pw)
        # Transaction 2: persist new hash if observed_hash still matches, clear
        # password_change_required, and end other live sessions.
        with self.staff_restricted(proof, administration=True) as tx:
            row = tx.execute(
                "SELECT cv.staff_password_change_v1(%s,%s,%s,%s)",
                (key, fingerprint, observed_hash, credential),
            ).fetchone()
            if row is None:
                raise AuthenticationError("AUTH_DENIED")
            if row[0] is None:
                raise AuthenticationError("CURRENT_PASSWORD_INVALID")
            if not isinstance(row[0], dict):
                raise AuthenticationError("AUTH_DENIED")
            result = StaffIdentity.model_validate(row[0])
        return result

    def revoke(self, proof: str, session_id: UUID) -> None:
        with self.staff(proof) as tx:
            tx.execute("SELECT cv.auth_revoke(%s)", (session_id,))

    def list_staff(self, proof: str, after: UUID | None) -> list[StaffListed]:
        with self.staff(proof) as tx:
            # The SQL guard reports a non-admin as AUTH_REQUIRED, which is
            # indistinguishable from a dead session. Decide the permission here.
            current = tx.execute("SELECT cv.auth_current()").fetchone()
            if current is None or current[0]["role"] != "admin":
                raise AuthenticationError("ACCESS_DENIED")
            row = tx.execute("SELECT cv.auth_staff_list(%s)", (after,)).fetchone()
            if row is None:
                raise AuthenticationError("AUTH_DENIED")
            result: list[StaffListed] = []
            for value in row[0]:
                record = StaffRecord.model_validate(value)
                signed_in, last_sign_in_at = staff_session_summary(
                    self._read_sessions(tx, record.user_id)
                )
                result.append(
                    StaffListed(
                        **record.model_dump(),
                        signed_in=signed_in,
                        last_sign_in_at=last_sign_in_at,
                    )
                )
        return result

    def write_staff(
        self, proof: str, key: UUID, body: StaffCreate | StaffUpdate, user_id: UUID | None = None
    ) -> StaffRecord:
        created: tuple[str, str] | None = None
        if isinstance(body, StaffCreate):
            # Check administrator authority with a shared lock only so a refused caller
            # cannot spend Argon2id slots, then release the transaction before hashing.
            with self.staff(proof) as tx:
                row = tx.execute("SELECT cv.auth_current()").fetchone()
                if row is None or row[0]["role"] != "admin":
                    raise AuthenticationError("ACCESS_DENIED")
            password = body.password.get_secret_value()
            self.passwords.validate(password)
            # Hashed with no transaction open, so the installation write lock is not held
            # during Argon2 or semaphore waits.
            created = (password, self.passwords.hash(password))
        with self.staff(proof, administration=True) as tx:
            row = tx.execute("SELECT cv.auth_current()").fetchone()
            if row is None or row[0]["role"] != "admin":
                raise AuthenticationError("ACCESS_DENIED")
            payload = body.model_dump(mode="json")
            # A request without a display name keeps the command identity it had before 0062,
            # and an update without one keeps the stored name.
            if "display_name" not in body.model_fields_set:
                payload.pop("display_name")
            if created is not None:
                payload["password"] = created[0]
                operation = "staff-create"
            else:
                payload["user_id"] = str(user_id)
                operation = "staff-update"
            fingerprint = self._fingerprint(tx, payload)
            if created is not None:
                payload.pop("password")
                payload["credential_hash"] = created[1]
            row = tx.execute(
                "SELECT cv.auth_staff_write(%s,%s,%s,%s)",
                (operation, key, fingerprint, Jsonb(payload)),
            ).fetchone()
            if row is None:
                raise PersistenceError("DATABASE_UNAVAILABLE")
            result = StaffRecord.model_validate(row[0])
        return result

    def _fingerprint(self, tx: Transaction, payload: dict[str, Any]) -> str:
        """Keyed digest of a command payload: a payload holding a password is not a
        dictionary oracle for whoever reads the receipt."""
        return hmac.new(
            self.configuration(tx),
            json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

    def _read_sessions(self, tx: Transaction, user_id: UUID) -> StaffSessionList:
        row = tx.execute("SELECT cv.staff_sessions_v1(%s)", (user_id,)).fetchone()
        if row is None or not isinstance(row[0], dict):
            raise AuthenticationError("ACCESS_DENIED")
        return StaffSessionList.model_validate(row[0])

    def list_sessions(self, proof: str, user_id: UUID) -> StaffSessionList:
        with self.staff(proof) as tx:
            result = self._read_sessions(tx, user_id)
        return result

    def revoke_sessions(self, proof: str, key: UUID, user_id: UUID) -> StaffSessionsRevoked:
        with self.staff(proof, administration=True) as tx:
            fingerprint = self._fingerprint(tx, {"user_id": str(user_id)})
            row = tx.execute(
                "SELECT cv.staff_sessions_revoke_v1(%s,%s,%s)", (user_id, key, fingerprint)
            ).fetchone()
            if row is None or not isinstance(row[0], dict):
                raise AuthenticationError("ACCESS_DENIED")
            result = StaffSessionsRevoked.model_validate(row[0])
        return result

    def reset_password(
        self, proof: str, key: UUID, user_id: UUID, body: StaffPasswordReset
    ) -> StaffRecord:
        # The database decides again; this only spares a refused caller the Argon2 cost.
        access = self.access(proof)
        if "staff.manage" not in access.permissions:
            raise AuthenticationError("ACCESS_DENIED")
        if access.identity.user_id == user_id:
            raise AuthenticationError("STAFF_SELF_ACCESS_DENIED")
        value = body.password.get_secret_value()
        self.passwords.validate(value)
        # Hashed with no transaction open, so the installation write lock is not held
        # during Argon2; the hash is made exactly as account creation makes it.
        credential = self.passwords.hash(value)
        with self.staff(proof, administration=True) as tx:
            fingerprint = self._fingerprint(
                tx,
                {
                    "user_id": str(user_id),
                    "expected_revision": body.expected_revision,
                    "password": value,
                },
            )
            row = tx.execute(
                "SELECT cv.staff_password_reset_v1(%s,%s,%s,%s,%s)",
                (user_id, key, fingerprint, body.expected_revision, credential),
            ).fetchone()
            if row is None or not isinstance(row[0], dict):
                raise AuthenticationError("ACCESS_DENIED")
            result = StaffRecord.model_validate(row[0])
        return result

    def list_policies(self, proof: str, after: UUID | None) -> list[ListedPolicy]:
        with self.staff(proof) as tx:
            row = tx.execute("SELECT cv.auth_policy_list_v2(%s)", (after,)).fetchone()
            if row is None:
                raise AuthenticationError("ACCESS_DENIED")
            result = [ListedPolicy.model_validate(value) for value in row[0]]
        return result

    def all_policies(self, proof: str) -> list[ListedPolicy]:
        records: list[ListedPolicy] = []
        after: UUID | None = None
        while True:
            page = self.list_policies(proof, after)
            records += page
            if not page or page[-1].policy_id == after:
                return records
            after = page[-1].policy_id

    def ensure_default_policies(self, proof: str) -> DefaultPolicies:
        """Reuse a live policy of each kind; activate the missing ones (admins only)."""
        now = default_policies.now_utc()
        chosen = default_policies.choose(self.all_policies(proof), now)
        created: list[default_policies.Kind] = []
        for kind, extra in default_policies.definitions(self.settings.resources).items():
            if kind in chosen:
                continue
            result = self.policy_command(
                proof, uuid4(), default_policies.activation(kind, extra, now)
            )
            chosen[kind] = PolicyRecord.model_validate(result).policy_id
            created.append(kind)
        return DefaultPolicies.model_validate({**chosen, "created": created})

    def policy_command(
        self,
        proof: str,
        key: UUID,
        body: PolicyActivate | PolicyRevoke,
        policy_id: UUID | None = None,
    ) -> dict[str, Any]:
        with self.staff(proof, administration=True) as tx:
            payload = policy_command_payload(body)
            if isinstance(body, PolicyActivate):
                operation = "policy-activate"
            elif isinstance(body, PolicyRevoke):
                operation = "policy-revoke"
                payload["policy_id"] = str(policy_id)
            else:
                raise AuthenticationError("INPUT_INVALID")
            row = tx.execute(
                "SELECT cv.auth_policy_write_v2(%s,%s,%s,%s)",
                (operation, key, self._fingerprint(tx, payload), Jsonb(payload)),
            ).fetchone()
            if row is None or not isinstance(row[0], dict):
                raise AuthenticationError("ACCESS_DENIED")
            result: dict[str, Any] = row[0]
        return result
