"""AI 2: chooses a level 1-5 per criterion from the validated quotes, with probabilities.

It only scores what AI 1 quoted and citations confirmed. Without a validated quote the
criterion stays "Chưa rõ" and the model is not asked.
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping, Sequence
from decimal import Decimal
from typing import Literal

from cv_foundation.ai_proposal_contracts import LEVEL_KEYS
from cv_foundation.settings import ClosedModel, LocalAISettings

from cv_worker.local_ai import prompts
from cv_worker.local_ai.ai1 import OUTPUT_INVALID, CriterionBrief
from cv_worker.local_ai.citations import Quote
from cv_worker.local_ai.prompts import neutralized
from cv_worker.local_ai.supervisor import LocalAIError, ModelClient

SYSTEMONE_PATH = "/v1/systemone"
# The runtime returns softmax probabilities; float rounding may move their sum this far.
SUM_TOLERANCE = Decimal("0.00001")


class Ai2Decision(ClosedModel):
    level: int | None
    probabilities: dict[str, float] | None
    p_max: float | None
    margin: float | None
    reason: Literal["scored", "no_quotes", "low_confidence"]


NO_QUOTES = Ai2Decision(level=None, probabilities=None, p_max=None, margin=None, reason="no_quotes")


def ai2_state(criterion: CriterionBrief, quotes: Sequence[Quote]) -> str:
    state = json.dumps(
        {
            "criterion": {"title": criterion.title, "description": criterion.description},
            "validated_quotes": [quote.text for quote in quotes],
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
    return admitted_choice(_answer(body), settings.ai2_min_probability, settings.ai2_min_margin)
