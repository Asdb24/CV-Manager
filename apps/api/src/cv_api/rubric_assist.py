"""The rubric assistant: staff describe what they need, AI 1 drafts a rubric, staff decide.

A request reads, in one staff transaction that writes nothing, what the draft needs (the
position, the JD staff chose, the sources staff chose and the current rubric's policy and
declared engine), then queues a model task on the AI job runner (AiJobRunner.submit_task). The
draft is normalised without a model (rubric_draft.normalized_definition), checked with
rubric_contracts.quality and kept in memory for its owner only. Nothing here saves a rubric:
staff put the draft into the rubric form, edit it and save or approve it through
rubric_write_v2, so the AI never approves anything.

The assistant needs `position.write`, the permission that guards rubric_write_v2.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID

from cv_foundation.database import Transaction
from cv_foundation.rubric_assist_contracts import (
    RubricDraftAccepted,
    RubricDraftRequest,
    RubricDraftResult,
    RubricDraftState,
)
from cv_foundation.rubric_contracts import (
    DEFAULT_ENGINE,
    DEFAULT_POLICY,
    RubricDefinition,
    quality,
)
from cv_foundation.settings import Settings
from cv_worker.local_ai.ai1 import OUTPUT_INVALID
from cv_worker.local_ai.manifest import (
    LocalAIManifest,
    LocalAIReadiness,
    VerificationState,
)
from cv_worker.local_ai.rubric_draft import (
    RUBRIC_DRAFT_PROMPT_VERSION,
    DraftInput,
    RubricDraftOutput,
    normalized_definition,
    qualified,
    write_draft,
)
from cv_worker.local_ai.supervisor import INTERRUPTED, LocalAIError, ModelClient, ModelRole
from pydantic import ValidationError

from cv_api.ai_assessments import RUNNER_STOPPED, TASK_BUSY, AiJobRunner, ModelTask
from cv_api.positions import PositionError, Positions

DISABLED = "RUBRIC_ASSIST_DISABLED"
PROMPT_MISMATCH = "RUBRIC_ASSIST_PROMPT_MISMATCH"
EXPIRED_MESSAGE = "Bản nháp đã hết thời gian lưu tạm; gửi lại yêu cầu để AI soạn lại."
ARCHIVED_MESSAGE = "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới."
SOURCE_LIMIT_MESSAGE = "Số tiêu chí, mức hoặc nguồn vượt giới hạn cấu hình."


class RubricAssistRefusal(RuntimeError):
    def __init__(self, code: str, status: int, message: str, reason: str | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.status = status
        self.message = message
        self.reason = reason


class ModelTaskReadiness:
    """Why an AI 1 model task (rubric draft, GitHub summary) cannot run now, or None.

    Independent of the readiness of CV assessments: a changed assessment prompt does not stop a
    model task, nor the reverse. It checks the runtime and both pinned model files, hashed in the
    background like LocalAIReadiness, because the runner's Supervisor locates every pinned model
    before it starts any (LocalAIPaths.resolve), and requires a live runner."""

    def __init__(self, settings: Settings, manifest: LocalAIManifest | None) -> None:
        self._enabled = manifest is not None and settings.local_ai.enabled
        # The assessment prompts are not this check's business: the manifest's own are passed.
        self._files = LocalAIReadiness(settings, manifest, manifest.prompts if manifest else {})

    def start(self) -> None:
        """Start the first check of the files now rather than on the first request. The hash
        cache is shared and locked, so each file is read once for every readiness check."""
        if self._enabled:
            self._files.current()

    def reason(self, runner: AiJobRunner | None) -> str | None:
        files = self._files.current()
        if files.state != VerificationState.READY:
            return files.code
        if runner is None or not runner.alive:
            return RUNNER_STOPPED
        return None


class RubricAssistReadiness:
    """Why the assistant cannot run now, or None. Adds the assistant's own enable switch and
    prompt-manifest check on top of `ModelTaskReadiness`."""

    def __init__(
        self,
        settings: Settings,
        manifest: LocalAIManifest | None,
        *,
        tasks: ModelTaskReadiness | None = None,
    ) -> None:
        self._enabled = (
            manifest is not None and settings.local_ai.enabled and settings.rubric_assistant.enabled
        )
        # Read once: the assistant's configuration is part of the code that runs.
        self._qualified = self._enabled and qualified(
            Path(settings.rubric_assistant.manifest), settings.local_ai
        )
        self._tasks = tasks if tasks is not None else ModelTaskReadiness(settings, manifest)

    def start(self) -> None:
        if self._enabled and self._qualified:
            self._tasks.start()

    def reason(self, runner: AiJobRunner | None) -> str | None:
        if not self._enabled:
            return DISABLED
        if not self._qualified:
            return PROMPT_MISMATCH
        return self._tasks.reason(runner)


@dataclass(frozen=True)
class _Scope:
    """Which position a draft belongs to: its context in the runner."""

    company: UUID
    position: UUID


@dataclass(frozen=True)
class _Drafted:
    """A finished draft as the runner keeps it: the public result, and what the next turn of
    the conversation reads (the requirement texts so far and AI 1's own answer)."""

    result: RubricDraftResult
    requirements: tuple[str, ...]
    output: RubricDraftOutput


def _message(code: str) -> str:
    return LocalAIError(code).message_vi


class RubricAssist:
    def __init__(
        self,
        positions: Positions,
        settings: Settings,
        readiness: RubricAssistReadiness,
        runner: AiJobRunner | None,
    ) -> None:
        self.positions = positions
        self.settings = settings
        self.readiness = readiness
        self.runner = runner

    @contextmanager
    def _transaction(self, proof: str) -> Iterator[tuple[Transaction, UUID]]:
        try:
            with self.positions.transaction(proof) as context:
                yield context
        except PositionError as exc:
            raise RubricAssistRefusal(exc.record.code, exc.status, exc.record.message) from None

    @staticmethod
    def _writer(tx: Transaction) -> UUID:
        """The caller, who must be allowed to write rubrics (position.write)."""
        row = tx.execute("SELECT cv.staff_require_v2(%s)", ("position.write",)).fetchone()
        if row is None:
            raise RubricAssistRefusal("POSITION_ACCESS_DENIED", 403, "Quyền truy cập không hợp lệ.")
        return UUID(row[0]["user_id"])

    def _scoped(self, tx: Transaction, tenant: UUID, company: UUID, position: UUID) -> str:
        """The position's title, once the company and position are in the caller's scope."""
        self.positions.parent(tx, tenant, company)
        return self.positions.record(tx, tenant, company, position).title

    def _active_title(self, tx: Transaction, tenant: UUID, company: UUID, position: UUID) -> str:
        """The position's title for `create`, refusing archived companies or positions."""
        parent = tx.execute(
            "SELECT removed_at FROM cv.company WHERE (tenant_id,id)=(%s,%s)",
            (tenant, company),
        ).fetchone()
        if parent is None:
            raise RubricAssistRefusal(
                "POSITION_PARENT_NOT_FOUND",
                404,
                "Không tìm thấy công ty trong phạm vi được phép.",
            )
        record = self.positions.record(tx, tenant, company, position)
        if parent[0] is not None:
            raise RubricAssistRefusal("POSITION_PARENT_ARCHIVED", 409, ARCHIVED_MESSAGE)
        if record.archived_at is not None:
            raise RubricAssistRefusal("POSITION_ARCHIVED", 409, ARCHIVED_MESSAGE)
        return record.title

    def create(
        self, proof: str, company: UUID, position: UUID, body: RubricDraftRequest
    ) -> RubricDraftAccepted:
        conf = self.settings.rubric_assistant
        requirement = body.requirement.strip()
        with self._transaction(proof) as (tx, tenant):
            owner = self._writer(tx)
            title = self._active_title(tx, tenant, company, position)
            jd = tx.execute(
                "SELECT content FROM cv.jd_version WHERE (tenant_id,position_id,id)=(%s,%s,%s)",
                (tenant, position, body.jd_id),
            ).fetchone()
            if jd is None:
                raise RubricAssistRefusal(
                    "JD_NOT_FOUND", 404, "Không tìm thấy JD trong phạm vi được phép."
                )
            sources = list(dict.fromkeys(body.source_ids))
            if len(sources) > self.settings.resources.rubric_source_limit:
                raise RubricAssistRefusal("RUBRIC_LIMIT_EXCEEDED", 422, SOURCE_LIMIT_MESSAGE)
            found = {
                UUID(str(row[0]))
                for row in tx.execute(
                    "SELECT id FROM cv.job_source_version "
                    "WHERE tenant_id=%s AND position_id=%s AND id=ANY(%s)",
                    (tenant, position, sources),
                ).fetchall()
            }
            if found != set(sources):
                raise RubricAssistRefusal(
                    "RUBRIC_DRAFT_SOURCE_INVALID", 422, "Chọn nguồn thuộc vị trí này."
                )
            current = tx.execute(
                "SELECT definition FROM cv.rubric_definition "
                "WHERE tenant_id=%s AND position_id=%s ORDER BY version DESC LIMIT 1",
                (tenant, position),
            ).fetchone()
        if not requirement or len(requirement) > conf.max_requirement_chars:
            raise RubricAssistRefusal(
                "RUBRIC_DRAFT_REQUIREMENT_INVALID",
                422,
                f"Nhập yêu cầu, tối đa {conf.max_requirement_chars} ký tự.",
            )
        runner = self.runner
        reason = self.readiness.reason(runner)
        if reason is not None or runner is None:
            raise RubricAssistRefusal(
                "RUBRIC_ASSIST_UNAVAILABLE",
                409,
                "Trợ lý soạn bộ tiêu chí chưa dùng được lúc này.",
                reason or RUNNER_STOPPED,
            )
        requirements: tuple[str, ...] = ()
        previous: RubricDraftOutput | None = None
        scope = _Scope(company, position)
        if body.previous_draft_id is not None:
            prior = runner.task_state(body.previous_draft_id, owner)
            if (
                prior is None
                or prior.state != "completed"
                or prior.context != scope
                or not isinstance(prior.result, _Drafted)
            ):
                raise RubricAssistRefusal(
                    "RUBRIC_DRAFT_PREVIOUS_UNAVAILABLE",
                    409,
                    "Bản nháp trước không còn; bắt đầu cuộc trao đổi mới.",
                )
            requirements, previous = prior.result.requirements, prior.result.output
        if len(requirements) >= conf.max_turns:
            raise RubricAssistRefusal(
                "RUBRIC_DRAFT_TURNS_EXCEEDED",
                422,
                f"Mỗi cuộc trao đổi gửi tối đa {conf.max_turns} yêu cầu; bắt đầu cuộc mới.",
            )
        base = RubricDefinition.model_validate(current[0]) if current is not None else None
        inp = DraftInput(
            position_title=title,
            jd_text=str(jd[0]),
            requirements=[*requirements, requirement],
            previous=previous,
        )
        work = self._work(
            inp,
            title=base.title if base is not None else "",
            jd_id=body.jd_id,
            sources=sources,
            base=base,
        )
        local_ai = self.settings.local_ai
        try:
            draft_id = runner.submit_task(
                ModelTask(
                    owner=owner,
                    role=ModelRole.AI1,
                    budget_ms=local_ai.startup_timeout_ms + local_ai.request_timeout_ms,
                    work=work,
                    context=scope,
                )
            )
        except LocalAIError as error:
            if error.code == TASK_BUSY:
                raise RubricAssistRefusal("RUBRIC_DRAFT_BUSY", 409, error.message_vi) from None
            raise RubricAssistRefusal(
                "RUBRIC_ASSIST_UNAVAILABLE",
                409,
                "Trợ lý soạn bộ tiêu chí chưa dùng được lúc này.",
                error.code,
            ) from None
        return RubricDraftAccepted(draft_id=draft_id)

    def _work(
        self,
        inp: DraftInput,
        *,
        title: str,
        jd_id: UUID,
        sources: list[UUID],
        base: RubricDefinition | None,
    ) -> Any:
        local_ai = self.settings.local_ai

        def work(client: ModelClient) -> _Drafted:
            output = write_draft(client, inp, local_ai)
            draft_title = title if title.strip() else f"Bộ tiêu chí {inp.position_title}"
            base_policy = base.policy if base is not None else None
            if base_policy is not None and base_policy.intervals:
                policy = base_policy
            else:
                policy = DEFAULT_POLICY
            if policy.precedence is None:
                policy = policy.model_copy(update={"precedence": DEFAULT_POLICY.precedence})
            base_engine = base.declared_engine if base is not None else None
            if base_engine is not None and base_engine.profile_reference.strip():
                engine = base_engine
            else:
                engine = DEFAULT_ENGINE
            try:
                definition = normalized_definition(
                    output,
                    title=draft_title,
                    jd_id=jd_id,
                    source_ids=sources,
                    policy=policy,
                    declared_engine=engine,
                )
            except (ValidationError, ValueError):
                raise LocalAIError(OUTPUT_INVALID) from None
            return _Drafted(
                result=RubricDraftResult(
                    prompt_version=RUBRIC_DRAFT_PROMPT_VERSION,
                    turn=len(inp.requirements),
                    definition=definition,
                    quality=quality(definition, []),
                    notes_vi=output.notes_vi,
                ),
                requirements=tuple(inp.requirements),
                output=output,
            )

        return work

    def state(self, proof: str, company: UUID, position: UUID, draft: UUID) -> RubricDraftState:
        with self._transaction(proof) as (tx, tenant):
            owner = self._writer(tx)
            self._scoped(tx, tenant, company, position)
        known = self.runner.task_state(draft, owner) if self.runner is not None else None
        if known is None or known.context != _Scope(company, position):
            # Not in this process's memory: queued or run by an API that has stopped since.
            return RubricDraftState(
                state="failed",
                queue_ahead=0,
                result=None,
                error_code=INTERRUPTED,
                message=_message(INTERRUPTED),
            )
        if known.state == "completed" and isinstance(known.result, _Drafted):
            return RubricDraftState(
                state="completed",
                queue_ahead=0,
                result=known.result.result,
                error_code=None,
                message=None,
            )
        if known.state == "failed":
            code = known.code or INTERRUPTED
            return RubricDraftState(
                state="failed", queue_ahead=0, result=None, error_code=code, message=_message(code)
            )
        return RubricDraftState(
            state=known.state,
            queue_ahead=known.queue_ahead,
            result=None,
            error_code=None,
            message=EXPIRED_MESSAGE if known.state == "expired" else None,
        )
