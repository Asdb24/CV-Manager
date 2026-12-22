"""Keyword match between a position's rubric and JD and a CV: BM25 over keyword groups.

It is used for one thing only: the order in which the queued AI jobs of a screening run reach the
local model (cv_api.ai_queue_order). Nothing it computes is stored or shown, and it is not part
of the AI input, the prompt or any proposal.

A profile (KeywordProfile) is built from the rubric's criterion titles and descriptions and the
JD, never from a CV: groups of the curated synonym table (keyword_synonyms) that the rubric or JD
mention, plus phrases of the criterion titles that no synonym covers. Free phrases of the
descriptions and of the JD are not used: they let place names, schools, family status and the
like into the profile. Words and phrases that stand for a personal attribute or a proxy of one
(age, sex, family, place, school, appearance) never become a term, and a title that names a
school or a place gives no phrase at all.

Matching is exact, whole word, case-insensitive and accent-aware: a term written with Vietnamese
diacritics matches a CV written with diacritics only as written ("từ điển" is not "tủ điện").
A CV typed (almost) without diacritics is compared with every term folded (text_fold.fold), and
so is a criterion phrase typed without diacritics with any CV; compared folded, a Vietnamese
term is not taken from words written like a name ("Le Tan"). Only the first
MAX_TEXT_CHARACTERS of a CV are read.

Original module and synonym table by Gemini (G5); reworked (kr-v2) without free phrases or fuzzy
matching, accent-aware, and split into per-CV counts and set scores.
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
from typing import Literal

from cv_worker.keyword_synonyms import SYNONYMS
from cv_worker.pdf_normalization import Contract
from cv_worker.text_fold import fold

VERSION: Literal["kr-v2"] = "kr-v2"

BM25_K1 = 1.2
BM25_B = 0.75
# A group counts at most this many times per CV, so repeating a word does not lift a CV.
MAX_GROUP_TERM_FREQ = 3
MAX_GROUPS = 40
# A title leftover of one word is a verb or filler ("lập", "tuyển"); it is never a term.
MIN_PHRASE_WORDS = 2
# A CV is read as written (with diacritics) when at least this share of its words carries a
# diacritic; below it (a CV typed without accents, perhaps with an accented name) it is folded.
ACCENTED_SHARE = 0.1
# Only this much of a CV is read. AI 1's context (local_ai.ai1_context_tokens, 16384 tokens)
# holds less, so AI 1 never reads past it either; a longer text would only cost time.
MAX_TEXT_CHARACTERS = 40_000

_TOKEN_RE = re.compile(r"(?<!\w)(?:[a-z]\+\+|[a-z]#)|\w+", re.IGNORECASE)


def _words(text: str) -> frozenset[str]:
    return frozenset(text.split())


def _phrases(text: str) -> frozenset[str]:
    return frozenset(" ".join(part.split()) for part in text.split(",") if part.strip())


# Filler words and phrases, written as they are read. An accented title is checked against them
# as written (tones compared, _toned), so "nhúng", "vi" and "số" stay while "những", "vì" and
# "so" go; a title typed without accents is checked against their folded forms.
_STOPWORDS = _words(
    """
    và có các những nhưng một là của cho với trong ngoài trên dưới tại từ đến về theo qua bằng
    như hoặc hay mà vì nên để khi nếu thì đã đang sẽ được bị phải cần muốn biết làm này đó do
    kia đây đấy rồi cũng rất hơn nhất nhiều ít mỗi mọi mới từng khác ra vào lên xuống đi tới tôi
    ở còn không chưa chẳng nhằm gồm bởi vừa vẫn cứ tùy song vậy gì nào đâu sao chỉ cả ngày tháng
    tuần tốt giỏi khá cao sau rộng nhanh chậm đều hết thêm bớt lại
    a an the and or but nor for so yet in on at to from by with of as into about over under
    between through during before after above below up down out off per via is are was were be
    been being have has had does did will would shall should could may might must this that
    these those its they their we our you your who which what where when why how all any both
    each every few more most other some such no not only own same than too very just also well
    etc eg ie experience experiences year years month months skill skills ability abilities
    knowledge understanding proficiency proficient strong good excellent great high basic
    advanced familiar familiarity working work works job role position candidate candidates
    applicant applicants requirement requirements required preferred prefer plus bonus
    responsibilities responsibility responsible duty duties task tasks using use used able
    least minimum related field fields relevant equivalent fluent fluency level including
    include includes within across ensure ensuring daily weekly monthly quarterly annual
    company organization environment
    """
)

_STOP_PHRASES = _phrases(
    """
    kinh nghiệm, khả năng, kỹ năng, kĩ năng, kiến thức, thành thạo, sử dụng, am hiểu, nắm vững,
    cơ bản, nâng cao, yêu cầu, ưu tiên, trách nhiệm, chịu áp lực, áp lực, công việc, làm việc,
    trở lên, ít nhất, tối thiểu, tối đa, hàng ngày, hằng ngày, hàng tuần, hàng tháng, hàng quý,
    hàng năm, hằng năm, tốt nghiệp, bằng cấp, chuyên ngành, tương đương, liên quan, bao gồm,
    thực hiện, hỗ trợ, phối hợp, đảm bảo, vị trí, ứng viên, mô tả, quyền lợi, chế độ, mức lương,
    thời gian, địa điểm, hình thức, nhiệt tình, trung thực, cẩn thận, tỉ mỉ, chủ động, độc lập,
    gắn bó, lâu dài, ổn định, phù hợp, chuyên môn, nghiệp vụ, at least, more than, up to,
    such as, as well, fast paced, detail oriented
    """
)

# The lists below are in folded form (text_fold.fold) and checked folded, on purpose: an
# attribute or proxy written without its accents is still one.
_SENSITIVE_WORDS = _words(
    """
    nam nu gender male female man woman men women boy girl lgbt lgbtq transgender tuoi age
    birthday dob ethnicity ethnic race racial religion religious buddhist christian catholic
    muslim islam hindu jewish marital married divorced widowed pregnant pregnancy maternity
    health healthy disability disabled handicap appearance handsome pretty attractive tattoo
    nationality citizenship hometown vietnam
    """
)

_SENSITIVE_PHRASES = _phrases(
    """
    gioi tinh, do tuoi, ngay sinh, nam sinh, years old, que quan, nguyen quan, noi sinh, ho khau,
    thuong tru, tam tru, quoc tich, viet nam, mien bac, mien nam, mien trung, dan toc, ton giao,
    dao phat, phat giao, thien chua, cong giao, tin lanh, hoi giao, hon nhan, tinh trang hon nhan,
    doc than, lap gia dinh, chua lap gia dinh, da lap gia dinh, ket hon, ly hon, con nho,
    thai san, mang thai, suc khoe, om dau, benh tat, khuyet tat, kham suc khoe, ngoai hinh,
    ua nhin, ngoai hinh ua nhin, chieu cao, can nang, hinh xam, good looking, non binary
    """
)

# Proxies of a personal attribute: place (where one lives or comes from), school, family status
# and age. Matched folded, so "giả định" is dropped with "gia đình": a lost title phrase costs
# nothing, a proxy term would order CVs by it.
_PROXY_WORDS = _words(
    """
    hanoi saigon hcm tphcm hcmc ftu hust uel ueh rmit tre young youth student students
    graduate graduates fresher freshers university college school
    """
)

_PROXY_PHRASES = _phrases(
    """
    ha noi, ho chi minh, thanh pho, tp hcm, sai gon, da nang, hai phong, can tho, bac ninh,
    binh duong, dong nai, hai duong, hung yen, vinh phuc, quang ninh, nghe an, thanh hoa,
    khanh hoa, lam dong, ba ria, vung tau, long an, thai nguyen, bac giang, nam dinh, ha nam,
    noi thanh, ngoai thanh, khu vuc, cu tru, o gan, gan cong ty,
    dai hoc, cao dang, hoc vien, kinh te quoc dan, bach khoa, ngoai thuong,
    sinh vien, moi ra truong, thuc tap sinh, nam cuoi,
    gia dinh, co gia dinh, da co gia dinh, vo chong, co con,
    tre trung, nang dong, duoi 30, tren 30, duoi 35, tren 35, thanh nien
    """
)

# A title that names a school or a place: the name after the marker ("Đại học Thủy lợi",
# "Quận Cầu Giấy", "Tốt nghiệp PTIT") cannot be told from a skill, so such a title gives only
# its synonym groups, never a phrase of its own. Written as read and checked like the filler
# words; a title typed without accents skips the markers whose folded form is also a common
# word ("truong": trưởng, "quan": quản, "tinh": tính).
_MARKERS = _phrases(
    """
    đại học, đh, dh, cao đẳng, học viện, trường, university, college, school, academy,
    institute, alumni, tốt nghiệp, sinh viên, graduated, quận, huyện, phường, xã, tỉnh, tp,
    thành phố, thị xã, thị trấn, sống tại, ở tại, ở gần, cư trú, hộ khẩu, nơi ở, địa chỉ,
    quê quán, khu vực
    """
)
_FOLDED_AMBIGUOUS = frozenset({"truong", "quan", "huyen", "phuong", "xa", "tinh"})


# Vietnamese tone marks. Writers place them on different vowels ("hoá" and "hóa", "thuỷ" and
# "thủy"); a word is compared with its tones moved after its letters, so both forms are one.
_TONES = frozenset("\u0300\u0301\u0303\u0309\u0323")


class KeywordGroup(Contract):
    key: str
    terms: tuple[str, ...]
    source: Literal["criterion", "synonym_table"]


class KeywordProfile(Contract):
    version: Literal["kr-v2"] = VERSION
    groups: tuple[KeywordGroup, ...]


class DocumentCounts(Contract):
    """One CV against one profile: its length in words and, per profile group in order, how
    often the group occurs (at most MAX_GROUP_TERM_FREQ). Never kept past one ordering."""

    length: int
    counts: tuple[int, ...]


class DocumentMatch(Contract):
    document_key: str
    score: float
    matched: tuple[str, ...]


@dataclass(frozen=True)
class _Text:
    """Text cut into words. `words` are as written (NFC, casefold); `tokens` are what is
    compared: tone-normalized words when the text is accented, else folded words; `folded`
    are the folded words in any case. `gaps[i]` is what stands before word i (one space,
    punctuation), `gaps[-1]` what follows the last; `capital[i]` whether word i is written
    like a name (_cut)."""

    words: list[str]
    tokens: list[str]
    gaps: list[str]
    accented: bool
    index: dict[str, list[int]]
    folded: list[str]
    folded_index: dict[str, list[int]]
    capital: list[bool]


@dataclass(frozen=True)
class _Term:
    """A term as compared with an accented text and with a folded one, the gaps between its
    words, and what must stand right before and after it ("." of ".NET"). A `loose` term (a
    criterion phrase typed without accents) is compared folded with every text, so a rubric
    typed without accents still matches a CV typed with them; `marked` says it carries a
    Vietnamese letter, `syllable` a Vietnamese vowel (not only đ, as in "TSCĐ")."""

    written: tuple[str, ...]
    folded: tuple[str, ...]
    gaps: tuple[str, ...]
    before: str
    after: str
    loose: bool
    marked: bool
    syllable: bool


def _toned(word: str) -> str:
    if word.isascii():
        return word
    decomposed = unicodedata.normalize("NFD", word)
    tones = "".join(char for char in decomposed if char in _TONES)
    if not tones:
        return word
    letters = "".join(char for char in decomposed if char not in _TONES)
    return unicodedata.normalize("NFC", letters) + tones


_STOPWORDS_TONED = frozenset(_toned(word) for word in _STOPWORDS)
_STOPWORDS_FOLDED = frozenset(fold(word) for word in _STOPWORDS)
_STOP_PHRASES_TONED = frozenset(" ".join(map(_toned, p.split())) for p in _STOP_PHRASES)
_STOP_PHRASES_FOLDED = frozenset(fold(phrase) for phrase in _STOP_PHRASES)
_MARKERS_TONED = frozenset(" ".join(map(_toned, phrase.split())) for phrase in _MARKERS)
_MARKERS_FOLDED = frozenset(fold(phrase) for phrase in _MARKERS) - _FOLDED_AMBIGUOUS


def _cut(raw: str) -> tuple[list[str], list[str], list[bool]]:
    """Words of the text as written (casefolded), the gaps around them, and whether each word
    is written like a name: a capital first, not all capitals ("Tan", not "CI")."""
    text = " ".join(unicodedata.normalize("NFC", raw).split())
    words: list[str] = []
    gaps: list[str] = []
    capital: list[bool] = []
    end = 0
    for match in _TOKEN_RE.finditer(text):
        gaps.append(text[end : match.start()].casefold())
        word = match.group()
        words.append(word.casefold())
        capital.append(word[0].isupper() and not word[1:].isupper())
        end = match.end()
    gaps.append(text[end:].casefold())
    return words, gaps, capital


def _positions(tokens: list[str]) -> dict[str, list[int]]:
    index: dict[str, list[int]] = {}
    for position, token in enumerate(tokens):
        index.setdefault(token, []).append(position)
    return index


def _prepare(raw: str) -> _Text:
    words, gaps, capital = _cut(raw)
    marked = sum(1 for word in words if not word.isascii())
    accented = marked > 0 and marked >= ACCENTED_SHARE * len(words)
    folded = [fold(word) for word in words]
    tokens = [_toned(word) for word in words] if accented else folded
    folded_index = _positions(folded)
    index = _positions(tokens) if accented else folded_index
    return _Text(words, tokens, gaps, accented, index, folded, folded_index, capital)


def _term(raw: str, loose: bool) -> _Term | None:
    words, gaps, _ = _cut(raw)
    if not words:
        return None
    ascii_only = all(word.isascii() for word in words)
    return _Term(
        tuple(_toned(word) for word in words),
        tuple(fold(word) for word in words),
        tuple(gaps[1:-1]),
        gaps[0],
        gaps[-1],
        loose and ascii_only,
        not ascii_only,
        any(not (char.isascii() or char == "đ") for word in words for char in word),
    )


def _terms(raw_terms: Sequence[str], loose: bool = False) -> tuple[_Term, ...]:
    out: dict[_Term, None] = {}
    for raw in raw_terms:
        term = _term(raw, loose)
        if term is not None:
            out.setdefault(term)
    return tuple(out)


def _spans(text: _Text, term: _Term, names: bool = False) -> list[tuple[int, int]]:
    """Where the term stands in the text, as word ranges [first, end). A text typed without
    accents, and a loose term, are compared folded. In a CV (`names`), a Vietnamese or loose
    term compared folded is not taken from words all written like a name ("Le Tan" is not
    "lễ tân"), and a one-syllable Vietnamese term is never taken there."""
    folded = not text.accented or term.loose
    if folded:
        pattern, tokens, index = term.folded, text.folded, text.folded_index
    else:
        pattern, tokens, index = term.written, text.tokens, text.index
    size = len(pattern)
    guarded = names and folded and (term.marked or term.loose)
    if guarded and size == 1 and term.syllable:
        return []
    gaps = text.gaps
    spans: list[tuple[int, int]] = []
    for first in index.get(pattern[0], ()):
        end = first + size
        if (
            end <= len(tokens)
            and all(
                tokens[first + j] == pattern[j] and gaps[first + j] == term.gaps[j - 1]
                for j in range(1, size)
            )
            and gaps[first].endswith(term.before)
            and gaps[end].startswith(term.after)
            and not (guarded and size > 1 and all(text.capital[first:end]))
        ):
            spans.append((first, end))
    return spans


def _disjoint(spans: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Longest first: "SQL Server" counts once, not also as "SQL". At most
    MAX_GROUP_TERM_FREQ: longest-first only ever adds, so stopping there changes no count and
    keeps a CV that repeats a word from costing time."""
    kept: list[tuple[int, int]] = []
    for start, end in sorted(spans, key=lambda span: (span[0] - span[1], span[0])):
        if len(kept) == MAX_GROUP_TERM_FREQ:
            break
        if all(end <= other_start or other_end <= start for other_start, other_end in kept):
            kept.append((start, end))
    return kept


