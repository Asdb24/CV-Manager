"""The candidate's name as a CV opens with it, and where a text repeats a name.

The AI input and the blind view hide it, and the intake form is filled with it, so all of them
read it here.
"""

from __future__ import annotations

import re
import unicodedata

from cv_worker.pdf_ontology import DOCUMENT_TITLES

# A Vietnamese syllable written without its marks: an initial consonant, one to three vowels
# and a final. Every word of a Vietnamese name is one ("NGUYEN VAN AN" as much as "Nguyễn Văn
# An"); an English job title is not ("SENIOR BACKEND ENGINEER").
SYLLABLE = re.compile(
    r"(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?[aeiouy]{1,3}(?:ch|nh|ng|[cmnpt])?"
)
# Family names, which together cover nearly all Vietnamese people. Marks tell them from the first
# word of a job title: "Lê" and "Trịnh" are names, "Lễ tân" and "Trình dược viên" jobs.
_FAMILY_NAMES = frozenset(
    "nguyễn trần lê phạm hoàng huỳnh phan vũ võ đặng bùi đỗ hồ ngô dương lý đào đinh đoàn trịnh "
    "trương lương mai lâm tô tạ tôn triệu quách lưu châu cao hà kiều nghiêm vương phùng khuất "
    "thạch diệp la mạc bạch tăng kim giang hứa đàm thái từ".split()
)
# English words that read like a family name at the end of a line ("HOW TO").
_ENGLISH_WORDS = frozenset({"to", "do", "la", "ha", "tu", "mac", "kim"})
# Vietnamese words of a section heading, a job title or a place that a CV may open with ("KINH
# NGHIỆM", "KỸ SƯ PHẦN MỀM", "Hà Nội"), never part of a personal name.
_OTHER_WORDS = (
    "kinh nghiệm",
    "kỹ năng",
    "kĩ năng",
    "chuyên môn",
    "mục tiêu",
    "nghề nghiệp",
    "học vấn",
    "trình độ",
    "bằng cấp",
    "chứng chỉ",
    "dự án",
    "thông tin",
    "giới thiệu",
    "tóm tắt",
    "hoạt động",
    "sở thích",
    "tham chiếu",
    "giải thưởng",
    "thành tích",
    "ngoại ngữ",
    "tiếng anh",
    "khóa học",
    "khoá học",
    "đào tạo",
    "công việc",
    "liên hệ",
    "hồ sơ",
    "lý lịch",
    "năng lực",
    "ứng viên",
    "ứng tuyển",
    "vị trí",
    "lập trình",
    "kỹ sư",
    "kĩ sư",
    "chuyên viên",
    "nhân viên",
    "thực tập",
    "trưởng nhóm",
    "trưởng phòng",
    "giám đốc",
    "quản lý",
    "quản trị",
    "phát triển",
    "phần mềm",
    "kiểm thử",
    "phân tích",
    "thiết kế",
    "dữ liệu",
    "hệ thống",
    "kế toán",
    "hồ chí minh",
    "cao đẳng",
    "việt nam",
)
# Provinces that start like a family name and may stand alone on a line of an address.
_PLACES = frozenset(
    {
        "hà nội",
        "hà nam",
        "hà giang",
        "hà tĩnh",
        "cao bằng",
        "lâm đồng",
        "thái bình",
        "thái nguyên",
    }
)
_DOCUMENT_TITLES = frozenset({*DOCUMENT_TITLES, "thông tin cá nhân"})
# What stands beside the name on its line: a job title, a number, a note or the next column.
_BESIDE_NAME = re.compile(r"\s{3,}|\t|\s*\|\s*|\s+[-–—]\s+|\s+\(")
# A degree, a form of address or the word "CV" before the name: "ThS. Phạm Thị Thu Trang".
_BEFORE_NAME = re.compile(
    r"(?:(?:PGS|GS|TS|ThS|BS|BSCK\s?I{1,2}|DS|KS|KTS|CN|LS|Dr|Mr|Ms|Mrs|CV)(?:\.\s*|\s+))+",
    re.IGNORECASE,
)
# The first lines of a CV among which its name stands.
OPENING_LINES = 8
_WORDS = (2, 5)
# The words of a name. One that starts with a family name may be longer than another heading in
# capitals: "Nguyễn Thị Công Tằng Tôn Nữ Ngọc".
NAME_WORDS = (2, 8)


