"""Conservative source assertions for the Phase 15 text layout."""

import re
from collections.abc import Iterator, Mapping
from datetime import date
from decimal import Decimal
from fractions import Fraction
from hashlib import sha256
from itertools import pairwise
from typing import Literal, NamedTuple

from pydantic import BaseModel, ConfigDict

from cv_worker.contact_values import ContactValue, contact_values
from cv_worker.pdf_ontology import (
    INTRODUCTIONS,
    JOB_PART_HEADINGS,
    LABEL_HEADINGS,
    SECTIONS,
    SKILLS,
    STANDALONE_HEADINGS,
)
from cv_worker.pdf_text import Page
from cv_worker.person_names import UPPER, names_somebody, starts_like_a_name

NORMALIZATION_VERSION = "pdf-normalization-v3"
MAX_ASSERTIONS = 4096
MAX_ASSERTION_LINE = 2048
# Lines after an opening bracket among which its closing one is looked for.
_GROUP_LINES = 4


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


def _by_alias(headings: Mapping[str, tuple[str, ...]]) -> dict[str, str]:
    return {alias: name for name, aliases in headings.items() for alias in aliases}


_SECTION = _by_alias(SECTIONS)
_STANDALONE = _SECTION | _by_alias(STANDALONE_HEADINGS)
_LABEL = _by_alias({**LABEL_HEADINGS, "": (*LABEL_HEADINGS[""], *INTRODUCTIONS)})
# Sections that tell what the candidate did or can do. Elsewhere (contacts, and the lines under
# no heading or a personal one) unlabelled personal details are expected.
_CAREER_SECTIONS = frozenset(SECTIONS) - {"contact"}
_ALIASES = {alias.casefold(): name for name, aliases in SKILLS.items() for alias in aliases}
_SKILL = re.compile(
    r"(?<!\w)("
    + "|".join(map(re.escape, sorted(_ALIASES, key=lambda a: (-len(a), a))))
    + r")(?!\w)",
    re.IGNORECASE,
)
_TIME_UNIT = r"(?:năm|tháng|tuần|ngày|years?|months?|weeks?|days?)"
_QUANTITY = re.compile(
    r"(?<![\w+.,−–—-])(?P<number>[0-9]{1,12}(?:[.,][0-9]{1,12})?)\s*"
    rf"(?P<unit>{_TIME_UNIT}|%|VND|USD)(?!\w)",
    re.IGNORECASE,
)
_BOUND = (
    r"(?:at least|at most|more than|less than|greater than|no more than|no less than|"
    r"approximately|roughly|nearly|almost|up to|minimum|maximum|estimated|approx|circa|"
    r"ít nhất|nhiều nhất|tối thiểu|tối đa|không dưới|không quá|xấp xỉ|ước tính)"
)
_BOUND_AFTER = r"(?:or more|or less|trở lên|trở xuống)"
_POSITIONAL = r"(?:over|under|above|below|about|around|hơn|dưới|trên|khoảng|gần|tầm|chừng)"
_QUALIFIED_QUANTITY = re.compile(
    rf"\b(?:{_BOUND}|{_BOUND_AFTER})\b|"
    # Words that also say where ("trên bàn", "dưới sự hướng dẫn", "under the CFO") qualify
    # only a number after them, through punctuation ("About (5 years)", "Khoảng: 5 năm"), or
    # one on the next line when they end the line.
    rf"\b{_POSITIONAL}\b"
    r"(?=[\s(\[{:\"'“”‘’~≈]*(?:[0-9]|$))|"
    # After a number they bound it whatever follows: "5 years and over working with Python".
    r"\b(?:and|or|hoặc|và)\s+(?:over|under|above|below|more|less|hơn|dưới|trên)\b|"
    rf"[<>]=?|[≤≥~≈]|[0-9]\s*\+|\b{_TIME_UNIT}\s*\+",
    re.IGNORECASE,
)
# What ties a qualifier or an alternative to a period: it stands right before it, or right after
# it with nothing else to qualify ("2018 – 2020 trở lên"; not "2018 – 2020: tối thiểu 5 tỷ").
_QUALIFIES_NEXT = re.compile(
    rf"(?:\b(?:{_BOUND}|{_POSITIONAL}|hoặc|or)\b|[<>≤≥~≈])[\s.(\[:\"“~≈]{{0,8}}\Z", re.I
)
_QUALIFIES_PREVIOUS = re.compile(
    rf"\+|[\s(]{{0,4}}(?:(?:{_BOUND}|{_BOUND_AFTER})\s{{0,4}}(?=[),.;:]|\Z)|(?:hoặc|or)\b)", re.I
)
# A qualifier on a duration: "Trên 5 năm", "5+ years", "5 years and over", "5 năm trở lên".
_DURATION_NEXT = re.compile(rf"\W{{0,8}}(?:[0-9]+(?:[.,][0-9]+)?\s*)?{_TIME_UNIT}\b", re.I)
_DURATION_PREVIOUS = re.compile(rf"\b{_TIME_UNIT}\W{{0,8}}\Z", re.I)
# A dated line that starts by saying the candidate stopped working is a career break, not a
# work period ("03/2022 – 08/2022: nghỉ việc để điều trị"); "tỷ lệ nghỉ việc" later in a duty is
# not.
_CAREER_BREAK = re.compile(
    r"[\s:,.;–—-]*(?:(?:tạm\s+)?nghỉ\b(?!\s+dưỡng\b)|career\s+break\b|sabbatical\b|"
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
OPEN_DATES = frozenset({"hiện tại", "hiện nay", "nay", "present", "current", "now"})
_MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
_MONTH_NAME = (
    # "may" in lower case is a Vietnamese trade: "Công nhân may 2018 – 2020".
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|(?-i:May|MAY)|june?|july?|"
    r"aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
)
_YEAR = r"(?:19|20)[0-9]{2}(?![0-9])"
_DAY = r"[0-9]{1,2}(?:st|nd|rd|th)?"
# "09/18" is 2018, "09/98" is 1998.
_CENTURY, _LAST_CENTURY_FROM = 2000, 70
_DATE_JOIN = r"(?:\s?/\s?|[.-])"
_DATE = (
    # "2018-03-01", "2018.03".
    r"(?:[0-9]{4}(?:[.-][0-9]{2}){1,2}(?![0-9])|"
    # "Sep 2021", "September, 2021", "15 Mar 2016", "March 15, 2016".
    rf"(?:{_DAY}\s)?{_MONTH_NAME}(?:[.,]?\s|[./-]){_YEAR}|{_MONTH_NAME}\.?\s{_DAY},?\s{_YEAR}|"
    # "09/2018", "09.2018", "01/09/2018", "T9/2018", "Tháng 09/2018".
    rf"(?:(?:tháng|t)\s?)?[0-9]{{1,2}}{_DATE_JOIN}(?:[0-9]{{1,2}}{_DATE_JOIN})?{_YEAR}|"
    # "Tháng 9 năm 2018".
    rf"tháng\s?[0-9]{{1,2}}\s(?:năm\s)?{_YEAR}|"
    # "09/18": the second number is no month, so it is a year.
    r"(?:0?[1-9]|1[0-2])/(?:1[3-9]|[2-9][0-9])(?![0-9])|"
    r"(?:năm\s)?(?:19|20)[0-9]{2}|" + "|".join(sorted(OPEN_DATES, key=len, reverse=True)) + ")"
)
_DATE_RANGE = (
    r"(?:\s*(?:[-–—]{1,2}>?|[→~])\s*(?:(?:đến|tới|to)\s)?|"
    r"\s+(?:to|until|till|đến|tới)\s+(?:hết\s)?)(?:ngày\s)?"
)
# "Tỷ lệ cô/trẻ: 1/15 - 1/20" is a range of ratios. Of Januaries it is one at the start of a line
# or in brackets of its own: "1/19 - 1/21: Nhân viên kho".
_JANUARIES = r"(?:^|(?<=^[-–•*·+]\s)|(?<=\())"
_RATIOS = r"1/[0-9]{2}\s*[-–—]\s*1/[0-9]{2}(?![0-9])"
_PERIOD = re.compile(
    rf"(?<![\w/.-])(?:{_JANUARIES}|(?!{_RATIOS}))(?P<start>{_DATE}){_DATE_RANGE}(?P<end>{_DATE})(?![\w/-]|\.[0-9])",
    re.IGNORECASE,
)
# Words that name nothing but a personal detail when a line starts with them.
_PRIVATE_LABELS = (
    r"dân tộc|ethnicity|tôn giáo|quốc tịch|nationality|citizenship|nơi sinh|place of birth|"
    r"địa chỉ|họ và tên|họ tên|tên đầy đủ|full name|candidate name|date of birth|d\.o\.b\.|dob|"
    r"ngày sinh|năm sinh|giới tính|hôn nhân|marital|căn cước|cccd|pronouns?|đại từ nhân xưng|"
    r"người tham chiếu|người tham khảo|người liên hệ|người bảo lãnh|"
    r"người xác nhận|người thân|khi cần báo tin|mã số thuế cá nhân|"
    r"reference contact|referee|emergency contact|quê quán|nguyên quán|"
    r"nơi cấp|cmnd|chứng minh nhân dân|số định danh|(?:giấy tờ )?tùy thân|sinh nhật|birthday|"
    r"birth date|hometown"
)
# A place of work, a network or a delivery: "Địa chỉ IP", "Địa chỉ làm việc", "Địa chỉ giao hàng".
_OTHER_ADDRESS = (
    r"(?!(?:(?<=địa chỉ)|(?<=address))\s+(?:IP|MAC|web|URL|e-?mail|làm việc|giao hàng|công ty|"
    r"khách hàng|cửa hàng|chi nhánh)\b)"
)
# The ages of the people served, not of the candidate: "aged 11 to 15", "độ tuổi (4–5 tuổi)",
# "equipment aged 10 years".
_OTHER_AGES = (
    r"(?!\W{0,4}[0-9]{1,3}(?:\s+tuổi)?\s*(?:\+|(?:[-–—]|(?:to|and|or|đến|tới)\s)\s*"
    r"(?:[0-9]|over|above|older|under|up)|(?:years?|months?|trở)\b))"
)
# Words that also start a duty, an employer or a course: "Address customer complaints", "Tuổi
# Trẻ", "Passport control officer", "Gender Studies".
_PRIVATE_TERM = (
    rf"(?:(?:{_PRIVATE_LABELS}|address){_OTHER_ADDRESS}|(?:tuổi|age|aged(?=\s+[0-9])){_OTHER_AGES}|"
    r"gender|sex|religion|disability|khuyết tật|passport|hộ chiếu|chỉ(?=\s*:)|references?|"
    r"hộ khẩu|chỗ ở|nơi ở|thường trú|tạm trú|cư trú|chiều cao|cân nặng)"
)
# Where an address names its place, and the number of a house.
_NAMED_PLACE = (
    r"(?:(?:phường|quận|huyện|xã|thị trấn|thị xã|thôn|ấp|xóm|khu phố|tổ dân phố|ngõ|ngách|hẻm|"
    r"đường|phố|chung cư|căn hộ|khu dân cư|kdc|khu đô thị)"
    rf"\s+(?:[0-9]|(?-i:[{UPPER}])).*|"
    # What also opens a job title names a place by its number only: "Tổ 12", "Lô B2", "Ward 5"
    # but "Tổ Trưởng Sản Xuất", "Ward Nurse".
    r"(?:tổ|lô|khóm|block|flat|district|ward|street)\s+[a-z]{0,2}[0-9].*)"
)
_HOUSE_NUMBER = (
    # A level of a language and "3D" are no house: "N2 Tiếng Nhật", "3D Artist".
    r"(?![23]d\s|(?:[abc][12]|n[1-5])\s+(?:tiếng|english|japanese|chinese|korean|french|german)\b)"
    r"(?:(?:số(?:\s+nhà)?|nhà(?:\s+số)?)\s+)?[a-z]?[0-9]{1,4}[a-z]?(?:/[0-9]{1,4}[a-z]?)*"
)
# A number of things or of a time, no house: "500 khách hàng", "5 new features".
_COUNTED = (
    rf"[0-9]+\s+(?:{_TIME_UNIT}|khách hàng|dự án|đối tác|nhân viên|nhân sự|kỹ sư|sản phẩm|bài|"
    r"khóa học|khoá học|hợp đồng|đơn hàng|chứng chỉ|giải thưởng|tính năng|new|more)\b"
)
# What names a personal detail only as a label with its colon, or in front of its value.
_PRIVATE_SHORT_LABEL = (
    r"(?:(?:đ\s?/\s?c|đc|hktt|(?:nơi\s+)?đkhktt|quê|tôn giáo|người giới thiệu|d\.?o\.?b\.?)"
    r"(?:\s+liên hệ)?\s*[:：]|"
    # The homes a builder worked on are none: "Nhà riêng: 12 căn biệt thự".
    r"nhà riêng\s*[:：](?!\s*[0-9]+\s+(?:căn|biệt thự|ngôi|công trình|dự án)\b)|"
    r"gia đình\s*[:：]\s*(?=[^\W\d])|"
    # A date of birth in any form, but no staff ("NS: 50 nhân sự") and no mark ("Sinh: 8.5").
    rf"(?:ns|sinh)\s*[:：]\s*(?=[0-9])(?![0-9][.,][0-9]{{1,2}}(?![0-9.])|"
    rf"[0-9]+\s+(?!(?:th|năm|tuổi|{_MONTH_NAME}))(?-i:(?=[^\W\d_])[^{UPPER}]))|"
    rf"add\s*[:：]\s*(?=[0-9])(?!{_COUNTED})|"
    r"(?:gt|giới)\s*[:：]\s*(?=(?:nam|nữ|male|female)\b)|"
    # The candidate's family: "Vợ: Lê Thị Mai, giáo viên", "Em gái: Thu Hà". See _RELATIVE for
    # words that also mean something else.
    r"(?:(?:cha|bố|ba)\s+(?:mẹ|má)|cha|bố|mẹ|vợ|chồng)\s*[:：]|"
    r"(?:con|anh|chị|em)\s+(?:trai|gái|ruột)\s*[:：]\s*(?=[^\W\d])|"
    rf"(?:parents|father|mother|wife|husband|spouse)\s*[:：]\s*(?=(?-i:[{UPPER}])|$)|"
    rf"(?:má(?:\s+ruột)?|con|son|daughter|brother|sister)\s*[:：]\s*(?=(?-i:[{UPPER}])\w*\s+(?-i:[{UPPER}])))"
)
# A citizen's identity number, whatever its label: twelve digits after the province code.
_IDENTITY_NUMBER = r"(?<![\w.,/-])0[0-9]{2}(?:[ .]?[0-9]{3}){3}(?![\w/-]|[.,][0-9])"
# "3-12 years old" are the ages of the people served.
_YEARS_OLD = r"(?<![-–—][0-9]\s)(?<![-–—][0-9]{2}\s)years?[\s-]old"
# What a sentence about oneself says instead of a label: "sinh năm 1995, quê ở Nam Định, đã kết
# hôn", "a 31-year-old married accountant".
_PRIVATE_STATEMENT = (
    r"(?:sinh\s+(?:năm|ngày|ra)|quê\s+(?:ở|tại|em|tôi|mình)|tên\s+(?:là|tôi|em|mình)|"
    r"(?:tôi|em|mình)\s+tên|đã\s+(?:kết hôn|lập gia đình|có\s+(?:gia đình|vợ|chồng|con))|"
    r"chưa\s+kết hôn|độc thân|(?:(?:cư\s+)?trú|ngụ)\s+(?:ở|tại)|cao\s+1m[0-9]{2}|"
    r"ly hôn|(?:theo\s+)?đạo\s+(?:phật|thiên chúa|tin lành|công giáo)|phật giáo|sống\s+(?:ở|tại)|"
    rf"born|{_YEARS_OLD}|married|divorced|status\s*[:：]\s*single|living\s+in|my\s+name)"
    r"(?:(?<=\W)|(?!\w))"
)
# An account in the candidate's name; in a career section it may be a channel they run.
_OWN_ACCOUNT = (
    r"(?:(?:facebook|fb|zalo|skype|linkedin|telegram|viber)\s*[:：]|(?:facebook|fb|linkedin)\.com/)"
)
_PRIVATE = re.compile(
    rf"\b(?:{_PRIVATE_TERM}(?!\w)|{_PRIVATE_STATEMENT}|{_OWN_ACCOUNT})", re.IGNORECASE
)
_LABEL_PREFIX = (
    r"(?:(?:số|thẻ|độ|nơi|hiện|hiện đang|tình trạng|trạng thái|ngày tháng|current|home|permanent|"
    r"mailing|present|contact|correspondence|full|my)\s+)?"
)
_LINE_START = rf"^\W{{0,12}}{_LABEL_PREFIX}"
# Where a field can start: the line, or after a separator, a dash or a column gap. The spaces are
# bounded so that a long run of them is read once.
_FIELD_START = (
    r"(?:^\W{0,12}|(?:(?<=[,;:|/(•.])|(?<=\s[-–—])|(?<=\s\s))\s{0,4}(?:[-–•*·+]\s{0,4})?)"
    rf"{_LABEL_PREFIX}"
)
_LABEL_DETAIL = (
    r"(?:\s+(?:thường trú|tạm trú|hiện tại|hiện nay|liên hệ|liên lạc|nhà riêng|nhà|nơi ở|"
    r"công dân|đời|status|identity|number|no\.?|số)){0,2}(?:\s*\([^()]{0,40}\))?"
)
# A relative only when somebody is named: "Anh: Lê Văn Tám", not "Anh: TOEIC Speaking" or "BA:
# Business Analyst".
_RELATIVE = re.compile(
    rf"{_FIELD_START}(?:ba(?:\s+ruột)?|anh|chị|em)\s*[:：](?P<name>[^,;|(]*)", re.IGNORECASE
)
# A personal detail stated as a field. The same words inside a duty or an employer's name ("báo
# Tuổi Trẻ", "trường Dân tộc nội trú", "theo độ tuổi") are none.
_PRIVATE_FIELD = re.compile(
    # A line that starts with such a label, whatever follows ("Địa chỉ IP" is a network's).
    rf"{_LINE_START}(?:{_PRIVATE_LABELS})(?!\w){_OTHER_ADDRESS}|"
    rf"{_FIELD_START}{_PRIVATE_SHORT_LABEL}|{_IDENTITY_NUMBER}|"
    # A label and a separator, or alone on its line.
    rf"{_FIELD_START}{_PRIVATE_TERM}{_LABEL_DETAIL}(?:\s*(?:[:：=]|\.{{2,}}|…)|\s+[-–—]\s)|"
    rf"{_LINE_START}{_PRIVATE_TERM}{_LABEL_DETAIL}\W*$|"
    # A label and a value only a personal detail takes: "Dân tộc Kinh", "Tuổi 30", "Sex male".
    rf"{_FIELD_START}(?:{_PRIVATE_LABELS}|address|religion){_LABEL_DETAIL}\s+(?:tại\s+)?"
    rf"(?!(?:IP|MAC|URL)\b)(?:[0-9]|(?-i:[{UPPER}])|không\b|none\b)|"
    rf"{_FIELD_START}{_PRIVATE_TERM}{_LABEL_DETAIL}\s+(?:[a-z]{{0,2}}[0-9]|"
    r"(?:nam|nữ|male|female|yes|no|none|không|độc thân|chưa|đã|có gia đình|ly hôn|single|"
    r"married|divorced|vận động|chân|tay|mắt|nhẹ|he|she|they|mr|mrs|ms|dr|ông|bà)\b)|"
    # An age: "Nam, 28 tuổi", "Tôi 28 tuổi", "con trai 5 tuổi", "30 years of age".
    r"(?:^\W{0,12}|(?<=[,;|(])\s{0,4}|"
    r"\b(?:tôi|mình|em|nam|nữ|hiện|hiện tại|hiện nay|năm nay)\s+)"
    r"(?:(?:đã|vừa|tròn|vừa\s+tròn)\s+)?[1-9][0-9]\s+tuổi\b(?!\s+(?:trở|thọ|nợ)\b)|"
    r"\b(?:con(?:\s+(?:trai|gái|nhỏ))?|vợ|chồng|bố|cha|mẹ|anh|chị)\s+[1-9]?[0-9]\s+tuổi\b|"
    rf"\bi\s+am\s+aged{_OTHER_AGES}\s+[1-9][0-9]\b|"
    r"\b[1-9][0-9]\s+years\s+of\s+age\b|"
    # The number of a document: "Có hộ chiếu B1234567", "căn cước 001095000001".
    r"\b(?:hộ chiếu|passport|cccd|cmnd|căn cước)\s+(?:công dân\s+)?(?:(?:số|no\.?|number)\s+)?"
    r"[a-z]{0,2}[0-9]{6,12}\b|"
    # A street address: "Hiện ở địa chỉ 12 Láng Hạ".
    rf"\b(?:địa chỉ|address)\s+(?:số\s+)?[0-9]{{1,5}}[a-z]?\s+(?-i:[{UPPER}])|"
    # The last word before a bracketed or trailing label: "Nhà tại địa chỉ: 12 Láng Hạ",
    # "Chỗ ở hiện tại (địa chỉ): 12 Láng Hạ".
    r"(?<!\w)\(?(?:địa chỉ|address\)?(?=\s*[:：]\s*[0-9]))\)?\s*[:：]|"
    # A statement about oneself: "Tôi là người dân tộc Tày", "I have Vietnamese nationality".
    rf"(?:\b(?:my|(?:tôi|mình|em|i)\s+(?:là|bị|có|thuộc|theo|am|have))|"
    rf"^\W{{0,12}}(?:là|bị|người|(?:có\s+)?thẻ\s+người))\s+"
    rf"(?:[\w’']{{1,24}}\s+){{0,3}}{_PRIVATE_TERM}(?!\w)",
    re.IGNORECASE,
)
# The day and the month of a full date, and what stands between them and its year.
_DAY_AND_MONTH = (
    rf"(?:(?:[0-9]{{1,2}}{_DATE_JOIN}){{2}}|ngày\s?[0-9]{{1,2}}\stháng\s?[0-9]{{1,2}}\snăm\s|"
    rf"{_MONTH_NAME}\.?\s{_DAY},?\s|{_DAY}\s{_MONTH_NAME}[.,]?\s)"
)
# What the lines above the first heading give about the candidate without any label: "Nữ",
# "Nam, 12/03/1995", "Số 45 Ngõ 102 Trường Chinh, Đống Đa".
_PERSONAL_DETAIL = (
    rf"(?:(?:nam|nữ|male|female)\b\W*(?:(?:[0-9]{{1,2}}{_DATE_JOIN}){{0,2}}{_YEAR}\W*)?|"
    rf"{_NAMED_PLACE}|"
    # "P.302 CT1, …", "KP. 3, …"; "số nhà" names an address by itself.
    r"(?:P|KP|Q|F)\.?\s?[0-9]+[a-z]?\s*(?:,|(?:CT[0-9]|block|tòa|toà|nhà|chung cư)).*|"
    r"số\s+nhà\s+[0-9].*|"
    rf"{_HOUSE_NUMBER}(?:\s*,\s*|\s+){_NAMED_PLACE})"
)
# A side column may put them under its languages, which share their section with certificates: a
# date of 2010 or later is that of one, and a statement about oneself opens its line.
_SIDE_DETAIL = re.compile(
    rf"\W*(?:{_PERSONAL_DETAIL}|{_DAY_AND_MONTH}(?:19[0-9]{{2}}|200[0-9])\W*|"
    r"(?:(?:tôi|em|mình|i|am|hiện|hiện tại|hiện nay|đang|nam|nữ|tình trạng|tín ngưỡng|[0-9]{1,2})"
    rf"\W+){{0,4}}{_PRIVATE_STATEMENT}.*|"
    rf"(?:https?://)?(?:www\.)?{_OWN_ACCOUNT}(?!.*\b(?:certifi|chứng chỉ|khóa học|course)).*)",
    re.IGNORECASE,
)
# What a number counts or a level names where the street of an address would stand: "500 Khách hàng
# CRM, phát triển …", "24/7 Vận hành …", "C1 Cambridge, …".
_NO_ADDRESS = (
    rf"(?:{_COUNTED}|24/7\s+(?-i:[{UPPER}])\w*\s+(?-i:(?=[^\W\d_])[^{UPPER}])|"
    r"[abc][12]\s+(?:cambridge|ielts|toeic|toefl|vstep|cefr)\b)"
)
# On the opening lines a lone year is one of birth, and a number before a name that of a house.
_OPENING_DETAIL = re.compile(
    rf"\W*(?:(?:hiện\s+)?(?:đang\s+)?ở\s+)?(?:{_PERSONAL_DETAIL}|{_DAY_AND_MONTH}{_YEAR}\W*|"
    rf"(?:[ns]n\s*[:：]?\s*)?(?:[0-9]{{1,2}}{_DATE_JOIN})?{_YEAR}\W*|"
    rf"(?!{_NO_ADDRESS}){_HOUSE_NUMBER}(?:\s*,\s*|\s+)(?-i:[{UPPER}])[^,]*,.*)",
    re.IGNORECASE,
)
_UNLABELLED_DETAIL = {"": _OPENING_DETAIL, "certifications": _SIDE_DETAIL}
# A bracketed note or the text between two commas or semicolons.
_PHRASE = re.compile(r"\([^()]*\)|[^,;()]+")
_ENGLISH_AUXILIARY = (
    r"(?:do|does|did|have|has|had|am|is|are|was|were|can|could|will|would|should|must)"
)
# "Không" is also the noun "air, space" ("không gian", "hàng không"), and opens idioms that
# affirm ("không chỉ", "không ngừng"). After "hàng" or "phòng" it is that noun when it ends the
# phrase or a name or a kind of aviation follows; before a predicate it negates ("khách hàng
# không hài lòng", "văn phòng không dùng Excel").
_NEGATING_KHONG = (
    r"\b(?<!\bhãng hàng\s)(?<!\bngành hàng\s)không"
    r"(?!\s+(?:chỉ|những|ngừng|gian(?!\s+(?:dối|lận)\b)|khí|quân|phận|trung(?!\s+thực\b))\b)"
    rf"(?!(?:(?<=\bhàng\skhông)|(?<=\bphòng\skhông))(?:\s*(?:[^\w\s]|$)|\s+(?-i:[{UPPER}])|"
    r"\s+(?:dân dụng|quân sự|giá rẻ|quốc tế|nội địa|và|tại)\b))(?: có)?"
)
# "No" is also a number sign ("No. 5") and part of a name: capitalised within a clause before
# another capitalised word ("at No Limits Co."), or before a company form ("No Limits Ltd").
_NEGATING_NO = (
    r"\bno(?!\.\s*[0-9])"
    rf"(?!(?-i:(?<=\w No)\s+[{UPPER}][^\W\d_{UPPER}]))"
    r"(?!(?-i:(?<=No)(?:\s+[\w&'’-]{1,24}){1,3}\s+"
    r"(?:Ltd|Co|Inc|LLC|JSC|Corp|Corporation|Company|Group|Limited)\b))"
)
_NEGATED = re.compile(
    rf"(?:{_NEGATING_KHONG}|\bchưa(?: từng)?|{_NEGATING_NO}|"
    r"\bnot(?!\s+only\b)|\bnever|\bwithout|\bexcept|\bngoại trừ|\bneither|\bnor|\bcannot|"
    rf"\b{_ENGLISH_AUXILIARY}\s+not(?!\s+only\b)|"
    r"\b(?:(?:am|is|are|was|were)\s+)?unable\s+to|"
    r"\b(?:haven|hasn|hadn|didn|doesn|don|isn|wasn|weren|aren|can|couldn|won|"
    r"wouldn|shouldn|mustn)['’]t(?!\s+(?:just|only)\b))\b",
    re.IGNORECASE,
)
_EVIDENCE_MODIFIERS = r"(?:(?:[a-z]{1,24}ly|yet|still|been|thể|từng|được|ngay|hề)\s+){0,4}"
# What denies the work itself. A negation of anything else is part of what the job was: "mạng
# không dây", "thực tập sinh không lương", "Doctors Without Borders".
_WORK_DENIED = (
    rf"{_NEGATED.pattern}\s+{_EVIDENCE_MODIFIERS}(?:(?:any|đi|có|in|at)\s+){{0,2}}"
    r"(?:làm|công tác|tham gia|kinh nghiệm|có|work(?:ed|ing)?|employ(?:ed|ment)|jobs?|have|had|"
    r"experience)\b"
)
# What denies the schooling itself: "Chưa từng học tại …", "Không có bằng đại học", not "chưa học
# xong", "chưa tốt nghiệp".
_SCHOOLING_DENIED = (
    rf"{_NEGATED.pattern}\s+{_EVIDENCE_MODIFIERS}"
    r"(?:(?:theo\s+)?học(?!\s+(?:xong|hết)\b)|tham gia|(?:có\s+)?bằng|"
    r"stud(?:y|ied)|attend(?:ed)?|enrol(?:l?ed)?)\b"
)


class _Denial(NamedTuple):
    opening: re.Pattern[str]
    closing: re.Pattern[str]


# Dates that open a statement of their own: "2018 - 2020: học nghề".
_OWN_CONTENT = re.compile(r"[\s:：]+\w")
_ONESELF = r"(?:(?:i|we|tôi|mình|em|chúng tôi|ứng viên|bản thân)\s+)?"


def _denial(denied: str) -> _Denial:
    return _Denial(
        opening=re.compile(rf"\W*{_ONESELF}(?:{_ENGLISH_AUXILIARY}\s+)?{denied}", re.I),
        closing=re.compile(denied, re.I),
    )


_WORK_DENIAL = _denial(_WORK_DENIED)
_SCHOOLING_DENIAL = _denial(_SCHOOLING_DENIED)
# A denial of the work that ends its line, or of a skill that is all of it, says nothing yet of what
# was not done or known: "Chưa có kinh nghiệm", "Chưa sử dụng" over "- Python". "Kho không có hàng
# tồn" and "Thanh lý thiết bị không sử dụng" are complete.
_OPEN_DENIAL = re.compile(
    rf"(?:{_WORK_DENIED}(?:\s+(?:kinh nghiệm|làm việc|experience))*|"
    rf"^\W*{_ONESELF}{_NEGATED.pattern}\s+{_EVIDENCE_MODIFIERS}"
    r"(?:sử dụng|dùng|biết|thành thạo|quen|use[ds]?|using|know|familiar|proficient|skilled))\W*$",
    re.I,
)
# A clause whose object stands on the next line: "Chưa có kinh nghiệm với" over "- Python".
_OPEN_END = re.compile(r"\b(?:với|về|trong|bằng|with|in|of|on|for)\W*$", re.I)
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
# "Di động: Flutter" is a skill: the word is a contact label only over a number.
_CONTACT_LABEL = (
    r"(?:e-?mail|(?:số\s+)?điện thoại|phone|sđt|đt|di động(?=\s*:?\s*(?:[(+0-9]|$))|tel)"
)
# "Company name: …" names a thing. Any other "… name:" may name a person.
_NAME_OF_A_PERSON = (
    "".join(
        rf"(?<!\b{thing}\s)"
        for thing in (
            "company",
            "employer",
            "organization",
            "organisation",
            "project",
            "product",
            "school",
            "university",
            "course",
            "system",
            "application",
            "app",
        )
    )
    + "name"
)
_PRIVATE_LABEL_TEXT = rf"(?:tên|{_NAME_OF_A_PERSON}|{_CONTACT_LABEL})\s*:"
# A field that opens with an e-mail or phone number, or with its label, gives somebody's contact
# details; one that names it in a sentence ("Hộp thư hỗ trợ help@…") is about the work.
_CONTACT_LEAD = re.compile(
    rf"\W{{0,12}}(?:(?:{_CONTACT_LABEL}|mobile|cell|fax|zalo|liên hệ|contact)\b\W{{0,12}}){{0,3}}",
    re.IGNORECASE,
)
# A line that opens the details of referees among the jobs: "Người tham chiếu: Anh Hải", "Tham
# khảo:". "Tham khảo: tài liệu ISO" is a duty.
_REFEREE_LABEL = re.compile(
    r"\W*(?:người (?:tham chiếu|tham khảo|giới thiệu|liên hệ)\s*[:：]|"
    r"tham (?:khảo|chiếu)\s*[:：]\s*$)",
    re.IGNORECASE,
)
# The role of a referee beside the name: "Người liên hệ: Ông Trần Hữu Tài, Giám đốc".
_REFEREE_ROLE = re.compile(r"[:：].*\w\s*[,–-]\s*\w")
# A line about a job under somebody's contact details: its duties, or a duty with a bullet, whose
# second word is no capitalized name ("- Lập báo cáo", not "- Lê Văn Nam"). A title or an employer
# there is that of the job, but of the referee when a label opened the details with a name alone.
_DUTY = (
    r"(?:công việc|nhiệm vụ|mô tả|trách nhiệm|thành tích|lý do|duties|responsibilities|"
    r"achievements|reason)\b[^:]{0,24}:|"
    rf"[-–•*·+]\s*[^\W\d]+\s+(?-i:(?=[^\W\d_])[^{UPPER}])"
)
_EMPLOYER = rf"(?:công ty|cty|tập đoàn|ngân hàng|bệnh viện|nhà máy|trường)\s+(?-i:[{UPPER}])"
_POST = rf"(?:(?:chức vụ|chức danh|vị trí|position|job title)\b[^:]{{0,24}}:|{_EMPLOYER})"
_JOB_DUTY = re.compile(rf"\W*(?:{_DUTY})", re.IGNORECASE)
_JOB_DETAIL = re.compile(rf"\W*(?:{_DUTY}|{_POST})", re.IGNORECASE)
_JOB_OPENING = re.compile(rf"\W*{_POST}", re.IGNORECASE)
_NAMES_EMPLOYER = re.compile(rf"\b{_EMPLOYER}", re.IGNORECASE)
# A date alone may tell when a job began: "Từ tháng 01/2018, 2 năm".
_DATED = re.compile(rf"(?<![\w/.-]){_DATE}(?![\w/-])", re.IGNORECASE)
# How many lines (employer, title, place) may stand between the first line of a job and its dates.
_LINES_ABOVE_DATES = 3
_COLUMN_WIDTH = 4
_COLUMN_GAP = rf"(?: {{{_COLUMN_WIDTH},}}|\t+)"
_CLAUSE_BOUNDARY = re.compile(rf"[;|•]+|{_COLUMN_GAP}|[/,]\s*(?={_PRIVATE_LABEL_TEXT})", re.I)
_SENTENCE_BOUNDARY = re.compile(
    r"(?<=[.!?…])(?<!\b[^\W\d_]\.)(?<!\b(?:Mr|Ms|Dr)\.)(?<!\bMrs\.)"
    r"(?<!\bapprox\.)(?!(?<=\bNo\.)\s+[0-9])"
    # The dot of "Jan. 2021".
    r"(?!(?:(?<=\b(?:jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\.)|(?<=\bsept\.))"
    r"\s+(?:19|20)[0-9]{2}\b)\s+(?=\S)",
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
# The marks of list items, with those Word takes from its symbol fonts. A heading that carries
# another symbol carries an icon.
_BULLETS = "-–—−+*•·‣▪▫◦●○■□✓✔➢➤►»>\uf0b7\uf0a7\uf0d8\uf0fc\uf076"
# "+ Đối soát công nợ" after "5 năm" is the next item, "5 năm" over "+" is "5 years or more".
_LIST_ITEM_PREFIX = re.compile(
    rf"(?:(?:[0-9]{{1,2}}|[a-z])[.)]\s+|[{re.escape(_BULLETS)}]\s*(?=[^\W\d]))", re.IGNORECASE
)
# Years at school in the table of one's life of an official form; an intern has a job, and so has
# a student who works beside the studies.
_PUPIL = re.compile(
    r"\W*(?:học sinh|sinh viên(?!\s+(?:thực tập|làm|bán thời gian|part))|"
    r"học (?:tại|ở|trường|lớp|phổ thông))\b",
    re.IGNORECASE,
)
# The bracket of "a) Lập báo cáo" closes nothing.
_ENUMERATION = re.compile(r"(?:[0-9]{1,2}|[a-z]|[ivx]{1,4})\)\s", re.IGNORECASE)
_HEADING = re.compile(
    r"^(?P<marker>(?:[0-9]{1,2}|[IVX]{1,4}|[A-H])[.)/]\s*|[^\w\s]\s*)?"
    r"(?P<title>.+?)(?P<colon>:\s*(?P<content>.*))?$"
)
# What a CV draws after a heading up to the margin: "HỌC VẤN ........", "SKILLS ______".
_HEADING_RULE = re.compile(r"(?<=\S)\s*[.…_=–—-]{3,}\s*$")
# The two languages of one heading: "HỌC VẤN / EDUCATION", "KINH NGHIỆM LÀM VIỆC (WORK EXPERIENCE)".
_HEADING_LANGUAGES = re.compile(r"\s*[/()|]\s*|\s+[-–—]\s+")
# A note after a heading: "KINH NGHIỆM LÀM VIỆC (từ gần đây nhất)".
_HEADING_NOTE = re.compile(r"\s*\([^()]*\)$")
# Two subjects under one heading: "HỌC VẤN & CHỨNG CHỈ", "KỸ NĂNG & CÔNG CỤ".
_HEADING_SUBJECTS = re.compile(r"\s*[&+,/]\s*|\s+(?:và|and)\s+")
# One of them: a few words, not the number of "Liên hệ +84 901 234 567".
_SUBJECT = re.compile(r"[^\W\d]+(?: [^\W\d]+){0,3}")
# The jobs of one trade: "KINH NGHIỆM GIẢNG DẠY", "KINH NGHIỆM LÁI XE", "TEACHING EXPERIENCE".
_TRADE_EXPERIENCE = re.compile(
    r"kinh nghiệm(?: [^\W\d]+){1,4}|(?:teaching|clinical|sales|research|industry|management|"
    r"practical|other|previous) experiences?"
)
_MIXED_PRIVATE_COLUMNS = re.compile(_COLUMN_GAP)
# A personal label alone: its value follows, as in a form printed with the labels over the values.
_BARE_PRIVATE_LABEL = re.compile(
    rf"{_LINE_START}(?:{_PRIVATE_TERM}|địa|name){_LABEL_DETAIL}\W*", re.IGNORECASE
)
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
                if not preserve_scoped or not (
                    any(pattern.search(note) for pattern in _SCOPED_NOTE_PATTERNS)
                    or any(contact_values(note))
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


class _Heading(NamedTuple):
    section: str
    # Where the content after the colon starts; the end of the line without any.
    offset: int
    title: str
    marker: str
    capitals: bool
    colon: bool
    # Whether the words also label a field or a part of a job, or are no heading of the table
    # but a wording built like one ("KINH NGHIỆM LÁI XE", "KỸ NĂNG & CÔNG CỤ").
    label: bool


def _heading_title(text: str, capitals: bool, content: bool) -> tuple[str, bool] | None:
    """The section a title names and whether the title is a label (see _Heading)."""
    title = " ".join(text.split()).casefold().removesuffix(" của bản thân")
    if title in _SECTION:
        return _SECTION[title], False
    # With content after the colon the longer headings are fields ("Kinh nghiệm chuyên môn: 5
    # năm"), but one in capitals over somebody's details is a heading ("NGƯỜI THAM KHẢO: Ông …").
    if title in _STANDALONE and (not content or (capitals and _STANDALONE[title] == "contact")):
        return _STANDALONE[title], False
    if content:
        return None
    if title in _LABEL:
        return _LABEL[title], True
    # "KINH NGHIỆM TÌNH NGUYỆN": experience of something done beside a job. Projects are the work
    # of an engineer: "KINH NGHIỆM DỰ ÁN".
    if _LABEL.get(title.removeprefix("kinh nghiệm ")) == "projects":
        return "projects", True
    if _TRADE_EXPERIENCE.fullmatch(title):
        return "work", True
    first, *others = _HEADING_SUBJECTS.split(title)
    known = _STANDALONE | _LABEL
    if others and first in known and all(map(_SUBJECT.fullmatch, others)):
        return known[first], True
    return None


def _marker_look(marker: str) -> str:
    """The kind of a heading's marker: numbers, letters and icons differ from one heading of a CV
    to the next, a list bullet does not."""
    if marker[-1:] in {".", ")", "/"} and len(marker) > 1:
        return "number"
    return marker if marker == "" or marker in _BULLETS else "icon"


def _heading(line: str) -> _Heading | None:
    """What a line reads as when it is a section heading; _headings decides whether it is one."""
    matched = _HEADING.fullmatch(_HEADING_RULE.sub("", line))
    if matched is None:
        return None
    capitals = matched["title"].isupper()
    content = bool(matched["content"])
    parts = [part for part in _HEADING_LANGUAGES.split(matched["title"]) if part.strip()]
    named = [_heading_title(part, capitals, content) for part in parts]
    first = named[0] if named else None
    if first is None or any(title is None or title[0] != first[0] for title in named):
        # Not one heading in two languages, but maybe a heading of several subjects.
        parts = [matched["title"]]
        first = _heading_title(parts[0], capitals, content)
    if first is None and not content and (note := _HEADING_NOTE.search(matched["title"])):
        # The note is read as the first content of the section: it may hold a phone number. The
        # years of the whole section ("(2012 – 2025)") are no job.
        titled = _heading(line[: matched.start("title") + note.start()])
        if titled and _PERIOD.search(note.group()):
            titled = titled._replace(offset=len(line))
        return titled and titled._replace(colon=matched["colon"] is not None, label=True)
    if first is None:
        return None
    return _Heading(
        section=first[0],
        offset=matched.start("content") if content else len(line),
        title=" ".join(parts[0].split()).casefold(),
        marker=_marker_look((matched["marker"] or "").strip()),
        capitals=capitals,
        colon=matched["colon"] is not None,
        label=first[1],
    )


def _headings(pages: list[Page]) -> dict[tuple[int, int], _Heading]:
    """The section headings of the CV by page and line. Words that also open a duty ("+ Đào
    tạo") or label a field or a part of a job ("Trình độ học vấn", "Summary", "Dự án:") are a
    heading in capitals, or when they look like the headings before them. With a colon they label
    such a part only once the career sections have begun. Only a career section
    holds duties: elsewhere a marker is that of a heading. Somebody's details are never a duty:
    a heading that names them is taken whatever its look."""
    found: dict[tuple[int, int], _Heading] = {}
    looks: set[tuple[str, bool]] = set()
    # The looks of the headings that stand alone with their colon ("HỌC VẤN:").
    colon_looks: set[tuple[str, bool]] = set()
    section = ""
    career = False
    for page in pages:
        if page["state"] != "extracted":
            continue
        for index, raw in enumerate(page["text"].splitlines()):
            heading = _heading(raw.strip())
            if heading is None:
                continue
            look = (heading.marker, heading.capitals)
            bare_colon = heading.colon and heading.offset == len(raw.strip())
            new_colon = heading.colon and not (bare_colon and look in colon_looks)
            job_part = heading.title in JOB_PART_HEADINGS
            duty = (
                heading.marker != ""
                and section in _CAREER_SECTIONS
                and (heading.section != "contact" or job_part)
            )
            if not heading.capitals and (
                (heading.label and career and new_colon)
                or ((heading.label or duty) and looks and look not in looks)
                or (job_part and career and (look not in looks or (bare_colon and new_colon)))
            ):
                continue
            if (
                career
                and heading.title in INTRODUCTIONS
                and (heading.colon or not heading.capitals)
            ):
                continue
            found[page["page"], index] = heading
            section = heading.section
            career |= section in _CAREER_SECTIONS
            looks.add(look)
            if bare_colon:
                colon_looks.add(look)
    return found


def _field_section(line: str, section: str) -> str:
    """The section of a line that names its own: schooling written among the jobs ("Trình độ đào
    tạo: Trung cấp Cơ khí (2012 – 2015)", "2009 - 2012: Học sinh trường THPT Mẫu") is no work."""
    label, colon, content = line.partition(":")
    title = " ".join(label.split()).casefold()
    schooling = colon and content and (_STANDALONE | _LABEL).get(title) == "education"
    period = _PERIOD.search(line)
    pupil = period is not None and _PUPIL.match(line, period.end()) is not None
    return "education" if section == "work" and (schooling or pupil) else section


def _is_private(text: str, section: str) -> bool:
    """Whether the text states a personal detail. Career content (a career section, or a line
    with a period) needs a labelled field; elsewhere, and in the reason for a career break,
    naming such a detail is enough. Above the first heading, and under the languages of a side
    column, a detail needs no name either."""
    period = _PERIOD.search(text)
    unlabelled = _UNLABELLED_DETAIL.get(section)
    if (
        _PRIVATE_FIELD.search(text)
        or any(
            names_somebody(relative["name"]) or starts_like_a_name(relative["name"])
            for relative in _RELATIVE.finditer(text)
        )
        or (unlabelled is not None and not period and unlabelled.fullmatch(text))
    ):
        return True
    if (section in _CAREER_SECTIONS or period) and not (period and _career_break(text, period)):
        return False
    return _PRIVATE.search(text) is not None


def _opens_contact_block(field: str, contacts: list[ContactValue], section: str) -> bool:
    """Whether the lines after a field with an e-mail or phone number are more of somebody's
    contact details, until a heading or a period. An identity number stands among such details
    too. In a career section the contact may belong to the work: only a field that is one opens
    a block there."""
    if section not in _CAREER_SECTIONS:
        return bool(contacts) or re.search(_IDENTITY_NUMBER, field) is not None
    return bool(contacts) and _CONTACT_LEAD.fullmatch(field[: contacts[0].start]) is not None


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


def _day_first(source: str) -> bool | None:
    """Whether a numeric date with its year last gives the day before the month; None when both
    readings are possible."""
    matched = re.fullmatch(r"([0-9]{1,2})\s?([/.-])\s?([0-9]{1,2})\s?[/.-]\s?[0-9]{4}", source)
    if matched is None:
        return None
    # Dots are written day first only.
    if matched[2] == "." or int(matched[1]) > 12:
        return True
    return False if int(matched[3]) > 12 else None


def _date_part(source: str, day_first: bool | None) -> DatePart:
    lowered = source.casefold()
    if lowered in OPEN_DATES:
        return DatePart(source=source, precision="open")
    numbers = [int(number) for number in re.findall(r"[0-9]+", source)]
    if named := re.search(_MONTH_NAME, source, re.IGNORECASE):
        *day_of_month, year_number = numbers
        numbers = [
            year_number,
            _MONTHS.index(named.group()[:3].casefold()) + 1,
            *day_of_month,
        ]
    elif len(numbers) > 1 and not re.match(r"[0-9]{4}", source):
        numbers.reverse()
        if len(numbers) == 3:
            if day_first is None:
                return DatePart(source=source, precision="ambiguous")
            if not day_first:
                numbers[1:] = numbers[:0:-1]
        if numbers[0] < 100:
            numbers[0] += _CENTURY + (0 if numbers[0] < _LAST_CENTURY_FROM else -100)
    year = numbers[0]
    month = numbers[1] if len(numbers) > 1 else None
    day = numbers[2] if len(numbers) > 2 else None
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
    sources = matched["start"], matched["end"]
    # The end that can be read one way only tells how the other is written: "01/06/2017 –
    # 31/12/2020".
    orders = {order for source in sources if (order := _day_first(source)) is not None}
    day_first = orders.pop() if len(orders) == 1 else None
    start, end = (_date_part(source, day_first) for source in sources)
    first, final = _date_bounds(start), _date_bounds(end)
    if first is None or final is None:
        return Period(start=start, end=end, chronology="unknown")
    if first[0] > final[1]:
        return Period(start=start, end=end, chronology="reversed")
    if first[1] > final[0]:
        return Period(start=start, end=end, chronology="unknown")
    elapsed = (final[0] - first[0]).days if first[0] == first[1] and final[0] == final[1] else None
    return Period(start=start, end=end, chronology="ordered", elapsed_days=elapsed)


def _dates_bounded(line: str) -> bool:
    """Whether a qualifier or an alternative is attached to a period of the line: next to it
    ("khoảng 2018 – 2020", "2018 – 2020 hoặc 2021"), on a duration given before it ("Trên 5 năm,
    2018 – 2023"), or an alternative between two periods. One on something else ("quản lý hơn 10
    nhân viên", "Hà Nội hoặc Huế") says nothing about the dates, and dates in brackets are what a
    duration before the bracket rounds ("Trên 4 năm (03/2021 – nay)")."""
    periods = list(_PERIOD.finditer(line))
    if not periods:
        return False
    if len(periods) > 1 and _CHOICE.search(line):
        return True
    return any(
        _QUALIFIES_NEXT.search(line, *_reach(period.start()))
        or _QUALIFIES_PREVIOUS.match(line, period.end())
        for period in periods
    ) or any(
        _DURATION_NEXT.match(line, qualifier.end())
        or _DURATION_PREVIOUS.search(line, *_reach(qualifier.start()))
        for qualifier in _QUALIFIED_QUANTITY.finditer(line, 0, periods[-1].start())
        if any(
            "(" not in line[qualifier.end() : period.start()]
            for period in periods
            if period.start() >= qualifier.end()
        )
    )


def _reach(position: int) -> tuple[int, int]:
    """The text before a position that can hold what qualifies it."""
    return max(0, position - _QUALIFIER_BOUNDARY_CHARS), position


def _governed_polarity(
    line: str, period: re.Match[str], polarity: Polarity, section: str
) -> Polarity:
    """The polarity of the period itself. The dates are denied when a denial of the work, or of
    the schooling under education, opens the clause, stands in the phrase the dates close, or
    follows them at once ("2018 – 2020: chưa từng làm"); one later in the line belongs to a duty
    ("2018 – 2020: Kho vận, không làm thất thoát")."""
    if polarity != "negated":
        return polarity
    denial = _SCHOOLING_DENIAL if section == "education" else _WORK_DENIAL
    before, after = line[: period.start()], line[period.end() :]
    if section == "education" and _OWN_CONTENT.match(after):
        # "Không học đại học, 2018 - 2020: học nghề".
        before = before.rpartition(",")[2]
    governed = (
        denial.opening.match(before)
        or denial.closing.search(before.rsplit(",", 1)[-1])
        or denial.opening.match(after)
    )
    return "negated" if governed else "asserted"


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
    contacts = list(contact_values(line))
    private = _is_private(line, section)
    if private or section == "contact" or _PRIVATE_LABEL.search(line):
        if private or not contacts:
            return [Assertion.model_validate({**common, "kind": "private"})]
    if contacts:
        return _contact_assertions(line, contacts, section, digest, page, start, polarity)
    results = []
    last = 0
    for end, next_start in _field_boundaries(line, _SENTENCE_BOUNDARY):
        results.extend(_expression_assertions(line[last:end], section, digest, page, start + last))
        last = next_start
    return results


def _phrases_of(line: str, contact: ContactValue) -> tuple[int, int]:
    """Where the phrases a contact stands in begin and end: its own brackets part them ("SĐT
    (028) 3812 3456")."""
    phrases = [
        phrase
        for phrase in _PHRASE.finditer(line)
        if phrase.start() < contact.end and contact.start < phrase.end()
    ]
    return phrases[0].start(), phrases[-1].end()


def _contact_assertions(
    line: str,
    contacts: list[ContactValue],
    section: str,
    digest: str,
    page: int,
    start: int,
    polarity: Polarity,
) -> list[Assertion]:
    """The contacts of a line, each quoting the whole line. A dated career line stays readable:
    there a contact quotes only its own phrase, and the rest is read as any other line."""
    phrases = [_phrases_of(line, item) for item in contacts]
    rest = [
        (left, line[left:right])
        for left, right in zip(
            [0, *(end for _, end in phrases)],
            [*(start for start, _ in phrases), len(line)],
            strict=True,
        )
    ]
    if section not in _CAREER_SECTIONS or not any(_PERIOD.search(text) for _, text in rest):
        phrases, rest = [(0, len(line))] * len(contacts), []
    results = []
    for item, (left, right) in zip(contacts, phrases, strict=True):
        quote = line[left:right].strip()
        offset = line.index(quote, left)
        results.append(
            Assertion(
                section=section,
                kind="contact",
                polarity=polarity,
                locator=_span(digest, page, start + offset, quote),
                quote=quote,
                normalized_value=item.normalized,
            )
        )
    for left, text in rest:
        clause = text.strip(" ,;")
        if clause:
            results.extend(
                _field_assertions(clause, section, digest, page, start + line.index(clause, left))
            )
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
    keep_period = not _dates_bounded(line)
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
) -> tuple[list[Assertion], bool, re.Pattern[str] | None]:
    """The assertions of a line, whether a contact heading or an open label makes the lines after
    it private, and, when the line opens a block of somebody's details, which lines of the block
    are about the job all the same (see _opens_contact_block)."""
    results = []
    private_continuation = False
    # A line that reads as a heading as a whole is one that _headings did not take: a duty ("+
    # Liên hệ"), or the label of somebody's details in a job ("Liên hệ:").
    title = _heading(line)
    labels_details = (
        title is not None
        and title.section == "contact"
        and not title.label
        and title.marker == ""
        and title.offset == len(line)
    )
    block = _JOB_DUTY if labels_details else None
    last = 0
    for end, next_start in _field_boundaries(line):
        field = line[last:end]
        stripped = field.strip()
        if stripped:
            position = start + last + len(field) - len(field.lstrip())
            hidden = private_continuation or block is not None
            field_section = "contact" if hidden else section
            found = _field_assertions(stripped, field_section, digest, page, position)
            results.extend(found)
            heading = _heading(stripped) if title is None else None
            private_continuation |= bool(
                (heading is not None and heading.section == "contact" and not heading.label)
                or _BARE_PRIVATE_LABEL.fullmatch(stripped)
                or (
                    (_is_private(stripped, section) or _PRIVATE_LABEL.search(stripped))
                    and stripped.endswith(":")
                )
            )
            contacts = list(contact_values(stripped))
            if _REFEREE_LABEL.match(stripped):
                told = contacts or _REFEREE_ROLE.search(stripped)
                block = _JOB_DETAIL if told else _JOB_DUTY
            elif _opens_contact_block(stripped, contacts, section):
                block = block or _JOB_DETAIL
        last = next_start
    if section in _CAREER_SECTIONS and _PERIOD.search(line):
        block = None
    return results, private_continuation, block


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
        _is_private(context[1], section) or _EMBEDDED_PRIVATE_LABEL.search(context[1])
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
    if _is_private(line, section) or _EMBEDDED_PRIVATE_LABEL.search(line):
        return [Assertion.model_validate({**common, "kind": "private"})]
    skill_context = common
    if polarity == "asserted" and choice_context is not None:
        choice_start, choice_quote = choice_context
        if _is_private(choice_quote, section) or _EMBEDDED_PRIVATE_LABEL.search(choice_quote):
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
                "polarity": _governed_polarity(line, match, polarity, section)
                if inherited == "asserted"
                else polarity,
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


def _text_lines(pages: list[Page]) -> list[tuple[tuple[int, int], str]]:
    """The lines with text by page and line, without their outer space."""
    return [
        ((page["page"], index), raw.strip())
        for page in pages
        if page["state"] == "extracted"
        for index, raw in enumerate(page["text"].splitlines())
        if raw.strip()
    ]


def _grouped_lines(
    pages: list[Page], headings: Mapping[tuple[int, int], _Heading]
) -> set[tuple[int, int]]:
    """The lines whose brackets do not close on the line itself. A bracket may close a few lines
    further on, before a heading that stands alone; one that does not is a slip of its own line
    only."""
    lines = _text_lines(pages)
    grouped: set[tuple[int, int]] = set()
    last = -1
    for index, (place, line) in enumerate(lines):
        if index <= last:
            continue
        enumerated = _ENUMERATION.match(line)
        depth, unresolved = _group_state(line[enumerated.end() :] if enumerated else line, 0)
        if unresolved:
            grouped.add(place)
        for following in range(index + 1, min(index + 1 + _GROUP_LINES, len(lines))):
            next_place, next_line = lines[following]
            heading = headings.get(next_place)
            if depth == 0 or (heading is not None and heading.offset == len(next_line)):
                break
            depth, _ = _group_state(next_line, depth)
            if depth == 0:
                last = following
                grouped.update(item for item, _ in lines[index : following + 1])
    return grouped


def _opens_job(lines: list[str]) -> bool:
    """Whether the first of the lines is the employer or the title of a job whose dates stand a
    little below. Dates that name an employer of their own ("01/2023 – nay: Công ty XYZ") are not
    those of the lines above."""
    if not _JOB_OPENING.match(lines[0]):
        return False
    for line in lines[: _LINES_ABOVE_DATES + 1]:
        if _PERIOD.search(line) or _DATED.search(line):
            return _NAMES_EMPLOYER.search(line) is None
        if names_somebody(line):
            return False
    return False


def _running_contact_lines(pages: list[Page]) -> set[tuple[int, int]]:
    """The page headers and footers that repeat a contact of another page: the line gives nobody's
    details anew, so the lines after it are not details either. The header where the contact
    stands first is the candidate's own."""
    running: set[tuple[int, int]] = set()
    texts = [lines for page in pages if (lines := _text_lines([page]))]
    contacts = [
        [{item.normalized for item in contact_values(line)} for _, line in lines] for lines in texts
    ]
    known = [set().union(*page) for page in contacts]
    for index, (lines, found) in enumerate(zip(texts, contacts, strict=True)):
        earlier = set().union(*known[:index])
        if found[0] and found[0] <= earlier:
            running.add(lines[0][0])
        if found[-1] and found[-1] <= earlier.union(*known[index + 1 :]):
            running.add(lines[-1][0])
    return running


def _wrapped_addresses(pages: list[Page]) -> set[tuple[int, int]]:
    """The lines an e-mail address is broken over ("pham.gia.huy@" over "example.com"), alone or
    after its label."""
    found: set[tuple[int, int]] = set()
    for (place, line), (next_place, following) in pairwise(_text_lines(pages)):
        head = line.split()[-1]
        address = head + following
        if (
            next_place == (place[0], place[1] + 1)
            and "@" in address
            and _CONTACT_LEAD.fullmatch(line[: -len(head)])
            and not any(contact_values(head))
            and not any(contact_values(following))
            and [value.text for value in contact_values(address)] == [address]
        ):
            found |= {place, next_place}
    return found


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


def _wrapped_context_lines(
    pages: list[Page], headings: Mapping[tuple[int, int], _Heading]
) -> set[tuple[int, int]]:
    withheld: set[tuple[int, int]] = set()
    previous: tuple[int, int] | None = None
    previous_ends_in_choice = False
    preceding_qualifier = False
    previous_qualified = False
    previous_tail = ""
    previous_polarity: Polarity = "asserted"
    previous_open = False
    for page in pages:
        if page["state"] != "extracted":
            continue
        for index, raw in enumerate(page["text"].splitlines()):
            line = raw.strip()
            if not line or len(line) > MAX_ASSERTION_LINE:
                # An omitted line gives no evidence that a governing cue ended.
                continue
            current = (page["page"], index)
            heading = headings.get(current)
            clause = line if heading is None else line[heading.offset :]
            marker = _LIST_ITEM_PREFIX.match(clause) if heading is None else None
            if marker is not None:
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
            join = previous_tail + " " + clause[:_QUALIFIER_BOUNDARY_CHARS]
            starts_independent_clause = (
                preceding_qualifier
                and _SENTENCE_BOUNDARY.match(join, boundary)
                and _INDEPENDENT_CLAUSE.match(first)
                and _SKILL.search(first)
            )
            # The next duty, or the next job, after one that denies something ("Không để mất
            # hàng") starts anew, unless that clause was left open.
            starts_item = not previous_open and (
                (marker is not None and previous_polarity == "negated")
                or (_PERIOD.search(line) is not None and previous_polarity != "asserted")
            )
            inherits_qualifier = heading is None and (
                (preceding_qualifier and not starts_independent_clause and not starts_item)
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
            previous_polarity = polarity
            previous_open = (
                dangling_list
                or _OPEN_END.search(last) is not None
                or _OPEN_DENIAL.search(last) is not None
            )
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
    # Inside a block of somebody's details, the lines that are about the job all the same.
    block: re.Pattern[str] | None = None
    headings = _headings(pages)
    # Lines whose meaning hangs on another line: they give contact and private assertions only.
    dependent = _wrapped_context_lines(pages, headings) | _grouped_lines(pages, headings)
    running = _running_contact_lines(pages)
    wrapped = _wrapped_addresses(pages)
    for page in pages:
        position = 0
        # Where the columns start after a contact heading beside another one, and whether a
        # heading of the left column has ended the part that cannot be told apart.
        columns: int | None = None
        columns_ended = False
        if page["state"] != "extracted":
            if section != "contact":
                section = ""
            continue
        lines = page["text"].splitlines(keepends=True)
        for index, raw in enumerate(lines):
            current = (page["page"], index)
            line = raw.strip()
            leading = len(raw) - len(raw.lstrip())
            heading = headings.get(current)
            gap = _MIXED_PRIVATE_COLUMNS.search(line) is not None
            if gap and any(
                (part_heading := _heading(part)) is not None and part_heading.section == "contact"
                for part in _MIXED_PRIVATE_COLUMNS.split(line)
            ):
                columns, columns_ended = leading, False
                section = "contact"
            left = columns is not None and leading < columns + _COLUMN_WIDTH
            columns_ended |= heading is not None and left
            uncertain_columns = columns is not None and (gap or not left or not columns_ended)
            if heading is not None:
                section = heading.section
                if section in sections:
                    sections[section] += 1
                line = line[heading.offset :]
                leading += heading.offset
                private_continuation, block = False, None
            elif _PERIOD.search(line) or (block is not None and _opens_job(lines[index:])):
                block = None
            if len(line) > MAX_ASSERTION_LINE:
                # Too long to classify: unchecked_lines hides it.
                omitted_assertion_lines += 1
                private_continuation |= bool(
                    _is_private(line, section) or _EMBEDDED_PRIVATE_LABEL.search(line)
                )
            elif line and not limit:
                if uncertain_columns or current in wrapped:
                    # Which column is the contact one is not known, and a part of an address
                    # reads like no contact: the whole line is private.
                    locator = _span(content_digest, page["page"], position + leading, line)
                    found = [
                        Assertion(
                            section=section,
                            kind="private",
                            polarity="unknown",
                            locator=locator,
                            quote=line,
                        )
                    ]
                else:
                    in_block = block is not None and not (
                        section in _CAREER_SECTIONS
                        and block.match(line)
                        and not names_somebody(line)
                    )
                    found, private_field, opened = _line_assertions(
                        line,
                        "contact"
                        if private_continuation or in_block
                        else _field_section(line, section),
                        content_digest,
                        page["page"],
                        position + leading,
                    )
                    private_continuation |= private_field
                    # The details of a referee stay such when their phone number follows.
                    if opened is not None and current not in running and block is not _JOB_DUTY:
                        block = opened
                if uncertain_columns or current in dependent:
                    omitted_assertion_lines += 1
                    found = [item for item in found if item.kind in {"contact", "private"}]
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
