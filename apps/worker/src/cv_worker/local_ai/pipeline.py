"""One evaluation: AI 1 → stop → check quotes → AI 2 per criterion → stop.

Only one model runs at a time. The whole evaluation, both loads included, has one deadline
(settings.task_timeout_ms); passing it is AI_TIMEOUT whatever step was running.
"""

from __future__ import annotations

from collections.abc import Sequence
from time import monotonic
from uuid import UUID

from cv_foundation.ai_proposal_contracts import AiCriterionProposal, AiProposalDraft
from cv_foundation.settings import LocalAISettings

from cv_worker.local_ai.ai1 import EvaluationInput, ReviewedFact, run_ai1
from cv_worker.local_ai.ai2 import NO_QUOTES, Ai2Decision, run_ai2
from cv_worker.local_ai.citations import Quote, locate
from cv_worker.local_ai.prompts import restored
from cv_worker.local_ai.supervisor import LocalAIError, ModelClient, ModelRole, Supervisor

TIMEOUT = "AI_TIMEOUT"


def _remaining(deadline: float) -> float:
    left = deadline - monotonic()
    if left <= 0:
        raise LocalAIError(TIMEOUT)
    return left


class DeadlineClient(ModelClient):
    """Clamps every request to the time left and reports a late answer as AI_TIMEOUT."""

    def __init__(self, inner: ModelClient, deadline: float) -> None:
        self._inner = inner
        self._deadline = deadline

    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]:
        left = _remaining(self._deadline)
        try:
            result = self._inner.post(path, body, min(timeout_s, left))
        except LocalAIError as error:
            if monotonic() >= self._deadline:
                raise LocalAIError(TIMEOUT) from error
            raise
        _remaining(self._deadline)
        return result


def validated_quotes(
    claimed: Sequence[tuple[int, str]], pages: Sequence[str]
) -> tuple[list[Quote], int]:
    """Located quotes (duplicates dropped) and the number of claims that were not found.
    A quote is looked up as the CV has it, without the neutralized template markers."""
    found: list[Quote] = []
    rejected = 0
    for page, text in claimed:
        quote = locate(restored(text), pages, page=page)
        if quote is None:
            rejected += 1
        elif quote not in found:
            found.append(quote)
    return found, rejected


def suggested_reviews(facts: Sequence[ReviewedFact], quotes: Sequence[Quote]) -> list[UUID]:
    ids: list[UUID] = []
    for fact in facts:
        overlaps = any(
            fact.page == quote.page and fact.start < quote.end and quote.start < fact.end
            for quote in quotes
        )
        if overlaps and fact.review_id not in ids:
            ids.append(fact.review_id)
    return ids


def evaluate(
    supervisor: Supervisor, inp: EvaluationInput, settings: LocalAISettings
) -> AiProposalDraft:
    deadline = monotonic() + settings.task_timeout_ms / 1000
    try:
        return _evaluate(supervisor, inp, settings, deadline)
    except LocalAIError as error:
        # A model that failed to start or crashed after the deadline is still a timeout.
        if error.code != TIMEOUT and monotonic() >= deadline:
            raise LocalAIError(TIMEOUT) from error
        raise


def _evaluate(
    supervisor: Supervisor, inp: EvaluationInput, settings: LocalAISettings, deadline: float
) -> AiProposalDraft:
    with supervisor.model(ModelRole.AI1, deadline=deadline) as client:
        written = run_ai1(DeadlineClient(client, deadline), inp, settings)
    _remaining(deadline)

    by_key = {criterion.criterion_key: criterion for criterion in written.criteria}
    quotes: dict[str, list[Quote]] = {}
    rejected = 0
    for criterion in inp.criteria:
        claims = [(quote.page, quote.text) for quote in by_key[criterion.key].quotes]
        quotes[criterion.key], missing = validated_quotes(claims, inp.pages)
        rejected += missing

    decisions: dict[str, Ai2Decision] = {}
    if any(quotes.values()):
        with supervisor.model(ModelRole.AI2, deadline=deadline) as client:
            bounded = DeadlineClient(client, deadline)
            for criterion in inp.criteria:
                decisions[criterion.key] = run_ai2(
                    bounded, criterion, quotes[criterion.key], settings
                )
        _remaining(deadline)
    else:
        # Nothing to score: AI 2 is not loaded at all.
        for criterion in inp.criteria:
            decisions[criterion.key] = NO_QUOTES

    return AiProposalDraft(
        criteria=[
            AiCriterionProposal(
                criterion_key=criterion.key,
                level=decisions[criterion.key].level,
                reason=decisions[criterion.key].reason,
                probabilities=decisions[criterion.key].probabilities,
                quotes=quotes[criterion.key],
                jd_keywords=by_key[criterion.key].jd_keywords,
                explanation_vi=by_key[criterion.key].explanation_vi,
                suggested_review_ids=suggested_reviews(inp.reviewed_facts, quotes[criterion.key]),
            )
            for criterion in inp.criteria
        ],
        summary_vi=written.summary_vi,
        verify_items_vi=written.verify_items_vi,
        interview_questions_vi=written.interview_questions_vi,
        rejected_quotes=rejected,
    )
