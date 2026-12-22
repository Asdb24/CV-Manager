"""Conservative source assertions for the Phase 15 text layout."""

import re
from collections.abc import Iterator
from datetime import date
from decimal import Decimal
from fractions import Fraction
from hashlib import sha256
from typing import Literal

from pydantic import BaseModel, ConfigDict

from cv_worker.pdf_ontology import SECTIONS, SKILLS
from cv_worker.pdf_text import Page

NORMALIZATION_VERSION = "pdf-normalization-v2"
MAX_ASSERTIONS = 4096
MAX_ASSERTION_LINE = 2048


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, hide_input_in_errors=True)


class Span(Contract):
    namespace: Literal["candidate_pdf"] = "candidate_pdf"
    content_digest: str
    page: int
    start: int
    end: int
    quote_digest: str


class KnowledgeLocator(Contract):
    namespace: Literal["approved_job_knowledge", "approved_domain_knowledge"]
    version: str
    content_digest: str
    passage_id: str


class Quantity(Contract):
    source_value: str
    decimal_value: str
    decimal_places: int
    source_unit: str
    months_numerator: str | None
    months_denominator: str | None


class DatePart(Contract):
    source: str
    precision: Literal["year", "month", "day", "ambiguous", "open"]
    year: int | None = None
    month: int | None = None
    day: int | None = None


class Period(Contract):
    start: DatePart
    end: DatePart
    elapsed_days: int | None = None
    chronology: Literal["ordered", "reversed", "unknown"]


class Assertion(Contract):
    section: str
    kind: Literal["skill", "quantity", "work_period", "education", "job_text", "contact", "private"]
    polarity: Literal["asserted", "negated", "unknown"]
    locator: Span
    quote: str
    alias: str | None = None
    quantity: Quantity | None = None
    period: Period | None = None
    normalized_value: str | None = None
    provenance: Literal["unconfirmed_source"] = "unconfirmed_source"
    semantic_support: Literal["unassessed"] = "unassessed"


class SkillSignal(Contract):
    alias: str
    polarity: Literal["asserted", "negated", "unknown"]
    locator: Span
    provenance: Literal["unconfirmed_source"] = "unconfirmed_source"


class Coverage(Contract):
    version: Literal["coverage-v1"] = "coverage-v1"
    processed_pages: int
    textless_pages: int
    omitted_pages: int
    sections: dict[str, Literal["observed", "repeated", "absent", "unknown"]]
    assertion_limit_reached: bool
    omitted_assertion_lines: int
    authenticity: Literal["verified_pdf_bytes_and_text_spans"] = "verified_pdf_bytes_and_text_spans"
    semantic_support: Literal["unassessed"] = "unassessed"
    reference_date: None = None


class Extraction(Contract):
    state: Literal["complete", "partial", "unreadable"]
    pages: list[Page]
    assertions: list[Assertion]
    coverage: Coverage


