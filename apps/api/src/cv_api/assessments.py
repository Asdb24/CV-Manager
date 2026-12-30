"""Staff assessments: server-side exact scoring, append-only history."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any, Literal
from unicodedata import category
from uuid import UUID

from cv_foundation.ai_proposal_contracts import AiAssessmentLatest, AiState
from cv_foundation.assessment_contracts import (
    EVIDENCE_PER_CRITERION_MAX,
    EXPERIENCE_KINDS,
    AssessmentContext,
    AssessmentRecord,
    AssessmentResult,
    AssessmentWrite,
    CriterionView,
    EvidenceFact,
    EvidencePolicy,
    level_cap,
)
from cv_foundation.database import SCHEMA_REVISION, PersistenceError, Transaction
from cv_foundation.rubric_contracts import RubricDefinition
from cv_foundation.scoring import ScoringError, score
from cv_foundation.settings import Resources
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from psycopg.types.json import Jsonb
from pydantic import ValidationError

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


class AssessmentError(RuntimeError):
    def __init__(self, code: str, status: int, message: str, field: str | None = None) -> None:
        super().__init__(code)
        self.status = status
        self.record = {"code": code, "message": message, "field": field}


ERRORS: dict[str, tuple[int, str, str | None]] = {
    "ASSESSMENT_INPUT_INVALID": (422, "Kiểm tra mức chấm của từng tiêu chí.", "ratings"),
    "ASSESSMENT_REASON_REQUIRED": (422, "Nhập lý do khi sửa đánh giá.", "reason"),
    "ASSESSMENT_EVIDENCE_REQUIRED": (
        422,
        "Chỉ chấm mức 1–5 khi đã xác nhận bằng chứng trong CV. Chưa có bằng chứng thì để Chưa rõ.",
        "ratings",
    ),
    "ASSESSMENT_RUBRIC_REQUIRED": (
        409,
        "Hồ sơ chưa gắn bộ tiêu chí đã duyệt. Duyệt bộ tiêu chí của vị trí trước khi chấm.",
        None,
    ),
    "ASSESSMENT_REVISION_CONFLICT": (
        409,
        "Đánh giá đã có phiên bản mới. Tải lại trước khi lưu.",
        "expected_revision",
    ),
    "ASSESSMENT_LEVEL_ABOVE_EVIDENCE": (
        422,
        "Mức đã chọn cao hơn mức mà bằng chứng cho phép. "
        "Chọn thêm thông tin kinh nghiệm trong CV hoặc hạ mức.",
        "ratings",
    ),
    "ASSESSMENT_EVIDENCE_INVALID": (
        409,
        "Một thông tin trong CV được trích dẫn đã bị loại hoặc vừa được xác nhận lại. "
        "Tải lại rồi chọn lại bằng chứng.",
        "ratings",
    ),
    "ASSESSMENT_OVERRIDE_REASON_REQUIRED": (
        422,
        "Nhập lý do khi chọn mức khác với đề xuất AI.",
        "ratings",
    ),
    "ASSESSMENT_PROPOSAL_INVALID": (
        409,
        "Đề xuất AI không thuộc hồ sơ này hoặc đã cũ. Tải lại rồi chấm lại.",
        "ai_proposal_id",
    ),
    "ASSESSMENT_TOTAL_MISMATCH": (500, STATUS_MESSAGES[500], None),
    "APPLICATION_NOT_FOUND": (404, "Không tìm thấy hồ sơ trong phạm vi được phép.", None),
    "APPLICATION_ACCESS_DENIED": (*APPLICATION_ACCESS_DENIED, None),
    "APPLICATION_LIFECYCLE_CONFLICT": (*APPLICATION_LIFECYCLE_CONFLICT, None),
    "IDEMPOTENCY_CONFLICT": (409, IDEMPOTENCY_CONFLICT_MESSAGE, None),
    "SCREENING_NOT_FOUND": (*SCREENING_NOT_FOUND, None),
    "SCREENING_ITEM_NOT_FOUND": (404, "Hồ sơ không thuộc lượt sàng lọc này.", None),
    "AI_UNAVAILABLE": (409, "AI chưa khả dụng. Vẫn có thể chấm tay như bình thường.", None),
    "AI_BUSY": (
        409,
        "AI đang chạy cho hồ sơ này. Chờ lượt chạy xong rồi xem đề xuất.",
        None,
    ),
    "ROLE_COMMAND_RECONCILIATION_REQUIRED": (409, ROLE_COMMAND_RECONCILIATION_MESSAGE, None),
}


EVIDENCE_LIMIT_MESSAGE = f"Mỗi tiêu chí chỉ chọn tối đa {EVIDENCE_PER_CRITERION_MAX} bằng chứng."


def assessment_validation(route: object, exc: RequestValidationError) -> dict[str, str] | None:
    """Safe 422 feedback when an assessment rating cites more facts than allowed."""
    if not isinstance(route, APIRoute) or route.operation_id != "writeAssessment":
        return None
    for item in exc.errors():
        loc = tuple(item.get("loc", ()))
        if (
            item.get("type") == "too_long"
            and len(loc) == 4
            and loc[:2] == ("body", "ratings")
            and isinstance(loc[2], int)
            and loc[3] == "evidence"
        ):
            return {"code": "ASSESSMENT_INPUT_INVALID", "message": EVIDENCE_LIMIT_MESSAGE}
    return None


def fail(code: str, message: str | None = None) -> AssessmentError:
    status, default, field = ERRORS[code]
    return AssessmentError(code, status, message or default, field)


def persistence_error(error: PersistenceError, *, writing: bool = False) -> AssessmentError:
    if session_lost(error):
        return AssessmentError("AUTH_DENIED", 401, STATUS_MESSAGES[401])
    code = refusal_code(error)
    if code in ERRORS:
        return fail(code)
    status, public = classify(error)
    message = unavailable_message(writing) if status == 503 else STATUS_MESSAGES[status]
    return AssessmentError(public, status, message)


def ai_state(reason: str | None, latest: AiAssessmentLatest) -> tuple[AiState, str | None]:
    """The AI block's state: unavailable wins; otherwise the newest job decides."""
    if reason is not None:
        return "unavailable", reason
    job = latest.job
    if latest.busy is not None or (job is not None and job.state in ("queued", "running")):
        return "running", None
    if job is not None and job.state == "failed":
        return "failed", job.error_code
    return "idle", None


