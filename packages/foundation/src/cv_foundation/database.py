"""Restricted, bounded PostgreSQL connections and whole-command transactions."""

from __future__ import annotations

import os
import re
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from threading import Lock
from typing import Any, Literal
from weakref import WeakSet, finalize

import psycopg
from psycopg_pool import ConnectionPool, PoolTimeout
from pydantic import ValidationError

from cv_foundation.contracts import Capability, Readiness, unavailable_capabilities
from cv_foundation.settings import DatabaseConnectionSettings, Settings

SCHEMA_REVISION = "0067_consent_renewal"


SAFE_DETAIL = re.compile(r"[A-Z][A-Z0-9_]{2,63}")


class PersistenceError(RuntimeError):
    """Safe code only; database diagnostics must not cross the API boundary.

    ``detail`` carries the project-owned reason a guarded function raised (for
    example ``AUTH_REVOKED`` versus ``ACCESS_DENIED`` under the same SQLSTATE).
    It is set only when the server message is exactly such an uppercase code,
    so PostgreSQL's own diagnostic sentences never leave this module.
    """

    def __init__(self, code: str, detail: str | None = None) -> None:
        super().__init__(code)
        self.detail = detail


def _safe_error(error: psycopg.Error) -> PersistenceError:
    primary = error.diag.message_primary if error.diag is not None else None
    detail = primary if primary is not None and SAFE_DETAIL.fullmatch(primary) else None
    code = {
        "42501": "ACCESS_DENIED",
        "23503": "REFERENCE_INVALID",
        "23505": "CONFLICT",
        "23514": "CONSTRAINT_REJECTED",
        "40001": "REVISION_CONFLICT",
        "40P01": "RETRY_TRANSACTION",
        "57014": "DATABASE_TIMEOUT",
        "55P03": "DATABASE_BUSY",
        "P0701": "COMPANY_INPUT_INVALID",
        "P0702": "COMPANY_ACCESS_DENIED",
        "P0703": "COMPANY_REVISION_CONFLICT",
        "P0704": "COMPANY_OWNER_INVALID",
        "P0705": "COMPANY_IDEMPOTENCY_CONFLICT",
        "P0707": "COMPANY_CONFIGURATION_INVALID",
        "P0708": "COMPANY_NOT_FOUND",
        "P0709": "COMPANY_ARCHIVED",
        "P0710": "COMPANY_ACTIVE_POSITIONS",
        "P0711": "COMPANY_HAS_POSITIONS",
        "P0901": "POSITION_INPUT_INVALID",
        "P0903": "POSITION_REVISION_CONFLICT",
        "P0905": "POSITION_IDEMPOTENCY_CONFLICT",
        "P0907": "POSITION_CONFIGURATION_INVALID",
        "P0908": "POSITION_NOT_FOUND",
        "P0909": "POSITION_ARCHIVED",
        "P0910": "POSITION_PARENT_NOT_FOUND",
        "P0911": "POSITION_PARENT_ARCHIVED",
        "P0912": "JD_LINEAGE_CONFLICT",
        "P1001": "RUBRIC_INPUT_INVALID",
        "P1002": "RUBRIC_APPROVAL_INCOMPLETE",
        "P1003": "RUBRIC_LINEAGE_CONFLICT",
        "P1004": "RUBRIC_REFERENCE_INVALID",
        "P1005": "RUBRIC_IDEMPOTENCY_CONFLICT",
        "P1006": "RUBRIC_ENGINE_UNQUALIFIED",
        "P1101": "CANDIDATE_INPUT_INVALID",
        "P1102": "CANDIDATE_ACCESS_DENIED",
        "P1103": "CANDIDATE_REVISION_CONFLICT",
        "P1105": "CANDIDATE_IDEMPOTENCY_CONFLICT",
        "P1107": "CANDIDATE_CONFIGURATION_INVALID",
        "P1108": "CANDIDATE_NOT_FOUND",
        "P1109": "CANDIDATE_LIFECYCLE_CONFLICT",
        "P1110": "CANDIDATE_POLICY_INVALID",
        "P1111": "CANDIDATE_CONSENT_WITHDRAWN",
        "P1112": "CANDIDATE_RENEWAL_END_INVALID",
        "P1113": "CANDIDATE_RENEWAL_CONTACT_MISMATCH",
        "P1201": "APPLICATION_INPUT_INVALID",
        "P1202": "APPLICATION_ACCESS_DENIED",
        "P1203": "APPLICATION_REVISION_CONFLICT",
        "P1204": "APPLICATION_DUPLICATE",
        "P1205": "IDEMPOTENCY_CONFLICT",
        "P1206": "APPLICATION_BINDING_INVALID",
        "P1207": "STAGE_TRANSITION_DENIED",
        "P1208": "APPLICATION_NOT_FOUND",
        "P1209": "APPLICATION_LIFECYCLE_CONFLICT",
        "P1210": "STAGE_REASON_REQUIRED",
        "P1308": "STORAGE_NOT_FOUND",
        "P1309": "STORAGE_CONFLICT",
        "P1310": "STORAGE_UNAVAILABLE",
        "P1311": "STORAGE_ROOT_MISMATCH",
        "P1401": "PDF_DUPLICATE_REVIEW",
        "P1501": "ASSESSMENT_INPUT_INVALID",
        "P1502": "ASSESSMENT_RUBRIC_REQUIRED",
        "P1503": "ASSESSMENT_REVISION_CONFLICT",
        "P1504": "ASSESSMENT_TOTAL_MISMATCH",
        "P1505": "ASSESSMENT_REASON_REQUIRED",
        "P1506": "ASSESSMENT_EVIDENCE_REQUIRED",
        "P1507": "ASSESSMENT_EVIDENCE_INVALID",
        "P1508": "ASSESSMENT_OVERRIDE_REASON_REQUIRED",
        "P1509": "ASSESSMENT_PROPOSAL_INVALID",
        "P1601": "FACT_EXTRACTION_REQUIRED",
        "P1602": "FACT_INPUT_INVALID",
        "P1603": "FACT_NOT_FOUND",
        "P1604": "FACT_REVISION_CONFLICT",
        "P1605": "FACT_NOTE_REQUIRED",
        "P1701": "AI_BUSY",
        "P1702": "AI_JOB_CONFLICT",
        "P1703": "AI_JOB_NOT_FOUND",
        "P1704": "AI_PROPOSAL_INVALID",
        "P1705": "AI_INPUT_INVALID",
        "P1801": "REPORT_INPUT_INVALID",
        "P1802": "REPORT_FILTER_NOT_FOUND",
        "P1901": "SCREENING_INPUT_INVALID",
        "P1902": "SCREENING_NOT_FOUND",
        "P1903": "SCREENING_RUBRIC_REQUIRED",
        "P1904": "SCREENING_POSITION_MISMATCH",
        "P1905": "SCREENING_RUN_FULL",
        "P1906": "SCREENING_RUBRIC_UNCHANGED",
        "P1907": "SCREENING_ITEM_NOT_FOUND",
        "P1951": "FAIRNESS_INPUT_INVALID",
        "P1952": "FAIRNESS_SOURCE_CHANGED",
        "P1961": "ERASURE_INPUT_INVALID",
        "P1962": "ERASURE_POLICY_REQUIRED",
        "P1971": "SUPPORT_INPUT_INVALID",
        "P1972": "SUPPORT_THREAD_NOT_FOUND",
        "P1973": "SUPPORT_MESSAGE_NOT_FOUND",
        "P1974": "SUPPORT_REFERENCE_NOT_FOUND",
        "P1975": "ANNOUNCEMENT_INPUT_INVALID",
        "P1976": "ANNOUNCEMENT_NOT_FOUND",
        "P1981": "STAFF_INPUT_INVALID",
        "P1982": "STAFF_NOT_FOUND",
        "P1983": "STAFF_SELF_ACCESS_DENIED",
        "P1984": "PASSWORD_CHANGE_REQUIRED",
        "PR001": "ROLE_UPGRADE_AMBIGUOUS_CANDIDATE_CONTEXT",
        "PR002": "ROLE_UPGRADE_INVALID_LEGACY_PROFILE",
        "PR003": "ROLE_COMMAND_RECONCILIATION_REQUIRED",
    }.get(error.sqlstate or "", _unclassified(error.sqlstate))
    return PersistenceError(code, detail)


