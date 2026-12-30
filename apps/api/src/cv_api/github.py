"""Public GitHub lookup for an account named in an open CV, plus local AI 1 summary.

Staff trigger every lookup explicitly: first the open CV's links are read under staff authority so
only a GitHub account already present in that CV can be fetched, then the outbound fetch runs with
no database transaction held, then staff authority, live consent and PDF availability are checked
again before anything is returned or queued on the AI job runner. Nothing is written to the
database, disk or logs, and nothing enters scoring."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from threading import BoundedSemaphore
from typing import Protocol
from uuid import UUID

from cv_foundation.database import PersistenceError, Transaction
from cv_foundation.github_contracts import (
    GithubReport,
    GithubRequest,
    GithubSummary,
    GithubSummaryState,
)
from cv_foundation.settings import Settings
from cv_worker.cv_links import CvLinks
from cv_worker.github_profile import FetchedAccount, GithubError, fetch_account
from cv_worker.local_ai.github_summary import SummarySource, summary_sources, write_summary
from cv_worker.local_ai.supervisor import INTERRUPTED, LocalAIError, ModelClient, ModelRole

from cv_api.ai_assessments import TASK_BUSY, AiJobRunner, ModelTask
from cv_api.authentication import AuthenticationError
from cv_api.documents import DocumentError, Documents

MAX_FETCHES = 2
FETCH_TIMEOUT_MS = 30_000

ACCOUNT_NOT_IN_CV = "GITHUB_ACCOUNT_NOT_IN_CV"
ACCOUNT_NOT_IN_CV_MESSAGE = "Tài khoản GitHub này không có trong CV đang mở."
NO_TEXT_MESSAGE = "Các dự án công khai không có mô tả để tóm tắt."
AI_UNAVAILABLE_MESSAGE = "AI tại máy chưa dùng được nên chưa có phần tóm tắt."
AI_BUSY_MESSAGE = "AI đang làm một việc khác của bạn. Bấm Lấy lại sau khi việc đó xong."
EXPIRED_MESSAGE = "Phần tóm tắt đã hết thời gian lưu tạm. Bấm Lấy lại để làm lại."

# GitHub summaries are informational only and never enter scoring, so failure messages here must
# never suggest manual scoring ("chấm tay") and must refer to the card's "Lấy lại" button.
SUMMARY_ERRORS: dict[str, str] = {
    "AI_RUNNER_FAILED": "Lượt chạy AI gặp lỗi không mong đợi. Bấm Lấy lại để làm lại.",
    "AI_INPUT_TOO_LONG": "Nội dung GitHub quá dài để AI tóm tắt.",
}

ERRORS: dict[str, tuple[int, str]] = {
    ACCOUNT_NOT_IN_CV: (409, ACCOUNT_NOT_IN_CV_MESSAGE),
    "GITHUB_NOT_FOUND": (
        404,
        "Không tìm thấy tài khoản GitHub này. Có thể đã đổi tên hoặc bị xóa.",
    ),
    "GITHUB_LIMIT": (
        503,
        "GitHub tạm giới hạn số lần lấy từ mạng này. Thử lại sau khoảng một giờ.",
    ),
    "GITHUB_TIMEOUT": (503, "GitHub trả lời quá chậm. Hãy thử lại."),
    "GITHUB_OFFLINE": (503, "Không kết nối được GitHub. Kiểm tra mạng rồi thử lại."),
    "GITHUB_BUSY": (503, "Đang lấy thông tin GitHub khác. Thử lại sau ít giây."),
    "GITHUB_FAILED": (503, "GitHub trả lời không như mong đợi. Hãy thử lại."),
}

type PdfAuthorizer = Callable[[str, UUID, int, UUID], UUID]
type ReadinessCheck = Callable[[], str | None]


class LinkReader(Protocol):
    def read(self, token: str, candidate: UUID, revision: int, document: UUID, /) -> CvLinks: ...


class GithubFetch(Protocol):
    def __call__(self, account: str, /, *, timeout_ms: int) -> FetchedAccount: ...


class GithubRefusal(RuntimeError):
    def __init__(self, code: str, status: int, message: str) -> None:
        super().__init__(code)
        self.code, self.status, self.message = code, status, message


def _refusal(code: str) -> GithubRefusal:
    resolved = code if code in ERRORS else "GITHUB_FAILED"
    status, message = ERRORS[resolved]
    return GithubRefusal(resolved, status, message)


def _failed(code: str) -> GithubSummaryState:
    return GithubSummaryState(
        state="failed",
        queue_ahead=0,
        result=None,
        error_code=code,
        message=SUMMARY_ERRORS.get(code, LocalAIError(code).message_vi),
    )


def _matched_account(found: CvLinks, requested: str) -> str | None:
    """The CV's GitHub account matching `requested` (case-insensitively), or None."""
    target = requested.lower()
    for link in found.links:
        if link.kind == "github" and link.account and link.account.lower() == target:
            return link.account
    return None