_SYNONYM_TERMS: tuple[tuple[str, tuple[str, ...], tuple[_Term, ...]], ...] = tuple(
    (key, terms, compiled) for key, terms in SYNONYMS.items() if (compiled := _terms(terms))
)


def _snake_key(text: str) -> str:
    replaced = fold(text).replace("+", "_plus_").replace("#", "_sharp_")
    return re.sub(r"[^a-z0-9]+", "_", replaced).strip("_")


def _barred_word(token: str, folded: str, accented: bool) -> bool:
    """A filler word (checked as written in an accented title), or an attribute or proxy word,
    a number or a lone letter (checked folded)."""
    return (
        token in (_STOPWORDS_TONED if accented else _STOPWORDS_FOLDED)
        or folded in _SENSITIVE_WORDS
        or folded in _PROXY_WORDS
        or folded.isdigit()
        or len(folded) < 2
        or not any(char.isalnum() for char in folded)
    )


def _barred_phrase(token: str, folded: str, accented: bool) -> bool:
    return (
        token in (_STOP_PHRASES_TONED if accented else _STOP_PHRASES_FOLDED)
        or folded in _SENSITIVE_PHRASES
        or folded in _PROXY_PHRASES
    )


def _holds_attribute(folded: Sequence[str]) -> bool:
    """Whether folded words name a personal attribute or a proxy of one."""
    return any(word in _SENSITIVE_WORDS or word in _PROXY_WORDS for word in folded) or any(
        " ".join(folded[i : i + size]) in _SENSITIVE_PHRASES
        or " ".join(folded[i : i + size]) in _PROXY_PHRASES
        for size in (2, 3, 4)
        for i in range(len(folded) - size + 1)
    )