def _unmarked(char: str) -> str:
    """A composed character in lower case without its marks ("Đ" -> "d"), of the same length."""
    base = unicodedata.normalize("NFD", char.casefold().replace("đ", "d"))[:1]
    return base or char


def unmarked(text: str) -> str:
    """NFC text in lower case without its marks, each character in its place."""
    return "".join(map(_unmarked, text))


_OTHER = re.compile(
    r"(?<!\w)(?:" + "|".join(re.escape(words) for words in _OTHER_WORDS) + r")(?!\w)"
)
_PLAIN_OTHER = re.compile(unmarked(_OTHER.pattern))
_PLAIN_FAMILY_NAMES = frozenset(map(unmarked, _FAMILY_NAMES))
_PLAIN_PLACES = frozenset(map(unmarked, _PLACES))


def _names_other(text: str) -> bool:
    """Whether the text, with or without its marks, is a place or holds words that are no part
    of a name."""
    lowered = text.casefold()
    words, places = (_PLAIN_OTHER, _PLAIN_PLACES) if text.isascii() else (_OTHER, _PLACES)
    return lowered in places or words.search(lowered) is not None


def beside_removed(line: str) -> str:
    """The line up to what stands beside a name on it, without what is written before one."""
    text = _BESIDE_NAME.split(unicodedata.normalize("NFC", line).strip(), maxsplit=1)[0]
    return _BEFORE_NAME.sub("", text, count=1) if _BEFORE_NAME.match(text) else text


def family_name(line: str) -> str | None:
    """The name a line gives beside anything else, when it holds a Vietnamese family name first
    ("NGUYỄN Quốc Việt", "Nguyen Minh Khoi - QA") or, after a foreign given name, last ("DAVID
    NGUYEN"); None otherwise."""
    text = beside_removed(line)
    words = text.split()
    if (
        not NAME_WORDS[0] <= len(words) <= NAME_WORDS[1]
        or not all(word.isalpha() and (word.isupper() or word.istitle()) for word in words)
        or _names_other(" ".join(words))
    ):
        return None
    known = _PLAIN_FAMILY_NAMES if text.isascii() else _FAMILY_NAMES
    first, last = words[0].casefold(), words[-1].casefold()
    vietnamese = first in known and all(SYLLABLE.fullmatch(unmarked(word)) for word in words)
    foreign = len(words) <= 3 and text.isascii() and last in known - _ENGLISH_WORDS
    return " ".join(words) if vietnamese or foreign else None


def opening_name(text: str) -> str | None:
    """The candidate's name as a CV opens with it: the first of the opening lines that gives one
    by its family name (family_name). Without any, the first line, after a document title such as
    "CURRICULUM VITAE", is a name when it is two to five words of letters only, all capitals or
    each capitalized with a letter outside ASCII, every word a Vietnamese syllable, and no words
    of a heading or a job title: a title hidden from AI 1 is evidence lost."""
    lines = [line for raw in text.splitlines() if (line := raw.strip())][:OPENING_LINES]
    if name := next((name for line in lines if (name := family_name(line))), None):
        return name
    for line in lines:
        words = line.split()
        joined = unicodedata.normalize("NFC", " ".join(words))
        if joined.casefold() in _DOCUMENT_TITLES:
            continue
        titled = not line.isascii() and all(word.istitle() for word in words)
        if (
            _WORDS[0] <= len(words) <= _WORDS[1]
            and all(word.isalpha() for word in words)
            and (line.isupper() or titled)
            and all(SYLLABLE.fullmatch(unmarked(word)) for word in joined.split())
            and not _names_other(joined)
        ):
            return joined
        break
    return None


def name_spans(text: str, name: str) -> list[tuple[int, int]]:
    """Where the text holds the name as whole words, in any case and spacing. A name of several
    words is also found without its marks: "NGUYEN VAN AN" for "Nguyễn Văn An"."""
    words = unicodedata.normalize("NFC", name).split()
    if not words:
        return []
    fold = unmarked if len(words) > 1 else str
    pattern = re.compile(
        r"(?<!\w)" + r"\s+".join(re.escape(fold(word)) for word in words) + r"(?!\w)",
        re.IGNORECASE,
    )
    return [match.span() for match in pattern.finditer(fold(text))]
