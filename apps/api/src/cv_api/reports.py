"""Staff reports: counts and confirmed-score rows read under current authority."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.report_contracts import (
    ReportConstraints,
    ReportCsvQuery,
    ReportErrorRecord,
    ReportFilter,
    ReportPage,
    ReportRow,
    ReportRowsQuery,
    ReportSummary,
    RubricHealthAggregate,
    RubricHealthQuery,
    RubricHealthReport,
    render_csv,
)
from cv_foundation.rubric_health import analyze_rubric_health
from cv_foundation.settings import Resources

from cv_api.authentication import Authentication
from cv_api.errors import (
    APPLICATION_ACCESS_DENIED,
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    STATUS_MESSAGES,
    classify,
    refusal_code,
    session_lost,
)
from cv_api.time_limits import allow_large_operation

# One CSV holds at most this many rows; a larger selection must be narrowed by filter.
EXPORT_MAX_ROWS = 5000


class ReportError(RuntimeError):
    def __init__(self, code: str, status: int, message: str, field: str | None = None) -> None:
        super().__init__(code)
        self.status = status
        self.record = ReportErrorRecord(code=code, message=message, field=field)


REPORT_ERRORS: dict[str, tuple[int, str, str | None]] = {
    "REPORT_INPUT_INVALID": (422, "Kiểm tra bộ lọc, thứ tự và giới hạn trang.", None),
    "REPORT_FILTER_NOT_FOUND": (
        404,
        "Không tìm thấy công ty hoặc vị trí trong phạm vi được phép.",
        None,
    ),
    "REPORT_EXPORT_TOO_LARGE": (
        409,
        f"Báo cáo vượt {EXPORT_MAX_ROWS} hồ sơ. Chọn công ty hoặc vị trí để thu hẹp.",
        None,
    ),
    "APPLICATION_ACCESS_DENIED": (*APPLICATION_ACCESS_DENIED, None),
}


def fail(code: str, field: str | None = None) -> ReportError:
    status, message, default = REPORT_ERRORS[code]
    return ReportError(code, status, message, field or default)


class Reports:
    def __init__(self, authentication: Authentication, resources: Resources) -> None:
        self.authentication = authentication
        self.constraints = ReportConstraints(
            page_size=resources.application_page_size,
            max_page_size=resources.application_max_page_size,
        )

    @contextmanager
    def transaction(self, proof: str) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise ReportError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
                    )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise ReportError("AUTH_DENIED", 401, STATUS_MESSAGES[401]) from None
            code = refusal_code(error)
            if code == "CANDIDATE_ACCESS_DENIED":
                code = "APPLICATION_ACCESS_DENIED"
            if code in REPORT_ERRORS:
                raise fail(code) from None
            status, public = classify(error)
            raise ReportError(public, status, STATUS_MESSAGES[status]) from None

    @staticmethod
    def value(tx: Transaction, statement: str, parameters: tuple[Any, ...]) -> Any:
        row = tx.execute(statement, parameters).fetchone()
        if row is None or row[0] is None:
            raise ReportError("DATABASE_UNAVAILABLE", 503, STATUS_MESSAGES[503])
        return row[0]

    def limit(self, requested: int | None) -> int:
        if requested is None:
            return self.constraints.page_size
        if requested > self.constraints.max_page_size:
            raise fail("REPORT_INPUT_INVALID", "limit")
        return requested

    @staticmethod
    def _summary(tx: Transaction, query: ReportFilter) -> ReportSummary:
        return ReportSummary.model_validate(
            Reports.value(
                tx,
                "SELECT cv.report_summary_v2(%s,%s)",
                (query.company_id, query.position_id),
            )
        )

    def summary(self, proof: str, query: ReportFilter) -> ReportSummary:
        with self.transaction(proof) as tx:
            return self._summary(tx, query)

    def rows(self, proof: str, query: ReportRowsQuery) -> ReportPage:
        limit = self.limit(query.limit)
        with self.transaction(proof) as tx:
            value = self.value(
                tx,
                "SELECT cv.report_rows_v2(%s,%s,%s,%s,%s,%s)",
                (
                    query.company_id,
                    query.position_id,
                    query.sort,
                    query.after_total,
                    query.after_id,
                    limit,
                ),
            )
            return ReportPage.model_validate({**value, "constraints": self.constraints})

    def csv(self, proof: str, query: ReportCsvQuery) -> bytes:
        """The whole selection in one transaction; nothing is written to disk."""
        with self.transaction(proof) as tx:
            allow_large_operation(tx)
            summary = self._summary(tx, query)
            value = self.value(
                tx,
                "SELECT cv.report_rows_v2(%s,%s,%s,NULL,NULL,%s)",
                (query.company_id, query.position_id, query.sort, EXPORT_MAX_ROWS),
            )
            if value.get("next_after") is not None:
                raise fail("REPORT_EXPORT_TOO_LARGE")
            rows = [ReportRow.model_validate(item) for item in value["items"]]
            content = render_csv(summary, query.sort, rows)
        # Built inside the transaction, returned only after the final authority check passed.
        return content

    def rubric_health(self, proof: str, query: RubricHealthQuery) -> RubricHealthReport:
        """Read-only per-criterion raw counts and descriptive observations for one rubric."""
        with self.transaction(proof) as tx:
            raw = self.value(
                tx,
                "SELECT cv.rubric_health_v1(%s)",
                (query.rubric_definition_id,),
            )
            return analyze_rubric_health(RubricHealthAggregate.model_validate(raw))
