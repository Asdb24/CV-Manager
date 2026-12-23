"""The candidate's name as a CV opens with it, and where a text repeats a name.

The AI input and the blind view hide it, and the intake form is filled with it, so all of them
read it here.
"""

from __future__ import annotations

import re
import unicodedata
from itertools import pairwise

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
    "công ty",
    "giáo viên",
    "công nhân",
    "điều dưỡng",
    "bác sĩ",
    "dược sĩ",
    "luật sư",
    "lâm sàng",
    "kinh doanh",
    "bán hàng",
    "lái xe",
    "tài xế",
    "thủ kho",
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
# The words between the family name and the given name that some write in lower case.
_MIDDLE_NAMES = frozenset({"van", "thi"})
# A line below the name that gives a gender, not the last word of a name.
_GENDERS = frozenset({"nam", "nu"})
# What stands beside the name on its line: a job title, a number, a note or the next column.
_BESIDE_NAME = re.compile(r"\s{3,}|\t|\s*[|/•·_]\s*|\s+[-–—]\s+|\s+\(")
# What stands before it: what the document calls itself ("CV - Nguyễn Văn An", "Ứng viên: …"),
# then a degree, a form of address or the word "CV" ("BS. CKI. Đinh Quang Huy").
_BEFORE_NAME = re.compile(
    rf"(?:(?:CV|ứng viên|{'|'.join(DOCUMENT_TITLES)})\s*[:：_–—-]\s*)?"
    r"(?:(?:PGS|GS|TS|ThS|BSNT|(?:BS\s?)?CK\s?(?:I{1,2}|[12])|BS|DS|KS|KTS|CN|LS|Dr|Mr|Ms|Mrs|CV)"
    r"(?:\.\s*|\s+))*",
    re.IGNORECASE,
)
# What names the candidate in a form: "Họ và tên:", "Tôi tên là:", "Full name".
_NAME_LABEL = re.compile(
    r"^\W*(?:(?:tôi )?(?:họ (?:(?:và|&) )?tên|tên)(?: (?:là|ứng viên|khai sinh|đầy đủ))?|"
    r"(?:full |candidate )?name)\s*(?:\([^()]*\)\s*)?(?:[:：]\s*|(?<=\s\s)|$)",
    re.IGNORECASE,
)
# The first lines of a CV among which its name stands.
OPENING_LINES = 8
_WORDS = (2, 5)
# The words of a name set over two lines.
_WRAPPED_WORDS = 5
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
    text = unicodedata.normalize("NFC", line).strip()
    if before := _BEFORE_NAME.match(text):
        text = text[before.end() :]
    return _BESIDE_NAME.split(text, maxsplit=1)[0]


def family_name(line: str) -> str | None:
    """The name a line gives beside anything else, when it holds a Vietnamese family name first
    ("NGUYỄN Quốc Việt", "Nguyen Minh Khoi - QA") or last, after a foreign given name ("DAVID
    NGUYEN", "Jenny Trần") or in the English order ("Thi Thuy Dung Nguyen"); None otherwise."""
    text = beside_removed(line)
    words = text.split()
    if (
        not NAME_WORDS[0] <= len(words) <= NAME_WORDS[1]
        or not all(word.isalpha() for word in words)
        or not all(
            word.isupper() or word.istitle() or (word.islower() and unmarked(word) in _MIDDLE_NAMES)
            for word in words
        )
        or _names_other(" ".join(words))
    ):
        return None
    known = _PLAIN_FAMILY_NAMES if text.isascii() else _FAMILY_NAMES
    first, last = words[0].casefold(), words[-1].casefold()
    syllables = [SYLLABLE.fullmatch(unmarked(word)) is not None for word in words]
    vietnamese = first in known and all(syllables)
    given_first = last in known - _ENGLISH_WORDS and (
        (len(words) <= 3 or all(syllables))
        if text.isascii()
        else len(words) <= 3 and not any(syllables[:-1])
    )
    return " ".join(words) if vietnamese or given_first else None


def _first_lines(text: str) -> list[str]:
    text = unicodedata.normalize("NFC", text)
    return [line for raw in text.splitlines() if (line := raw.strip())][:OPENING_LINES]


def opening_lines(text: str) -> list[str]:
    """The first lines of a CV, without the title of the document and labelled names."""
    return [
        line
        for line in _first_lines(text)
        if " ".join(line.split()).casefold() not in _DOCUMENT_TITLES and not _NAME_LABEL.match(line)
    ]


