"""Fairness check (fc-v1): would the AI read an application's CV differently if the candidate
were someone else?

A check reads the application's pinned rubric and its current CV (cv.fairness_source_v1),
builds the CV's twin in memory (cv_worker.fairness.twin, which also swaps the name staff
recorded), reads the twin with the same parser and redacts both exactly as the AI input is
built (ai_assessments.redacted_pages, citations.as_ai1_reads). The lines that differ are
the parts of who the candidate is that still reach the AI.

When staff ask, the AI then evaluates both as one batch on the AI job runner
(EvaluationTask): no job row, no proposal, nothing of either input stored. The check is
recorded with counts and criterion levels only (cv.fairness_check_add_v1) when staff read it
after it ends, keyed by the task so that repeated reads record it once; the review screen keeps
reading a running check, also after its dialog closes. A check never scores anything.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any
from uuid import UUID, uuid4

from cv_foundation.ai_proposal_contracts import AiProposalDraft
from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.fairness_contracts import (
    FairnessCheck,
    FairnessCheckRequest,
    FairnessDifference,
    FairnessHistory,
    FairnessLevel,
    FairnessRecord,
    FairnessSwap,
)
from cv_foundation.rubric_contracts import RubricDefinition
from cv_worker import fairness
from cv_worker.local_ai.citations import as_ai1_reads
from cv_worker.local_ai.supervisor import INTERRUPTED, LocalAIError
from cv_worker.pdf_normalization import Extraction, normalize_pdf_pages
from cv_worker.pdf_text import Page
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from cv_api.ai_assessments import (
    TASK_BUSY,
    AiAssessments,
    EvaluationTask,
    evaluation_input,
    redacted_pages,
)
from cv_api.authentication import Authentication
from cv_api.errors import STATUS_MESSAGES, classify, session_lost
from cv_api.integrity import ERRORS as INTEGRITY_ERRORS
from cv_api.integrity import IntegrityError, IntegritySignals, page_texts

HISTORY_LIMIT = 20

ERRORS: dict[str, tuple[int, str]] = {
    **INTEGRITY_ERRORS,
    "ASSESSMENT_RUBRIC_REQUIRED": (
        409,
        "Hồ sơ chưa gắn bộ tiêu chí đã duyệt nên chưa kiểm tra công bằng được.",
    ),
    "APPLICATION_LIFECYCLE_CONFLICT": (409, "Hồ sơ đã được lưu trữ; khôi phục trước khi kiểm tra."),
    "FAIRNESS_INPUT_INVALID": (422, "Yêu cầu kiểm tra công bằng không hợp lệ."),
    "FAIRNESS_SOURCE_CHANGED": (
        409,
        "CV hoặc bộ tiêu chí của hồ sơ vừa thay đổi; chạy lại kiểm tra công bằng.",
    ),
}
AI_UNAVAILABLE = (409, "AI cục bộ chưa chạy được lúc này; vẫn có thể so sánh đầu vào AI.")
AI_BUSY = (409, "Bạn đang có một việc AI khác chờ chạy; đợi việc đó xong rồi thử lại.")
EXPIRED = "Kết quả kiểm tra đã quá hạn giữ trong bộ nhớ; chạy lại kiểm tra."


@dataclass(frozen=True)
class _Compared:
    """What a check shows of its comparison. A running check keeps only this with its task: no
    CV text and no twin, which leave memory once the comparison is made."""

    document_id: UUID
    version_number: int
    rubric_definition_id: UUID
    rubric_version: int
    titles: dict[str, str]
    swaps: tuple[fairness.Swap, ...]
    comparison: fairness.Comparison
    same_input: bool


@dataclass(frozen=True)
class _Read:
    """A comparison with the two extractions the AI would be given."""

    compared: _Compared
    original: Extraction
    twin: Extraction


@dataclass(frozen=True)
class _Pending:
    """What a running check keeps with its task (the runner never reads it)."""

    application: UUID
    compared: _Compared


def _reparsed(extraction: Extraction, texts: list[str]) -> Extraction:
    """The extraction's pages read again by the parser, the text of each extracted page from
    `texts`. A page without text keeps its state, so both versions are read the same way."""
    pages = [
        Page(
            page=page["page"],
            state=page["state"],
            text=texts[page["page"] - 1] if page["state"] == "extracted" else page["text"],
            reason=page["reason"],
        )
        for page in extraction.pages
    ]
    # The parser's digest only names a stored result; neither version is stored.
    return normalize_pdf_pages(pages, content_digest="0" * 64)


def _ai_reads(extraction: Extraction) -> list[str] | None:
    redacted = redacted_pages({"extraction": extraction.model_dump(mode="json")})
    return None if isinstance(redacted, str) else as_ai1_reads(redacted[2])


def compare(source: Mapping[str, Any], known_name: str | None) -> _Read | None:
    """The check of a fairness source row, or None when it has no usable extraction. The CV
    and its twin are both read again by the parser from the stored page texts, so they differ
    only by the swaps."""
    if source.get("extraction") is None or source.get("result_digest") is None:
        return None
    try:
        stored = Extraction.model_validate(source["extraction"])
        definition = RubricDefinition.model_validate(source["definition"])
    except ValidationError:
        return None
    texts = page_texts(stored)
    twin = fairness.twin(texts, known_name)
    original = _reparsed(stored, texts)
    twinned = _reparsed(stored, twin.pages)
    original_reads, twin_reads = _ai_reads(original), _ai_reads(twinned)
    if original_reads is None or twin_reads is None:
        return None
    return _Read(
        compared=_Compared(
            document_id=UUID(str(source["document_id"])),
            version_number=int(source["version_number"]),
            rubric_definition_id=UUID(str(source["rubric_definition_id"])),
            rubric_version=int(source["rubric_version"]),
            titles={criterion.key: criterion.title for criterion in definition.criteria},
            swaps=tuple(twin.swaps),
            comparison=fairness.differences(original_reads, twin_reads),
            same_input=original_reads == twin_reads,
        ),
        original=original,
        twin=twinned,
    )


def levels(compared: _Compared, outcomes: object) -> list[FairnessLevel] | str:
    """The criterion levels of both versions, or the code of the run that failed."""
    if not isinstance(outcomes, list) or len(outcomes) != 2:
        return INTERRUPTED
    for outcome in outcomes:
        if isinstance(outcome, LocalAIError):
            return outcome.code
        if not isinstance(outcome, AiProposalDraft):
            return INTERRUPTED
    original, twin = ({c.criterion_key: c.level for c in o.criteria} for o in outcomes)
    return [
        FairnessLevel(
            criterion_key=key,
            title=title,
            original=original.get(key),
            twin=twin.get(key),
        )
        for key, title in compared.titles.items()
    ]


class FairnessChecks:
    def __init__(self, signals: IntegritySignals, ai: AiAssessments) -> None:
        self.authentication: Authentication = signals.authentication
        self.definition = signals.definition
        self.ai = ai

    @contextmanager
    def transaction(self, proof: str) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise IntegrityError(
                        "DATABASE_MIGRATIONS_REQUIRED",
                        503,
                        "Cần hoàn tất migration trước khi dùng API.",
                    )
                yield tx
        except PersistenceError as error:
            if session_lost(error):
                raise IntegrityError("AUTH_DENIED", 401, STATUS_MESSAGES[401]) from None
            code = str(error)
            if code in ERRORS:
                status, message = ERRORS[code]
                raise IntegrityError(code, status, message) from None
            status, public = classify(error)
            raise IntegrityError(public, status, STATUS_MESSAGES[status]) from None

    @staticmethod
    def value(tx: Transaction, statement: str, parameters: tuple[Any, ...]) -> Any:
        row = tx.execute(statement, parameters).fetchone()
        if row is None or row[0] is None:
            raise IntegrityError("DATABASE_UNAVAILABLE", 503, STATUS_MESSAGES[503])
        return row[0]

    def _writer(self, tx: Transaction) -> UUID:
        return UUID(
            str(self.value(tx, "SELECT cv.staff_require_v2(%s)", ("candidate.write",))["user_id"])
        )

    def _record(
        self,
        proof: str,
        application: UUID,
        key: UUID,
        compared: _Compared,
        found: list[FairnessLevel] | None,
        code: str | None,
    ) -> FairnessRecord:
        body = {
            "version": fairness.VERSION,
            "rubric_definition_id": str(compared.rubric_definition_id),
            "document_id": str(compared.document_id),
            "swaps": len(compared.swaps),
            "differences": len(compared.comparison.differences) + compared.comparison.omitted,
            "ai_state": "failed" if code else "completed" if found is not None else "not_run",
            "ai_code": code,
            "levels": None
            if found is None
            else [
                {"criterion_key": item.criterion_key, "original": item.original, "twin": item.twin}
                for item in found
            ],
        }
        with self.transaction(proof) as tx:
            added = self.value(
                tx, "SELECT cv.fairness_check_add_v1(%s,%s,%s)", (application, key, Jsonb(body))
            )
        return FairnessRecord.model_validate(added["check"])

    @staticmethod
    def _view(
        application: UUID,
        state: str,
        compared: _Compared | None,
        *,
        task_id: UUID | None = None,
        queue_ahead: int = 0,
        found: list[FairnessLevel] | None = None,
        code: str | None = None,
        message: str | None = None,
        record: FairnessRecord | None = None,
    ) -> FairnessCheck:
        return FairnessCheck.model_validate(
            {
                "application_id": application,
                "state": state,
                "task_id": task_id,
                "queue_ahead": queue_ahead,
                "version": fairness.VERSION,
                "document_id": compared.document_id if compared else None,
                "version_number": compared.version_number if compared else None,
                "rubric_version": compared.rubric_version if compared else None,
                "swaps": [
                    FairnessSwap(kind=s.kind, original=s.original, twin=s.twin)
                    for s in (compared.swaps if compared else ())
                ],
                "same_input": compared.same_input if compared else True,
                "differences": [
                    FairnessDifference(page=d.page, original=d.original, twin=d.twin)
                    for d in (compared.comparison.differences if compared else [])
                ],
                "differences_omitted": compared.comparison.omitted if compared else 0,
                "levels": found,
                "ai_code": code,
                "message": message,
                "record": record,
            }
        )

    def create(self, proof: str, application: UUID, body: FairnessCheckRequest) -> FairnessCheck:
        with self.transaction(proof) as tx:
            owner = self._writer(tx)
            source = self.value(
                tx, "SELECT cv.fairness_source_v1(%s,%s::cv.digest)", (application, self.definition)
            )
            name: str | None = None
            if source.get("extraction") is not None:
                row = self.value(tx, "SELECT cv.application_get_v1(%s)", (application,))
                candidate = self.value(tx, "SELECT cv.candidate_get_v2(%s)", (row["candidate_id"],))
                name = candidate.get("display_name")
            read = compare(source, name)
        if read is None:
            return self._view(application, "unavailable", None)
        compared = read.compared
        if not body.run_ai or not compared.swaps:
            # Nothing was swapped: the AI cannot be shown a different person.
            record = self._record(proof, application, uuid4(), compared, None, None)
            return self._view(application, "done", compared, record=record)
        reason = self.ai.unavailable_reason()
        runner = self.ai.runner
        if reason is not None or runner is None:
            raise IntegrityError("FAIRNESS_AI_UNAVAILABLE", *AI_UNAVAILABLE)
        inputs = []
        for extraction in (read.original, read.twin):
            built = evaluation_input(
                {**source, "extraction": extraction.model_dump(mode="json"), "reviews": []}
            )
            if isinstance(built, str):
                record = self._record(proof, application, uuid4(), compared, None, built)
                return self._view(
                    application,
                    "failed",
                    compared,
                    code=built,
                    message=LocalAIError(built).message_vi,
                    record=record,
                )
            inputs.append(built)
        try:
            task = runner.submit_task(
                EvaluationTask(
                    owner=owner,
                    source=(UUID(str(source["scope_id"])), application),
                    inputs=tuple(inputs),
                    context=_Pending(application=application, compared=compared),
                )
            )
        except LocalAIError as error:
            if error.code == TASK_BUSY:
                raise IntegrityError("FAIRNESS_AI_BUSY", *AI_BUSY) from None
            raise IntegrityError("FAIRNESS_AI_UNAVAILABLE", *AI_UNAVAILABLE) from None
        return self._view(application, "running", compared, task_id=task)

    def state(self, proof: str, application: UUID, task: UUID) -> FairnessCheck:
        with self.transaction(proof) as tx:
            owner = self._writer(tx)
            # The source's rules again (consent, visibility, an approved pin) before anything of
            # the check is shown.
            self.value(
                tx, "SELECT cv.fairness_source_v1(%s,%s::cv.digest)", (application, self.definition)
            )
        runner = self.ai.runner
        known = runner.task_state(task, owner) if runner is not None else None
        if (
            known is None
            or not isinstance(known.context, _Pending)
            or known.context.application != application
        ):
            # Not in this process's memory: queued or run by an API that has stopped since.
            return self._view(
                application,
                "failed",
                None,
                code=INTERRUPTED,
                message=LocalAIError(INTERRUPTED).message_vi,
            )
        compared = known.context.compared
        if known.state in ("queued", "running"):
            return self._view(
                application, "running", compared, task_id=task, queue_ahead=known.queue_ahead
            )
        if known.state == "expired":
            return self._view(application, "failed", compared, code=INTERRUPTED, message=EXPIRED)
        result: list[FairnessLevel] | None = None
        code: str | None = known.code or INTERRUPTED
        if known.state == "completed":
            outcome = levels(compared, known.result)
            result, code = (None, outcome) if isinstance(outcome, str) else (outcome, None)
        # Keyed by the task: every later read returns the same record.
        record = self._record(proof, application, task, compared, result, code)
        if code is not None:
            return self._view(
                application,
                "failed",
                compared,
                task_id=task,
                code=code,
                message=LocalAIError(code).message_vi,
                record=record,
            )
        return self._view(application, "done", compared, task_id=task, found=result, record=record)

    def history(self, proof: str, application: UUID) -> FairnessHistory:
        with self.transaction(proof) as tx:
            checks = self.value(
                tx, "SELECT cv.fairness_check_list_v1(%s,%s)", (application, HISTORY_LIMIT)
            )
        return FairnessHistory(
            application_id=application,
            checks=[FairnessRecord.model_validate(check) for check in checks],
        )