def text_digest(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


_SECTION = {alias: name for name, aliases in SECTIONS.items() for alias in aliases}
_ALIASES = {alias.casefold(): name for name, aliases in SKILLS.items() for alias in aliases}
_SKILL = re.compile(
    r"(?<!\w)("
    + "|".join(map(re.escape, sorted(_ALIASES, key=lambda a: (-len(a), a))))
    + r")(?!\w)",
    re.IGNORECASE,
)
_QUANTITY = re.compile(
    r"(?<![\w+.,−–—-])(?P<number>[0-9]{1,12}(?:[.,][0-9]{1,12})?)\s*"
    r"(?P<unit>năm|tháng|tuần|ngày|years?|months?|weeks?|days?|%|VND|USD)(?!\w)",
    re.IGNORECASE,
)
_QUALIFIED_QUANTITY = re.compile(
    r"\b(?:at least|at most|more than|less than|greater than|no more than|no less than|"
    r"approximately|roughly|nearly|almost|up to|"
    r"minimum|maximum|estimated|approx(?:imately)?|circa|or more|or less|"
    r"ít nhất|nhiều nhất|tối thiểu|tối đa|không dưới|không quá|"
    r"xấp xỉ|ước tính|trở lên|trở xuống)\b|"
    # Words that also say where ("trên bàn", "dưới sự hướng dẫn", "under the CFO") qualify
    # only a number after them, through punctuation ("About (5 years)", "Khoảng: 5 năm"), or
    # one on the next line when they end the line.
    r"\b(?:over|under|above|below|about|around|hơn|dưới|trên|khoảng|gần|tầm|chừng)\b"
    r"(?=[\s(\[{:\"'“”‘’~≈]*(?:[0-9]|$))|"
    # After a number they bound it whatever follows: "5 years and over working with Python".
    r"\b(?:and|or|hoặc|và)\s+(?:over|under|above|below|more|less|hơn|dưới|trên)\b|"
    r"[<>]=?|[≤≥~≈]|[0-9]\s*\+|"
    r"\b(?:years?|months?|weeks?|days?|năm|tháng|tuần|ngày)\s*\+",
    re.IGNORECASE,
)
# A dated line that starts by saying the candidate stopped working is a career break, not a
# work period ("03/2022 – 08/2022: nghỉ việc để điều trị"); "tỷ lệ nghỉ việc" later in a duty is
# not.
_CAREER_BREAK = re.compile(
    r"[\s:,.;–—-]*(?:(?:tạm\s+)?nghỉ\b|career\s+break\b|sabbatical\b|"
    r"(?:on|medical|maternity|parental)\s+leave\b|leave\s+of\s+absence\b)",
    re.IGNORECASE,
)
_POSTFIX_QUALIFIER = re.compile(
    r"(?:or more|or less|and under|and over|minimum|maximum|trở lên|trở xuống|"
    r"unconfirmed|not confirmed|chưa xác nhận|chưa rõ)\b[.?!]?",
    re.IGNORECASE,
)
_QUALIFIER_BOUNDARY_CHARS = 48
_LIST_CONNECTORS = r"(?:and|nor|và|cùng với|cũng như)"
_LIST_CONNECTOR_END = re.compile(rf"\b{_LIST_CONNECTORS}$", re.I)
_LEADING_LIST_SEPARATOR = re.compile(rf"^\s*(?:[,;|&/]|{_LIST_CONNECTORS}\b)", re.I)
_AMBIGUOUS_SIGN_PREFIX = re.compile(r"[−–—+-]\s*$")
_DATE = (
    r"(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{4}-[0-9]{2}|[0-9]{4}|"
    r"[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}|[0-9]{1,2}/[0-9]{4}|"
    r"hiện tại|hiện nay|nay|present|current|now)"
)
_OPEN_DATES = frozenset({"hiện tại", "hiện nay", "nay", "present", "current", "now"})
_PERIOD = re.compile(
    rf"(?<![\w/.-])(?P<start>{_DATE})(?:\s*[-–—]\s*|\s+to\s+|\s+đến\s+)"
    rf"(?P<end>{_DATE})(?![\w/-]|\.[0-9])",
    re.IGNORECASE,
)
_PRIVATE = re.compile(
    r"\b(?:date of birth|d\.o\.b\.|dob|ngày sinh|năm sinh|tuổi|age|giới tính|gender|"
    r"sex|religion|tôn giáo|ethnicity|dân tộc|disability|khuyết tật|hôn nhân|marital|"
    r"quốc tịch|nationality|citizenship|địa chỉ|address|căn cước|cccd|passport|hộ chiếu|"
    r"họ và tên|họ tên|tên đầy đủ|full name|candidate name|chỉ(?=\s*:)|"
    r"người tham chiếu|người liên hệ|reference contact|references?|referee|nơi sinh|"
    r"place of birth|pronouns?|đại từ nhân xưng)\b",
    re.IGNORECASE,
)
_CONTACT = re.compile(
    r"(?P<email>[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})|"
    r"(?P<phone>(?<!\w)(?:\+84|0)[0-9][0-9 .-]{6,14}[0-9](?!\w))",
    re.IGNORECASE,
)
_ENGLISH_AUXILIARY = (
    r"(?:do|does|did|have|has|had|am|is|are|was|were|can|could|will|would|should|must)"
)
_NEGATED = re.compile(
    r"(?:\bkhông(?!\s+chỉ\b)(?: có)?|\bchưa(?: từng)?|\bno|"
    r"\bnot(?!\s+only\b)|\bnever|\bwithout|\bexcept|\bngoại trừ|\bneither|\bnor|\bcannot|"
    rf"\b{_ENGLISH_AUXILIARY}\s+not(?!\s+only\b)|"
    r"\b(?:(?:am|is|are|was|were)\s+)?unable\s+to|"
    r"\b(?:haven|hasn|hadn|didn|doesn|don|isn|wasn|weren|aren|can|couldn|won|"
    r"wouldn|shouldn|mustn)['’]t(?!\s+(?:just|only)\b))\b",
    re.IGNORECASE,
)
_EVIDENCE_MODIFIERS = r"(?:(?:[a-z]{1,24}ly|yet|still|been|thể|từng|được|ngay|hề)\s+){0,4}"
_UNCONFIRMED_PREDICATE = (
    rf"(?:{_NEGATED.pattern}\s+{_EVIDENCE_MODIFIERS}"
    rf"(?:(?:able\s+to|be|being)\s+{_EVIDENCE_MODIFIERS})?|"
    rf"\b(?:is|are|has|have)\s+yet\s+to\s+be\s+{_EVIDENCE_MODIFIERS})"
    r"(?:sure|clear|certain|confirm(?:ed|ation)?|verify|verified|verification|validat(?:e|ed|ion)|"
    r"establish(?:ed)?|determine(?:d)?|ascertain(?:ed)?|recall(?:ed)?|remember(?:ed)?|"
    r"rule\s+(?:(?!(?:and|or|but)\b)[\w’-]+\s+){0,8}out|know\s+(?:whether|if)|"
    r"xác nhận|xác minh|kiểm chứng|kiểm tra|loại trừ|nhớ|biết\s+liệu)\b"
)
_EVIDENCE_QUALITY = r"(?:reliable|credible|independent|clear|direct|sufficient|conclusive)"
_EVIDENCE_NOUN = r"(?:confirmation|verification|evidence|records?|documentation|proof)"
_VIETNAMESE_EVIDENCE_NOUN = r"(?:bằng chứng|minh chứng|tài liệu xác nhận)"
_STATE_VERB = r"(?:am|is|are|was|were|remains?|remained)"
_MISSING_EVIDENCE = (
    r"(?:\b(?:(?:there\s+(?:is|are|was|were|(?:has|have)\s+been)|have|has|had|"
    r"found|saw|(?:can|could)\s+find)\s+)?"
    r"(?:no|insufficient|not\s+enough|(?:a\s+)?(?:lack|absence)\s+of)\s+|"
    rf"(?:\bthere\s+)?{_NEGATED.pattern}\s+(?:enough\s+|(?=sufficient\s+)|"
    r"(?:find|found|see|seen|identify|identified)\s+(?:any\s+)?))"
    rf"(?:{_EVIDENCE_QUALITY}\s+){{0,3}}"
    rf"{_EVIDENCE_NOUN}\b|"
    r"\b(?:không|chưa)\s+(?:(?:có|tìm thấy|thấy|ghi nhận(?:\s+được)?)\s+"
    rf"(?:đủ\s+)?|đủ\s+){_VIETNAMESE_EVIDENCE_NOUN}\b|"
    rf"\bthiếu\s+{_VIETNAMESE_EVIDENCE_NOUN}\b"
)
# A subject description ends before a connector or an assertion about what the evidence shows.
_EVIDENCE_SUBJECT_DETAIL = (
    rf"(?:(?!(?:and|or|but|while|whilst|yet|và|hoặc|nhưng|trong khi|{_STATE_VERB}|"
    r"shows?|confirms?|proves?|indicates?|suggests?|reports?|documents?|states?|found)\b)"
    r"[\w’-]{1,32}\s+){0,12}"
)
_POSITIVE_EVIDENCE_QUALITY = (
    rf"(?:{_EVIDENCE_QUALITY}|adequate|satisfactory|convincing|compelling|enough|strong)"
)
_ASSESSMENT_DEGREE = (
    r"(?:(?:[a-z]{1,24}ly|still|yet|very|too|quite|somewhat|rather|fairly|highly)\s+){0,4}"
)
_ENGLISH_EVIDENCE_SHORTFALL = (
    rf"(?:(?:{_STATE_VERB}|seems?|appears?)\s+(?>{_ASSESSMENT_DEGREE})"
    rf"(?!{_POSITIVE_EVIDENCE_QUALITY}\b)\w+|"
    rf"{_NEGATED.pattern}\s+{_ASSESSMENT_DEGREE}{_POSITIVE_EVIDENCE_QUALITY})\b"
)
_VIETNAMESE_EVIDENCE_SHORTFALL = (
    r"(?:(?:không|chưa)\s+(?:đầy đủ|đủ|rõ ràng|thuyết phục|đáng tin cậy|xác thực)|"
    r"(?:(?:còn|vẫn|khá|rất)\s+){0,2}(?:yếu|mơ hồ|đáng ngờ|mâu thuẫn|thiếu nhất quán))\b"
)
_EVIDENCE_SHORTFALL = (
    rf"\b(?:the\s+)?{_EVIDENCE_NOUN}\s+"
    rf"(?:(?:about|of|for|on|regarding)\s+{_EVIDENCE_SUBJECT_DETAIL})?"
    rf"{_ENGLISH_EVIDENCE_SHORTFALL}|"
    rf"\b{_VIETNAMESE_EVIDENCE_NOUN}\s+"
    rf"(?:(?:về|cho|của|đối với)\s+{_EVIDENCE_SUBJECT_DETAIL})?"
    rf"{_VIETNAMESE_EVIDENCE_SHORTFALL}"
)
_CERTAINTY_IDIOM = re.compile(
    rf"(?:\bno\s+(?:(?:reasonable|serious|real|lingering)\s+)?doubts?|"
    rf"\b(?:never|not)\s+(?:been\s+|was\s+)?in\s+(?:any\s+)?doubt|"
    rf"{_NEGATED.pattern}\s+{_EVIDENCE_MODIFIERS}(?:doubt(?:ed)?|nghi\s+ngờ)|"
    r"\bkhông\s+còn\s+nghi\s+ngờ)\b(?:\s+(?:whatsoever|at\s+all))?",
    re.I,
)
_DOUBT_QUESTION = re.compile(
    r"\s+(?:(?:about|as\s+to|on|concerning|regarding|về)\s+)?(?:whether|if|liệu)\b",
    re.I,
)
_UNCERTAIN_STATE = (
    r"(?:chưa rõ|không rõ|chưa chắc|không chắc|unknown|unclear|unconfirmed|"
    r"unverified|uncertain|unsure|(?:in\s+)?doubt(?:s|ed|ful)?|nghi ngờ|n/a)\b"
)
_UNKNOWN = re.compile(
    rf"\b(?:(?:it\s+)?{_STATE_VERB}\s+{_EVIDENCE_MODIFIERS})?{_UNCERTAIN_STATE}|"
    rf"{_UNCONFIRMED_PREDICATE}|{_MISSING_EVIDENCE}|{_EVIDENCE_SHORTFALL}",
    re.I,
)
_ASSESSMENT_TAIL = (
    r"(?:\s+enough)?"
    r"(?:\s+(?:to|for|để)"
    r"(?:\s+(?!(?:and|or|but|while|whilst|yet|whereas|và|hoặc|nhưng|trong khi)\b)"
    r"[\w’-]{1,32}){1,12})?"
)
_VERIFICATION_OBJECT = (
    r"(?:\s+(?:(?:either|both|the|those|these|any)\s+)?"
    r"(?:skills?|claims?|use|experience|proficiency|this|that|it))?"
)
_ASSESSMENT_ADJUNCTS = (
    r"(?:\s+(?:[a-z]{1,24}ly|yet|for\s+now|so\s+far|to\s+date|"
    r"at\s+this\s+(?:point|time)|hiện\s+tại|đến\s+nay)){0,3}"
)
_UNRESOLVED_VERIFICATION = rf"{_UNCONFIRMED_PREDICATE}{_VERIFICATION_OBJECT}{_ASSESSMENT_ADJUNCTS}"
_ENGLISH_EVIDENCE_HEAD = rf"(?:the\s+)?{_EVIDENCE_NOUN}\s+(?:that|whether|of)\b"
_VIETNAMESE_EVIDENCE_HEAD = rf"{_VIETNAMESE_EVIDENCE_NOUN}\s+(?:rằng|việc|về\s+việc)\b"
_QUESTION_HEAD = r"(?:whether|liệu)\b"
_ENGLISH_UNCERTAIN_ASSESSMENT = (
    rf"(?:{_ENGLISH_EVIDENCE_SHORTFALL}{_ASSESSMENT_TAIL}{_ASSESSMENT_ADJUNCTS}|"
    rf"{_UNRESOLVED_VERIFICATION})"
)
_VIETNAMESE_UNCERTAIN_ASSESSMENT = (
    rf"{_VIETNAMESE_EVIDENCE_SHORTFALL}{_ASSESSMENT_TAIL}{_ASSESSMENT_ADJUNCTS}"
)
_QUESTION_ASSESSMENT = (
    rf"(?:(?:{_STATE_VERB}\s+)?{_ASSESSMENT_DEGREE}{_UNCERTAIN_STATE}"
    rf"{_ASSESSMENT_TAIL}{_ASSESSMENT_ADJUNCTS}|{_UNRESOLVED_VERIFICATION})"
)


def _assessment_pattern(english: str, vietnamese: str) -> str:
    return (
        rf"\s*(?:{_ENGLISH_EVIDENCE_HEAD}.+?\s+{english}|"
        rf"{_VIETNAMESE_EVIDENCE_HEAD}.+?\s+{vietnamese}|"
        rf"{_QUESTION_HEAD}.+?\s+{_QUESTION_ASSESSMENT})(?:\s*[,.!?…])?\s*"
    )


_POSTPOSED_UNCERTAINTY = re.compile(
    _assessment_pattern(_ENGLISH_UNCERTAIN_ASSESSMENT, _VIETNAMESE_UNCERTAIN_ASSESSMENT),
    re.I,
)
_ENGLISH_SUPPORTIVE_ASSESSMENT = (
    rf"(?:{_STATE_VERB}|seems?|appears?)\s+{_ASSESSMENT_DEGREE}"
    rf"{_POSITIVE_EVIDENCE_QUALITY}\b{_ASSESSMENT_TAIL}{_ASSESSMENT_ADJUNCTS}"
)
_VIETNAMESE_SUPPORTIVE_ASSESSMENT = (
    r"(?:đầy đủ|thuyết phục|đáng tin cậy|rõ ràng|xác thực)\b"
    rf"{_ASSESSMENT_TAIL}{_ASSESSMENT_ADJUNCTS}"
)
_PRIVATE_LABEL_TEXT = r"(?:tên|name|e-?mail|điện thoại|phone|số điện thoại)\s*:"
_CLAUSE_BOUNDARY = re.compile(rf"[;|•]+| {{4,}}|[/,]\s*(?={_PRIVATE_LABEL_TEXT})", re.I)
_SENTENCE_BOUNDARY = re.compile(
    r"(?<=[.!?…])(?<!\b[^\W\d_]\.)(?<!\b(?:Mr|Ms|Dr)\.)(?<!\bMrs\.)\s+(?=\S)",
    re.I,
)
_SKILL_SUBJECT = (
    rf"(?:{_SKILL.pattern}\s+(?:(?:experience|proficiency|skills?|use|usage)\s+)?|"
    rf"\b(?:experience\s+(?:with|in)|kinh\s+nghiệm(?:\s+về)?)\s+{_SKILL.pattern}\s+)"
)
_USE_VERB = r"(?:use[sd]?|appl(?:y|ied)|practi[cs]e[ds]?|employ(?:ed|s)?|dùng|sử dụng)"
_NEGATED_USE_PREDICATE = (
    rf"(?:\b{_ENGLISH_AUXILIARY}\s+)?{_NEGATED.pattern}\s+{_EVIDENCE_MODIFIERS}"
    rf"(?:be\s+{_EVIDENCE_MODIFIERS})?{_USE_VERB}\b"
)
_PERSONAL_SUBJECT = r"\b(?:i|we|tôi|mình|chúng tôi)\s+"
_ACTIVE_USE = rf"\b(?:(?:have|has|had|did|đã)\s+)?{_USE_VERB}\b"
_SKILL_PREDICATE = (
    rf"(?:{_UNKNOWN.pattern}|{_NEGATED_USE_PREDICATE}|{_STATE_VERB}\s+{_CERTAINTY_IDIOM.pattern}|"
    rf"(?:(?:was|were|is|are)\s+|(?:has|have|had)\s+been\s+){_USE_VERB}\b)"
)
_CLAUSE_CUE = (
    rf"(?:{_PERSONAL_SUBJECT})?"
    rf"(?:{_NEGATED.pattern}|{_UNKNOWN.pattern}|"
    rf"{_SKILL_SUBJECT}{_SKILL_PREDICATE}|"
    rf"\b(?:have|has|had)\s+no\s+{_SKILL.pattern}\s+experience\b|"
    rf"{_ACTIVE_USE}|"
    r"\b(?:có|đã|biết|thành thạo|proficient|experienced|familiar|"
    r"(?:have|has|had)\s+never|know)\b)"
)
_INDEPENDENT_CLAUSE = re.compile(rf"\s*{_CLAUSE_CUE}", re.I)
_FULL_CLAUSE_START = re.compile(
    rf"(?:{_PERSONAL_SUBJECT}{_CLAUSE_CUE}|{_SKILL_SUBJECT}{_SKILL_PREDICATE})", re.I
)
_EMBEDDED_CLAUSE = re.compile(
    rf"\b(?:that|whether|if|rằng|liệu)\b|{_PERSONAL_SUBJECT}(?:{_ACTIVE_USE}|{_NEGATED_USE_PREDICATE})",
    re.I,
)
_CONTRAST_WORDS = r"\b(?:nhưng|tuy nhiên|but|however|whereas)\b"
_COMMA_CONTRAST = r",\s+(?:còn|while|whilst|yet|trong khi)\b"
_CONTRAST_BOUNDARY = re.compile(rf"\s*(?:,\s*)?{_CONTRAST_WORDS}\s*|{_COMMA_CONTRAST}\s*", re.I)
_COORDINATION_BOUNDARY = re.compile(
    rf"(?:,\s*|\s+(?:và|and|while|whilst|yet|trong khi)\s+)"
    rf"(?={_CLAUSE_CUE}|{_ENGLISH_EVIDENCE_HEAD}|{_VIETNAMESE_EVIDENCE_HEAD}|{_QUESTION_HEAD})",
    re.I,
)
_POSTPOSED_CLAUSE = re.compile(
    _assessment_pattern(
        rf"(?:{_ENGLISH_UNCERTAIN_ASSESSMENT}|{_ENGLISH_SUPPORTIVE_ASSESSMENT})",
        rf"(?:{_VIETNAMESE_UNCERTAIN_ASSESSMENT}|{_VIETNAMESE_SUPPORTIVE_ASSESSMENT})",
    )
    + rf"(?=\Z|{_CONTRAST_BOUNDARY.pattern}|{_COORDINATION_BOUNDARY.pattern})",
    re.I,
)
_QUALIFIED_SUBCLAUSE = re.compile(
    r"(?P<exclusion>\b(?:without|except(?:\s+for)?|ngoại trừ)\b|"
    r"\b(?:mà|chứ)\s+(?=không\b)|\bwith\s+(?=no\b))|,(?!\d)\s*",
    re.I,
)
_EXCEPTION_SCOPE = re.compile(r"\b(?:except|ngoại trừ)\b", re.I)
_RANGE_PREFIX = re.compile(r"[0-9]\s*(?:[-–—]|đến|to|hoặc|or)\s*\Z", re.I)
_QUANTITY_CONNECTOR = re.compile(r"\s*(?:[-–—/]|đến|to|hoặc|or)\s*", re.I)
_LIST_ITEM_PREFIX = r"(?:[0-9]{1,2}[.)]\s+|[•-]\s+)"
_HEADING = re.compile(rf"^{_LIST_ITEM_PREFIX}?(.+?)(?::\s*(.*))?$")
_MIXED_PRIVATE_COLUMNS = re.compile(r" {4,}")
_PRIVATE_FIELD_START = re.compile(r"^(?:địa|address|name|họ và tên)\s*:?\s*$", re.I)
_PRIVATE_LABEL = re.compile(rf"^\s*{_PRIVATE_LABEL_TEXT}", re.I)
_AMBIGUOUS_GROUPING = re.compile(r"[.,][0-9]{3}$")
_PARENTHESIS = re.compile(r"[()]")
_CHOICE = re.compile(r"\b(?:hoặc|or)\b", re.I)
_CHOICE_START = re.compile(r"^\W*(?:hoặc|or)\b", re.I)
_CHOICE_END = re.compile(r"\b(?:hoặc|or)\W*$", re.I)
_EXPLICIT_CONTRAST = re.compile(rf"{_CONTRAST_WORDS}|{_COMMA_CONTRAST}", re.I)
_EMBEDDED_PRIVATE_LABEL = re.compile(rf"\b{_PRIVATE_LABEL_TEXT}", re.I)
_NUMBER = re.compile(r"(?<!\w)[0-9]+(?:[.,][0-9]+)?")
_SCOPED_NOTE_PATTERNS = (
    _SKILL,
    _PRIVATE,
    _EMBEDDED_PRIVATE_LABEL,
    _CONTACT,
    _UNKNOWN,
    _NEGATED,
    _CHOICE,
    _CONTRAST_BOUNDARY,
)
Polarity = Literal["asserted", "negated", "unknown"]


def _mask_inline_notes(text: str, *, preserve_scoped: bool = True) -> str:
    if "(" not in text:
        return text
    masked = list(text)
    depth = opening = 0
    for marker in _PARENTHESIS.finditer(text):
        if marker.group() == "(":
            if depth == 0:
                opening = marker.start()
            depth += 1
        elif depth:
            depth -= 1
            if depth == 0:
                note = text[opening + 1 : marker.start()]
                if not preserve_scoped or not any(
                    pattern.search(note) for pattern in _SCOPED_NOTE_PATTERNS
                ):
                    masked[opening : marker.end()] = " " * (marker.end() - opening)
    return "".join(masked)


def _without_affirmative_certainty(text: str) -> str:
    return _CERTAINTY_IDIOM.sub(
        lambda cue: cue.group() if _DOUBT_QUESTION.match(text, cue.end()) else " ", text
    )


def _observed_polarity(text: str) -> Polarity:
    qualifier = _without_affirmative_certainty(_mask_inline_notes(text))
    if _UNKNOWN.search(qualifier) or _POSTPOSED_UNCERTAINTY.fullmatch(qualifier):
        return "unknown"
    return "negated" if _NEGATED.search(qualifier) else "asserted"


def _starts_independent_claim(text: str) -> bool:
    return _FULL_CLAUSE_START.match(text) is not None or _POSTPOSED_CLAUSE.match(text) is not None


def _expression_boundaries(fragment: str) -> Iterator[tuple[int, int]]:
    last = 0
    assessment = _POSTPOSED_CLAUSE.match(fragment)
    for contrast in _CONTRAST_BOUNDARY.finditer(fragment):
        prefix = fragment[last : contrast.start()]
        following = fragment[contrast.end() :]
        if assessment is not None and contrast.end() < assessment.end():
            continue
        if not _starts_independent_claim(following) and _uncertainty_scope(prefix) == "proposition":
            continue
        yield from _coordination_boundaries(prefix, last)
        yield contrast.span()
        last = contrast.end()
        assessment = _POSTPOSED_CLAUSE.match(fragment, last)
    yield from _coordination_boundaries(fragment[last:], last)


def _coordination_boundaries(text: str, offset: int) -> Iterator[tuple[int, int]]:
    last = 0
    assessment = _POSTPOSED_CLAUSE.match(text)
    for boundary in _COORDINATION_BOUNDARY.finditer(text):
        if assessment is not None and boundary.end() < assessment.end():
            continue
        prefix = text[last : boundary.start()]
        scope = _uncertainty_scope(prefix)
        if scope == "proposition" or (
            scope == "object" and not _starts_independent_claim(text[boundary.end() :])
        ):
            continue
        yield from _qualified_boundaries(prefix, offset + last)
        yield offset + boundary.start(), offset + boundary.end()
        last = boundary.end()
        assessment = _POSTPOSED_CLAUSE.match(text, last)
    yield from _qualified_boundaries(text[last:], offset + last)


def _uncertainty_scope(earlier: str) -> Literal["proposition", "object"] | None:
    checked = _without_affirmative_certainty(earlier)
    first_skill = _SKILL.search(checked)
    search_end = len(checked) if first_skill is None else first_skill.start()
    uncertainty = _UNKNOWN.search(checked, 0, search_end)
    if uncertainty is None:
        return None
    # A new subject can begin a separate claim after a qualified object. A predicate
    # inside the qualified proposition retains that scope, even with its own subject.
    if _EMBEDDED_CLAUSE.search(checked, uncertainty.start(), search_end) is not None or (
        first_skill is not None and _FULL_CLAUSE_START.match(checked, search_end) is not None
    ):
        return "proposition"
    return "object" if first_skill is not None else None


def _qualified_boundaries(text: str, offset: int) -> Iterator[tuple[int, int]]:
    if _POSTPOSED_UNCERTAINTY.fullmatch(text):
        return
    last = 0
    for separator in _QUALIFIED_SUBCLAUSE.finditer(text):
        prefix = text[last : separator.start()]
        if not _SKILL.search(prefix) or _observed_polarity(prefix) != "asserted":
            continue
        if separator["exclusion"] is not None:
            end = separator.start()
        else:
            suffix = text[separator.end() :]
            if not _SKILL.match(suffix) or _observed_polarity(suffix) == "asserted":
                continue
            end = separator.end()
        yield offset + separator.start(), offset + end
        last = end


def _heading(line: str) -> tuple[str, int] | None:
    matched = _HEADING.fullmatch(line)
    if matched is None:
        return None
    aliases = [_SECTION.get(part.strip().casefold()) for part in matched[1].split("/")]
    section = aliases[0]
    if section is None or any(part != section for part in aliases):
        return None
    return section, matched.start(2) if matched[2] else len(line)


def _quantity(matched: re.Match[str]) -> Quantity:
    source = matched["number"]
    decimal = Decimal(source.replace(",", "."))
    places = len(source.split(".", 1)[1]) if "." in source else len(source.partition(",")[2])
    unit = matched["unit"]
    lowered = unit.casefold()
    exact = Fraction(decimal)
    months = (
        exact * 12
        if lowered in {"năm", "year", "years"}
        else exact
        if lowered in {"tháng", "month", "months"}
        else None
    )
    return Quantity(
        source_value=source,
        decimal_value=format(decimal, "f"),
        decimal_places=places,
        source_unit=unit,
        months_numerator=str(months.numerator) if months is not None else None,
        months_denominator=str(months.denominator) if months is not None else None,
    )


def _date_part(source: str) -> DatePart:
    lowered = source.casefold()
    if lowered in _OPEN_DATES:
        return DatePart(source=source, precision="open")
    parts = source.split("/")
    if len(parts) == 3:
        return DatePart(source=source, precision="ambiguous")
    if len(parts) == 2:
        parts = parts[::-1]
    else:
        parts = source.split("-")
    year = int(parts[0])
    month = int(parts[1]) if len(parts) > 1 else None
    day = int(parts[2]) if len(parts) > 2 else None
    try:
        date(year, month or 1, day or 1)
        if month == 0 or day == 0:
            raise ValueError
    except ValueError:
        return DatePart(source=source, precision="ambiguous")
    precision: Literal["year", "month", "day"] = (
        "day" if day is not None else ("month" if month is not None else "year")
    )
    return DatePart(source=source, precision=precision, year=year, month=month, day=day)


def _date_bounds(value: DatePart) -> tuple[date, date] | None:
    if value.year is None:
        return None
    month = value.month if value.month is not None else 1
    start = date(value.year, month, value.day or 1)
    if value.day is not None:
        return start, start
    if value.month is None:
        return start, date(value.year, 12, 31)
    last_day = 31 if month == 12 else (date(value.year, month + 1, 1) - start).days
    return start, date(value.year, month, last_day)


def _period(matched: re.Match[str]) -> Period:
    start, end = (_date_part(matched[key]) for key in ("start", "end"))
    first, final = _date_bounds(start), _date_bounds(end)
    if first is None or final is None:
        return Period(start=start, end=end, chronology="unknown")
    if first[0] > final[1]:
        return Period(start=start, end=end, chronology="reversed")
    if first[1] > final[0]:
        return Period(start=start, end=end, chronology="unknown")
    elapsed = (final[0] - first[0]).days if first[0] == first[1] and final[0] == final[1] else None
    return Period(start=start, end=end, chronology="ordered", elapsed_days=elapsed)


def _career_break(line: str, period: re.Match[str]) -> bool:
    return bool(
        _CAREER_BREAK.match(line, period.end()) or _CAREER_BREAK.match(line[: period.start()])
    )


def _span(digest: str, page: int, start: int, quote: str) -> Span:
    return Span(
        content_digest=digest,
        page=page,
        start=start,
        end=start + len(quote),
        quote_digest=text_digest(quote),
    )


def _field_assertions(
    line: str, section: str, digest: str, page: int, start: int
) -> list[Assertion]:
    locator = _span(digest, page, start, line)
    polarity = _observed_polarity(line)
    common = {"section": section, "polarity": polarity, "locator": locator, "quote": line}
    contacts = [
        match
        for match in _CONTACT.finditer(line)
        if not any(
            match.start() < period.end() and match.end() > period.start()
            for period in _PERIOD.finditer(line)
        )
    ]
    private = _PRIVATE.search(line)
    if private or section == "contact" or _PRIVATE_LABEL.search(line):
        if private or not contacts:
            return [Assertion.model_validate({**common, "kind": "private"})]
    if contacts:
        results = [
            Assertion.model_validate(
                {
                    **common,
                    "kind": "contact",
                    "normalized_value": match.group().strip().casefold()
                    if match.lastgroup == "email"
                    else re.sub(r"[^+0-9]", "", match.group()),
                }
            )
            for match in contacts
        ]
        return results
    results = []
    last = 0
    for end, next_start in _field_boundaries(line, _SENTENCE_BOUNDARY):
        results.extend(_expression_assertions(line[last:end], section, digest, page, start + last))
        last = next_start
    return results


def _expression_assertions(
    line: str, section: str, digest: str, page: int, start: int
) -> list[Assertion]:
    if any(
        _observed_polarity(line[: exception.start()]) != "asserted"
        for exception in _EXCEPTION_SCOPE.finditer(line)
    ):
        return _clause_assertions(
            line, section, digest, page, start, "unknown", False, False, None, None
        )
    choice_context = (start, line) if _CHOICE.search(line) else None
    keep_period = not (_QUALIFIED_QUANTITY.search(line) or choice_context)
    keep_quantity = not _QUALIFIED_QUANTITY.search(line) and (
        choice_context is None or len(_NUMBER.findall(line)) < 2
    )
    grammar = _mask_inline_notes(line)
    if "(" in grammar and (segments := _governed_note_segments(line)):
        results = []
        for left, right, governed in segments:
            unit = line[left:right]
            if governed:
                results.extend(
                    _segment(
                        unit,
                        section,
                        digest,
                        page,
                        start + left,
                        "unknown",
                        keep_quantity,
                        keep_period,
                        None,
                        choice_context,
                    )
                )
            else:
                results.extend(
                    _parenthetical_assertions(
                        unit,
                        grammar[left:right],
                        section,
                        digest,
                        page,
                        start + left,
                        keep_quantity,
                        keep_period,
                        choice_context,
                    )
                )
        return results
    return _parenthetical_assertions(
        line, grammar, section, digest, page, start, keep_quantity, keep_period, choice_context
    )


def _source_boundaries(line: str, grammar: str) -> Iterator[tuple[int, int]]:
    for end, following in _expression_boundaries(grammar):
        if line[end:following] != grammar[end:following]:
            # Keep masked notes on their own side of the real connector.
            first = end + len(grammar[end:following]) - len(grammar[end:following].lstrip())
            last = end + len(grammar[end:following].rstrip())
            while first > end and grammar[first - 1] == line[first - 1]:
                first -= 1
            while last < following and grammar[last] == line[last]:
                last += 1
            end, following = first, last
        yield end, following


def _governed_note_segments(line: str) -> list[tuple[int, int, bool]]:
    grammar = _mask_inline_notes(line, preserve_scoped=False)
    segments = []
    start = 0
    for end, next_start in [*_source_boundaries(line, grammar), (len(line), len(line))]:
        unit = grammar[start:end]
        governed = "(" in line[start:end] and (
            _POSTPOSED_UNCERTAINTY.fullmatch(unit) is not None
            or _uncertainty_scope(unit) == "proposition"
        )
        segments.append((start, end, governed))
        start = next_start
    return segments if any(governed for _, _, governed in segments) else []


def _parenthetical_assertions(
    line: str,
    grammar: str,
    section: str,
    digest: str,
    page: int,
    start: int,
    keep_quantity: bool,
    keep_period: bool,
    choice_context: tuple[int, str] | None,
) -> list[Assertion]:
    results = []
    scope: list[tuple[Polarity, int | None]] = [("asserted", None)]
    last = 0
    for end, punctuation in [
        *((match.start(), match.group()) for match in _PARENTHESIS.finditer(grammar)),
        (len(line), ""),
    ]:
        fragment = line[last:end]
        offset = 0
        for stop, next_offset in [
            *_source_boundaries(fragment, grammar[last:end]),
            (len(fragment), len(fragment)),
        ]:
            inherited, context_start = scope[-1]
            if (
                offset > 0
                and inherited != "asserted"
                and _EXPLICIT_CONTRAST.search(fragment[:offset])
            ):
                inherited = "unknown"
            context = (
                None
                if context_start is None
                else (
                    start + context_start,
                    line[context_start : last + stop].rstrip(),
                )
            )
            results.extend(
                _segment(
                    fragment[offset:stop],
                    section,
                    digest,
                    page,
                    start + last + offset,
                    inherited,
                    keep_quantity,
                    keep_period,
                    context,
                    choice_context,
                )
            )
            if punctuation == "(" and stop == len(fragment):
                cue = _observed_polarity(fragment[offset:stop])
                clause_start = (
                    last + offset + len(fragment[offset:stop]) - len(fragment[offset:stop].lstrip())
                )
                scope.append(scope[-1] if cue == "asserted" else (cue, clause_start))
            offset = next_offset
        if punctuation == ")" and len(scope) > 1:
            scope.pop()
        last = end + len(punctuation)
    return results


def _field_boundaries(
    line: str, delimiters: re.Pattern[str] = _CLAUSE_BOUNDARY
) -> Iterator[tuple[int, int]]:
    depth = 0
    position = 0
    for delimiter in delimiters.finditer(line):
        depth, _ = _group_state(line[position : delimiter.start()], depth)
        if depth == 0 and not (
            _CHOICE_END.search(line[: delimiter.start()])
            or _CHOICE_START.match(line[delimiter.end() :])
        ):
            yield delimiter.span()
        position = delimiter.end()
    yield len(line), len(line)


def _line_assertions(
    line: str, section: str, digest: str, page: int, start: int
) -> tuple[list[Assertion], bool]:
    results = []
    private_continuation = False
    last = 0
    for end, next_start in _field_boundaries(line):
        field = line[last:end]
        stripped = field.strip()
        if stripped:
            position = start + last + len(field) - len(field.lstrip())
            field_section = "contact" if private_continuation else section
            found = _field_assertions(stripped, field_section, digest, page, position)
            results.extend(found)
            heading = _heading(stripped)
            private_continuation |= bool(
                (heading is not None and heading[0] == "contact")
                or _PRIVATE_FIELD_START.fullmatch(stripped)
                or any(item.kind == "contact" for item in found)
                or (
                    (_PRIVATE.search(stripped) or _PRIVATE_LABEL.search(stripped))
                    and stripped.endswith(":")
                )
            )
        last = next_start
    return results, private_continuation


def _segment(
    raw: str,
    section: str,
    digest: str,
    page: int,
    start: int,
    inherited: Polarity,
    keep_quantity: bool,
    keep_period: bool,
    context: tuple[int, str] | None,
    choice_context: tuple[int, str] | None,
) -> list[Assertion]:
    clause = raw.strip()
    if clause:
        offset = start + len(raw) - len(raw.lstrip())
        return _clause_assertions(
            clause,
            section,
            digest,
            page,
            offset,
            inherited,
            keep_quantity,
            keep_period,
            context,
            choice_context,
        )
    return []


def _clause_assertions(
    line: str,
    section: str,
    digest: str,
    page: int,
    start: int,
    inherited: Polarity,
    keep_quantity: bool,
    keep_period: bool,
    context: tuple[int, str] | None,
    choice_context: tuple[int, str] | None,
) -> list[Assertion]:
    polarity = _observed_polarity(line)
    if inherited != "asserted":
        polarity = inherited if polarity in {"asserted", inherited} else "unknown"
    if context is not None and (
        _PRIVATE.search(context[1]) or _EMBEDDED_PRIVATE_LABEL.search(context[1])
    ):
        context = None
        polarity = "unknown"
    span_start, quote = context if context is not None else (start, line)
    common = {
        "section": section,
        "polarity": polarity,
        "locator": _span(digest, page, span_start, quote),
        "quote": quote,
    }
    if _PRIVATE.search(line) or _EMBEDDED_PRIVATE_LABEL.search(line):
        return [Assertion.model_validate({**common, "kind": "private"})]
    skill_context = common
    if polarity == "asserted" and choice_context is not None:
        choice_start, choice_quote = choice_context
        if _PRIVATE.search(choice_quote) or _EMBEDDED_PRIVATE_LABEL.search(choice_quote):
            choice_start, choice_quote = start, line
        skill_context = {
            **common,
            "polarity": "unknown",
            "locator": _span(digest, page, choice_start, choice_quote),
            "quote": choice_quote,
        }
    results = [
        Assertion.model_validate({**skill_context, "kind": "skill", "alias": alias})
        for match in _SKILL.finditer(line)
        if (alias := _ALIASES.get(match.group().casefold()))
    ]
    quantities = list(_QUANTITY.finditer(line))
    excluded = {
        match.start()
        for left, right in zip(quantities, quantities[1:], strict=False)
        if _QUANTITY_CONNECTOR.fullmatch(line[left.end() : right.start()])
        for match in (left, right)
    }
    results.extend(
        Assertion.model_validate({**common, "kind": "quantity", "quantity": _quantity(match)})
        for match in quantities
        if keep_quantity
        and match.start() not in excluded
        and not _RANGE_PREFIX.search(line[: match.start()])
        and not _AMBIGUOUS_SIGN_PREFIX.search(line[: match.start()])
        and not (
            match["unit"].casefold() in {"vnd", "usd"}
            and _AMBIGUOUS_GROUPING.search(match["number"])
        )
    )
    results.extend(
        Assertion.model_validate(
            {
                **common,
                "kind": "education"
                if section == "education"
                else "work_period"
                if section == "work" and not _career_break(line, match)
                else "job_text",
                "period": _period(match),
            }
        )
        for match in _PERIOD.finditer(line)
        if keep_period
    )
    if not results and section in {"work", "education", "projects", "certifications"}:
        results.append(
            Assertion.model_validate(
                {
                    **common,
                    "kind": "education" if section == "education" else "job_text",
                }
            )
        )
    return results


def _group_state(text: str, depth: int) -> tuple[int, bool]:
    previous = depth
    malformed = False
    for mark in _PARENTHESIS.finditer(text):
        if mark.group() == "(":
            depth += 1
        elif depth > 0:
            depth -= 1
        else:
            malformed = True
    return depth, malformed or previous > 0 or depth > 0


def _ends_in_list_separator(clause: str) -> bool:
    end = len(clause)
    while end:
        character = clause[end - 1]
        if character in ",;:|&/":
            return True
        if character.isalnum() or character == "_":
            break
        end -= 1
    return (
        _LIST_CONNECTOR_END.search(clause, max(0, end - _QUALIFIER_BOUNDARY_CHARS), end) is not None
    )


def _wrapped_context_lines(pages: list[Page]) -> set[tuple[int, int]]:
    withheld: set[tuple[int, int]] = set()
    previous: tuple[int, int] | None = None
    previous_ends_in_choice = False
    preceding_qualifier = False
    previous_qualified = False
    previous_tail = ""
    for page in pages:
        if page["state"] != "extracted":
            continue
        for index, raw in enumerate(page["text"].splitlines()):
            line = raw.strip()
            if not line or len(line) > MAX_ASSERTION_LINE:
                # An omitted line gives no evidence that a governing cue ended.
                continue
            current = (page["page"], index)
            heading = _heading(line)
            clause = line if heading is None else line[heading[1] :]
            if heading is None and (marker := re.match(_LIST_ITEM_PREFIX, clause)):
                clause = clause[marker.end() :]
            first_end, last_start = len(clause), 0
            for end, next_start in _field_boundaries(clause, _SENTENCE_BOUNDARY):
                if next_start == len(clause):
                    break
                first_end = min(first_end, end)
                last_start = next_start
            first, last = clause[:first_end], clause[last_start:]
            starts_with_choice = bool(_CHOICE_START.match(first))
            ends_in_choice = bool(_CHOICE_END.search(last))
            dangling_list = _ends_in_list_separator(last)
            polarity = _observed_polarity(last)
            qualifier_continues = (
                polarity != "asserted"
                or _QUALIFIED_QUANTITY.fullmatch(last.rstrip(":")) is not None
            ) and (
                dangling_list
                or not (_SKILL.search(last) or _QUANTITY.search(last) or _PERIOD.search(last))
            )
            if starts_with_choice and heading is None and previous is not None:
                withheld.add(previous)
            if (
                starts_with_choice
                or ends_in_choice
                or (previous_ends_in_choice and heading is None)
            ):
                withheld.add(current)
            boundary = len(previous_tail)
            join = previous_tail + " " + line[:_QUALIFIER_BOUNDARY_CHARS]
            starts_independent_clause = (
                preceding_qualifier
                and _SENTENCE_BOUNDARY.match(join, boundary)
                and _INDEPENDENT_CLAUSE.match(first)
                and _SKILL.search(first)
            )
            inherits_qualifier = heading is None and (
                (preceding_qualifier and not starts_independent_clause)
                or (previous_qualified and _LEADING_LIST_SEPARATOR.match(line) is not None)
            )
            inherits_sign = (
                heading is None
                and _AMBIGUOUS_SIGN_PREFIX.fullmatch(previous_tail) is not None
                and _QUANTITY.match(line) is not None
            )
            if inherits_qualifier or inherits_sign:
                if previous is not None:
                    withheld.add(previous)
                withheld.add(current)
            split_qualifier = any(
                match.start() < boundary < match.end()
                for match in _QUALIFIED_QUANTITY.finditer(join)
            )
            standalone_postfix = _POSTFIX_QUALIFIER.fullmatch(line) is not None
            if heading is None and previous is not None and (split_qualifier or standalone_postfix):
                withheld.update((previous, current))
            previous = current
            previous_tail = last[-_QUALIFIER_BOUNDARY_CHARS:]
            previous_ends_in_choice = ends_in_choice
            carries_inherited_scope = inherits_qualifier and last_start == 0
            preceding_qualifier = qualifier_continues or (carries_inherited_scope and dangling_list)
            previous_qualified = polarity != "asserted" or carries_inherited_scope
    return withheld


def normalize_pdf_pages(pages: list[Page], *, content_digest: str) -> Extraction:
    sections = dict.fromkeys(SECTIONS, 0)
    assertions: list[Assertion] = []
    limit = False
    omitted_assertion_lines = 0
    section = ""
    private_continuation = False
    pending_group = 0
    wrapped_contexts = _wrapped_context_lines(pages)
    for page in pages:
        position = 0
        uncertain_columns = False
        if page["state"] != "extracted":
            if section != "contact":
                section = ""
            continue
        for index, raw in enumerate(page["text"].splitlines(keepends=True)):
            wrapped_context = (page["page"], index) in wrapped_contexts
            line = raw.strip()
            leading = len(raw) - len(raw.lstrip())
            heading = _heading(line) if pending_group == 0 else None
            if _MIXED_PRIVATE_COLUMNS.search(line) and any(
                (part_heading := _heading(part)) is not None and part_heading[0] == "contact"
                for part in _MIXED_PRIVATE_COLUMNS.split(line)
            ):
                uncertain_columns = True
                section = "contact"
            if heading is not None:
                section, offset = heading
                sections[section] += 1
                line = line[offset:]
                leading += offset
                private_continuation = False
            pending_group, unresolved_group = _group_state(line, pending_group)
            if len(line) > MAX_ASSERTION_LINE or (
                line and (uncertain_columns or unresolved_group or wrapped_context)
            ):
                omitted_assertion_lines += 1
                private_continuation |= bool(
                    (_PRIVATE.search(line) or _PRIVATE_LABEL.search(line)) and line.endswith(":")
                )
                if len(line) > MAX_ASSERTION_LINE:
                    private_continuation |= bool(
                        _PRIVATE.search(line) or _EMBEDDED_PRIVATE_LABEL.search(line)
                    )
            elif line and not limit:
                found, private_field = _line_assertions(
                    line,
                    "contact" if private_continuation else section,
                    content_digest,
                    page["page"],
                    position + leading,
                )
                private_continuation |= private_field
                available = MAX_ASSERTIONS - len(assertions)
                assertions.extend(found[:available])
                limit = len(found) > available
                if limit:
                    omitted_assertion_lines += 1
            elif line:
                omitted_assertion_lines += 1
            position += len(raw)
    processed = sum(page["state"] == "extracted" for page in pages)
    textless = sum(page["state"] == "textless" for page in pages)
    omitted = len(pages) - processed - textless
    incomplete = omitted > 0 or textless > 0 or limit or omitted_assertion_lines > 0
    coverage = Coverage(
        processed_pages=processed,
        textless_pages=textless,
        omitted_pages=omitted,
        sections={
            name: "repeated"
            if count > 1
            else "observed"
            if count
            else "unknown"
            if incomplete
            else "absent"
            for name, count in sections.items()
        },
        assertion_limit_reached=limit,
        omitted_assertion_lines=omitted_assertion_lines,
    )
    return Extraction(
        state="unreadable" if not processed else "partial" if incomplete else "complete",
        pages=pages,
        assertions=assertions,
        coverage=coverage,
    )


def skill_signals(extraction: Extraction) -> tuple[SkillSignal, ...]:
    """Project only versioned aliases and pointers, with no free text or personal fields."""
    return tuple(
        SkillSignal(alias=alias, polarity=item.polarity, locator=item.locator)
        for item in extraction.assertions
        if item.kind == "skill" and (alias := item.alias) is not None and alias in SKILLS
    )