def _names_school_or_place(text: _Text) -> bool:
    """Whether a title holds a school or place marker (_MARKERS)."""
    markers = _MARKERS_TONED if text.accented else _MARKERS_FOLDED
    return any(
        " ".join(text.tokens[i : i + size]) in markers
        for size in (1, 2, 3)
        for i in range(len(text.tokens) - size + 1)
    )


def _synonym_hits(text: _Text) -> tuple[list[tuple[str, tuple[str, ...]]], set[int]]:
    """Synonym groups the text mentions, by first mention, and the words they cover."""
    hits: list[tuple[int, str, tuple[str, ...]]] = []
    covered: set[int] = set()
    for key, raw_terms, compiled in _SYNONYM_TERMS:
        spans = [span for term in compiled for span in _spans(text, term)]
        if spans:
            hits.append((min(start for start, _ in spans), key, raw_terms))
            covered.update(i for start, end in spans for i in range(start, end))
    hits.sort(key=lambda hit: (hit[0], hit[1]))
    return [(key, terms) for _, key, terms in hits], covered


def _chunks(words: list[str]) -> list[str]:
    """A run of words cut into phrases of two or three words (a lone word stays alone)."""
    phrases: list[str] = []
    index = 0
    while index < len(words):
        left = len(words) - index
        if left <= 3:
            phrases.append(" ".join(words[index:]))
            break
        if left == 4:
            phrases += [" ".join(words[index : index + 2]), " ".join(words[index + 2 :])]
            break
        phrases.append(" ".join(words[index : index + 3]))
        index += 3
    return phrases