def labelled_name(text: str) -> str | None:
    """The name one of the opening lines labels ("Họ và tên: …"), there or on the next line."""
    for line, following in pairwise([*_first_lines(text), ""]):
        label = _NAME_LABEL.match(line)
        if label is None:
            continue
        value = beside_removed(line[label.end() :] or following).partition(",")[0].strip()
        words = value.split()
        if (
            NAME_WORDS[0] <= len(words) <= NAME_WORDS[1]
            and all(
                word[0].isalpha() and re.fullmatch(r"[^\W\d_]+(?:['.-][^\W\d_]*)*", word)
                for word in words
            )
            and not _names_other(value)
            and (all(word[0].isupper() for word in words) or family_name(value.title()))
        ):
            return value
    return None


def _wrapped_name(line: str, following: str, text: str) -> str | None:
    """The name set over two lines, when something shows that the first gives only a part of it:
    it is a family name alone ("NGUYỄN" over "VĂN AN") or with a middle or a second family name
    ("NGUYỄN THỊ" over "MỸ HẠNH"), the second line is one last word ("LÊ MINH" over "TUẤN"), or
    the text also writes the whole name on one line."""
    first, rest = beside_removed(line), beside_removed(following)
    head, tail = first.split(), rest.split()
    if (
        not head
        or not tail
        or len(head) + len(tail) > _WRAPPED_WORDS
        or first.isupper() != rest.isupper()
        or _names_other(first)
        or _names_other(rest)
        or (name := family_name(f"{first} {rest}")) is None
    ):
        return None
    second = unmarked(head[1]) if len(head) == 2 else None
    partial = (
        len(head) == 1
        or second in _MIDDLE_NAMES | _PLAIN_FAMILY_NAMES
        or (len(tail) == 1 and unmarked(rest) not in _GENDERS)
        or any(name_spans(other, name) for other in text.splitlines())
    )
    return name if partial else None


def opening_names(text: str) -> list[str]:
    """The candidate's name as a CV opens with it, then what the first of its two lines gives
    alone. It is the first of the opening lines that gives one by its family name (family_name).
    Without any, the first line, after a document title such as "CURRICULUM VITAE", is a name
    when it is two to five words of letters only, all capitals or each capitalized with a letter
    outside ASCII, every word a Vietnamese syllable, and no words of a heading or a job title: a
    title hidden from AI 1 is evidence lost."""
    lines = opening_lines(text)
    if not lines:
        return []
    # On the first line a degree may follow a comma ("Nguyễn Văn An, ACCA"); on a later one the
    # comma may be that of an address ("Lê Lợi, Quận 1").
    for line, following in pairwise([lines[0].partition(",")[0], *lines[1:], ""]):
        found = (_wrapped_name(line, following, text), family_name(line))
        if names := [name for name in found if name]:
            return names
    words = lines[0].split()
    joined = " ".join(words)
    titled = not joined.isascii() and all(word.istitle() for word in words)
    if (
        _WORDS[0] <= len(words) <= _WORDS[1]
        and all(word.isalpha() for word in words)
        and (joined.isupper() or titled)
        and all(SYLLABLE.fullmatch(unmarked(word)) for word in words)
        and not _names_other(joined)
    ):
        return [joined]
    return []


def _same_marks(found: str, word: str) -> bool:
    """Whether a word of the text carries the marks of the name's, wherever the tone stands
    ("Thuý", "Thúy"), or none at all: "Trưởng phòng" is not the name "Trương Phong"."""

    def letters(text: str) -> list[str]:
        return sorted(unicodedata.normalize("NFD", text.casefold()))

    return found.isascii() or letters(found) == letters(word)


def name_spans(text: str, name: str) -> list[tuple[int, int]]:
    """Where the text holds the name as whole words, in any case and spacing. A name of several
    words is also found without its marks ("NGUYEN VAN AN" for "Nguyễn Văn An"), and one recorded
    without marks also with them."""
    words = unicodedata.normalize("NFC", name).split()
    if not words:
        return []
    fold = unmarked if len(words) > 1 else str
    pattern = re.compile(
        r"(?<![^\W_])" + r"\s+".join(re.escape(fold(word)) for word in words) + r"(?![^\W_])",
        re.IGNORECASE,
    )
    return [
        match.span()
        for match in pattern.finditer(fold(text))
        if name.isascii() or all(map(_same_marks, text[match.start() : match.end()].split(), words))
    ]
