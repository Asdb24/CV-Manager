"""Batch screening: runs over one position, their items and the board, plus the intake preview.

The preview reads a dropped PDF in memory to prefill the confirm table: a guessed display name
and the contact lines the parser found. It stores nothing, logs nothing and returns nothing else.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
from typing import Any, Protocol
from uuid import UUID

from cv_foundation.ai_proposal_contracts import AiJobStep
from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.screening_contracts import (
    IntakeContact,
    IntakePreview,
    ScreeningBoard,
    ScreeningBoardSource,
    ScreeningErrorRecord,
    ScreeningItemAdd,
    ScreeningItemResult,
    ScreeningItemState,
    ScreeningRescore,
    ScreeningRescoreResult,
    ScreeningRunCreate,
    ScreeningRunList,
    ScreeningRunResult,
    board,
    running_job_ids,
    with_steps,
)
from cv_foundation.settings import Resources, ScreeningSettings
from cv_worker.pdf_extract import (
    ExtractionError,
    definition_digest,
    parser_definition,
    run_pdf_extraction,
)
from cv_worker.pdf_normalization import Assertion
from cv_worker.pdf_ontology import (
    DOCUMENT_TITLES,
    INTRODUCTIONS,
    LABEL_HEADINGS,
    SECTIONS,
    STANDALONE_HEADINGS,
)
from cv_worker.person_names import beside_removed, labelled_name, opening_lines, opening_names
from pydantic import TypeAdapter

from cv_api.authentication import Authentication
from cv_api.errors import (
    APPLICATION_ACCESS_DENIED,
    APPLICATION_LIFECYCLE_CONFLICT,
    DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
    IDEMPOTENCY_CONFLICT_MESSAGE,
    ROLE_COMMAND_RECONCILIATION_MESSAGE,
    SCREENING_NOT_FOUND,
    STATUS_MESSAGES,
    classify,
    refusal_code,
    session_lost,
    unavailable_message,
)
from cv_api.integrity import IntegritySignals
from cv_api.pdf_validation import validate_pdf

_CONSENTS = TypeAdapter(dict[UUID, datetime])


class ScreeningError(RuntimeError):
    def __init__(self, code: str, status: int, message: str, field: str | None = None) -> None:
        super().__init__(code)
        self.status = status
        self.record = ScreeningErrorRecord(code=code, message=message, field=field)


SCREENING_ERRORS: dict[str, tuple[int, str, str | None]] = {
    "SCREENING_INPUT_INVALID": (422, "Kiểm tra tên lượt sàng lọc và hồ sơ đã chọn.", None),
    "SCREENING_NOT_FOUND": (*SCREENING_NOT_FOUND, None),
    "SCREENING_RUBRIC_REQUIRED": (
        409,
        "Vị trí cần mô tả công việc và bộ tiêu chí đã duyệt trước khi sàng lọc.",
        "position_id",
    ),
    "SCREENING_POSITION_MISMATCH": (
        409,
        "Hồ sơ ứng tuyển thuộc vị trí khác với lượt sàng lọc.",
        "application_id",
    ),
    "SCREENING_RUN_FULL": (409, "Lượt sàng lọc đã đủ số hồ sơ cho phép.", None),
    "SCREENING_RUBRIC_UNCHANGED": (
        409,
        "Vị trí chưa có bộ tiêu chí mới hơn bộ của lượt này để chấm lại.",
        None,
    ),
    "SCREENING_PREVIEW_UNAVAILABLE": (
        422,
        "Không đọc được nội dung CV để điền sẵn. Hãy nhập thông tin ứng viên bằng tay.",
        None,
    ),
    "APPLICATION_NOT_FOUND": (404, "Không tìm thấy hồ sơ ứng tuyển trong phạm vi được phép.", None),
    "APPLICATION_ACCESS_DENIED": (*APPLICATION_ACCESS_DENIED, None),
    "APPLICATION_LIFECYCLE_CONFLICT": (*APPLICATION_LIFECYCLE_CONFLICT, None),
    "IDEMPOTENCY_CONFLICT": (409, IDEMPOTENCY_CONFLICT_MESSAGE, None),
    "ROLE_COMMAND_RECONCILIATION_REQUIRED": (409, ROLE_COMMAND_RECONCILIATION_MESSAGE, None),
}


def fail(code: str) -> ScreeningError:
    status, message, field = SCREENING_ERRORS[code]
    return ScreeningError(code, status, message, field)


# --- Preview helpers (pure) ---------------------------------------------------------------

# Section headings and the title lines a CV often opens with are never a name.
_HEADINGS = frozenset(
    [
        alias
        for headings in (SECTIONS, STANDALONE_HEADINGS, LABEL_HEADINGS)
        for aliases in headings.values()
        for alias in aliases
    ]
    + [*INTRODUCTIONS, *DOCUMENT_TITLES]
)
# The motto above a Vietnamese application letter.
_NATIONAL_LINES = ("cộng hòa xã hội chủ nghĩa việt nam", "độc lập")
_HEADING_NUMBER = re.compile(r"^(?:[0-9]{1,2}|[IVX]{1,4}|[A-H])[.)]\s*")
_NAME_WORDS = (2, 6)
_NAME_CHARACTERS = 60


def _as_name(line: str) -> str | None:
    """The line, without what stands beside it, as a person's name: 2–6 words of letters only (no
    digits, no @, not a section heading). A name in capitals is title-cased."""
    text = beside_removed(line)
    words = text.split()
    if (
        not _NAME_WORDS[0] <= len(words) <= _NAME_WORDS[1]
        or len(text) > _NAME_CHARACTERS
        or _HEADING_NUMBER.sub("", text).casefold().rstrip(":") in _HEADINGS
        or text.casefold().startswith((*_NATIONAL_LINES, *DOCUMENT_TITLES))
        or not all(all(c.isalpha() or c in "'.-" for c in word) for word in words)
        or not all(word[0].isalpha() for word in words)
    ):
        return None
    return text.title() if text.isupper() else text


def guess_display_name(first_page: str) -> str | None:
    """The name of the opening lines: the labelled one ("Họ và tên: …"), then the one the CV
    opens with (person_names.opening_names), then the first line that merely reads like a name."""
    if name := labelled_name(first_page):
        return name.title() if name.isupper() or name.islower() else name
    if names := opening_names(first_page):
        return names[0].title()
    return next((name for line in opening_lines(first_page) if (name := _as_name(line))), None)


def preview_contacts(assertions: Iterable[Assertion], cap: int = 20) -> list[IntakeContact]:
    """Distinct contact values in document order: an email has @, anything else is a phone."""
    seen: set[str] = set()
    found: list[IntakeContact] = []
    for assertion in assertions:
        value = assertion.normalized_value
        if assertion.kind != "contact" or not value or value in seen:
            continue
        seen.add(value)
        found.append(IntakeContact(kind="email" if "@" in value else "phone", value=value))
        if len(found) == cap:
            break
    return found


class AiSteps(Protocol):
    """Where the running AI jobs are in their batch (AiJobRunner.steps)."""

    def steps(self, jobs: Iterable[UUID]) -> Mapping[UUID, tuple[AiJobStep, datetime]]: ...


class Screening:
    def __init__(
        self,
        authentication: Authentication,
        resources: Resources,
        settings: ScreeningSettings,
        integrity: IntegritySignals | None = None,
        ai_steps: AiSteps | None = None,
    ) -> None:
        self.authentication = authentication
        self.resources = resources
        self.settings = settings
        # Review hints of each row's current CV; None shows none.
        self.integrity = integrity
        # The local AI runner's step of each running job; None adds none.
        self.ai_steps = ai_steps
        self.definition = definition_digest(
            parser_definition(resources.max_pdf_pages, resources.max_text_characters)
        )

    @contextmanager
    def transaction(self, proof: str, *, writing: bool = False) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise ScreeningError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        DATABASE_MIGRATIONS_REQUIRED_MESSAGE,
                    )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise ScreeningError("AUTH_DENIED", 401, STATUS_MESSAGES[401]) from None
            code = refusal_code(error)
            if code in SCREENING_ERRORS:
                raise fail(code) from None
            status, public = classify(error)
            message = unavailable_message(writing) if status == 503 else STATUS_MESSAGES[status]
            raise ScreeningError(public, status, message) from None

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
            raise ScreeningError("DATABASE_UNAVAILABLE", 503, unavailable_message(writing))
        return row[0]

    def create_run(self, proof: str, key: UUID, body: ScreeningRunCreate) -> ScreeningRunResult:
        with self.transaction(proof, writing=True) as tx:
            return ScreeningRunResult.model_validate(
                self.value(
                    tx,
                    "SELECT cv.screening_run_create_v1(%s,%s,%s)",
                    (body.position_id, body.title, key),
                    writing=True,
                )
            )

    def list_runs(self, proof: str, position: UUID) -> ScreeningRunList:
        with self.transaction(proof) as tx:
            return ScreeningRunList.model_validate(
                self.value(
                    tx,
                    "SELECT cv.screening_run_list_v2(%s,%s)",
                    (position, self.resources.application_max_page_size),
                )
            )

    def add_item(
        self, proof: str, key: UUID, run: UUID, body: ScreeningItemAdd
    ) -> ScreeningItemResult:
        with self.transaction(proof, writing=True) as tx:
            return ScreeningItemResult.model_validate(
                self.value(
                    tx,
                    "SELECT cv.screening_item_add_v1(%s,%s,%s,%s)",
                    (run, body.application_id, key, self.settings.max_files_per_batch),
                    writing=True,
                )
            )

    def rescore(
        self, proof: str, key: UUID, run: UUID, body: ScreeningRescore
    ) -> ScreeningRescoreResult:
        """A new run on the position's newer rubric with the run's applications; nothing is
        scored and no application changes. The desktop then asks the AI per application."""
        with self.transaction(proof, writing=True) as tx:
            return ScreeningRescoreResult.model_validate(
                self.value(
                    tx,
                    "SELECT cv.screening_run_rescore_v1(%s,%s,%s,%s)",
                    (run, body.title, key, self.settings.max_files_per_batch),
                    writing=True,
                )
            )

    def board(self, proof: str, run: UUID) -> ScreeningBoard:
        with self.transaction(proof) as tx:
            source = ScreeningBoardSource.model_validate(
                self.value(
                    tx, "SELECT cv.screening_board_v3(%s,%s::cv.digest)", (run, self.definition)
                )
            )
            # Signals only add a hint to a row: the board's order and content stay as read.
            summaries = (
                {}
                if self.integrity is None
                else self.integrity.summaries(
                    tx,
                    [(i.application_id, i.integrity_key) for i in source.items if i.integrity_key],
                    self.definition,
                )
            )
            consents = _CONSENTS.validate_python(
                self.value(tx, "SELECT cv.screening_consent_v1(%s)", (run,))
            )
            # Derived inside the transaction, returned only after the final authority check.
            result = board(source, summaries, consents)
        if self.ai_steps is None:
            return result
        # From the runner's memory, for the running jobs of rows the caller has just read.
        return with_steps(result, self.ai_steps.steps(running_job_ids(result)))

    def item_state(self, proof: str, run: UUID, application: UUID) -> ScreeningItemState:
        """One application's AI jobs on the run, for the intake: no name, no estimate."""
        with self.transaction(proof) as tx:
            # Validated inside the transaction, returned only after the final authority check.
            result = ScreeningItemState.model_validate(
                self.value(tx, "SELECT cv.screening_item_state_v1(%s,%s)", (run, application))
            )
        return result

    def authorize_preview(self, proof: str) -> None:
        """Only staff who may create candidates read a CV before it is stored."""
        with self.transaction(proof) as tx:
            tx.execute("SELECT cv.staff_require_v2('candidate.write')")

    def preview(self, data: bytes) -> IntakePreview:
        """Validate and parse in memory; the bytes and the text are dropped on return."""
        validate_pdf(data, self.resources.max_pdf_pages, self.resources.max_text_characters)
        try:
            extraction = run_pdf_extraction(
                data,
                content_digest=sha256(data).hexdigest(),
                max_pages=self.resources.max_pdf_pages,
                max_characters=self.resources.max_text_characters,
                timeout_ms=self.resources.worker_task_timeout_ms,
                expected_definition=self.definition,
            )
        except ExtractionError:
            raise fail("SCREENING_PREVIEW_UNAVAILABLE") from None
        first = next((page["text"] for page in extraction.pages if page["text"].strip()), "")
        return IntakePreview(
            display_name=guess_display_name(first),
            contacts=preview_contacts(extraction.assertions),
        )