def _run_phrases(text: _Text, run: list[int]) -> list[str]:
    """A run of title words (positions) without stop, attribute and proxy words, cut into
    phrases."""
    tokens = [text.tokens[i] for i in run]
    folded = [text.folded[i] for i in run]
    phrases: list[str] = []
    buffer: list[str] = []
    index = 0
    while index < len(run):
        barred = next(
            (
                size
                for size in (4, 3, 2)
                if index + size <= len(run)
                and _barred_phrase(
                    " ".join(tokens[index : index + size]),
                    " ".join(folded[index : index + size]),
                    text.accented,
                )
            ),
            1 if _barred_word(tokens[index], folded[index], text.accented) else 0,
        )
        if barred:
            phrases += _chunks(buffer)
            buffer = []
            index += barred
        else:
            buffer.append(text.words[run[index]])
            index += 1
    return phrases + _chunks(buffer)


def _title_phrases(text: _Text, covered: set[int]) -> list[str]:
    """Phrases of a title that no synonym covers, as written: runs of words one space apart,
    broken by punctuation and by covered words; one-word leftovers are dropped."""
    runs: list[list[int]] = [[]]
    for position in range(len(text.words)):
        if position in covered:
            runs.append([])
            continue
        if text.gaps[position] != " ":
            runs.append([])
        runs[-1].append(position)
    return [
        phrase
        for run in runs
        for phrase in _run_phrases(text, run)
        if len(phrase.split(" ")) >= MIN_PHRASE_WORDS
    ]