# SQLSTATE classes that mean the outcome is unknown or the server is unavailable:
# connection exception, insufficient resources, operator intervention, system error.
_UNAVAILABLE_CLASSES = frozenset({"08", "53", "57", "58"})


def _unclassified(sqlstate: str | None) -> str:
    """A failure with no SQLSTATE, or of an availability class, may be retried;
    anything else unclassified (syntax, ambiguous column, data error) is a defect."""
    if not sqlstate or sqlstate[:2] in _UNAVAILABLE_CLASSES:
        return "DATABASE_UNAVAILABLE"
    return "DATABASE_DEFECT"


class QueryResult:
    """Materialized rows, with no cursor or connection that could commit early."""

    __slots__ = ("_rows",)

    def __init__(self, rows: list[tuple[Any, ...]]) -> None:
        self._rows = iter(rows)

    def fetchone(self) -> tuple[Any, ...] | None:
        return next(self._rows, None)

    def fetchall(self) -> list[tuple[Any, ...]]:
        return list(self._rows)


class Transaction:
    """Trusted persistence API; results are provisional until context exit succeeds.

    SQL is application source, never request input. Only one prepared SELECT is
    accepted; mutations use the database's granted command functions. Python
    code deliberately accessing private attributes is outside this API boundary.
    """

    __slots__ = ("_active", "_connection")

    def __init__(self, connection: psycopg.Connection[Any]) -> None:
        self._connection = connection
        self._active = True

    def _require_active(self) -> None:
        if not self._active:
            raise PersistenceError("TRANSACTION_CLOSED")

    def execute(self, statement: str, parameters: Sequence[Any] | None = None) -> QueryResult:
        self._require_active()
        if not statement.strip() or statement.lstrip().split(maxsplit=1)[0].upper() != "SELECT":
            raise PersistenceError("TRANSACTION_STATEMENT_DENIED")
        try:
            # Extended protocol rejects multiple statements, including SELECT; COMMIT.
            with self._connection.execute(statement, parameters, prepare=True) as cursor:
                return QueryResult(cursor.fetchall())
        except psycopg.Error as error:
            raise _safe_error(error) from None

    def validate_constraints(self) -> None:
        """Optional early constraint check; never replaces final authorization."""
        self._require_active()
        try:
            self._connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
        except psycopg.Error as error:
            raise _safe_error(error) from None

    def _close(self) -> None:
        self._active = False


