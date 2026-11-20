"""AI 1: reads the redacted CV against the rubric and writes quotes, keywords and explanations.

It never scores. Its quotes are claims until citations.locate finds them verbatim.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from uuid import UUID

from cv_foundation.rubric_contracts import Key, LevelAnchor
from cv_foundation.settings import ClosedModel, LocalAISettings
from pydantic import Field, StrictInt, StrictStr, ValidationError, model_validator

from cv_worker.local_ai import prompts
from cv_worker.local_ai.citations import REDACTED
from cv_worker.local_ai.prompts import neutralized
from cv_worker.local_ai.supervisor import INPUT_TOO_LONG, LocalAIError, ModelClient

CHAT_PATH = "/v1/chat/completions"
OUTPUT_INVALID = "AI_OUTPUT_INVALID"


class CriterionBrief(ClosedModel):
    key: Key
    title: StrictStr = Field(min_length=1)
    description: StrictStr
    levels: list[LevelAnchor]
    evidence_requirement: StrictStr

    @model_validator(mode="after")
    def _five_levels(self) -> CriterionBrief:
        if sorted(anchor.level for anchor in self.levels) != [1, 2, 3, 4, 5]:
            raise ValueError("CRITERION_LEVELS_INVALID")
        return self

    def anchors(self) -> dict[str, str]:
        """Level descriptions keyed "1".."5", in level order."""
        ordered = sorted(self.levels, key=lambda anchor: anchor.level)
        return {str(anchor.level): anchor.description for anchor in ordered}


class ReviewedFact(ClosedModel):
    """A reviewed CV fact; offsets are in the redacted page text (citations.redacted_span)."""

    review_id: UUID
    page: StrictInt = Field(ge=1)
    start: StrictInt = Field(ge=0)
    end: StrictInt

    @model_validator(mode="after")
    def _ordered(self) -> ReviewedFact:
        if self.end <= self.start:
            raise ValueError("SPAN_EMPTY")
        return self


class EvaluationInput(ClosedModel):
    position_title: StrictStr
    jd_text: StrictStr
    criteria: list[CriterionBrief] = Field(min_length=1)
    # Page texts after citations.redact_pages; index i holds page i + 1.
    pages: list[StrictStr]
    # Only used to suggest citations; AI 1 never sees them.
    reviewed_facts: list[ReviewedFact] = Field(default_factory=list)

    @model_validator(mode="after")
    def _unique_keys(self) -> EvaluationInput:
        keys = [criterion.key for criterion in self.criteria]
        if len(set(keys)) != len(keys):
            raise ValueError("CRITERION_DUPLICATE")
        return self


class Ai1Quote(ClosedModel):
    page: StrictInt
    text: StrictStr


class Ai1Criterion(ClosedModel):
    criterion_key: StrictStr
    jd_keywords: list[StrictStr]
    quotes: list[Ai1Quote]
    explanation_vi: StrictStr


class Ai1Output(ClosedModel):
    criteria: list[Ai1Criterion]
    summary_vi: StrictStr
    verify_items_vi: list[StrictStr]
    interview_questions_vi: list[StrictStr]


def _strings(max_items: int) -> dict[str, object]:
    return {"type": "array", "items": {"type": "string"}, "maxItems": max_items}


def ai1_schema(inp: EvaluationInput, settings: LocalAISettings) -> dict[str, object]:
    bounds = prompts.AI1_BOUNDS
    keys = [criterion.key for criterion in inp.criteria]
    quote = {
        "type": "object",
        "properties": {
            "page": {"type": "integer", "minimum": 1},
            "text": {"type": "string", "maxLength": bounds.quote_characters},
        },
        "required": ["page", "text"],
        "additionalProperties": False,
    }
    criterion = {
        "type": "object",
        "properties": {
            "criterion_key": {"type": "string", "enum": keys},
            "jd_keywords": _strings(bounds.jd_keywords),
            "quotes": {
                "type": "array",
                "items": quote,
                "maxItems": settings.quotes_per_criterion,
            },
            "explanation_vi": {"type": "string", "maxLength": bounds.explanation_characters},
        },
        "required": ["criterion_key", "jd_keywords", "quotes", "explanation_vi"],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {
            "criteria": {
                "type": "array",
                "items": criterion,
                "minItems": len(keys),
                "maxItems": len(keys),
            },
            "summary_vi": {"type": "string"},
            "verify_items_vi": _strings(bounds.verify_items),
            "interview_questions_vi": _strings(bounds.interview_questions),
        },
        "required": ["criteria", "summary_vi", "verify_items_vi", "interview_questions_vi"],
        "additionalProperties": False,
    }


def ai1_user_message(inp: EvaluationInput) -> str:
    """The user turn. Every text that comes from the CV, the JD or the rubric is neutralized."""
    criteria = "\n".join(
        prompts.AI1_CRITERION_TEMPLATE.format(
            key=criterion.key,
            title=neutralized(criterion.title),
            description=neutralized(criterion.description),
            evidence=neutralized(criterion.evidence_requirement),
            levels="\n".join(
                prompts.AI1_LEVEL_TEMPLATE.format(level=level, description=neutralized(text))
                for level, text in criterion.anchors().items()
            ),
        )
        for criterion in inp.criteria
    )
    pages = "\n\n".join(
        prompts.AI1_PAGE_TEMPLATE.format(page=number, text=neutralized(text))
        for number, text in enumerate(inp.pages, start=1)
    )
    return prompts.AI1_USER_TEMPLATE.format(
        position=neutralized(inp.position_title),
        jd=neutralized(inp.jd_text),
        criteria=criteria,
        redacted=REDACTED,
        pages=pages,
    )


def ai1_request(inp: EvaluationInput, settings: LocalAISettings) -> dict[str, object]:
    """The chat request: greedy decoding, fixed seed, thinking off, strict JSON schema."""
    return {
        "messages": [
            {"role": "system", "content": prompts.AI1_SYSTEM_PROMPT},
            {"role": "user", "content": ai1_user_message(inp)},
        ],
        "temperature": 0,
        "top_k": 1,
        "seed": prompts.AI1_SEED,
        "max_tokens": settings.ai1_max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "ai1", "strict": True, "schema": ai1_schema(inp, settings)},
        },
    }


def _prompt_tokens(body: Mapping[str, object]) -> int | None:
    usage = body.get("usage")
    tokens = usage.get("prompt_tokens") if isinstance(usage, dict) else None
    return tokens if isinstance(tokens, int) and not isinstance(tokens, bool) else None


def _content(body: Mapping[str, object], settings: LocalAISettings) -> str:
    choices = body.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        raise LocalAIError(OUTPUT_INVALID)
    first: dict[str, object] = choices[0]
    message = first.get("message")
    # A cut-off answer is not valid JSON in the best case and a truncated list in the worst.
    if first.get("finish_reason") == "length":
        # Cut off by the context rather than by max_tokens: the input left too little room.
        prompt = _prompt_tokens(body)
        if prompt is not None and prompt + settings.ai1_max_tokens > settings.ai1_context_tokens:
            raise LocalAIError(INPUT_TOO_LONG)
        raise LocalAIError(OUTPUT_INVALID)
    if not isinstance(message, dict):
        raise LocalAIError(OUTPUT_INVALID)
    content = message.get("content")
    if not isinstance(content, str):
        raise LocalAIError(OUTPUT_INVALID)
    return content


def check_output(output: Ai1Output, inp: EvaluationInput, settings: LocalAISettings) -> None:
    """Re-check every bound after parsing; the grammar may skip maxItems or maxLength."""
    bounds = prompts.AI1_BOUNDS
    keys = [criterion.criterion_key for criterion in output.criteria]
    expected = [criterion.key for criterion in inp.criteria]
    if len(set(keys)) != len(keys) or set(keys) != set(expected):
        raise LocalAIError(OUTPUT_INVALID)
    for criterion in output.criteria:
        if (
            len(criterion.jd_keywords) > bounds.jd_keywords
            or len(criterion.quotes) > settings.quotes_per_criterion
            or len(criterion.explanation_vi) > bounds.explanation_characters
            or any(
                quote.page < 1 or len(quote.text) > bounds.quote_characters
                for quote in criterion.quotes
            )
        ):
            raise LocalAIError(OUTPUT_INVALID)
    if (
        len(output.verify_items_vi) > bounds.verify_items
        or len(output.interview_questions_vi) > bounds.interview_questions
    ):
        raise LocalAIError(OUTPUT_INVALID)


def parse_output(content: str, inp: EvaluationInput, settings: LocalAISettings) -> Ai1Output:
    try:
        output = Ai1Output.model_validate(json.loads(content), strict=True)
    except (ValueError, RecursionError, ValidationError):
        raise LocalAIError(OUTPUT_INVALID) from None
    check_output(output, inp, settings)
    return output


def run_ai1(client: ModelClient, inp: EvaluationInput, settings: LocalAISettings) -> Ai1Output:
    body = client.post(CHAT_PATH, ai1_request(inp, settings), settings.request_timeout_ms / 1000)
    return parse_output(_content(body, settings), inp, settings)
