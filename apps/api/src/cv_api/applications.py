"""Authenticated, bounded application reads and manual stage commands."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from unicodedata import category
from uuid import UUID

from cv_foundation.application_contracts import (
    ApplicationConstraints,
    ApplicationCreate,
    ApplicationErrorRecord,
    ApplicationHistoryPage,
    ApplicationHistoryQuery,
    ApplicationMove,
    ApplicationPage,
    ApplicationQuery,
    ApplicationRecord,
    ApplicationResult,
)
from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.settings import Resources

from cv_api.authentication import Authentication
from cv_api.errors import (
    APPLICATION_ACCESS_DENIED,
    APPLICATION_LIFECYCLE_CONFLICT,
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    EDIT_CONFLICT_MESSAGE,
    IDEMPOTENCY_CONFLICT_MESSAGE,
    ROLE_COMMAND_RECONCILIATION_MESSAGE,
    STATUS_MESSAGES,
    classify,
    refusal_code,
    session_lost,
    unavailable_message,
)


class ApplicationError(RuntimeError):
    def __init__(self, code: str, status: int, message: str, field: str | None = None) -> None:
        super().__init__(code)
        self.status = status
        self.record = ApplicationErrorRecord(code=code, message=message, field=field)


APPLICATION_ERRORS: dict[str, tuple[int, str, str | None]] = {
    "APPLICATION_INPUT_INVALID": (422, "Kiểm tra định dạng và giới hạn của yêu cầu.", None),
    "APPLICATION_ACCESS_DENIED": (*APPLICATION_ACCESS_DENIED, None),
    "APPLICATION_REVISION_CONFLICT": (409, EDIT_CONFLICT_MESSAGE, None),
    "APPLICATION_DUPLICATE": (409, "Ứng viên đã có hồ sơ cho vị trí trong phạm vi này.", None),
    "IDEMPOTENCY_CONFLICT": (409, IDEMPOTENCY_CONFLICT_MESSAGE, None),
    "APPLICATION_BINDING_INVALID": (
        409,
        "Vị trí cần mô tả công việc và bộ tiêu chí hiện tại đã được duyệt.",
        "position_id",
    ),
    "STAGE_TRANSITION_DENIED": (409, "Không thể chuyển sang giai đoạn này.", "target_stage"),
    "APPLICATION_NOT_FOUND": (404, "Không tìm thấy bản ghi trong phạm vi được phép.", None),
    "APPLICATION_LIFECYCLE_CONFLICT": (*APPLICATION_LIFECYCLE_CONFLICT, None),
    "STAGE_REASON_REQUIRED": (422, "Nhập lý do chuyển giai đoạn.", "reason"),
    "ROLE_COMMAND_RECONCILIATION_REQUIRED": (409, ROLE_COMMAND_RECONCILIATION_MESSAGE, None),
}

# The database refuses with one code both a member of staff who reopens a closed application
# and a candidate whose data may no longer be processed.
RETURN_TO_RECEIVED_DENIED = (
    "Chưa chuyển được về giai đoạn Đã nhận. Mở hồ sơ ứng viên để kiểm tra: ứng viên đã gỡ khỏi "
    "danh sách, hoặc đồng ý xử lý dữ liệu đã hết hạn hay đã rút lại. Nếu hồ sơ đã tuyển hoặc "
    "không tiếp tục thì chỉ quản trị viên mở lại được."
)


class Applications:
    def __init__(self, authentication: Authentication, resources: Resources) -> None:
        self.authentication = authentication
        self.constraints = ApplicationConstraints(
            page_size=resources.application_page_size,
            max_page_size=resources.application_max_page_size,
            reason_characters=resources.application_reason_characters,
        )

    @contextmanager
    def transaction(self, proof: str, *, writing: bool = False) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise ApplicationError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
                    )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise ApplicationError("AUTH_DENIED", 401, STATUS_MESSAGES[401]) from None
            code = refusal_code(error)
            if code in APPLICATION_ERRORS:
                status, message, field = APPLICATION_ERRORS[code]
                raise ApplicationError(code, status, message, field) from None
            status, code = classify(error)
            message = unavailable_message(writing) if status == 503 else STATUS_MESSAGES[status]
            raise ApplicationError(code, status, message) from None

    def limit(self, requested: int | None) -> int:
        if requested is None:
            return self.constraints.page_size
        if requested > self.constraints.max_page_size:
            raise ApplicationError(
                "APPLICATION_INPUT_INVALID", 422, "Vượt giới hạn trang.", "limit"
            )
        return requested

    @staticmethod
    def value(
        tx: Transaction,
        statement: str,
        parameters: tuple[Any, ...],
        *,
        writing: bool = False,
    ) -> Any:
        row = tx.execute(statement, parameters).fetchone()
        if row is None or row[0] is None:
            raise ApplicationError("DATABASE_UNAVAILABLE", 503, unavailable_message(writing))
        return row[0]

    def query(self, proof: str, query: ApplicationQuery) -> ApplicationPage:
        with self.transaction(proof) as tx:
            value = self.value(
                tx,
                "SELECT cv.application_page_v1(%s,%s,%s,%s::cv.stage,%s)",
                (
                    query.after,
                    query.candidate_id,
                    query.position_id,
                    query.stage,
                    self.limit(query.limit),
                ),
            )
            return ApplicationPage.model_validate({**value, "constraints": self.constraints})

    def get(self, proof: str, application: UUID) -> ApplicationRecord:
        with self.transaction(proof) as tx:
            return ApplicationRecord.model_validate(
                self.value(tx, "SELECT cv.application_get_v1(%s)", (application,))
            )

    def history(
        self, proof: str, application: UUID, query: ApplicationHistoryQuery
    ) -> ApplicationHistoryPage:
        with self.transaction(proof) as tx:
            return ApplicationHistoryPage.model_validate(
                self.value(
                    tx,
                    "SELECT cv.application_history_v1(%s,%s,%s)",
                    (application, query.after_revision, self.limit(query.limit)),
                )
            )

    def create(self, proof: str, key: UUID, body: ApplicationCreate) -> ApplicationResult:
        with self.transaction(proof, writing=True) as tx:
            return ApplicationResult.model_validate(
                self.value(
                    tx,
                    "SELECT cv.application_create_v1(%s,%s,%s)",
                    (body.candidate_id, body.position_id, key),
                    writing=True,
                )
            )

    def move(
        self, proof: str, key: UUID, application: UUID, body: ApplicationMove
    ) -> ApplicationResult:
        try:
            return self._move(proof, key, application, body)
        except ApplicationError as error:
            if (error.record.code, body.target_stage) == ("APPLICATION_ACCESS_DENIED", "received"):
                raise ApplicationError(
                    error.record.code, error.status, RETURN_TO_RECEIVED_DENIED
                ) from None
            raise

    def _move(
        self, proof: str, key: UUID, application: UUID, body: ApplicationMove
    ) -> ApplicationResult:
        cap = self.constraints.reason_characters
        with self.transaction(proof, writing=True) as tx:
            if body.reason is not None and (
                len(body.reason) > cap
                or any(category(character) in {"Cc", "Cf", "Cs"} for character in body.reason)
            ):
                raise ApplicationError(
                    "APPLICATION_INPUT_INVALID",
                    422,
                    "Kiểm tra định dạng và giới hạn lý do.",
                    "reason",
                )
            return ApplicationResult.model_validate(
                self.value(
                    tx,
                    "SELECT cv.application_move_v1(%s,%s,%s::cv.stage,%s,%s,%s)",
                    (application, body.expected_revision, body.target_stage, body.reason, key, cap),
                    writing=True,
                )
            )