class Database:
    """Bounded connection pool for one least-privilege role.

    A pooled connection carries no request state between transactions: session
    binding (`cv.transaction_context`) and obligation tables are keyed by the
    transaction id or dropped on commit. Leaving the pool's context commits, or
    rolls back after an exception, before reuse; a broken connection is discarded.
    """

    def __init__(self, settings: DatabaseConnectionSettings) -> None:
        self.settings = settings
        self._pool: ConnectionPool[psycopg.Connection[Any]] | None = None
        self._pool_lock = Lock()
        self._verified: WeakSet[psycopg.Connection[Any]] = WeakSet()

    def _verify_role(self, connection: psycopg.Connection[Any]) -> None:
        # Once per physical connection, on its first use by a caller.
        if connection in self._verified:
            return
        properties = connection.execute(
            "SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,"
            "pg_has_role(current_user,'cv_guard','MEMBER'),"
            "pg_has_role(current_user,'cv_migrator','MEMBER') "
            "FROM pg_roles WHERE rolname=current_user"
        ).fetchone()
        if properties != (False, False, False, False, False, False):
            raise PersistenceError("DATABASE_ROLE_UNSAFE")
        self._verified.add(connection)

    def _opened_pool(self) -> ConnectionPool[psycopg.Connection[Any]]:
        with self._pool_lock:
            if self._pool is None:
                s = self.settings
                pool: ConnectionPool[psycopg.Connection[Any]] = ConnectionPool(
                    kwargs={
                        "host": s.host,
                        "port": s.port,
                        "dbname": s.database,
                        "user": s.user,
                        "password": s.password.get_secret_value(),
                        "sslmode": s.sslmode,
                        "sslrootcert": s.sslrootcert,
                        "connect_timeout": s.connect_timeout_seconds,
                        "options": f"-c statement_timeout={s.statement_timeout_ms} "
                        f"-c lock_timeout={s.lock_timeout_ms} -c timezone=UTC",
                    },
                    min_size=0,
                    max_size=s.connection_limit,
                    max_idle=s.pool_idle_seconds,
                    timeout=s.connect_timeout_seconds,
                    num_workers=1,
                    open=False,
                )
                pool.open()
                # Release server processes when this Database is garbage collected.
                finalize(self, pool.close)
                self._pool = pool
            return self._pool

    def close(self) -> None:
        with self._pool_lock:
            if self._pool is not None:
                self._pool.close()
                self._pool = None

    @contextmanager
    def _connection(self) -> Iterator[psycopg.Connection[Any]]:
        try:
            with self._opened_pool().connection() as connection:
                self._verify_role(connection)
                yield connection
        except PoolTimeout:
            raise PersistenceError("DATABASE_BUSY") from None
        except psycopg.Error as error:
            raise _safe_error(error) from None

    @contextmanager
    def staff_transaction(self, proof: str) -> Iterator[Transaction]:
        if self.settings.user != "cv_runtime" or not proof:
            raise PersistenceError("STAFF_SESSION_REQUIRED")
        with self._connection() as connection:
            connection.execute("SELECT cv.bind_session(%s)", (proof,))
            transaction = Transaction(connection)
            try:
                yield transaction
            finally:
                transaction._close()
            # Run deferred constraint work before the final fresh-clock check.
            connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
            connection.execute("SELECT cv.validate_transaction()")
            # No caller work follows validation. The connection context commits.

    @contextmanager
    def public_transaction(self) -> Iterator[Transaction]:
        if self.settings.user != "cv_public":
            raise PersistenceError("PUBLIC_ROLE_REQUIRED")
        with self._connection() as connection:
            transaction = Transaction(connection)
            try:
                yield transaction
            finally:
                transaction._close()
            connection.execute("SET CONSTRAINTS ALL IMMEDIATE")
            connection.execute("SELECT cv.validate_transaction()")

    def ready(self) -> bool:
        try:
            with self._connection() as connection:
                return connection.execute("SELECT cv.database_ready()").fetchone() == (
                    SCHEMA_REVISION,
                )
        except PersistenceError:
            return False


