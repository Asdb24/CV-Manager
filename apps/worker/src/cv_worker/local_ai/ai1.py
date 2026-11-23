"""AI 1: reads the redacted CV against the rubric and writes quotes, keywords and explanations.

It never scores. Its quotes are claims until citations.locate finds them verbatim, and the
status it gives a criterion is checked against them (pipeline.criterion_status).
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from typing import Any, Literal, NamedTuple, get_args
from uuid import UUID

from cv_foundation.ai_proposal_contracts import AiEvidenceKind
from cv_foundation.rubric_contracts import Key, LevelAnchor
from cv_foundation.settings import ClosedModel, LocalAISettings
from pydantic import Field, StrictInt, StrictStr, ValidationError, model_validator

from cv_worker.local_ai import prompts
from cv_worker.local_ai.citations import REDACTED, Quote, as_ai1_reads, locate, normalize
from cv_worker.local_ai.prompts import neutralized, restored
from cv_worker.local_ai.supervisor import INPUT_TOO_LONG, LocalAIError, ModelClient

CHAT_PATH = "/v1/chat/completions"
OUTPUT_INVALID = "AI_OUTPUT_INVALID"
# What AI 1 may say a CV shows for a criterion; UNKNOWN is the worker's, never AI 1's.
Ai1Status = Literal["MATCH", "PARTIAL", "NOT_SHOWN"]
AI1_STATUSES: tuple[str, ...] = get_args(Ai1Status)
EVIDENCE_KINDS: tuple[str, ...] = get_args(AiEvidenceKind)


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
    kind: AiEvidenceKind


class Ai1Criterion(ClosedModel):
    criterion_key: StrictStr
    jd_keywords: list[StrictStr]
    quotes: list[Ai1Quote]
    status: Ai1Status
    explanation_vi: StrictStr
    missing_vi: StrictStr


class Ai1Output(ClosedModel):
    criteria: list[Ai1Criterion]
    summary_vi: StrictStr
    verify_items_vi: list[StrictStr]
    interview_questions_vi: list[StrictStr]


# The JSON schema patterns of AI 1's strings; compact_grammar knows exactly these two. Text
# shown to staff (explanations, summary, items, keywords) holds no control character, so no raw
# line break or tab reaches the screen, and none of the answer's own syntax: no backslash,
# brace, bracket, underscore (of a field name or criterion key), "=", "`" or "|". With those
# allowed, m2-v6 wrote the syntax it wanted next into the string it was in (r3: "…của tiêu chí
# này. verify_items_vi=[", "…lớn.},{", the keys python_backend, database_sql as items,
# "}]}]}`.json` (Note: …"); refused, the closing quote is the nearest token the grammar allows.
# Nor CJK, kana or hangul: the model drifted into Chinese mid-word (r3, cv02: two Chinese
# characters after "được"). A quote keeps every printable character, and may hold a line break
# or a tab (written as the JSON escapes n and t): a passage may run on over the next line of
# the page (citations.locate).
TEXT_PATTERN = (
    r"^[^\x00-\x1f\x7f\\_{}\[\]`|=\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f"
    r"\uff00-\uffef]*$"
)
QUOTE_PATTERN = r"^[^\x00-\x08\x0b-\x1f\x7f]*$"


def _text(max_length: int, min_length: int = 0) -> dict[str, object]:
    return {
        "type": "string",
        "minLength": min_length,
        "maxLength": max_length,
        "pattern": TEXT_PATTERN,
    }


def _strings(max_items: int, max_length: int, min_length: int) -> dict[str, object]:
    return {"type": "array", "items": _text(max_length, min_length), "maxItems": max_items}


def _choice(values: Sequence[str]) -> dict[str, object]:
    return {"type": "string", "enum": list(values)}


def criterion_schema(
    key: str, settings: LocalAISettings, *, quoted: bool = False
) -> dict[str, object]:
    """One criterion of an answer, pinned to `key`. The quotes come before the status and the
    status before the texts that explain it, so AI 1 has written its evidence before it says
    what that evidence shows. `quoted` asks for at least one quote (repair_request)."""
    bounds = prompts.AI1_BOUNDS
    quote = {
        "type": "object",
        "properties": {
            "page": {"type": "integer", "minimum": 1},
            "text": {
                "type": "string",
                "minLength": 1,
                "maxLength": bounds.quote_characters,
                "pattern": QUOTE_PATTERN,
            },
            "kind": _choice(EVIDENCE_KINDS),
        },
        "required": ["page", "text", "kind"],
        "additionalProperties": False,
    }
    quotes: dict[str, object] = {
        "type": "array",
        "items": quote,
        "maxItems": settings.quotes_per_criterion,
    }
    if quoted:
        quotes["minItems"] = 1
    properties: dict[str, object] = {
        "criterion_key": {"type": "string", "const": key},
        "jd_keywords": _strings(bounds.jd_keywords, bounds.keyword_characters, 1),
        "quotes": quotes,
        "status": _choice(AI1_STATUSES),
        "explanation_vi": _text(bounds.explanation_characters),
        "missing_vi": _text(bounds.missing_characters),
    }
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def closing_properties() -> dict[str, object]:
    """The part only the last request of a CV asks for."""
    bounds = prompts.AI1_BOUNDS
    return {
        "summary_vi": _text(bounds.summary_characters),
        "verify_items_vi": _strings(
            bounds.verify_items, bounds.item_characters, bounds.item_min_characters
        ),
        "interview_questions_vi": _strings(
            bounds.interview_questions, bounds.item_characters, bounds.item_min_characters
        ),
    }


def ai1_schema(
    inp: EvaluationInput,
    settings: LocalAISettings,
    keys: Sequence[str] | None = None,
    *,
    closing: bool = True,
    quoted: bool = False,
) -> dict[str, object]:
    """The answer for `keys` (all criteria by default). Only the closing request of a CV also
    asks for the summary, the items to verify and the interview questions; a repair request
    (`quoted`) asks for at least one quote per criterion.

    Every position of `criteria` is pinned to its key, in group order (`prefixItems`, each with
    a `const` key), so the grammar allows each requested criterion exactly once and no other:
    the prompt shows the whole rubric to every group, and a key enum alone would let a later
    group write a criterion twice and lose the CV. The request carries this schema as the
    grammar of its compact JSON (compact_grammar), which turns `prefixItems` into a fixed
    sequence and refuses `items` beside it."""
    wanted = [criterion.key for criterion in inp.criteria] if keys is None else list(keys)
    properties: dict[str, object] = {
        "criteria": {
            "type": "array",
            "prefixItems": [criterion_schema(key, settings, quoted=quoted) for key in wanted],
            "minItems": len(wanted),
            "maxItems": len(wanted),
        }
    }
    if closing:
        properties |= closing_properties()
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def schema_keys(schema: Mapping[str, object]) -> list[str]:
    """The criteria keys an AI 1 request schema asks for, in order (ai1_schema)."""
    properties: Any = schema["properties"]
    items = properties["criteria"]["prefixItems"]
    return [str(item["properties"]["criterion_key"]["const"]) for item in items]


# One character inside a JSON string, in llama.cpp grammar (GBNF) form, per string pattern: as
# llama.cpp's own json-schema-to-grammar has it, with fewer escapes. Display text has only \"
# (no backslash, no line break, no \uXXXX) and none of the characters TEXT_PATTERN refuses. A
# quote also has \\, \n and \t: m2-v5 refused the last two, and the model, still writing the
# line break of a passage over two lines, wrote \\n instead (a real backslash and n, which no
# page holds; r2: both quotes of cv03 lost). Every escape is two characters that maxLength
# counts as one.
GBNF_CHAR = (
    r'[^"\\\x7F\x00-\x1F_{}\[\]`|=\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f'
    r'\uff00-\uffef] | "\\" ["]'
)
GBNF_QUOTE_CHAR = r'[^"\\\x7F\x00-\x1F] | "\\" ["\\nt]'
# The character rule of each string pattern: its name and body.
_GBNF_CHARS = {TEXT_PATTERN: ("char", GBNF_CHAR), QUOTE_PATTERN: ("quote-char", GBNF_QUOTE_CHAR)}


class _Literal(NamedTuple):
    text: str


type _Part = _Literal | str


def _gbnf_literal(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _gbnf_sequence(parts: Sequence[_Part]) -> str:
    """The parts in order, adjacent literals joined into one."""
    out: list[str] = []
    pending = ""
    for part in parts:
        if isinstance(part, _Literal):
            pending += part.text
            continue
        if pending:
            out.append(_gbnf_literal(pending))
            pending = ""
        out.append(part)
    if pending:
        out.append(_gbnf_literal(pending))
    return " ".join(out)


class _Gbnf:
    """GBNF for the JSON schema subset ai1_schema uses, with no whitespace between tokens."""

    def __init__(self) -> None:
        self.rules: dict[str, str] = {}

    def _string(self, schema: Mapping[str, Any]) -> str:
        most, least = schema.get("maxLength"), schema.get("minLength", 0)
        if not (
            isinstance(most, int)
            and isinstance(least, int)
            and not isinstance(most, bool)
            and not isinstance(least, bool)
            and 0 <= least <= most
        ):
            raise ValueError("GRAMMAR_STRING_UNBOUNDED")
        pattern = schema.get("pattern")
        if pattern not in _GBNF_CHARS:
            raise ValueError("GRAMMAR_STRING_PATTERN")
        char, body = _GBNF_CHARS[pattern]
        self.rules[char] = body
        name = f"{char.removesuffix('char')}string-{least}-{most}"
        self.rules[name] = f'"\\"" {char}{{{least},{most}}} "\\""'
        return name

    def _object(self, schema: Mapping[str, Any]) -> list[_Part]:
        properties: Mapping[str, Any] = schema["properties"]
        if schema.get("additionalProperties") is not False or list(
            schema.get("required", [])
        ) != list(properties):
            raise ValueError("GRAMMAR_OBJECT_OPEN")
        parts: list[_Part] = [_Literal("{")]
        for index, (name, sub) in enumerate(properties.items()):
            parts.append(_Literal(("," if index else "") + json.dumps(name) + ":"))
            parts += self.value(sub)
        return [*parts, _Literal("}")]

    def _array(self, schema: Mapping[str, Any]) -> list[_Part]:
        if "prefixItems" in schema:
            fixed: Sequence[Mapping[str, Any]] = schema["prefixItems"]
            if "items" in schema or not (
                schema.get("minItems") == schema.get("maxItems") == len(fixed)
            ):
                raise ValueError("GRAMMAR_ARRAY_UNPINNED")
            parts: list[_Part] = [_Literal("[")]
            for index, item in enumerate(fixed):
                parts += [_Literal(","), *self.value(item)] if index else self.value(item)
            return [*parts, _Literal("]")]
        most, least = schema.get("maxItems"), schema.get("minItems", 0)
        if not (
            isinstance(most, int)
            and isinstance(least, int)
            and not isinstance(most, bool)
            and not isinstance(least, bool)
            and 0 <= least <= most
        ):
            raise ValueError("GRAMMAR_ARRAY_UNBOUNDED")
        if most == 0:
            return [_Literal("[]")]
        one = _gbnf_sequence(self.value(schema["items"]))
        more = f' ( "," {one} ){{{max(least - 1, 0)},{most - 1}}}' if most > 1 else ""
        items = f"( {one}{more} )"
        return [_Literal("["), items if least else f"{items}?", _Literal("]")]

    def value(self, schema: Mapping[str, Any]) -> list[_Part]:
        if "const" in schema:
            return [_Literal(json.dumps(schema["const"], ensure_ascii=False))]
        kind = schema.get("type")
        if kind == "string" and "enum" in schema:
            values = schema["enum"]
            if (
                set(schema) != {"type", "enum"}
                or not values
                or not all(isinstance(value, str) and value for value in values)
            ):
                raise ValueError("GRAMMAR_ENUM_INVALID")
            choices = " | ".join(_gbnf_literal(json.dumps(value)) for value in values)
            return [f"( {choices} )"]
        if kind == "object":
            return self._object(schema)
        if kind == "array":
            return self._array(schema)
        if kind == "string":
            return [self._string(schema)]
        if kind == "integer" and schema.get("minimum") == 1 and len(schema) == 2:
            self.rules["positive-integer"] = "[1-9] [0-9]{0,15}"
            return ["positive-integer"]
        raise ValueError("GRAMMAR_SCHEMA_UNSUPPORTED")


def compact_grammar(schema: Mapping[str, Any]) -> str:
    """The llama.cpp grammar of `schema` written as compact JSON: the schema's keys in its
    order, no whitespace outside strings, every string and list within its limit.

    The server's own json_schema grammar allows a newline and up to 20 spaces between any two
    tokens, and the model indents (measured: a quarter to a third of the tokens of an answer);
    this grammar allows none. Only the subset ai1_schema uses is supported (closed objects with
    every property required, pinned or bounded arrays, bounded strings of TEXT_PATTERN or
    QUOTE_PATTERN, string enums, constants, integers from 1); anything else raises
    ValueError."""
    gbnf = _Gbnf()
    root = _gbnf_sequence(gbnf.value(schema))
    rules = [f"root ::= {root}", *(f"{name} ::= {body}" for name, body in gbnf.rules.items())]
    return "\n".join(rules) + "\n"


def largest_answer(schema: Mapping[str, Any], page: int = 1) -> object:
    """The longest value the schema allows: every string at its maxLength, every list at its
    maxItems, the longest choice of an enum, and `page` (the CV's page count) for a page."""
    if "const" in schema:
        return schema["const"]
    kind = schema.get("type")
    if kind == "object":
        return {name: largest_answer(sub, page) for name, sub in schema["properties"].items()}
    if kind == "array":
        if "prefixItems" in schema:
            return [largest_answer(item, page) for item in schema["prefixItems"]]
        return [largest_answer(schema["items"], page)] * schema["maxItems"]
    if kind == "string" and "enum" in schema:
        return max(schema["enum"], key=len)
    if kind == "string":
        return "x" * schema["maxLength"]
    return page


def _compact(value: object) -> int:
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


def _largest_criterion(key: str, pages: int, settings: LocalAISettings) -> int:
    """Characters of the longest criterion object the grammar allows for `key`."""
    return _compact(largest_answer(criterion_schema(key, settings), max(pages, 1)))


def _largest_closing() -> int:
    """Characters of the longest answer frame: no criteria, the closing part at its limits."""
    closing: Any = largest_answer({"type": "object", "properties": closing_properties()})
    return _compact({"criteria": [], **closing})


def criterion_groups(inp: EvaluationInput, settings: LocalAISettings) -> list[list[str]]:
    """Criteria keys split, in rubric order, into requests whose largest possible answer fits
    ai1_max_tokens at prompts.CHARS_PER_TOKEN characters per token.

    One request for every criterion is cut off for a rich CV or a long rubric (a rubric may
    have up to `rubric_criteria_limit` criteria), and a cut-off answer loses the whole CV. Each
    group keeps room for the closing part, so any group may be the last one. A criterion that
    does not fit even alone still gets a request of its own. Any rubric size is accepted: a
    group adds its own answer and almost no prompt reading (ai1_request), and the CV's time
    budget grows with its groups and criteria (LocalAISettings.task_budget_ms).

    "Fits" holds as far as the ratio does: the size is that of compact JSON (the grammar allows
    no other, compact_grammar) with every string at its maxLength, each character counted once
    (an escape is two), and the ratio is a measured lower bound with a margin, not a property of
    the tokenizer (prompts)."""
    return _grouped_keys([criterion.key for criterion in inp.criteria], len(inp.pages), settings)


def _grouped_keys(keys: Sequence[str], pages: int, settings: LocalAISettings) -> list[list[str]]:
    budget = settings.ai1_max_tokens * prompts.CHARS_PER_TOKEN - _largest_closing()
    groups: list[list[str]] = []
    used = 0.0
    for key in keys:
        # Plus one for the comma between two criteria.
        size = _largest_criterion(key, pages, settings) + 1
        if groups and used + size <= budget:
            groups[-1].append(key)
            used += size
        else:
            groups.append([key])
            used = size
    return groups


def ai1_context_message(inp: EvaluationInput) -> str:
    """The first user turn: position, JD and rubric, identical for every CV of one position.
    Every text that comes from the JD or the rubric is neutralized. The level descriptions
    come in level order, without their numbers (prompts.AI1_CRITERION_TEMPLATE)."""
    criteria = "\n".join(
        prompts.AI1_CRITERION_TEMPLATE.format(
            key=criterion.key,
            title=neutralized(criterion.title),
            description=neutralized(criterion.description),
            evidence=neutralized(criterion.evidence_requirement),
            levels="\n".join(
                prompts.AI1_LEVEL_TEMPLATE.format(description=neutralized(text))
                for text in criterion.anchors().values()
            ),
        )
        for criterion in inp.criteria
    )
    return prompts.AI1_CONTEXT_TEMPLATE.format(
        position=neutralized(inp.position_title), jd=neutralized(inp.jd_text), criteria=criteria
    )


def ai1_cv_message(inp: EvaluationInput) -> str:
    """The last user turn: only the redacted CV pages, without the candidate's name heading
    and the values of personal attribute lines (citations.as_ai1_reads), neutralized."""
    pages = "\n\n".join(
        prompts.AI1_PAGE_TEMPLATE.format(page=number, text=neutralized(text))
        for number, text in enumerate(as_ai1_reads(inp.pages), start=1)
    )
    return prompts.AI1_CV_TEMPLATE.format(redacted=REDACTED, pages=pages)


def ai1_request(
    inp: EvaluationInput,
    settings: LocalAISettings,
    keys: Sequence[str] | None = None,
    *,
    closing: bool = True,
    quoted: bool = False,
) -> dict[str, object]:
    """The chat request for `keys`: greedy decoding, fixed seed, thinking off, and the grammar
    of the schema's compact JSON (compact_grammar). Without `keys` it is the first request of
    ai1_requests. A repair request (`quoted`, repair_request) has this grammar and one more user
    turn after the CV.

    Everything before the CV turn depends only on the position and rubric (ai1_shared_part).
    The messages are the same for every group of one CV; only the grammar differs. The request
    asks the server to reuse its cached prompt. The pinned server restores a hybrid model such
    as Qwen3.5 only from a checkpoint: the next CV of the position reuses the one at the start
    of its last user turn and reads only its CV turn; the next group of the same CV, whose
    prompt is the same text, reuses all of it but the last few tokens (measured on b11681:
    4 tokens, under 0.2 s), so a group adds its own answer and almost no prompt reading
    (prompts, supervisor.server_options)."""
    if keys is None:
        return ai1_requests(inp, settings)[0]
    schema = ai1_schema(inp, settings, keys, closing=closing, quoted=quoted)
    return {
        "messages": [
            {"role": "system", "content": prompts.ai1_system_prompt(settings.quotes_per_criterion)},
            {"role": "user", "content": ai1_context_message(inp)},
            {"role": "user", "content": ai1_cv_message(inp)},
        ],
        "temperature": 0,
        "top_k": 1,
        "seed": prompts.AI1_SEED,
        "max_tokens": settings.ai1_max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
        "grammar": compact_grammar(schema),
        "cache_prompt": True,
    }


def ai1_requests(inp: EvaluationInput, settings: LocalAISettings) -> list[dict[str, object]]:
    """One request per criterion group, in order; only the last asks for the closing part."""
    groups = criterion_groups(inp, settings)
    return [
        ai1_request(inp, settings, keys, closing=index == len(groups) - 1)
        for index, keys in enumerate(groups)
    ]


def task_budget_ms(inp: EvaluationInput, settings: LocalAISettings) -> int:
    """The CV's time budget: a base, plus a share per AI 1 request and one per criterion."""
    return settings.task_budget_ms(len(criterion_groups(inp, settings)), len(inp.criteria))


def ai1_shared_part(inp: EvaluationInput) -> str:
    """What the AI 1 requests of this position and rubric have in common before the CV turn
    (the system prompt is the same for all, the schema follows the criteria keys): two inputs
    with the same value reuse each other's cached prompt prefix."""
    return ai1_context_message(inp)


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


class Ai1Part(ClosedModel):
    """The answer to a request that is not the closing one."""

    criteria: list[Ai1Criterion]


def _check_criteria(
    criteria: Sequence[Ai1Criterion], expected: Sequence[str], settings: LocalAISettings
) -> None:
    bounds = prompts.AI1_BOUNDS
    # Each requested key once, in the order the schema pins (ai1_schema).
    if [criterion.criterion_key for criterion in criteria] != list(expected):
        raise LocalAIError(OUTPUT_INVALID)
    for criterion in criteria:
        if (
            len(criterion.jd_keywords) > bounds.jd_keywords
            or any(len(word) > bounds.keyword_characters for word in criterion.jd_keywords)
            or len(criterion.quotes) > settings.quotes_per_criterion
            or len(criterion.explanation_vi) > bounds.explanation_characters
            or len(criterion.missing_vi) > bounds.missing_characters
            or any(
                quote.page < 1 or len(quote.text) > bounds.quote_characters
                for quote in criterion.quotes
            )
        ):
            raise LocalAIError(OUTPUT_INVALID)


def _check_closing(output: Ai1Output) -> None:
    bounds = prompts.AI1_BOUNDS
    items = [*output.verify_items_vi, *output.interview_questions_vi]
    if (
        len(output.summary_vi) > bounds.summary_characters
        or len(output.verify_items_vi) > bounds.verify_items
        or len(output.interview_questions_vi) > bounds.interview_questions
        or any(len(item) > bounds.item_characters for item in items)
    ):
        raise LocalAIError(OUTPUT_INVALID)


def check_output(output: Ai1Output, inp: EvaluationInput, settings: LocalAISettings) -> None:
    """Re-check every bound after parsing; the grammar may skip maxItems or maxLength."""
    _check_criteria(output.criteria, [criterion.key for criterion in inp.criteria], settings)
    _check_closing(output)


# A display text that ends this close to its limit was ended by it, unless it ends a sentence.
# The grammar closes a string at maxLength, and the model then drops what does not fit: a word,
# or the space before one whose token with the space is too long (r2, cv05: "...trong các dựán"
# at 300 of 300; with two characters left the token " án" did not fit and "án" did). A Qwen3.5
# token of Vietnamese text is rarely longer than this.
CUT_MARGIN = 12
# A text that ends a sentence this close to its limit was ended by it too: with fewer
# characters left than the next word's token, the model closes with a full stop (r3, T03: the
# summary ended "…hay vận hành hệ." at 498 of 500).
END_MARGIN = 4
_SENTENCE_ENDS = (".", "!", "?", "…")
_SENTENCE_END = re.compile(r"[.!?…](?=\s)")
# What a display text cut short in mid-phrase ends with (r3-long: "…việc viết/").
_FRAGMENT_ENDS = ("/", ",", ";", ":", "(", "-", "–", "—", "=", "+", "&")


def fitted(text: str, limit: int) -> str:
    """Display text on one line (whitespace runs collapsed, the grammar allows no line break
    anyway). One its limit cut off ends at its last whole sentence when that keeps at least
    half of it, else at its last whole word followed by "…". A text without a letter ("," in
    r2) is no text and becomes empty. Never used on quotes: they must stay verbatim."""
    text = " ".join(text.split())
    if not _worded(text):
        return ""
    if len(text) < limit - CUT_MARGIN or (
        text.endswith(_SENTENCE_ENDS) and len(text) < limit - END_MARGIN
    ):
        return text
    ends = [match.end() for match in _SENTENCE_END.finditer(text)]
    if ends and ends[-1] >= len(text) // 2:
        return text[: ends[-1]]
    if text.endswith(_SENTENCE_ENDS):
        # One sentence, ended by the limit: what is left is the most there is.
        return text
    return _ellipsized(text)


def _ellipsized(text: str) -> str:
    """The text up to its last whole word, followed by "…"."""
    space = text.rfind(" ")
    if space <= 0:
        return text
    return text[:space].rstrip(" ,;:-–—(/") + "…"


def _worded(text: str) -> bool:
    return any(char.isalpha() for char in text)


# A rubric level named in AI 1's own text: AI 1 does not score, and such a level may contradict
# the one AI 2 gives. Three forms, each counted once where it starts:
# - "mức" and a level number ("mức 3", "Mức4", "mức 3-4"). A level is 1 to 5 on its own: a
#   longer or decimal number, or one with a unit, a range with one too ("vượt mức 5 năm yêu
#   cầu", "mức 30%", "vượt trên mức 3-5 năm" in r3), is an amount;
# - "mức" and a word that ranks ("mức cao nhất", "mức cơ bản");
# - "mức" right after a verb that places the candidate ("phù hợp mức thiết kế cho một dịch vụ",
#   "đạt mức"; r2 had three such texts, none with a number).
# "mức độ" ("mức độ tự chủ") is a degree, not a level. scripts/ai_check counts the same
# pattern in what is left (level_text_flags).
LEVEL_UNITS = r"năm|tháng|tuần|ngày|giờ|phút|giây|lần|người|triệu|nghìn|ngàn|tỷ|%"
LEVEL_WORDS = (
    r"cao|thấp|tối\s*đa|tối\s*thiểu|trung\s*bình|khá|giỏi|tốt|yếu|kém|cơ\s*bản|nâng\s*cao"
    r"|nhập\s*môn|chuyên\s*gia|chuyên\s*sâu"
)
LEVEL_VERBS = r"phù\s*hợp|đáp\s*ứng|đạt|thuộc|xếp|ở|vào|chấm"
LEVEL_TALK = re.compile(
    rf"(?<!\w)(?:{LEVEL_VERBS})\s+(?:với\s+)?m[ứu]c(?!\s*(?:độ|\d))(?!\w)"
    rf"|m[ứu]c\s*[1-5](?:\s*[-–]\s*\d+)?+(?![.,]?\d)(?!\s*(?:{LEVEL_UNITS})(?!\w))"
    rf"|m[ứu]c\s+(?:{LEVEL_WORDS})(?!\w)",
    re.IGNORECASE,
)
# The word "mức" before an amount ("vượt trên mức 3-5 năm yêu cầu", r3 T05 in Vietnamese; "ở
# mức 30%"): LEVEL_TALK does not take it for a level, but the prompt forbids the word, and the
# amount reads the same without it. It is dropped.
AMOUNT_LEVEL = re.compile(
    r"(?<!\w)m[ứu]c\s+(?=\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?"
    rf"\s*(?:{LEVEL_UNITS})(?!\w))",
    re.IGNORECASE,
)
# What the answer's syntax leaves in a display text once the grammar refuses its characters:
# a field name written as words ("verify items vi", r3: "verify_items_vi=["). The text is cut
# there.
FIELD_REMNANT = re.compile(
    r"(?<![^\W_])(?:verify[\s_]*items|interview[\s_]*questions|summary[\s_]*vi"
    r"|explanation[\s_]*vi|missing[\s_]*vi|criterion[\s_]*key|jd[\s_]*keywords)",
    re.IGNORECASE,
)
# A note about the writing itself (r3: "(140 ký tự) (thiếu khoảng cách) (sửa lại)", "(139 ký
# tự)", "(142)"): removed. A bare number in brackets is one only with one to three digits, so a
# year stays ("chứng chỉ AWS (2022)").
META_NOTE = re.compile(
    r"\s*\(\s*(?:\d{1,3}|[^()]*\bký\s*tự\b[^()]*|sửa\s*lại|đã\s*sửa|thiếu\s*khoảng\s*cách)\s*\)",
    re.IGNORECASE,
)
# A sentence about the answer itself rather than the CV (r3: "Note: The provided JSON
# structure above was a placeholder…", "Lưu ý: Do giới hạn ký tự và định dạng JSON…"): dropped.
# Only a sentence that names the answer is one: an English note, a placeholder, the character
# limit, "the provided JSON", "JSON structure above", "định dạng JSON của câu trả lời". JSON, a
# format or a validation in a statement about the CV is not ("API REST trả dữ liệu định dạng
# JSON", "middleware validate dữ liệu JSON", "cấu trúc JSON trả về của API", "(note)").
_META_SENTENCE = re.compile(
    r"(?<!\w)placeholder(?!\w)"
    r"|^\W*note\s*:"
    r"|giới\s*hạn\s*(?:số\s*)?(?:ký|kí)\s*tự|(?<!\w)character\s+limit(?!\w)"
    r"|(?<!\w)(?:the|this|my)\s+(?:provided\s+)?(?:JSON|answer)(?!\w)"
    r"|(?<!\w)(?:provided|above|following)\s+JSON(?!\w)"
    r"|(?<!\w)JSON\s+(?:structure|format|object|output)\s+(?:above|below)(?!\w)"
    r"|(?<!\w)(?:định\s*dạng|cấu\s*trúc)\s+JSON\s+(?:của|cho)\s+(?:câu\s*trả\s*lời|phản\s*hồi"
    r"|đầu\s*ra)(?!\w)",
    re.IGNORECASE,
)
# Characters TEXT_PATTERN refuses, for an answer the grammar did not hold to it: control
# characters and the scripts are removed (_REFUSED), the answer's syntax ends the text (_SYNTAX).
_REFUSED = re.compile(
    "[\x00-\x1f\x7f\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]"
)
_SYNTAX = re.compile(r"[\\_{}\[\]`|=]")
_FRAGMENT_CHARS = "".join(_FRAGMENT_ENDS) + " "
# Where a clause starts inside a sentence; a level named in the last clause is cut with it.
_CLAUSE = re.compile(r",\s+|;\s+|\s+(?:như|so với|theo|tương đương với|và đã|tuy nhiên)\s+")
# A clause cut keeps at least this much of its sentence; a shorter rest drops the sentence.
_CLAUSE_MIN = 20


def _sentences(text: str) -> list[str]:
    return [part for part in re.split(r"(?<=[.!?…])\s+", text) if part]


def _without_level(sentence: str) -> str | None:
    """The sentence without the clause that names a level, None when no such cut leaves
    enough of it, the sentence itself when it names none."""
    found = LEVEL_TALK.search(sentence)
    if found is None:
        return sentence
    starts = [m.start() for m in _CLAUSE.finditer(sentence, 0, found.start())]
    if not starts or starts[-1] < _CLAUSE_MIN or LEVEL_TALK.search(sentence, 0, starts[-1]):
        return None
    end = sentence[-1] if sentence.endswith(_SENTENCE_ENDS) else "."
    return sentence[: starts[-1]].rstrip(" ,;:–—-") + end


def shown(text: str, limit: int) -> str:
    """A display text as staff may see it, fitted to its limit (fitted) and then rid of what
    is no statement about the CV: the safety gate of the owner's spec
    (AI_CV_Intelligence_PRD_Chi_Tiet.md, bản 1.0, 21/11/2026, 19.1 step 8, 19.3).

    - CJK and control characters (an answer the grammar did not hold to it) are removed, and
      the text ends where the answer's syntax or a field name written as words starts
      (_SYNTAX, FIELD_REMNANT: r3 "…lớn.},{", "…này. verify_items_vi=[").
    - Notes about the writing (META_NOTE) and sentences about the answer's format are removed.
    - "mức" before an amount is dropped (AMOUNT_LEVEL: "vượt trên mức 3-5 năm" reads "vượt
      trên 3-5 năm").
    - A sentence naming a rubric level (LEVEL_TALK) loses the clause that names it, or is
      dropped when that clause is most of it; never the text's last sentence, so a text is
      never emptied for it (the counter then still sees it).
    - What is left and ends in mid-phrase ("…việc viết/") ends at its last whole sentence, or
      with "…" when it has none."""
    text = AMOUNT_LEVEL.sub("", _REFUSED.sub("", fitted(text, limit)))
    starts = [m.start() for m in (FIELD_REMNANT.search(text), _SYNTAX.search(text)) if m]
    cut = bool(starts)
    if starts:
        text = text[: min(starts)]
    text = " ".join(META_NOTE.sub("", text).split())
    kept: list[str] = []
    sentences = [s for s in _sentences(text) if not _META_SENTENCE.search(s)]
    for index, sentence in enumerate(sentences):
        clean = _without_level(sentence)
        if clean is None and (kept or index < len(sentences) - 1):
            continue
        kept.append(sentence if clean is None else clean)
    text = " ".join(kept).strip()
    if not _worded(text):
        return ""
    if cut or text.endswith(_FRAGMENT_ENDS):
        text = text.rstrip(_FRAGMENT_CHARS)
        if not text.endswith(_SENTENCE_ENDS):
            ends = [match.end() for match in _SENTENCE_END.finditer(text)]
            text = text[: ends[-1]] if ends else text + "…"
    return text if _worded(text) else ""


def _tidy_criterion(criterion: Ai1Criterion) -> Ai1Criterion:
    """Keywords without a letter or digit, or with the answer's syntax, dropped; the
    explanation and what is missing shown as staff may see them (shown)."""
    bounds = prompts.AI1_BOUNDS
    keywords = [" ".join(word.split()) for word in criterion.jd_keywords]
    return criterion.model_copy(
        update={
            "jd_keywords": [
                word
                for word in keywords
                if any(c.isalnum() for c in word) and not _SYNTAX.search(word)
            ],
            "explanation_vi": shown(criterion.explanation_vi, bounds.explanation_characters),
            "missing_vi": shown(criterion.missing_vi, bounds.missing_characters),
        }
    )


# Fewest words of an item to verify or an interview question: a Vietnamese word is one
# syllable, and no question or check is shorter than three ("Xác minh bằng cấp").
ITEM_MIN_WORDS = 3


def _items(items: Sequence[str]) -> list[str]:
    """Items fitted to their limit, each once. One is dropped when it is no sentence: without
    a letter or shorter than item_min_characters (r2, cv01: ","), fewer than ITEM_MIN_WORDS
    words (r3, cv02: the criterion keys; with "_" refused, a key may come as "python backend"),
    cut off in mid-phrase (r3-long: "Kiểm tra CV có ghi rõ việc viết/" four
    times), a repeat of an earlier one, or one that the safety gate would change (shown: the
    answer's syntax, a note on the writing or the format, a level). An item is one short
    sentence; mending one is guessing. Dropping such junk loses nothing a recruiter could use,
    while failing the CV for it would lose every other part of the answer."""
    bounds = prompts.AI1_BOUNDS
    out: list[str] = []
    seen: set[str] = set()
    for raw in items:
        item = AMOUNT_LEVEL.sub("", fitted(raw, bounds.item_characters))
        key = item.casefold()
        if (
            not _worded(item)
            or len(item) < bounds.item_min_characters
            or len(item.split()) < ITEM_MIN_WORDS
            or item.endswith(_FRAGMENT_ENDS)
            or shown(raw, bounds.item_characters) != item
            or LEVEL_TALK.search(item)
            or key in seen
        ):
            continue
        seen.add(key)
        out.append(item)
    return out


def _tidy_closing(output: Ai1Output) -> Ai1Output:
    bounds = prompts.AI1_BOUNDS
    return output.model_copy(
        update={
            "criteria": [_tidy_criterion(criterion) for criterion in output.criteria],
            "summary_vi": shown(output.summary_vi, bounds.summary_characters),
            "verify_items_vi": _items(output.verify_items_vi),
            "interview_questions_vi": _items(output.interview_questions_vi),
        }
    )


def _validated[T: ClosedModel](model: type[T], content: str) -> T:
    try:
        return model.model_validate(json.loads(content), strict=True)
    except (ValueError, RecursionError, ValidationError):
        raise LocalAIError(OUTPUT_INVALID) from None


def parse_part(content: str, keys: Sequence[str], settings: LocalAISettings) -> Ai1Part:
    """The answer to a request for `keys` that is not the closing one, its bounds checked and
    its display text tidied (_tidy_criterion)."""
    part = _validated(Ai1Part, content)
    _check_criteria(part.criteria, keys, settings)
    return part.model_copy(update={"criteria": [_tidy_criterion(c) for c in part.criteria]})


def parse_closing(content: str, keys: Sequence[str], settings: LocalAISettings) -> Ai1Output:
    """The answer to the closing request for `keys`: those criteria and the closing part, its
    bounds checked and its display text tidied (_tidy_closing)."""
    output = _validated(Ai1Output, content)
    _check_criteria(output.criteria, keys, settings)
    _check_closing(output)
    return _tidy_closing(output)


def parse_output(content: str, inp: EvaluationInput, settings: LocalAISettings) -> Ai1Output:
    """A single answer for every criterion and the closing part."""
    return parse_closing(content, [criterion.key for criterion in inp.criteria], settings)


class CheckedQuotes(NamedTuple):
    """AI 1's quote claims for one criterion as citations.locate finds them."""

    # Located quotes, each with AI 1's evidence kind, a passage found again kept once.
    kept: list[Quote]
    # Claims that are not in the CV verbatim, as AI 1 wrote them.
    unfound: list[str]
    # A claim folded into another one (inner, outer), as the CV has them.
    repeated: list[tuple[str, str]]


def checked_quotes(claimed: Sequence[Ai1Quote], pages: Sequence[str]) -> CheckedQuotes:
    """The claims located in the CV. A quote is looked up as the CV has it, without the
    neutralized template markers. A passage found again, at the same place or as the same words
    elsewhere (a keyword the CV repeats), or found inside another quote of the same criterion
    (r3, T10: "Chạy test tự động trên GitHub Actions." beside the whole bullet that ends with it),
    is one piece of evidence and kept once, as the longer quote
    (AI_CV_Intelligence_PRD_Chi_Tiet.md, 10.5); it is no rejected claim, but it took the place of
    another quote (r4, T05 in English), so repair_ask asks again."""
    found: list[Quote] = []
    seen: dict[str, Quote] = {}
    unfound: list[str] = []
    repeated: list[tuple[str, str]] = []
    for claim in claimed:
        located = locate(restored(claim.text), pages, page=claim.page)
        if located is None:
            unfound.append(claim.text)
            continue
        words = normalize(located.text).casefold()
        if words in seen:
            repeated.append((located.text, seen[words].text))
            continue
        quote = Quote(**located.model_dump(), kind=claim.kind)
        seen[words] = quote
        found.append(quote)
    kept: list[Quote] = []
    for quote in found:
        outer = next(
            (
                other
                for other in found
                if other is not quote
                and other.page == quote.page
                and other.start <= quote.start
                and quote.end <= other.end
            ),
            None,
        )
        if outer is None:
            kept.append(quote)
        else:
            repeated.append((quote.text, outer.text))
    return CheckedQuotes(kept, unfound, repeated)


def validated_quotes(claimed: Sequence[Ai1Quote], pages: Sequence[str]) -> tuple[list[Quote], int]:
    """The located quotes (checked_quotes) and the number of claims that were not found."""
    checked = checked_quotes(claimed, pages)
    return checked.kept, len(checked.unfound)


def _mentions(text: str, word: str) -> bool:
    """Whether the normalized, casefolded `text` holds `word` as a whole word."""
    word = normalize(word).casefold()
    return len(word) >= 2 and re.search(rf"(?<!\w){re.escape(word)}(?!\w)", text) is not None


def _cv_words(text: str) -> str:
    return normalize(restored(text)).casefold()


def _strict_term(term: str) -> bool:
    """A name of three characters or fewer, or written in capitals only ("Go", "AI", "SQL",
    "REST"): in any case it is also an ordinary word or part of one ("go-live", "bất kỳ ai")."""
    letters = [char for char in term if char.isalpha()]
    return len(term) <= 3 or (bool(letters) and all(char.isupper() for char in letters))


def holds_term(text: str, term: str) -> bool:
    """Whether the CV text holds the name `term` as a whole word. A strict term (_strict_term)
    counts only as written, in capitals or with its first letter a capital ("Go", "GO"; "Git"
    for "git"; not "go" for "Go", nor "ai" for "AI") and never as part of a hyphenated word
    ("Go-live"); any other in any case ("python" for "Python")."""
    term = normalize(term)
    if len(term) < 2:
        return False
    if not _strict_term(term):
        return _mentions(_cv_words(text), term)
    text = normalize(restored(text))
    return any(
        re.search(rf"(?<!\w)(?<!\w-){re.escape(form)}(?!-\w)(?!\w)", text) is not None
        for form in {term, term.upper(), term[0].upper() + term[1:]}
    )


# A name of a tool, technology or standard in a criterion's own text: an ASCII word with a
# capital after its first letter or a digit ("PostgreSQL", "OAuth2", "JWT", "CI/CD"), or one
# that starts with a capital in mid-sentence ("Python", "Redis") and is no Vietnamese syllable
# written without marks: "Tham gia review code" starts a sentence, "Kinh nghiệm" may be a title
# named in a description (_SYLLABLE: an initial consonant, one to three vowels and a final).
_TERM = re.compile(r"(?<!\w)[A-Za-z][A-Za-z0-9+#./-]*[A-Za-z0-9+#](?!\w)")
_SENTENCE_START = re.compile(r"(?:^|[.!?])\s*$")
_SYLLABLE = re.compile(
    r"(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?[aeiouy]{1,3}(?:ch|nh|ng|[cmnpt])?"
)


def _named_terms(text: str) -> list[str]:
    terms: list[str] = []
    for match in _TERM.finditer(text):
        word = match.group()
        capital_inside = any(char.isupper() for char in word[1:])
        mid_sentence = (
            word[0].isupper()
            and not _SENTENCE_START.search(text[: match.start()])
            and not _SYLLABLE.fullmatch(word.casefold())
        )
        if capital_inside or any(char.isdigit() for char in word) or mid_sentence:
            terms.append(word)
    return terms


def _criterion_text(criterion: CriterionBrief) -> str:
    anchors = [anchor.description for anchor in criterion.levels]
    return "\n".join(
        [criterion.title, criterion.description, criterion.evidence_requirement, *anchors]
    )


def criterion_terms(inp: EvaluationInput) -> dict[str, list[str]]:
    """Per criterion, the names in its own text (title, description, evidence requirement, level
    descriptions) that no other criterion of the rubric names: "OAuth2" and "JWT" for one on
    authentication, not "API", which the criterion on API design names too. A CV that holds one
    mentions the criterion (repair_ask): r4-long, cv03, a criterion on authentication was
    NOT_SHOWN although the CV writes "đăng nhập bằng JWT", and AI 1 had named no JD keyword for
    it, so nothing asked again."""
    texts = {criterion.key: _criterion_text(criterion) for criterion in inp.criteria}
    out: dict[str, list[str]] = {}
    for key, text in texts.items():
        others = [_cv_words(other) for name, other in texts.items() if name != key]
        terms: list[str] = []
        for term in _named_terms(text):
            folded = term.casefold()
            if folded in (t.casefold() for t in terms):
                continue
            if not any(_mentions(other, term) for other in others):
                terms.append(term)
        out[key] = terms
    return out


def mentioned_terms(
    keywords: Sequence[str], named: Sequence[str], pages: Sequence[str]
) -> list[str]:
    """The JD keywords AI 1 named for a criterion and the criterion's own names
    (criterion_terms) that the CV holds as whole words (holds_term), each once, in that order.
    A short or all-capital name counts only as written (r5 review: "Go" is not "go-live", "AI"
    is not the pronoun "ai"), so a criterion the CV never shows is not asked again for it."""
    text = "\n".join(pages)
    found: list[str] = []
    for term in [*keywords, *named]:
        clean = " ".join(term.split())
        if holds_term(text, clean) and clean.casefold() not in (t.casefold() for t in found):
            found.append(clean)
    return found


# Most terms a repair request names for a criterion (repair_ask, "mentioned"): enough to point
# at the lines, short enough to stay a note.
MENTIONED_TERMS = 5
# Why a criterion is asked again (repair_ask).
RepairReason = Literal["unquoted", "mentioned", "recheck"]


class RepairAsk(ClosedModel):
    """One criterion to ask about again and what was wrong with its first answer."""

    key: StrictStr
    reason: RepairReason
    # mentioned: what the CV holds of the criterion (mentioned_terms).
    terms: list[StrictStr] = Field(default_factory=list)
    # recheck: the claims folded into another (inner, outer), and those not in the CV.
    repeated: list[tuple[StrictStr, StrictStr]] = Field(default_factory=list)
    unfound: list[StrictStr] = Field(default_factory=list)


def repair_ask(
    criterion: Ai1Criterion, named: Sequence[str], pages: Sequence[str]
) -> RepairAsk | None:
    """Whether AI 1 is asked about a criterion again, and why. The prompt asks for a quote of
    even weak evidence, an empty list only for a CV that never mentions the criterion, and a
    different passage in each quote. Asked again when:

    - unquoted: AI 1 says the CV shows the criterion (MATCH or PARTIAL) yet quotes nothing (r3,
      T05 in English: two such criteria became UNKNOWN, their evidence copied into the
      explanation instead);
    - mentioned: it says NOT_SHOWN with no quote, while the CV holds a JD keyword AI 1 named for
      the criterion or one of the criterion's own names (mentioned_terms; r3 and r4, T03: a CV
      that only lists keywords; r4, cv04: "Python (đang học)");
    - recheck: a claim is not in the CV or is part of another quote, so fewer passages than the
      quote cap are left (checked_quotes; r4, T05 in English:
      the third quote of a criterion was the end of its first one, the criterion kept two
      quotes and AI 2 could not decide where the CV it copied got level 3 from three)."""
    if not criterion.quotes:
        if criterion.status != "NOT_SHOWN":
            return RepairAsk(key=criterion.criterion_key, reason="unquoted")
        terms = mentioned_terms(criterion.jd_keywords, named, pages)
        if not terms:
            return None
        return RepairAsk(
            key=criterion.criterion_key, reason="mentioned", terms=terms[:MENTIONED_TERMS]
        )
    checked = checked_quotes(criterion.quotes, pages)
    if not (checked.unfound or checked.repeated):
        return None
    return RepairAsk(
        key=criterion.criterion_key,
        reason="recheck",
        repeated=checked.repeated,
        unfound=checked.unfound,
    )


def repair_plan(
    inp: EvaluationInput, settings: LocalAISettings, written: Sequence[Ai1Criterion]
) -> list[list[RepairAsk]]:
    """The criteria to ask about again (repair_ask), in rubric order, grouped as the first
    requests are (criterion_groups); one repair request per group."""
    named = criterion_terms(inp)
    asks = {
        ask.key: ask
        for criterion in written
        if (ask := repair_ask(criterion, named[criterion.criterion_key], inp.pages))
    }
    groups = _grouped_keys(list(asks), len(inp.pages), settings)
    return [[asks[key] for key in keys] for keys in groups]


def _note(ask: RepairAsk) -> str:
    if ask.reason == "unquoted":
        return prompts.AI1_REPAIR_UNQUOTED
    if ask.reason == "mentioned":
        terms = prompts.AI1_REPAIR_TERM_JOIN.join(
            prompts.AI1_REPAIR_TERM.format(term=neutralized(term)) for term in ask.terms
        )
        return prompts.AI1_REPAIR_MENTIONED.format(terms=terms)
    parts = [
        *(
            prompts.AI1_REPAIR_REPEATED.format(inner=neutralized(inner), outer=neutralized(outer))
            for inner, outer in ask.repeated
        ),
        *(prompts.AI1_REPAIR_UNFOUND.format(text=neutralized(text)) for text in ask.unfound),
        prompts.AI1_REPAIR_RECHECK,
    ]
    return " ".join(parts)


def repair_message(asks: Sequence[RepairAsk]) -> str:
    """The follow-up user turn of a repair request: each criterion asked again and why."""
    lines = "\n".join(prompts.AI1_REPAIR_ASK.format(key=ask.key, note=_note(ask)) for ask in asks)
    return prompts.AI1_REPAIR_TEMPLATE.format(asks=lines)


def repair_request(
    inp: EvaluationInput, settings: LocalAISettings, asks: Sequence[RepairAsk]
) -> dict[str, object]:
    """The repair request for `asks`: the messages of every request of the CV and one more user
    turn that says what to change (repair_message), and a grammar that asks for at least one
    quote per criterion and no closing part (ai1_schema, `quoted`). The same messages alone
    brought back the same answer (r4). The server reuses its cached prompt up to the CV turn and
    reads that turn and the new one again: the checkpoint near the end of the first prompt lies
    past the point where the two differ (ai1_request)."""
    body = ai1_request(inp, settings, [ask.key for ask in asks], closing=False, quoted=True)
    messages: Any = body["messages"]
    return body | {"messages": [*messages, {"role": "user", "content": repair_message(asks)}]}


def _repaired(
    first: Ai1Criterion, again: Ai1Criterion, ask: RepairAsk, pages: Sequence[str]
) -> Ai1Criterion | None:
    """The repaired criterion that takes the place of the first one, or None to keep it.

    Forced to quote, AI 1 may quote something it then says is unrelated (NOT_SHOWN). Asked
    because the CV mentions the criterion, such an answer still counts with the quotes that
    hold what the CV mentions, as PARTIAL: a CV that mentions a criterion shows it in part, if
    only as a listed skill (AI_CV_Intelligence_PRD_Chi_Tiet.md, 9.2; r4, cv04 and T03: AI 1
    quoted "Python (đang học)" and the keyword lines and still said NOT_SHOWN). A recheck counts
    only when it keeps more passages than the first answer did."""
    if not again.quotes:
        return None
    if ask.reason == "mentioned" and again.status == "NOT_SHOWN":
        named = [
            quote
            for quote in again.quotes
            if any(holds_term(quote.text, term) for term in ask.terms)
        ]
        return again.model_copy(update={"quotes": named, "status": "PARTIAL"}) if named else None
    if again.status == "NOT_SHOWN":
        return None
    if ask.reason == "recheck":
        before = len(checked_quotes(first.quotes, pages).kept)
        return again if len(checked_quotes(again.quotes, pages).kept) > before else None
    return again


def with_repair(
    output: Ai1Output,
    asks: Sequence[RepairAsk],
    content: str,
    inp: EvaluationInput,
    settings: LocalAISettings,
) -> Ai1Output:
    """`output` with the criteria of one repair answer in place of the first ones where they
    count (_repaired). A repair answer outside its schema leaves `output` as it was: the first
    answer is valid, and the repair only adds evidence to it."""
    keys = [ask.key for ask in asks]
    try:
        part = parse_part(content, keys, settings)
    except LocalAIError:
        return output
    first = {criterion.criterion_key: criterion for criterion in output.criteria}
    again: dict[str, Ai1Criterion] = {}
    for ask, criterion in zip(asks, part.criteria, strict=True):
        repaired = _repaired(first[ask.key], criterion, ask, inp.pages)
        if repaired is not None:
            again[ask.key] = repaired
    return output.model_copy(
        update={"criteria": [again.get(c.criterion_key, c) for c in output.criteria]}
    )


# Failures of a repair request that leave the first answer: the server answered, and the first
# answer is valid. A repair prompt is longer than the first one (its follow-up turn).
REPAIR_KEEPS = frozenset({OUTPUT_INVALID, INPUT_TOO_LONG})


def run_ai1(client: ModelClient, inp: EvaluationInput, settings: LocalAISettings) -> Ai1Output:
    """Every criterion group in turn on the one loaded model, merged in rubric order. A group
    that fails fails the CV. Then one repair request per group of criteria to ask about again
    (repair_plan); a repair answer outside its schema, cut off or refused as too long keeps the
    first answer (with_repair), any other failure of it fails the CV."""
    timeout_s = settings.request_timeout_ms / 1000
    groups = criterion_groups(inp, settings)
    requests = ai1_requests(inp, settings)
    written: list[Ai1Criterion] = []
    for keys, request in zip(groups[:-1], requests[:-1], strict=True):
        body = client.post(CHAT_PATH, request, timeout_s)
        written.extend(parse_part(_content(body, settings), keys, settings).criteria)
    body = client.post(CHAT_PATH, requests[-1], timeout_s)
    last = parse_closing(_content(body, settings), groups[-1], settings)
    order = {criterion.key: index for index, criterion in enumerate(inp.criteria)}
    merged = sorted([*written, *last.criteria], key=lambda c: order[c.criterion_key])
    output = last.model_copy(update={"criteria": merged})
    check_output(output, inp, settings)
    for asks in repair_plan(inp, settings, output.criteria):
        try:
            body = client.post(CHAT_PATH, repair_request(inp, settings, asks), timeout_s)
            content = _content(body, settings)
        except LocalAIError as error:
            if error.code not in REPAIR_KEEPS:
                raise
            continue
        output = with_repair(output, asks, content, inp, settings)
    check_output(output, inp, settings)
    return output
