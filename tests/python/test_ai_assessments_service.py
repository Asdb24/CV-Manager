"""AiAssessments service write/read 503 messages and withdrawn job copy."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from cv_api.ai_assessments import AiAssessments
from cv_api.assessments import AssessmentError, Assessments
from cv_api.errors import STATUS_MESSAGES, UNKNOWN_OUTCOME_MESSAGE
from cv_foundation.database import SCHEMA_REVISION, PersistenceError
from cv_foundation.settings import Resources
from cv_worker.local_ai.manifest import Verification, VerificationState
from cv_worker.local_ai.supervisor import MESSAGES_VI, LocalAIError

RESOURCES = cast(
    Resources,
    SimpleNamespace(
        max_pdf_pages=100,
        max_text_characters=100_000,
        application_reason_characters=500,
        assessment_skill_only_max_level=2,
        assessment_levels_by_citations=[3, 4, 5],
    ),
)
JOB_RECORD: dict[str, Any] = {
    "id": str(uuid4()),
    "application_id": str(uuid4()),
    "state": "queued",
    "error_code": None,
    "created_at": "2026-12-20T08:00:00+00:00",
    "finished_at": None,
}


class _FakeTx:
    def __init__(self, handler: Callable[[str, tuple[Any, ...]], tuple[Any] | None]) -> None:
        self._handler = handler

    def execute(self, statement: str, parameters: tuple[Any, ...] = ()) -> Any:
        if statement == "SELECT cv.database_ready()":
            return SimpleNamespace(fetchone=lambda: (SCHEMA_REVISION,))
        return SimpleNamespace(fetchone=lambda: self._handler(statement, parameters))


class _FakeAuth:
    def __init__(
        self,
        handler: Callable[[str, tuple[Any, ...]], tuple[Any] | None],
        *,
        on_exit: Exception | None = None,
    ) -> None:
        self._handler = handler
        self._on_exit = on_exit

    @contextmanager
    def staff(self, _proof: str) -> Iterator[_FakeTx]:
        yield _FakeTx(self._handler)
        if self._on_exit is not None:
            raise self._on_exit


def _service(
    handler: Callable[[str, tuple[Any, ...]], tuple[Any] | None],
    *,
    ready: bool = True,
    on_exit: Exception | None = None,
) -> AiAssessments:
    assessments = Assessments(cast(Any, _FakeAuth(handler, on_exit=on_exit)), RESOURCES)
    state = VerificationState.READY if ready else VerificationState.DISABLED
    readiness = SimpleNamespace(current=lambda: Verification(state=state))
    runner = SimpleNamespace(alive=ready, runner_id=uuid4(), submit=lambda *_a, **_k: None)
    return AiAssessments(assessments, cast(Any, readiness), cast(Any, runner), RESOURCES)


@pytest.mark.parametrize("run", [None, uuid4()])
@pytest.mark.parametrize("code", ["DATABASE_UNAVAILABLE", "RETRY_TRANSACTION"])
def test_create_uses_writing_unavailable_message_on_persistence_error(
    run: UUID | None, code: str
) -> None:
    def fail_on_create(_statement: str, _parameters: tuple[Any, ...]) -> tuple[Any] | None:
        raise PersistenceError(code)

    service = _service(fail_on_create)
    with pytest.raises(AssessmentError) as caught:
        service.create("proof", uuid4(), uuid4(), run)
    assert (caught.value.status, caught.value.record["code"], caught.value.record["message"]) == (
        503,
        code,
        UNKNOWN_OUTCOME_MESSAGE,
    )


def test_create_uses_writing_unavailable_message_on_commit_error() -> None:
    def replayed_create(_statement: str, _parameters: tuple[Any, ...]) -> tuple[Any] | None:
        return ({"job": JOB_RECORD, "replayed": True},)

    service = _service(replayed_create, on_exit=PersistenceError("DATABASE_TIMEOUT"))
    with pytest.raises(AssessmentError) as caught:
        service.create("proof", uuid4(), uuid4())
    assert (caught.value.status, caught.value.record["code"], caught.value.record["message"]) == (
        503,
        "DATABASE_TIMEOUT",
        UNKNOWN_OUTCOME_MESSAGE,
    )


@pytest.mark.parametrize("empty_at", ["ai_job_create_v1", "ai_job_fail_v1"])
def test_create_uses_writing_unavailable_message_on_empty_write_row(empty_at: str) -> None:
    def handler(statement: str, _parameters: tuple[Any, ...]) -> tuple[Any] | None:
        if empty_at in statement:
            return None
        if "ai_job_create_v1" in statement:
            return ({"job": JOB_RECORD, "replayed": False},)
        if "ai_assessment_source_v1" in statement:
            return ({"extraction": None},)
        if "application_get_v1" in statement:
            return ({"candidate_id": str(uuid4())},)
        if "candidate_get_v2" in statement:
            return ({"display_name": "Ứng viên Mẫu"},)
        raise AssertionError(statement)

    service = _service(handler)
    with pytest.raises(AssessmentError) as caught:
        service.create("proof", uuid4(), uuid4())
    assert (caught.value.status, caught.value.record["code"], caught.value.record["message"]) == (
        503,
        "DATABASE_UNAVAILABLE",
        UNKNOWN_OUTCOME_MESSAGE,
    )


def test_latest_and_replay_keep_read_unavailable_message() -> None:
    def unavailable(_statement: str, _parameters: tuple[Any, ...]) -> tuple[Any] | None:
        raise PersistenceError("DATABASE_UNAVAILABLE")

    with pytest.raises(AssessmentError) as latest_err:
        _service(unavailable).latest("proof", uuid4())
    assert (
        latest_err.value.status,
        latest_err.value.record["code"],
        latest_err.value.record["message"],
    ) == (503, "DATABASE_UNAVAILABLE", STATUS_MESSAGES[503])

    with pytest.raises(AssessmentError) as replay_err:
        _service(unavailable, ready=False).create("proof", uuid4(), uuid4())
    assert (
        replay_err.value.status,
        replay_err.value.record["code"],
        replay_err.value.record["message"],
    ) == (503, "DATABASE_UNAVAILABLE", STATUS_MESSAGES[503])


def test_withdrawn_job_message_names_every_ending() -> None:
    expected = (
        "Hồ sơ, vị trí hoặc công ty đã được lưu trữ, CV đã được gỡ hoặc đồng ý xử lý dữ liệu "
        "không còn hiệu lực nên AI dừng lại."
    )
    assert MESSAGES_VI["AI_JOB_WITHDRAWN"] == expected
    assert LocalAIError("AI_JOB_WITHDRAWN").message_vi == expected
