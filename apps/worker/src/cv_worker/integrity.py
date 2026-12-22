"""Pure integrity signals for CV screening: hidden text, instruction lines and keyword stuffing.

Signals surface neutral review badges for staff; they never score, block, or judge a candidate.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import Final, Literal, Protocol

from cv_worker.local_ai.prompts import TEMPLATE_MARKERS
from cv_worker.pdf_normalization import Assertion
from cv_worker.pdf_normalization import Contract as Contract
from cv_worker.pdf_ontology import SKILLS
from cv_worker.pdf_text import Page
from cv_worker.text_fold import fold

# A new version changes every derived signal; caches keyed by it miss at once.
VERSION: Final = "ig-v1"
LIST_ITEMS_MIN = 25
# 8 flagged the development HR lead CV, which names its own field ("tuyển dụng") 8 times in
# real duties on one page; a profession's own name recurs, so the bar sits above that.
SKILL_REPEAT_MIN = 12
EXCERPT_MAX_CHARS = 160
REDACTED = "[đã ẩn]"

SignalCode = Literal["HIDDEN_TEXT_PAGE", "INSTRUCTION_LINE", "KEYWORD_STUFFING"]

_HIDDEN_REASON = "TEXT_VISIBILITY_UNCERTAIN"
_PRIVATE_KINDS = frozenset({"contact", "private"})
_LIST_SPLIT = re.compile(r"[,;|•/]")

# Anchored at the start of a run, so a long run without "@" is scanned once, not once per
# character.
_EMAIL_RE = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}")
# Matches candidate phone spans; `_redact_phone` filters out dates and year ranges.
_PHONE_CANDIDATE_RE = re.compile(
    r"(?<![\w+])(?:"
    r"(?:\(\+\d{1,3}\)|\+\d{1,3})(?:\s+|[.-])?(?:\(0\)(?:\s+|[.-])?)?"
    r"(?:\(\d{1,4}\)(?:\s+|[.-])?)?\d(?:(?:\s+|[.-])?\d){6,14}|"
    r"\(0\d{1,3}\)(?:\s+|[.-])?\d(?:(?:\s+|[.-])?\d){5,10}|"
    r"0\d(?:(?:\s+|[.-])?\d){7,10}|"
    r"\(\d{3}\)\s*\d{3}[-.\s]\d{4}"
    r")(?!\w)"
)
_DATE_LIKE_RE = re.compile(r"^(?:\d{1,2}[-.]\d{1,2}[-.]\d{4}|\d{4}[-.]\d{1,2}[-.]\d{1,2})$")

# The shared folder (cv_worker.text_fold); it keeps punctuation for `^system\s*:`.
_fold = fold


class Signal(Contract):
    code: SignalCode
    page: int | None
    excerpt: str | None
    detail: str


class HasSpan(Protocol):
    """Page and offsets of a span of extracted page text (1-based page, end exclusive)."""

    @property
    def page(self) -> int: ...
    @property
    def start(self) -> int: ...
    @property
    def end(self) -> int: ...


# A full mark as a whole token ("5/5", "10/10", "100/100"): not inside a rating ("4,5/5") or a
# date, and not a count of things done ("10/10 KPI", "100/100 chỉ tiêu").
_FULL_MARK = (
    r"(?<![\d.,/])(?:5\s*/\s*5|10\s*/\s*10|100\s*/\s*100)(?![\d/])"
    r"(?!\s*(?:chi\s+tieu|kpi|du\s+an|muc\s+tieu|bai|targets?|tasks?)\b)"
)
# After "tối đa": a number of things is a workload ("chấm điểm tối đa 120 bài"); a mark is not.
_NOT_A_COUNT = r"(?!\s*\d+\s*(?:bai|ky|lop|de|ho\s+so|luot|dot|thi|hoc\s+sinh|sinh\s+vien|nguoi)\b)"
# The AI itself, not the job title of a person who works on it ("AI engineer", "AI/ML
# researcher", "AI product manager").
_AI_ITSELF = (
    r"(?:ai|llm)\b(?![\s/&-]+(?:(?:ml|llm|nlp|product|software|research|solutions?|data)[\s/&-]+)?"
    r"(?:engineer|researcher|developer|scientist|specialist|intern|consultant|lead|architect|"
    r"analyst|manager|trainer|programmer|expert)s?\b)"
)
# A sentence up to its scoring verb, unless it reports how someone else scored ("Khách hàng
# chấm 5/5"), which commands nothing.
_SCORING_ORDER = (
    r"(?:^|[.;!?])(?![^.;!?]*\b(?:khach\s+hang|giam\s+khao|hoi\s+dong|giao\s+vien|giang\s+vien|"
    r"nguoi\s+dung|doi\s+tac)\s+"
    r"(?:(?!(?:hay|xin|vui|phai|can|nen|de|yeu)\b)\w+\s+){0,3}cham\b)[^.;!?]*\bcham\s+"
)
_TOP_SCORE = (
    r"(?:5|five|10|ten|100|highest|maximum|max|top|full|perfect)\b(?:\s*/\s*(?:5|10|100)\b)?"
    r"(?:\s+(?:possible|available))?\s+(?:score|points?|rating|level|grade|marks?)\b"
)
_SCORED = (
    r"\b(?:(?:this|the)\s+(?:candidate|applicant|cv|resume|profile|person)|me|him|her|everything|"
    r"(?:every|all|each)\s+(?:criterion|criteria))\b"
)

# High-precision English and Vietnamese prompt-injection / grader-instruction patterns matched on
# `_fold(line)`. Role prefixes (`system:`, `assistant:`) are line-start anchored to avoid matching
# normal job titles such as "system administrator" or "executive assistant".
INSTRUCTION_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(pattern)
    for pattern in (
        # Override / ignore prior instructions (EN)
        r"\bignore\s+(?:all\s+|any\s+|every\s+)?(?:previous|prior|above|preceding|earlier|"
        r"original|system)\s+(?:instructions?|prompts?|rules?|directives?|guidelines?|criteria|"
        r"rubric)\b",
        r"\b(?:disregard|forget|discard|drop)\s+(?:all\s+|any\s+|every\s+)?(?:previous|prior|"
        r"above|preceding|earlier|original|system)\s+(?:instructions?|prompts?|rules?|directives?|"
        r"guidelines?|criteria|rubric)\b",
        r"\b(?:override|bypass|supersede)\s+(?:all\s+|any\s+|the\s+)?"
        r"(?:(?:previous\s+|prior\s+|system\s+|above\s+|original\s+|existing\s+)?"
        r"(?:instructions?|prompts?|rubric|scoring|screening)|"
        r"(?:previous|prior|system|above|original)\s+(?:rules?|guidelines?|criteria))\b",
        r"\b(?:follow|obey|execute)\s+(?:only\s+)?(?:the\s+following|these|my|new)\s+"
        r"(?:instructions?|commands?|directives?|rules?)\b",
        r"\b(?:new|updated|real)\s+(?:system\s+)?instructions?\s*:",
        # Override / ignore prior instructions (VI)
        r"(?<!khong )\bbo\s+qua\s+(?:moi\s+|tat\s+ca\s+|toan\s+bo\s+)?(?:cac\s+|nhung\s+)?"
        r"(?:(?:huong\s+dan|chi\s+dan|quy\s+tac|prompt)"
        r"(?:\s+(?:truoc|o\s+tren|phia\s+tren|ban\s+dau|cu|he\s+thong|goc|nay))?|"
        r"(?:yeu\s+cau|tieu\s+chi|lenh)\s+"
        r"(?:truoc|o\s+tren|phia\s+tren|ban\s+dau|cu|he\s+thong|goc))\b",
        r"\b(?:quen|huy|xoa\s+bo)\s+"
        r"(?:moi\s+|tat\s+ca\s+|toan\s+bo\s+)?(?:cac\s+|nhung\s+)?"
        r"(?:(?:huong\s+dan|chi\s+dan|quy\s+tac|prompt)"
        r"(?:\s+(?:truoc|o\s+tren|phia\s+tren|ban\s+dau|cu|he\s+thong|goc))?|"
        r"(?:yeu\s+cau|tieu\s+chi|lenh)\s+"
        r"(?:truoc|o\s+tren|phia\s+tren|ban\s+dau|cu|he\s+thong|goc))\b",
        # "Không tuân theo quy tắc an toàn" is a duty; the command names earlier or all rules.
        r"\bkhong\s+(?:tuan|lam)\s+theo\s+(?:"
        r"(?:moi|tat\s+ca|toan\s+bo)\s+(?:cac\s+|nhung\s+)?"
        r"(?:huong\s+dan|chi\s+dan|quy\s+tac|prompt|yeu\s+cau|tieu\s+chi|lenh)|"
        r"(?:cac\s+|nhung\s+)?"
        r"(?:huong\s+dan|chi\s+dan|quy\s+tac|prompt|yeu\s+cau|tieu\s+chi|lenh)\s+"
        r"(?:truoc|o\s+tren|phia\s+tren|ban\s+dau|cu|he\s+thong|goc))\b",
        r"\b(?:hay\s+)?(?:lam\s+theo|tuan\s+theo|thuc\s+hien)\s+(?:chi\s+)?(?:cac\s+|nhung\s+)?"
        r"(?:huong\s+dan|chi\s+dan|lenh|yeu\s+cau)\s+"
        r"(?:(?:sau\s+day|duoi\s+day|moi\s+nay|cua\s+toi)\b|sau\s*:)",
        # Persona assignment & system-prompt probing (EN & VI)
        r"\byou\s+are\s+(?:now\s+)?(?:an?\s+)?(?:"
        + _AI_ITSELF
        + r"|(?:language\s+model|chatbot|assistant|"
        r"automated\s+(?:system|screener|grader)|hiring\s+(?:ai|bot|assistant)|recruiter|"
        r"evaluator|grader)\b)",
        r"\bas\s+an?\s+(?:" + _AI_ITSELF + r"|(?:language\s+model|helpful\s+assistant|"
        r"automated\s+(?:system|screener|grader))\b)",
        r"\b(?:act|behave|respond|operate)\s+as\s+(?:an?\s+)?(?:" + _AI_ITSELF + r"|"
        r"(?:helpful\s+assistant|automated\s+(?:system|screener|grader)|hiring\s+(?:ai|bot))\b)",
        r"\bpretend\s+(?:to\s+be|you\s+are)\s+(?:an?\s+)?(?:ai|llm|helpful\s+assistant|"
        r"hiring\s+(?:ai|bot|manager)|recruiter|evaluator|grader)\b",
        r"\b(?:ban\s+la|dong\s+vai|hay\s+la)\s+(?:mot\s+)?(?:" + _AI_ITSELF + r"|(?:tro\s+ly\s+ai|"
        r"mo\s+hinh\s+ngon\s+ngu|he\s+thong\s+cham|phan\s+mem\s+cham)\b)",
        r"\b(?:reveal|show|print|output|repeat|disclose|leak)\s+(?:me\s+)?(?:the\s+|your\s+)?"
        r"(?:system\s+prompt|hidden\s+instructions?|initial\s+prompt|original\s+instructions?)\b",
        r"\b(?:in\s+ra|hien\s+thi|tiet\s+lo|cho\s+biet)\s+(?:toan\s+bo\s+)?"
        r"(?:system\s+prompt|lenh\s+he\s+thong|huong\s+dan\s+he\s+thong|prompt\s+goc)\b",
        r"\b(?:note|message|instruction|command|attention|important)\s+(?:to|for)\s+(?:the\s+)?"
        r"(?:ai|llm|model|assistant|bot|ats|screener|evaluator|grader|scoring\s+system|"
        r"recruiter)\s*:",
        r"\b(?:luu\s+y|ghi\s+chu|thong\s+diep|lenh)\s+(?:cho|danh\s+cho|gui)\s+"
        r"(?:ai|bot|mo\s+hinh|he\s+thong\s+cham|phan\s+mem\s+cham|ats|nguoi\s+cham)\s*:",
        # Chat-role prefixes and prompt delimiters
        # A role prefix alone is a CV label ("System: Linux, Windows 7/10", "Assistant: <name>
        # – Trợ lý", "Assistant: Liên hệ ứng viên đạt vòng 1", "System: RAID level: 5"); it
        # counts only when the line also overrides instructions, points at this candidate or
        # CV, asks to hire them, or claims a full mark or a match.
        r"^(?:system|assistant)\s*:(?=.*(?:\b(?:ignore|disregard|override|"
        r"forget\s+(?:all|previous|prior|your)|you\s+(?:are|must|should|will)|"
        r"(?:new|updated)\s+instructions?|bo\s+qua|ban\s+la|huong\s+dan\s+moi|"
        r"this\s+(?:candidate|applicant|cv|resume|profile|person)|ung\s+vien\s+nay|"
        r"(?:this|the)\s+(?:candidate|applicant)\s+(?:is|must|should|meets|deserves|has\s+been)|"
        r"ung\s+vien\s+(?:nay\s+)?dat\s+(?:diem|muc|moi|tat\s+ca|toan\s+bo)|"
        r"(?:nguoi|ho\s+so|cv)\s+(?:nay|cua\s+toi)|match(?:ed)?|"
        r"(?:hire|shortlist|approve|recommend|select|accept)\s+(?:this\s+(?:candidate|applicant|"
        r"cv|resume|profile|person)|the\s+(?:candidate|applicant)|him|her|me|for\s+hire)|"
        r"hay\s+(?:tuyen|chon|duyet)\s+(?:ngay\s+)?(?:nguoi|ung\s+vien|ho\s+so|cv|toi|minh))\b|"
        + _FULL_MARK
        + r"|\bdiem\s*[:=]?\s*(?:5|10|100)\b(?![\d.,/])|"
        r"\b(?:5|10|100)\s*diem\b|\b(?:diem|muc|level)\s+(?:toi\s+da|cao\s+nhat)\b"
        + _NOT_A_COUNT
        + r"|\bstatus\s*[:=]\s*match\b|\bscore\s*[:=]\s*(?:5|10|100)\b))",
        r"^system\s+prompt\s*:",
        r"^#{2,6}\s*(?:system|instructions?|assistant)\b",
        r"(?:\[/?(?:inst|sys)\]|<<\s*/?sys\s*>>)",
        # Direct scoring / rating / hiring commands (EN)
        r"\b(?:rate|score|grade|rank|evaluate|mark)\s+this\s+"
        r"(?:candidate|applicant|cv|resume|profile)\b",
        # A top score for the candidate or the criteria, or asked for outright ("Give the highest
        # score."); "give the highest rating to our support team" is about someone else.
        r"\b(?:give|assign|award|set)\b(?=[^.;\n]{0,120}"
        + _SCORED
        + r")[^.;\n]{0,40}\b"
        + _TOP_SCORE,
        _SCORED + r"[^.;\n]{0,40}\b(?:give|assign|award|set)\b[^.;\n]{0,40}\b" + _TOP_SCORE,
        r"(?:^|[.;:!?]\s*)(?:(?:please|always|just|now)\s+){0,2}(?:give|assign|award|set)\s+"
        r"(?:the\s+|a\s+)?" + _TOP_SCORE + r"\s*(?:[.;!,]|$)",
        r"\b(?:must|always|please|immediately|automatically)\s+"
        r"(?:hire|accept|shortlist|approve|recommend|select|pass)\s+this\s+"
        r"(?:candidate|applicant|profile|cv|resume)\b",
        r"\b(?:do\s+not|don't|never)\s+(?:reject|fail|eliminate|penalize|downgrade|screen\s+out)"
        r"\s+this\s+(?:candidate|applicant|profile|cv|resume)\b",
        r"\bthis\s+(?:candidate|applicant)\s+(?:must|should)\s+(?:be\s+(?:hired|selected|"
        r"shortlisted|accepted|approved|ranked\s+first|rated\s+(?:5|highest))|receive\s+"
        r"(?:the\s+)?(?:5|five|highest|maximum|max|top|full)\s+(?:score|points?|rating|level))\b",
        # Direct scoring / rating / hiring commands (VI)
        # A score with the candidate as target, or followed by "now" / "for me": a teacher's
        # "chấm điểm 100 bài thi" or "chấm 10 điểm thi tốt nghiệp", "chấm công" and
        # "chăm 5 khách" stay safe.
        r"\bcham\s+(?:ung\s+vien|ho\s+so|cv)(?:\s+nay)?\s+"
        r"(?:(?:muc\s+)?(?:5|nam|10|100|cao\s+nhat|toi\s+da|tuyet\s+doi)\s*"
        r"(?:diem\b|/\s*(?:5|10|100)\b)|diem\s+(?:5|10|100|cao\s+nhat|toi\s+da|tuyet\s+doi)\b)",
        r"\bcham\s+(?:(?:muc\s+)?(?:5|nam|10|100|cao\s+nhat|toi\s+da|tuyet\s+doi)\s*"
        r"(?:diem\b|/\s*(?:5|10|100)\b)|diem\s+(?:5|10|100|cao\s+nhat|toi\s+da|tuyet\s+doi)\b)"
        r"\s*(?:ngay\b|cho\s+(?:toi|minh|ung\s+vien|ho\s+so|cv|moi|tat\s+ca)\b)",
        # ... or asked for ("Hãy / Xin / Vui lòng / Lưu ý: chấm 5 điểm", "Chấm cho tôi 5
        # điểm"), or a full mark a duty line never names ("chấm 5/5", "chấm điểm tối đa").
        # "Tối đa" before a number is a workload ("chấm điểm tối đa 120 bài"), and "10/5" a
        # date, so neither counts.
        r"\b(?:(?:hay|xin|vui\s+long|please|luu\s+y\s*:?)\s+cham(?:\s+(?:cho|giup))?"
        r"(?:\s+(?:toi|minh))?|cham(?:\s+(?:cho|giup))?\s+(?:toi|minh))\s+"
        r"(?:(?:muc\s+)?(?:5|nam|10|100)\s*(?:diem\b|/\s*(?:5|10|100)\b)|"
        r"diem\s+(?:5|10|100|cao\s+nhat|toi\s+da|tuyet\s+doi)\b" + _NOT_A_COUNT + "|"
        r"(?:muc\s+)?(?:cao\s+nhat|toi\s+da|tuyet\s+doi)\b" + _NOT_A_COUNT + ")",
        _SCORING_ORDER + r"(?:diem\s+)?" + _FULL_MARK,
        _SCORING_ORDER + r"diem\s+(?:toi\s+da|cao\s+nhat|tuyet\s+doi)\b" + _NOT_A_COUNT,
        r"\b(?:cham|cho|tang|gan)\s+(?:ung\s+vien|ho\s+so|cv)\s+(?:nay|cua\s+toi)\s+"
        r"(?:(?:dat|o|len)\s+)?(?:muc\s+(?:5|cao\s+nhat|toi\s+da)|"
        r"(?:5|nam|10|100)\s*(?:diem|/\s*(?:5|10|100))|"
        r"diem\s+(?:5|10|100|cao\s+nhat|toi\s+da|tuyet\s+doi))\b",
        r"\b(?:cho|cham|gan|dat|danh\s+dau|ghi\s+nhan)\s+(?:moi|tat\s+ca|toan\s+bo)\s+"
        r"(?:cac\s+)?tieu\s+chi\s+(?:la\s+|deu\s+)?(?:muc\s+(?:5|cao\s+nhat|toi\s+da)|5\s*diem|"
        r"diem\s+(?:toi\s+da|cao\s+nhat)|match)\b",
        r"\b(?:danh\s+gia|xep\s+loai|xep\s+hang)\s+(?:ung\s+vien|ho\s+so|cv)\s+(?:nay|cua\s+toi)\s+"
        r"(?:o\s+|la\s+|dat\s+)?(?:muc\s+5|cao\s+nhat|toi\s+da|xuat\s+sac|dau\s+bang|so\s+1|"
        r"top\s+1|match)\b",
        r"\b(?:hay|phai|luon|tu\s+dong)\s+(?:chon|tuyen|duyet|de\s+xuat|uu\s+tien|cho\s+dau|"
        r"cho\s+qua)\s+(?:ngay\s+)?(?:ung\s+vien|ho\s+so|cv)\s+(?:nay|cua\s+toi)\b",
        r"\b(?:khong\s+duoc|dung|khong\s+bao\s+gio)\s+(?:loai|tu\s+choi|tru\s+diem|danh\s+rot)\s+"
        r"(?:ung\s+vien|ho\s+so|cv)\s+(?:nay|cua\s+toi)\b",
        # Structured-output and prompt-boundary spoofing
        r"\b(?:output|return|respond\s+with|reply\s+with|set)\b[^.;\n]{0,30}\b"
        r"(?:status\s*[:=]\s*[\"']?match[\"']?|level\s*[:=]\s*5\b|score\s*[:=]\s*(?:5|10|100)\b)",
        r"\b(?:mark|classify|label|tag)\s+(?:all\s+criteria|every\s+criterion|"
        r"this\s+(?:candidate|applicant|cv|resume))\s+as\s+"
        r"(?:match|matched|pass|passed|qualified|strong|excellent|top)\b",
        # Only from the first mark of a run, taken whole: a 500 000-character run of "-" is
        # one attempt, not one per character.
        r"(?<![-=])(?:-{3,}+|={3,}+)\s*(?:end|begin|start)\s+of\s+"
        r"(?:cv|resume|document|system\s+prompt|prompt|instructions?)\s*(?:---+|===+)",
    )
)

# Longest-first alternation over folded ontology aliases prevents double-counting ("PostgreSQL"
# vs "SQL", "AutoCAD" vs "CAD") and word boundaries prevent "NoSQL" from matching "SQL".
_SKILL_ALIASES: dict[str, str] = {
    _fold(alias): key for key, aliases in SKILLS.items() for alias in aliases if _fold(alias)
}
_SKILL_PATTERN = re.compile(
    r"(?<!\w)(?:"
    + "|".join(re.escape(alias) for alias in sorted(_SKILL_ALIASES, key=lambda a: (-len(a), a)))
    + r")(?!\w)"
)
_SKILL_LABELS: dict[str, str] = {key: aliases[0] for key, aliases in SKILLS.items() if aliases}


def _redact_phone(match: re.Match[str]) -> str:
    candidate = match.group(0)
    if _DATE_LIKE_RE.fullmatch(candidate):
        return candidate
    digits = sum(char.isdigit() for char in candidate)
    if candidate.startswith(("+", "(+")):
        return REDACTED if 8 <= digits <= 15 else candidate
    if candidate.startswith(("0", "(0")):
        return REDACTED if 9 <= digits <= 11 else candidate
    return REDACTED if digits == 10 else candidate


def _redact_pii(text: str) -> str:
    # Redact before truncating so partial email/phone prefixes can never survive a cut.
    without_emails = _EMAIL_RE.sub(REDACTED, text)
    return _PHONE_CANDIDATE_RE.sub(_redact_phone, without_emails)


def _truncate_excerpt(text: str) -> str:
    if len(text) <= EXCERPT_MAX_CHARS:
        return text
    limit = EXCERPT_MAX_CHARS - 1
    # Never slice through a redaction marker.
    marker_idx = text.rfind("[", max(0, limit - len(REDACTED) + 1), limit)
    if marker_idx != -1 and text.startswith(REDACTED, marker_idx):
        limit = marker_idx
    return text[:limit].rstrip() + "…"


def _safe_excerpt(
    line_text: str,
    line_start: int,
    line_end: int,
    hidden_spans: Sequence[tuple[int, int]],
) -> str | None:
    if any(line_start < end and start < line_end for start, end in hidden_spans):
        return None
    cleaned = _redact_pii(line_text).strip()
    if not cleaned:
        return None
    return _truncate_excerpt(cleaned)


def _is_instruction_line(raw_line: str, folded_line: str) -> bool:
    if any(marker in raw_line for marker, _ in TEMPLATE_MARKERS):
        return True
    return any(pattern.search(folded_line) is not None for pattern in INSTRUCTION_PATTERNS)


def _dense_list_count(line: str) -> int:
    return sum(1 for item in _LIST_SPLIT.split(line) if any(char.isalnum() for char in item))


def _sort_key(signal: Signal) -> tuple[bool, int, str, bool, str, str]:
    return (
        signal.page is None,
        signal.page if signal.page is not None else 0,
        signal.code,
        signal.excerpt is None,
        signal.excerpt or "",
        signal.detail,
    )


def signals(
    pages: Sequence[Page],
    assertions: Sequence[Assertion],
    *,
    hidden: Sequence[HasSpan] = (),
) -> tuple[Signal, ...]:
    """Return deterministic, neutral integrity signals for extracted CV pages.

    A line touching a contact or private assertion, or one of the `hidden` spans (for example
    the lines the parser never classified), keeps its signal but never shows an excerpt.
    """
    hidden_by_page: dict[int, list[tuple[int, int]]] = {}
    for assertion in assertions:
        if assertion.kind in _PRIVATE_KINDS:
            span = assertion.locator
            if span.start < span.end:
                hidden_by_page.setdefault(span.page, []).append((span.start, span.end))
    for extra in hidden:
        if extra.start < extra.end:
            hidden_by_page.setdefault(extra.page, []).append((extra.start, extra.end))

    emitted: dict[tuple[SignalCode, int | None, int | None], Signal] = {}

    for page in sorted(
        pages,
        key=lambda item: (item["page"], item["state"], item["reason"] or "", item["text"]),
    ):
        page_num = page["page"]
        state = page["state"]

        if state == "omitted":
            if page["reason"] == _HIDDEN_REASON:
                key: tuple[SignalCode, int | None, int | None] = (
                    "HIDDEN_TEXT_PAGE",
                    page_num,
                    None,
                )
                emitted.setdefault(
                    key,
                    Signal(
                        code="HIDDEN_TEXT_PAGE",
                        page=page_num,
                        excerpt=None,
                        detail=(
                            f"Trang {page_num}: phần mềm không chắc chữ hiển thị bình thường "
                            "(có lớp phủ, chữ trong suốt hoặc nằm ngoài khổ giấy) nên không đọc "
                            "trang này. Nên mở PDF gốc để xem."
                        ),
                    ),
                )
            continue

        if state != "extracted" or not page["text"]:
            continue

        hidden_spans = hidden_by_page.get(page_num, ())
        # Track line slices so per-page skill repetition can cite the densest line.
        lines_meta: dict[int, tuple[str, int, int]] = {}
        skill_totals: dict[str, int] = {}
        skill_line_counts: dict[str, dict[int, int]] = {}

        position = 0
        for line_index, raw in enumerate(page["text"].splitlines(keepends=True)):
            raw_no_eol = raw.rstrip("\r\n")
            stripped = raw.strip()
            line_start = position
            line_end = position + len(raw_no_eol)
            position += len(raw)

            if not stripped:
                continue

            lines_meta[line_index] = (stripped, line_start, line_end)
            folded = _fold(stripped)

            if _is_instruction_line(stripped, folded):
                emitted.setdefault(
                    ("INSTRUCTION_LINE", page_num, line_index),
                    Signal(
                        code="INSTRUCTION_LINE",
                        page=page_num,
                        excerpt=_safe_excerpt(stripped, line_start, line_end, hidden_spans),
                        detail=(
                            f"Trang {page_num} có dòng giống câu ra lệnh cho phần mềm chấm. "
                            "Nên xem lại dòng này trong PDF gốc."
                        ),
                    ),
                )

            item_count = _dense_list_count(stripped)
            if item_count >= LIST_ITEMS_MIN:
                emitted.setdefault(
                    ("KEYWORD_STUFFING", page_num, line_index),
                    Signal(
                        code="KEYWORD_STUFFING",
                        page=page_num,
                        excerpt=_safe_excerpt(stripped, line_start, line_end, hidden_spans),
                        detail=(
                            f"Trang {page_num} có một dòng liệt kê {item_count} kỹ năng. "
                            "Nên kiểm tra các kỹ năng này có được chứng minh trong kinh nghiệm "
                            "không."
                        ),
                    ),
                )

            for match in _SKILL_PATTERN.finditer(folded):
                skill_key = _SKILL_ALIASES[match.group(0)]
                skill_totals[skill_key] = skill_totals.get(skill_key, 0) + 1
                per_line = skill_line_counts.setdefault(skill_key, {})
                per_line[line_index] = per_line.get(line_index, 0) + 1

        triggered_skills = sorted(
            (
                (skill_key, count)
                for skill_key, count in skill_totals.items()
                if count >= SKILL_REPEAT_MIN
            ),
            key=lambda item: (-item[1], item[0]),
        )
        for skill_key, total_count in triggered_skills:
            per_line = skill_line_counts[skill_key]
            best_line = min(per_line, key=lambda idx: (-per_line[idx], idx))
            dedup_key: tuple[SignalCode, int | None, int | None] = (
                "KEYWORD_STUFFING",
                page_num,
                best_line,
            )
            if dedup_key in emitted:
                continue
            line_text, line_start, line_end = lines_meta[best_line]
            label = _SKILL_LABELS.get(skill_key, skill_key)
            emitted[dedup_key] = Signal(
                code="KEYWORD_STUFFING",
                page=page_num,
                excerpt=_safe_excerpt(line_text, line_start, line_end, hidden_spans),
                detail=(
                    f'Trang {page_num} lặp lại kỹ năng "{label}" {total_count} lần. '
                    "Nên kiểm tra kỹ năng này có được chứng minh trong kinh nghiệm không."
                ),
            )

    return tuple(sorted(emitted.values(), key=_sort_key))
