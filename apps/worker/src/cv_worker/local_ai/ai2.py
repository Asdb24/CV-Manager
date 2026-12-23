"""AI 2: chooses a level 1-5 per criterion from the validated quotes, with probabilities.

It only scores what AI 1 quoted and citations confirmed. Without a validated quote the
criterion stays "Chưa rõ" and the model is not asked. Each quote reaches AI 2 with AI 1's
evidence kind in front of it, and a level above DECLARED_LEVEL_CAP is not proposed for a
criterion whose quotes all only list the skill (AI_CV_Intelligence_PRD_Chi_Tiet.md, 8.2, 10.5).
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping, Sequence
from decimal import Decimal

from cv_foundation.ai_proposal_contracts import DECLARED_LEVEL_CAP, LEVEL_KEYS, AiReason
from cv_foundation.settings import ClosedModel, LocalAISettings

from cv_worker.local_ai import prompts
from cv_worker.local_ai.ai1 import OUTPUT_INVALID, CriterionBrief
from cv_worker.local_ai.citations import Quote
from cv_worker.local_ai.devices import SYSTEMONE_PATH
from cv_worker.local_ai.prompts import neutralized
from cv_worker.local_ai.supervisor import LocalAIError, ModelClient

# The runtime returns softmax probabilities; float rounding may move their sum this far.
SUM_TOLERANCE = Decimal("0.00001")


class Ai2Decision(ClosedModel):
    level: int | None
    probabilities: dict[str, float] | None
    p_max: float | None
    margin: float | None
    reason: AiReason


NO_QUOTES = Ai2Decision(level=None, probabilities=None, p_max=None, margin=None, reason="no_quotes")


# Where each evidence kind goes among quotes at one place of the CV (canonical_quotes).
_KIND_ORDER = {kind: index for index, kind in enumerate(prompts.AI2_KIND_TAGS)}


def canonical_quotes(quotes: Sequence[Quote]) -> list[Quote]:
    """The quotes in the order AI 2 reads them: by place in the CV (page, start, end), then
    evidence kind and text, never in the order AI 1 wrote them. r7 and r8, cv03 on testing:
    the same three quotes with the same kinds in another order gave p 0.543 (level 2) and 0.463
    (Unknown); AI 2 reads the quotes in sequence, so their order alone moved the level."""
    return sorted(quotes, key=lambda q: (q.page, q.start, q.end, _KIND_ORDER[q.kind], q.text))


def ai2_state(criterion: CriterionBrief, quotes: Sequence[Quote]) -> str:
    """The criterion and its validated quotes in canonical order (canonical_quotes), each led
    by its evidence kind in Vietnamese (prompts.AI2_KIND_TAGS), so a listed keyword reads as the
    weak evidence it is."""
    state = json.dumps(
        {
            "criterion": {"title": criterion.title, "description": criterion.description},
            "validated_quotes": [
                f"({prompts.AI2_KIND_TAGS[quote.kind]}) {quote.text}"
                for quote in canonical_quotes(quotes)
            ],
        },
        ensure_ascii=False,
    )
    # "<|" opens a chat-template token; the JSON escape keeps the text and closes that door.
    return state.replace("<|", "\\u003c|")


def ai2_request(criterion: CriterionBrief, quotes: Sequence[Quote]) -> dict[str, object]:
    return {
        "state": ai2_state(criterion, quotes),
        "questions": {
            prompts.AI2_QUESTION: {
                "type": "choice",
                "instructions": prompts.AI2_INSTRUCTIONS,
                "criteria": {
                    level: neutralized(text) for level, text in criterion.anchors().items()
                },
            }
        },
        "cache_prompt": False,
    }


def _probability(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise LocalAIError(OUTPUT_INVALID)
    number = float(value)
    if not math.isfinite(number) or not 0 <= number <= 1:
        raise LocalAIError(OUTPUT_INVALID)
    # The shortest decimal form, so 0.6 - 0.5 is exactly 0.1 at the margin threshold.
    return Decimal(repr(number))


def admitted_choice(
    answer: Mapping[str, object], min_p: Decimal, min_margin: Decimal
) -> Ai2Decision:
    """Accept a typed choice only when its probabilities are a distribution over "1".."5"
    whose argmax is the choice. Below either threshold the level is withheld; a value equal
    to a threshold passes."""
    choice = answer.get("choice")
    raw = answer.get("probabilities")
    if not isinstance(choice, str) or choice not in LEVEL_KEYS or not isinstance(raw, Mapping):
        raise LocalAIError(OUTPUT_INVALID)
    if set(raw) != set(LEVEL_KEYS) or len(raw) != len(LEVEL_KEYS):
        raise LocalAIError(OUTPUT_INVALID)
    exact = {key: _probability(raw[key]) for key in LEVEL_KEYS}
    if abs(sum(exact.values(), Decimal(0)) - 1) > SUM_TOLERANCE:
        raise LocalAIError(OUTPUT_INVALID)
    ranked = sorted(exact.values(), reverse=True)
    p_max, margin = ranked[0], ranked[0] - ranked[1]
    if exact[choice] != p_max:
        raise LocalAIError(OUTPUT_INVALID)
    confident = p_max >= min_p and margin >= min_margin
    return Ai2Decision(
        level=int(choice) if confident else None,
        probabilities={key: float(value) for key, value in exact.items()},
        p_max=float(p_max),
        margin=float(margin),
        reason="scored" if confident else "low_confidence",
    )


def _answer(body: Mapping[str, object]) -> Mapping[str, object]:
    answers = body.get("answers")
    answer = answers.get(prompts.AI2_QUESTION) if isinstance(answers, dict) else None
    if not isinstance(answer, dict):
        raise LocalAIError(OUTPUT_INVALID)
    return answer


def capped(decision: Ai2Decision, quotes: Sequence[Quote]) -> Ai2Decision:
    """The decision with a level above DECLARED_LEVEL_CAP held at the cap when every quote is
    DECLARED (reason declared_only): thirty repetitions of a keyword are not thirty pieces of
    evidence (AI_CV_Intelligence_PRD_Chi_Tiet.md, 10.5, test case T03). AI 2's probabilities
    are kept as it gave them."""
    declared = bool(quotes) and all(quote.kind == "DECLARED" for quote in quotes)
    if not declared or decision.level is None or decision.level <= DECLARED_LEVEL_CAP:
        return decision
    return decision.model_copy(update={"level": DECLARED_LEVEL_CAP, "reason": "declared_only"})


def run_ai2(
    client: ModelClient,
    criterion: CriterionBrief,
    quotes: Sequence[Quote],
    settings: LocalAISettings,
) -> Ai2Decision:
    if not quotes:
        return NO_QUOTES
    # No slot reset between criteria: one slot, no prompt cache (--cache-ram 0,
    # --no-cache-prompt, cache_prompt false) keep every request cold. The pinned server refuses
    # slot actions unless started with --slot-save-path.
    timeout_s = settings.request_timeout_ms / 1000
    body = client.post(SYSTEMONE_PATH, ai2_request(criterion, quotes), timeout_s)
    decision = admitted_choice(_answer(body), settings.ai2_min_probability, settings.ai2_min_margin)
    return capped(decision, quotes)