def _ai_disabled() -> str | None:
    return "AI_DISABLED"


def criteria_views(definition: RubricDefinition | None) -> list[CriterionView]:
    """Criterion views of an approved rubric definition, in rubric order."""
    return [
        CriterionView(
            key=c.key,
            title=c.title,
            description=c.description,
            weight=c.weight,
            levels=c.levels,
            mandatory=c.mandatory,
        )
        for c in (definition.criteria if definition else [])
    ]


class Assessments:
    def __init__(
        self,
        authentication: Authentication,
        resources: Resources,
        *,
        ai_reason: Callable[[], str | None] = _ai_disabled,
    ) -> None:
        self.authentication = authentication
        # None when an AI job can run now, otherwise the readiness code saying why not.
        self.ai_reason = ai_reason
        self.reason_characters = resources.application_reason_characters
        self.evidence_policy = EvidencePolicy(
            skill_only_max_level=resources.assessment_skill_only_max_level,
            levels_by_citations=list(resources.assessment_levels_by_citations),
            experience_kinds=list(EXPERIENCE_KINDS),
        )

    @contextmanager
    def transaction(self, proof: str, *, writing: bool = False) -> Iterator[Transaction]:
        try:
            with self.authentication.staff(proof) as tx:
                if tx.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
                    raise AssessmentError(
                        "DATABASE_MIGRATIONS_REQUIRED", 503, DATABASE_MIGRATIONS_REQUIRED_MESSAGE
                    )
                yield tx
        except PersistenceError as error:
            raise persistence_error(error, writing=writing) from None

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
            raise AssessmentError("DATABASE_UNAVAILABLE", 503, unavailable_message(writing))
        return row[0]

    @staticmethod
    def rubric(
        context: dict[str, Any],
    ) -> tuple[RubricDefinition | None, Literal["RUBRIC_NOT_PINNED", "RUBRIC_NOT_APPROVED"] | None]:
        rubric = context.get("rubric")
        if rubric is None:
            return None, "RUBRIC_NOT_PINNED"
        if rubric["status"] != "approved":
            return None, "RUBRIC_NOT_APPROVED"
        return RubricDefinition.model_validate(rubric["definition"]), None

    def criteria(self, proof: str, candidate: UUID, application: UUID) -> list[CriterionView]:
        with self.transaction(proof) as tx:
            context = self.value(tx, "SELECT cv.assessment_context_v1(%s)", (application,))
            if context.get("archived"):
                return []
            record = self.value(tx, "SELECT cv.application_get_v1(%s)", (application,))
        owner = record.get("candidate_id") if isinstance(record, dict) else None
        if owner is None or UUID(str(owner)) != candidate:
            raise fail("APPLICATION_NOT_FOUND")
        definition, _ = self.rubric(context)
        return criteria_views(definition)

    def context(self, proof: str, application: UUID) -> AssessmentContext:
        with self.transaction(proof) as tx:
            context = self.value(tx, "SELECT cv.assessment_context_v1(%s)", (application,))
            history = self.value(tx, "SELECT cv.assessment_list_v3(%s)", (application,))
            facts = self.value(tx, "SELECT cv.assessment_facts_v1(%s)", (application,))
            evidence = self.value(tx, "SELECT cv.assessment_evidence_state_v1(%s)", (application,))
            latest = AiAssessmentLatest.model_validate(
                self.value(tx, "SELECT cv.ai_assessment_latest_v2(%s)", (application,))
            )
        definition, unavailable = self.rubric(context)
        ai, ai_reason = ai_state(self.ai_reason(), latest)
        rubric = context.get("rubric") or {}
        return AssessmentContext(
            application_id=context["application_id"],
            archived=context["archived"],
            rubric_id=rubric.get("id"),
            rubric_version=rubric.get("version"),
            unavailable_reason=unavailable,
            criteria=criteria_views(definition),
            current_revision=context["current_revision"],
            history=[AssessmentRecord.model_validate(item) for item in history],
            facts=[EvidenceFact.model_validate(item) for item in facts],
            reviewable_facts=evidence["reviewable"],
            evidence_policy=self.evidence_policy,
            reason_characters=self.reason_characters,
            ai=ai,
            ai_reason=ai_reason,
            job=latest.job,
            proposal=latest.proposal,
        )

    def authored(self, text: str | None, field: str) -> str | None:
        """A normalized reason; line breaks and tabs are allowed, like any authored text."""
        value = text.replace("\r\n", "\n").strip() if text is not None else None
        if value is not None and (
            not value
            or len(value) > self.reason_characters
            or any(
                category(character) in {"Cc", "Cf", "Cs"} and character not in "\n\t"
                for character in value
            )
        ):
            error = fail("ASSESSMENT_INPUT_INVALID", "Kiểm tra độ dài và ký tự của lý do.")
            error.record["field"] = field
            raise error
        return value

    def write(
        self, proof: str, key: UUID, application: UUID, body: AssessmentWrite
    ) -> AssessmentResult:
        reason = self.authored(body.reason, "reason")
        # A blank override reason counts as none; the database asks for one when it is needed.
        overrides = {
            r.criterion_key: self.authored(r.override_reason, "ratings")
            if r.override_reason is not None and r.override_reason.strip()
            else None
            for r in body.ratings
        }
        if body.expected_revision > 0 and reason is None:
            raise fail("ASSESSMENT_REASON_REQUIRED")
        with self.transaction(proof, writing=True) as tx:
            context = self.value(tx, "SELECT cv.assessment_context_v1(%s)", (application,))
            definition, _ = self.rubric(context)
            if definition is None:
                raise fail("ASSESSMENT_RUBRIC_REQUIRED")
            ratings = {r.criterion_key: r.level for r in body.ratings}
            if len(ratings) != len(body.ratings):
                raise fail("ASSESSMENT_INPUT_INVALID")
            # Without confirmed CV evidence a rating is Unknown, never a guessed level.
            if any(r.level is not None and not r.evidence_confirmed for r in body.ratings):
                raise fail("ASSESSMENT_EVIDENCE_REQUIRED")
            # Few or skill-only citations cannot carry a high level.
            facts = {
                fact.review_id: fact
                for fact in map(
                    EvidenceFact.model_validate,
                    self.value(tx, "SELECT cv.assessment_facts_v1(%s)", (application,)),
                )
            }
            for r in body.ratings:
                cited = [facts[review] for review in r.evidence if review in facts]
                if len(cited) < len(r.evidence):
                    # A citation that is not usable now. The database decides: it returns the
                    # stored result of a repeated save, and refuses a new one.
                    continue
                if r.level is not None and r.level > level_cap(cited, self.evidence_policy):
                    raise fail("ASSESSMENT_LEVEL_ABOVE_EVIDENCE")
            try:
                result = score(
                    definition,
                    ratings,
                    {r.criterion_key: r.evidence_confirmed for r in body.ratings},
                )
            except (ScoringError, ValidationError):
                raise fail("ASSESSMENT_INPUT_INVALID") from None
            payload = {
                "ratings": [
                    {
                        "criterion_key": r.criterion_key,
                        "level": r.level,
                        "evidence_confirmed": r.evidence_confirmed,
                        "evidence": [str(review) for review in r.evidence],
                        # The database derives the source from the proposal and this level.
                        "override_reason": overrides.get(r.criterion_key),
                    }
                    for r in body.ratings
                ],
                "exact_total": result.exact_total_text,
                "total": None if result.total is None else format(result.total, "f"),
                "recommendation": result.recommendation,
                "mandatory": result.mandatory,
                "reasons": result.reasons,
                "reason": reason,
            }
            value = self.value(
                tx,
                "SELECT cv.assessment_write_v3(%s,%s,%s,%s,%s,%s)",
                (
                    application,
                    body.expected_revision,
                    key,
                    Jsonb(payload),
                    self.reason_characters,
                    body.ai_proposal_id,
                ),
                writing=True,
            )
        return AssessmentResult.model_validate(value)