def profile_from(criteria: Sequence[tuple[str, str]], jd_text: str) -> KeywordProfile:
    """The keyword groups of a rubric (criterion title, description) and its JD, at most
    MAX_GROUPS: synonym groups and leftover phrases of each title (or the whole title when it
    yields neither and names no attribute), then synonym groups of the descriptions and JD. A
    title that names a school or a place gives its synonym groups only."""
    groups: list[KeywordGroup] = []
    seen: set[str] = set()

    def add(
        key: str, terms: tuple[str, ...], source: Literal["criterion", "synonym_table"]
    ) -> None:
        if len(groups) < MAX_GROUPS and key and key not in seen and terms:
            seen.add(key)
            groups.append(KeywordGroup(key=key, terms=terms, source=source))

    for title, _ in criteria:
        text = _prepare(title)
        hits, covered = _synonym_hits(text)
        for key, terms in hits:
            add(key, terms, "synonym_table")
        if _names_school_or_place(text):
            continue
        phrases = _title_phrases(text, covered)
        for phrase in phrases:
            add(_snake_key(phrase), (phrase,), "criterion")
        whole = " ".join(text.words)
        if text.words and not hits and not phrases and not _holds_attribute(text.folded):
            add(_snake_key(whole), (whole,), "criterion")
    for source in [description for _, description in criteria] + [jd_text]:
        for key, terms in _synonym_hits(_prepare(source))[0]:
            add(key, terms, "synonym_table")
    return KeywordProfile(groups=tuple(groups))