def authorize_pdf(documents: Documents | None, max_bytes: int) -> PdfAuthorizer:
    """Verify staff access, live consent and an intact PDF; return the caller's user id."""

    def authorize(proof: str, candidate: UUID, revision: int, document: UUID) -> UUID:
        if documents is None:
            raise DocumentError("PDF_STORAGE_DISABLED")

        def caller(tx: Transaction) -> UUID:
            row = tx.execute("SELECT cv.auth_current()").fetchone()
            if row is None or not isinstance(row[0], dict):
                raise DocumentError("AUTH_DENIED")
            try:
                return UUID(str(row[0]["user_id"]))
            except (KeyError, ValueError):
                raise DocumentError("AUTH_DENIED") from None

        result = documents.with_verified_pdf(
            proof, candidate, revision, document, caller, max_bytes=max_bytes
        )
        if not isinstance(result, UUID):
            raise DocumentError("AUTH_DENIED")
        return result

    return authorize


@dataclass(frozen=True)
class _Scope:
    """Which candidate and CV a summary belongs to: its context in the runner."""

    candidate: UUID
    document: UUID


class GithubReader:
    def __init__(
        self,
        links: LinkReader,
        authorize: PdfAuthorizer,
        readiness: ReadinessCheck,
        runner: AiJobRunner | None,
        settings: Settings,
        fetch: GithubFetch = fetch_account,
    ) -> None:
        self.links, self.authorize, self.readiness = links, authorize, readiness
        self.runner, self.settings, self.fetch = runner, settings, fetch
        self._slots = BoundedSemaphore(MAX_FETCHES)

    def read(
        self, proof: str, candidate_id: UUID, revision: int, document_id: UUID, body: GithubRequest
    ) -> GithubReport:
        links = self.links.read(proof, candidate_id, revision, document_id)
        matched = _matched_account(links, body.account)
        if matched is None:
            raise _refusal(ACCOUNT_NOT_IN_CV)
        if not self._slots.acquire(blocking=False):
            raise _refusal("GITHUB_BUSY")
        try:
            # No database transaction is open during the outbound GitHub fetch.
            fetched = self.fetch(matched, timeout_ms=FETCH_TIMEOUT_MS)
        except GithubError as error:
            raise _refusal(error.code) from None
        finally:
            self._slots.release()
        # Re-check authority, live consent and PDF availability before returning anything.
        owner = self.authorize(proof, candidate_id, revision, document_id)
        summary_id, summary_message = self._queue_summary(
            proof, owner, candidate_id, revision, document_id, fetched
        )
        return GithubReport(
            profile=fetched.profile, summary_id=summary_id, summary_message=summary_message
        )

    def _queue_summary(
        self,
        proof: str,
        owner: UUID,
        candidate_id: UUID,
        revision: int,
        document_id: UUID,
        fetched: FetchedAccount,
    ) -> tuple[UUID | None, str | None]:
        raw = [
            SummarySource(project=item.project, text=item.text)
            for item in fetched.texts
            if item.text.strip()
        ]
        sources = summary_sources(raw) if raw else []
        if not sources:
            return None, NO_TEXT_MESSAGE
        runner = self.runner
        if self.readiness() is not None or runner is None:
            return None, AI_UNAVAILABLE_MESSAGE
        local_ai = self.settings.local_ai

        def summarize(client: ModelClient) -> GithubSummary:
            # Re-verify staff access, live consent and PDF availability right before running AI.
            try:
                current = self.authorize(proof, candidate_id, revision, document_id)
            except (DocumentError, AuthenticationError, PersistenceError):
                raise LocalAIError(INTERRUPTED) from None
            if current != owner:
                raise LocalAIError(INTERRUPTED)
            return write_summary(client, sources, local_ai)

        try:
            summary_id = runner.submit_task(
                ModelTask(
                    owner=owner,
                    role=ModelRole.AI1,
                    budget_ms=local_ai.startup_timeout_ms + local_ai.request_timeout_ms,
                    work=summarize,
                    context=_Scope(candidate_id, document_id),
                )
            )
        except LocalAIError as error:
            return None, AI_BUSY_MESSAGE if error.code == TASK_BUSY else AI_UNAVAILABLE_MESSAGE
        return summary_id, None

    def summary(
        self, proof: str, candidate_id: UUID, revision: int, document_id: UUID, summary_id: UUID
    ) -> GithubSummaryState:
        owner = self.authorize(proof, candidate_id, revision, document_id)
        known = self.runner.task_state(summary_id, owner) if self.runner is not None else None
        if known is None or known.context != _Scope(candidate_id, document_id):
            # Not in this process's memory: another staff user, another CV, or an earlier API.
            return _failed(INTERRUPTED)
        if known.state == "completed":
            if not isinstance(known.result, GithubSummary):
                return _failed(INTERRUPTED)
            return GithubSummaryState(
                state="completed", queue_ahead=0, result=known.result, error_code=None, message=None
            )
        if known.state == "failed":
            return _failed(known.code or INTERRUPTED)
        return GithubSummaryState(
            state=known.state,
            queue_ahead=known.queue_ahead,
            result=None,
            error_code=None,
            message=EXPIRED_MESSAGE if known.state == "expired" else None,
        )

    def cancel_summary(
        self, proof: str, candidate_id: UUID, revision: int, document_id: UUID, summary_id: UUID
    ) -> None:
        owner = self.authorize(proof, candidate_id, revision, document_id)
        if self.runner is None:
            return
        known = self.runner.task_state(summary_id, owner)
        if known is not None and known.context == _Scope(candidate_id, document_id):
            self.runner.cancel_task(summary_id, owner)