def configured_database(settings: Settings) -> Database | None:
    reference = settings.dependencies.database_secret_env
    if reference is None:
        return None
    value = os.environ.get(reference)
    if not value:
        raise PersistenceError("DATABASE_CONFIGURATION_REQUIRED")
    try:
        connection_settings = DatabaseConnectionSettings.model_validate_json(value)
    except ValidationError:
        raise PersistenceError("DATABASE_CONFIGURATION_INVALID") from None
    if settings.realm == "local" and connection_settings.host not in {"127.0.0.1", "::1"}:
        raise PersistenceError("LOCAL_DATABASE_REQUIRED")
    return Database(connection_settings)


def database_readiness(
    component: Literal["api", "worker"],
    database: Database | None,
    *,
    document_storage_configured: bool = False,
    local_ai: Capability | None = None,
) -> Readiness:
    available = database is not None and database.ready()
    # Local AI is reported, never part of the aggregate: manual scoring works without it.
    capabilities = unavailable_capabilities(local_ai)
    capabilities["database"] = Capability(
        state="ready" if available else "unavailable",
        required_dependencies=["database"],
        code="DATABASE_READY" if available else "DATABASE_UNAVAILABLE",
        owner_phase="03",
    )
    capabilities["company"] = Capability(
        # Anonymous readiness cannot establish current authenticated account-role authority.
        state="unavailable",
        required_dependencies=["database", "staff_authentication", "current_account_role"],
        code=(
            "COMPANY_API_REQUIRES_CURRENT_AUTHORITY"
            if available and component == "api"
            else "COMPANY_DATABASE_OR_API_REQUIRED"
        ),
        owner_phase="07",
    )
    if component == "api":
        auth_code = (
            "AUTH_REQUIRES_CURRENT_AUTHORITY"
            if available and database is not None and database.settings.user == "cv_runtime"
            else "AUTH_RUNTIME_DATABASE_REQUIRED"
        )
        if auth_code == "AUTH_RUNTIME_DATABASE_REQUIRED":
            document_code = "DOCUMENT_RUNTIME_DATABASE_REQUIRED"
        elif not document_storage_configured:
            document_code = "DOCUMENT_STORAGE_CONFIGURATION_REQUIRED"
        else:
            document_code = "DOCUMENT_REQUIRES_CURRENT_AUTHORITY"
        capabilities["authentication"] = capabilities["authentication"].model_copy(
            update={"code": auth_code}
        )
        capabilities["document"] = capabilities["document"].model_copy(
            update={"code": document_code}
        )
    # Aggregate readiness answers one operational question: can this process
    # serve its own requests now? For the API that needs the migrated database
    # under the least-privilege runtime role. Per-caller authority is never part
    # of it; consumers still check the individual capability they need.
    serving = (
        available
        and component == "api"
        and database is not None
        and database.settings.user == "cv_runtime"
    )
    return Readiness(
        component=component,
        ready=serving,
        implemented_dependencies=["database"],
        capabilities=capabilities,
    )