@lru_cache(maxsize=32)
def _compiled(profile: KeywordProfile) -> tuple[tuple[_Term, ...], ...]:
    return tuple(_terms(group.terms, group.source == "criterion") for group in profile.groups)


def term_counts(profile: KeywordProfile, text: str) -> DocumentCounts:
    """How often each group of the profile occurs in one CV text (its first
    MAX_TEXT_CHARACTERS), and the text's length."""
    prepared = _prepare(text[:MAX_TEXT_CHARACTERS])
    counts = tuple(
        len(_disjoint([span for term in terms for span in _spans(prepared, term, names=True)]))
        for terms in _compiled(profile)
    )
    return DocumentCounts(length=len(prepared.tokens), counts=counts)


def scores(profile: KeywordProfile, counts: Mapping[str, DocumentCounts]) -> dict[str, float]:
    """BM25 of each CV, with IDF taken over the given set: a fixed set gives fixed scores."""
    size = len(profile.groups)
    if any(len(document.counts) != size for document in counts.values()):
        raise ValueError("KEYWORD_COUNTS_MISMATCH")
    if not counts:
        return {}
    total = len(counts)
    average = sum(document.length for document in counts.values()) / total
    frequency = [sum(1 for d in counts.values() if d.counts[i] > 0) for i in range(size)]
    idf = [math.log1p((total - df + 0.5) / (df + 0.5)) for df in frequency]
    out: dict[str, float] = {}
    for key, document in counts.items():
        score = 0.0
        if average > 0.0:
            norm = 1.0 - BM25_B + BM25_B * document.length / average
            for i, tf in enumerate(document.counts):
                if tf > 0:
                    score += idf[i] * (tf * (BM25_K1 + 1.0)) / (tf + BM25_K1 * norm)
        out[key] = score
    return out


def rank(profile: KeywordProfile, documents: Mapping[str, str]) -> list[DocumentMatch]:
    """Every document with its score and matched groups, highest score first; ties keep the
    order of `documents` (callers own the tie-break)."""
    counts = {key: term_counts(profile, text) for key, text in documents.items()}
    scored = scores(profile, counts)
    keys = [group.key for group in profile.groups]
    matches = [
        DocumentMatch(
            document_key=key,
            score=scored[key],
            matched=tuple(k for k, tf in zip(keys, counts[key].counts, strict=True) if tf > 0),
        )
        for key in documents
    ]
    return sorted(matches, key=lambda match: -match.score)
