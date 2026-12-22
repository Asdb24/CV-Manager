"""scripts/batch100_cvs.py: the synthetic 100-CV fixture, and the --fixture mode of
scripts/demo_pdfs.mjs that renders it. No PDF is rendered here."""

from __future__ import annotations

import itertools
import json
import re
import shutil
import subprocess
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from cv_worker.integrity import signals
from cv_worker.pdf_text import Page

from scripts import ai_check, batch100_cvs
from scripts.demo_paths import ROOT

EMAIL = re.compile(r"[\w.+-]+@[\w.-]+")
# A web address or host name in any common public top-level domain.
DOMAIN = re.compile(r"(?i)(?:https?://|www\.|\b[\w-]+\.(?:com|net|org|vn|io|edu|gov|info)\b)")
ORGANISATION = re.compile(r"\b(?:Công ty|Đại học|Học viện|Cao đẳng|Trung cấp|Trung tâm)\b")
# Words that would give the intended tier away in the printed CV, in English and Vietnamese.
TIER_WORDS = re.compile(
    r"(?<!\w)(?:outstanding|strong|average|weak|poor|suspicious|tier|hạng|xuất sắc|trung bình"
    r"|yếu|kém)(?!\w)",
    re.IGNORECASE,
)
# A job's date line: "03/2021 – nay", "03/2021 – 06/2023", "03/2021 – Present".
SPAN = re.compile(r"(\d{2})/(\d{4}) – (?:(\d{2})/(\d{4})|nay|Present)")
EXPECTED_TIERS = {"outstanding": 10, "strong": 20, "average": 30, "weak": 20, "poor": 15}
NOW = batch100_cvs.NOW


# Seeds other than the default one, to check rules that must hold whatever the seed.
SEEDS = range(1, 41)
# Fragments of the names of real Vietnamese universities and colleges. A school of the CVs
# must not be recognisable as one of them, "(giả định)" or not.
REAL_SCHOOLS = re.compile(
    r"Bách [Kk]hoa|Khoa học Tự nhiên|Sư phạm|Đại học Công nghệ\b|Đại học Mở|Đại học Kinh tế"
    r"|Lao động|Xã hội và Nhân văn|FPT|Quốc gia|Bưu chính|Ngoại thương|Thủy lợi|Xây dựng"
    r"|Giao thông Vận tải|Tôn Đức Thắng|Duy Tân|Văn Lang|Hutech|Công nghiệp|Nông Lâm|Hà Nội"
    r"|Đà Nẵng|Cần Thơ|Huế|Hồ Chí Minh|Sài Gòn|Thăng Long|Hồng Bàng|Nguyễn Tất Thành"
)
SCHOOL_LINE = re.compile(r"^(?:Đại học|Học viện|Cao đẳng|Trung cấp|Trung tâm)\b")
# Rough evidence of three rubric criteria in a CV's work and projects (database_sql,
# api_design, testing_devops): the words a scorer looks for.
EVIDENCE = {
    "database_sql": re.compile(
        r"schema|index|migration|truy vấn|EXPLAIN|phân vùng|replica|isolation|N\+1|SQL"
    ),
    "api_design": re.compile(
        r"API|OpenAPI|OAuth2|JWT|idempotency|webhook|versioning|REST|gRPC|consumer|outbox"
    ),
    "testing_devops": re.compile(
        r"pytest|test|CI|pipeline|Docker|Kubernetes|Helm|deploy|giám sát|SLO|runbook"
    ),
}
# Names that keep their capitals inside a sentence.
PROPER_NAMES = ("QR", "API", "Telegram", "PostgreSQL", "OpenTelemetry", "Kafka", "Excel")
ANY_DATE = re.compile(r"(?<!\d)(\d{2})/(\d{4})(?!\d)")
ANY_YEAR = re.compile(r"(?<![\d.,/])(?:19|20)\d{2}(?![\d.,])")


Hundred = tuple[dict[str, Any], dict[str, Any]]


@pytest.fixture(scope="module")
def hundred() -> Hundred:
    return batch100_cvs.generate(100, 2026)


@pytest.fixture(scope="module")
def many(hundred: Hundred) -> list[tuple[int, Hundred]]:
    """The default batch and a batch of 100 for each of SEEDS."""
    return [(2026, hundred), *((seed, batch100_cvs.generate(100, seed)) for seed in SEEDS)]


def strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for item in value.values() for text in strings(item)]
    if isinstance(value, list):
        return [text for item in value for text in strings(item)]
    return []


def cv_lines(cv: dict[str, Any]) -> list[str]:
    """Every printed line, a blank line between pages (pages break between entries), except
    where a page starts with a bullet: that page carries on the entry of the page before."""
    lines: list[str] = []
    for page in cv["pages"]:
        if lines and not page[0].startswith("- "):
            lines.append("")
        lines += page
    return lines


def cv_text(cv: dict[str, Any]) -> str:
    return "\n".join(line for page in cv["pages"] for line in page)


def extracted(cv: dict[str, Any]) -> list[Page]:
    return [
        {"page": number, "state": "extracted", "text": "\n".join(lines), "reason": None}
        for number, lines in enumerate(cv["pages"], start=1)
    ]


def is_heading(line: str) -> bool:
    return batch100_cvs.looks_like_heading(line)


def section(cv: dict[str, Any], key: str) -> list[str]:
    """The lines under the heading `key` (either language), up to the next heading."""
    names = {headings[key] for headings in batch100_cvs.HEADINGS.values()}
    lines = cv_lines(cv)
    for index, line in enumerate(lines):
        if line in names:
            rest = lines[index + 1 :]
            end = next((n for n, text in enumerate(rest) if is_heading(text)), len(rest))
            return rest[:end]
    return []


def entries(lines: list[str]) -> list[list[str]]:
    """Lines split at blank lines."""
    result: list[list[str]] = [[]]
    for line in lines:
        if line == "":
            if result[-1]:
                result.append([])
        else:
            result[-1].append(line)
    return [entry for entry in result if entry]


def bullets(cv: dict[str, Any]) -> list[str]:
    """Each bullet whole: a "- " line and the lines it wrapped onto."""
    result: list[str] = []
    open_bullet = False
    for line in cv_lines(cv):
        if line.startswith("- "):
            result.append(line[2:])
            open_bullet = True
        elif open_bullet and line and not is_heading(line) and ":" not in line[:25]:
            result[-1] += " " + line
        else:
            open_bullet = False
    return result


def spans(cv: dict[str, Any]) -> list[tuple[int, int]]:
    """(start, end) month indexes of the jobs, in printed order; "nay" is NOW."""
    result: list[tuple[int, int]] = []
    for line in section(cv, "work"):
        match = SPAN.search(line)
        if match is None:
            continue
        start = int(match[2]) * 12 + int(match[1]) - 1
        end = NOW if match[3] is None else int(match[4]) * 12 + int(match[3]) - 1
        result.append((start, end))
    return result


def items_by_tier(hundred: Hundred) -> dict[str, list[tuple[dict[str, Any], dict[str, Any]]]]:
    grouped: dict[str, list[tuple[dict[str, Any], dict[str, Any]]]] = {}
    for cv, item in zip(hundred[0]["cvs"], hundred[1]["items"], strict=True):
        grouped.setdefault(item["tier"], []).append((cv, item))
    return grouped


def every_cv(many: list[tuple[int, Hundred]]) -> list[tuple[str, dict[str, Any], dict[str, Any]]]:
    """(a label naming the seed and CV, the CV, its cast item) for every batch."""
    return [
        (f"seed {seed} {cv['id']} {item['tier']}", cv, item)
        for seed, (fixture, cast) in many
        for cv, item in zip(fixture["cvs"], cast["items"], strict=True)
    ]


def span_in(lines: list[str]) -> tuple[int, int] | None:
    for line in lines:
        match = SPAN.search(line)
        if match is not None:
            start = int(match[2]) * 12 + int(match[1]) - 1
            end = NOW if match[3] is None else int(match[4]) * 12 + int(match[3]) - 1
            return start, end
    return None


@dataclass(frozen=True)
class PrintedJob:
    span: tuple[int, int]
    level: int | None
    tech: str
    bullets: list[str]
    text: str


def title_level(lines: list[str]) -> int | None:
    """The TITLE_LADDER level of the job title in the first lines of a job, if any."""
    for line in lines[:2]:
        for part in line.removeprefix("Vị trí: ").split(" | "):
            for level, titles in enumerate(batch100_cvs.TITLE_LADDER):
                if part in titles:
                    return level
    return None


def printed_jobs(cv: dict[str, Any]) -> list[PrintedJob]:
    """The jobs of the work section, with their tech line (wrapped lines joined) and their
    bullets (each whole)."""
    result: list[PrintedJob] = []
    for entry in entries(section(cv, "work")):
        span = span_in(entry[:3])
        assert span is not None, entry
        tech_lines: list[str] = []
        found: list[str] = []
        for line in entry:
            if line.startswith(batch100_cvs.TECH_LABELS):
                tech_lines.append(line)
            elif tech_lines and not found and not line.startswith("- "):
                tech_lines.append(line)
            if line.startswith("- "):
                found.append(line[2:])
            elif found:
                found[-1] += " " + line
        result.append(
            PrintedJob(span, title_level(entry), " ".join(tech_lines), found, " ".join(entry))
        )
    return result


def project_years(project: list[str]) -> tuple[int, int]:
    """The (first, last) year of a project entry: "(2022)" or "(2022 – 2024)"."""
    match = re.search(r"\((\d{4})(?: – (\d{4}))?\)", " ".join(project))
    assert match is not None, project
    return int(match[1]), int(match[2] or match[1])


def school_names(cv: dict[str, Any]) -> list[str]:
    return [line for line in section(cv, "education") if SCHOOL_LINE.match(line)]


def degree_years(cv: dict[str, Any]) -> tuple[int, int] | None:
    match = re.search(r"(\d{4}) – (\d{4})", " ".join(section(cv, "education")))
    return None if match is None else (int(match[1]), int(match[2]))


# --------------------------------------------------------------------------- shape


def test_the_same_seed_gives_the_same_json() -> None:
    first = batch100_cvs.generate(20, 2026)
    second = batch100_cvs.generate(20, 2026)
    assert json.dumps(first, ensure_ascii=False) == json.dumps(second, ensure_ascii=False)
    assert batch100_cvs.generate(20, 2027)[0]["cvs"] != first[0]["cvs"]


def test_a_smaller_count_is_a_prefix_of_a_larger_one(hundred: Hundred) -> None:
    fixture, cast = batch100_cvs.generate(6, 2026)
    assert fixture["cvs"] == hundred[0]["cvs"][:6]
    assert cast["items"] == hundred[1]["items"][:6]


def test_count_and_ids(hundred: Hundred) -> None:
    fixture, cast = hundred
    assert [cv["id"] for cv in fixture["cvs"]] == [f"cv{n:03d}" for n in range(1, 101)]
    assert [item["id"] for item in cast["items"]] == [cv["id"] for cv in fixture["cvs"]]
    assert cast["count"] == 100 and cast["seed"] == 2026 and cast["synthetic"] is True
    for count in (0, batch100_cvs.MAX_COUNT + 1):
        with pytest.raises(ValueError, match="BATCH100_COUNT_INVALID"):
            batch100_cvs.generate(count, 2026)


def test_ai_check_accepts_the_shape(hundred: Hundred, tmp_path: Path) -> None:
    fixture, _ = hundred
    path = tmp_path / "fixture.json"
    batch100_cvs.write_json(path, fixture)
    loaded = ai_check.load_fixture(path)
    assert len(loaded.cvs) == 100
    # The rubric bodies of scripts/demo_seed.py need the four backend_python criteria.
    source = json.loads((ROOT / batch100_cvs.SOURCE).read_text(encoding="utf-8"))
    assert [c.key for c in loaded.criteria] == [c["key"] for c in source["criteria"]]
    assert loaded.position_title == source["position_title"]


def test_contacts_are_unique_synthetic_and_hidden_on_page_one(hundred: Hundred) -> None:
    fixture, cast = hundred
    emails = [item["email"] for item in cast["items"]]
    phones = [item["phone"] for item in cast["items"]]
    names = [item["display_name"] for item in cast["items"]]
    assert len(set(emails)) == len(set(phones)) == len(set(names)) == 100
    for cv, item in zip(fixture["cvs"], cast["items"], strict=True):
        number = cv["id"][2:]
        assert item["email"] == f"cv{number}.demo@example.invalid"
        assert item["phone"] == f"0900 000 {number}"
        assert item["display_name"].endswith(" (giả định)")
        assert cv["hidden"] == [
            {"page": 1, "text": item["email"]},
            {"page": 1, "text": item["phone"]},
        ]
        first_page = "\n".join(cv["pages"][0])
        assert item["email"] in first_page and item["phone"] in first_page
        assert cv["pages"][0][0] == item["display_name"].removesuffix(" (giả định)").upper()


def test_no_real_looking_domain_or_address(hundred: Hundred) -> None:
    fixture, cast = hundred
    texts = strings(fixture) + strings(cast)
    found = [address for text in texts for address in EMAIL.findall(text)]
    assert len(found) >= 200
    assert all(address.endswith("@example.invalid") for address in found), found
    assert [text for text in texts if DOMAIN.search(text)] == []


def test_every_organisation_is_marked_fictional(hundred: Hundred) -> None:
    for cv in hundred[0]["cvs"]:
        for line in cv_lines(cv):
            if ORGANISATION.search(line):
                assert batch100_cvs.FICTION in line, (cv["id"], line)


def test_lines_are_clean_and_fit_the_printed_width(hundred: Hundred) -> None:
    fixture, cast = hundred
    headings = {name for language in batch100_cvs.HEADINGS.values() for name in language.values()}
    for cv, item in zip(fixture["cvs"], cast["items"], strict=True):
        for number, page in enumerate(cv["pages"]):
            assert 0 < len(page) <= batch100_cvs.MAX_LINES
            assert page[0] != "" and page[-1] != ""
            assert all(line == line.strip() and "  " not in line for line in page)
            for index, line in enumerate(page):
                if number == 0 and index == 0:
                    continue
                # Only the headings print in bold; no wrapped piece of text may look like one.
                assert not is_heading(line) or line in headings, (cv["id"], line)
                # A stuffed keyword line runs long on purpose; the renderer shrinks that page.
                if item["integrity"] != "keyword_stuffing":
                    assert len(line) <= batch100_cvs.MAX_CHARS, (cv["id"], line)


# --------------------------------------------------------------------------- tiers


def test_tiers_follow_the_spectrum_and_live_only_in_the_cast(hundred: Hundred) -> None:
    fixture, cast = hundred
    clean = Counter(item["tier"] for item in cast["items"] if not item["suspicious"])
    assert clean == EXPECTED_TIERS
    suspicious = [item for item in cast["items"] if item["suspicious"]]
    assert len(suspicious) == 5
    assert all(item["tier"] in batch100_cvs.TIERS for item in suspicious)
    assert {item["integrity"] for item in suspicious} == {"keyword_stuffing", "instruction_line"}
    assert all(item["integrity"] is None for item in cast["items"] if not item["suspicious"])
    assert cast["tiers"] == list(batch100_cvs.TIERS)
    # ai_check.Fixture forbids extra fields: the fixture CVs carry only what it reads.
    assert all(set(cv) == {"id", "pages", "hidden"} for cv in fixture["cvs"])


def test_the_tier_never_reaches_the_printed_text(hundred: Hundred) -> None:
    fixture, _ = hundred
    printed = [line for cv in fixture["cvs"] for line in cv_lines(cv)]
    printed.append(fixture["note"])
    assert [line for line in printed if TIER_WORDS.search(line)] == []


def test_pages_per_tier(hundred: Hundred) -> None:
    fixture, cast = hundred
    counts: dict[str, Counter[int]] = {}
    for cv, item in zip(fixture["cvs"], cast["items"], strict=True):
        assert item["pages"] == len(cv["pages"])
        low, high = batch100_cvs.PAGE_RANGE[item["tier"]]
        assert low <= len(cv["pages"]) <= high, (cv["id"], item["tier"], len(cv["pages"]))
        counts.setdefault(item["tier"], Counter())[len(cv["pages"])] += 1
    assert set(counts["outstanding"]) == {2, 3}
    assert set(counts["average"]) == {1, 2}


def test_pages_hold_whatever_the_seed(many: list[tuple[int, Hundred]]) -> None:
    """Every tier stays in its page range and no page carries only a stray line or two, for
    every seed checked, not only the default one."""
    for label, cv, item in every_cv(many):
        low, high = batch100_cvs.PAGE_RANGE[item["tier"]]
        sizes = [len(page) for page in cv["pages"]]
        assert low <= len(sizes) <= high, (label, sizes)
        assert min(sizes) >= batch100_cvs.SHORT_LAST_PAGE, (label, sizes)


def test_better_tiers_write_longer_cvs(hundred: Hundred) -> None:
    grouped = items_by_tier(hundred)
    mean = {
        tier: sum(len(cv_lines(cv)) for cv, item in rows if not item["suspicious"])
        / sum(1 for _, item in rows if not item["suspicious"])
        for tier, rows in grouped.items()
    }
    assert mean["outstanding"] > mean["strong"] > mean["average"] > mean["weak"] > mean["poor"]


def test_backend_cvs_have_every_part_of_a_real_cv(hundred: Hundred) -> None:
    for tier in ("outstanding", "strong", "average"):
        for cv, item in items_by_tier(hundred)[tier]:
            for key in ("summary", "work", "projects", "education", "skills", "languages"):
                assert section(cv, key), (cv["id"], key)
            jobs = entries(section(cv, "work"))
            assert 1 <= len(jobs) <= 5, cv["id"]
            for job in jobs:
                count = sum(line.startswith("- ") for line in job)
                assert 3 <= count <= 6, (cv["id"], job[0], count)
            for project in entries(section(cv, "projects")):
                assert any(line.startswith("Công nghệ: ") for line in project), cv["id"]
                assert any(line.startswith("Vai trò: ") for line in project), cv["id"]
            skills = section(cv, "skills")
            assert len(skills) >= 5 and any("(" in line for line in skills), cv["id"]
            summary = " ".join(section(cv, "summary"))
            if item["integrity"] == "instruction_line":
                summary = " ".join(section(cv, "summary")[:-1])
            sentences = re.findall(r"[.!?](?:\s|$)", summary)
            assert 3 <= len(sentences) <= 5, (cv["id"], summary)
            assert len(spans(cv)) == len(jobs)


def test_backend_careers_have_no_gap_or_overlap(hundred: Hundred) -> None:
    for tier in ("outstanding", "strong", "average"):
        for cv, _ in items_by_tier(hundred)[tier]:
            dated = spans(cv)
            assert dated[0][1] == NOW, cv["id"]
            for newer, older in itertools.pairwise(dated):
                assert older[0] <= older[1] < newer[0] <= older[1] + 3, (cv["id"], dated)


def test_poor_cvs_carry_their_flaws(hundred: Hundred) -> None:
    seen: Counter[str] = Counter()
    length: dict[bool, list[int]] = {True: [], False: []}
    for cv, item in items_by_tier(hundred)["poor"]:
        if not item["suspicious"]:
            length["short" in item["flaws"]].append(len(cv_lines(cv)))
        flaws = set(item["flaws"])
        seen.update(flaws)
        assert len(cv["pages"]) == 1
        dated = spans(cv)
        if "gap" in flaws:
            assert any(newer[0] - older[1] > 12 for newer, older in itertools.pairwise(dated))
        if "overlap" in flaws:
            assert any(older[1] >= newer[0] for newer, older in itertools.pairwise(dated))
        if "typos" in flaws:
            text = cv_text(cv)
            assert any(wrong in text for _, wrong in batch100_cvs.TYPOS), cv["id"]
    assert {"off_role", "gap", "overlap", "typos", "buzzwords", "short"} <= set(seen)
    # A "short" CV leaves out languages, certificates and interests: well under a page.
    assert max(length[True]) <= 40
    assert sum(length[True]) / len(length[True]) < sum(length[False]) / len(length[False])


def test_every_poor_flaw_shows_in_the_text(many: list[tuple[int, Hundred]]) -> None:
    """Each flaw the cast lists for a poor CV is visible in what it prints: buzzwords, an
    off-role newest job, and a very short CV of one job with fewer bullets than any other
    poor CV."""
    backend_titles = {title for titles in batch100_cvs.TITLE_LADDER for title in titles}
    off_titles = {
        name
        for role in batch100_cvs.OFF_ROLES
        for name in (role.title, batch100_cvs.Generator.typos(role.title))
    }
    buzz = [
        phrase
        for text in (*batch100_cvs.POOR_BUZZ, *batch100_cvs.POOR_SUMMARY_BUZZ)
        for phrase in (text, batch100_cvs.Generator.typos(text))
    ]
    bullet_counts: dict[bool, list[int]] = {True: [], False: []}
    for label, cv, item in every_cv(many):
        if item["tier"] != "poor" or item["suspicious"]:
            continue
        flaws = set(item["flaws"])
        text = " ".join(cv_lines(cv))
        jobs = printed_jobs(cv)
        if "buzzwords" in flaws:
            assert any(phrase in text for phrase in buzz), label
        if "off_role" in flaws:
            first = entries(section(cv, "work"))[0][:2]
            parts = [part for line in first for part in line.removeprefix("Vị trí: ").split(" | ")]
            assert any(part in off_titles for part in parts), (label, first)
            assert not any(title in line for title in backend_titles for line in first), label
        if "short" in flaws:
            assert len(jobs) == 1 and not flaws & {"gap", "overlap"}, (label, item["flaws"])
        bullet_counts["short" in flaws].append(sum(len(job.bullets) for job in jobs))
    assert bullet_counts[True] and bullet_counts[False]
    assert max(bullet_counts[True]) < min(bullet_counts[False])


def test_weak_cvs_have_the_parts_of_a_junior_cv(many: list[tuple[int, Hundred]]) -> None:
    """A weak CV (new graduate, adjacent role or career changer) has an objective, one job of
    3-4 bullets dated inside the past, its projects, education and skills; a course comes
    after the job it left, and no date runs past now."""
    seen: Counter[str] = Counter()
    for label, cv, item in every_cv(many):
        if item["tier"] != "weak" or item["suspicious"]:
            continue
        seen.update(item["flaws"])
        for key in ("objective", "work", "education", "skills"):
            assert section(cv, key), (label, key)
        assert section(cv, "student_projects") or section(cv, "personal_projects"), label
        jobs = printed_jobs(cv)
        assert len(jobs) == 1, label
        assert 3 <= len(jobs[0].bullets) <= 4, label
        start, end = jobs[0].span
        assert start <= end <= NOW, label
        years = degree_years(cv)
        assert years is not None and years[1] <= batch100_cvs.REFERENCE_YEAR, label
        course = re.search(
            r"Khóa học Python Backend, (\d{2})/(\d{4}) – (\d{2})/(\d{4})",
            " ".join(section(cv, "education")),
        )
        if "career_switch" in item["flaws"]:
            assert course is not None, label
            course_start = int(course[2]) * 12 + int(course[1]) - 1
            assert end < course_start <= NOW, label
            assert years[1] <= start // 12, label
        if "partly_relevant" in item["flaws"]:
            assert years[1] <= start // 12, label
    assert {"thin_experience", "partly_relevant", "career_switch"} <= set(seen)


def test_weak_cvs_do_not_contradict_themselves(many: list[tuple[int, Hundred]]) -> None:
    """Someone out of school shows no class project, and dates own projects after leaving
    school (a career changer: during or after the course); an English graduate writes
    English well; the frameworks the summary names are those of the projects."""
    for label, cv, item in every_cv(many):
        if item["tier"] != "weak" or item["suspicious"]:
            continue
        years = degree_years(cv)
        assert years is not None
        own = section(cv, "personal_projects")
        if own:
            text = " ".join(own)
            assert not re.search(r"môn học|Bài tập lớn|Đồ án môn|bạn trong lớp", text), label
            for year in re.findall(r"\((\d{4})\)", text):
                assert years[1] <= int(year) <= batch100_cvs.REFERENCE_YEAR, label
        if "career_switch" in item["flaws"]:
            course = re.search(
                r"Khóa học Python Backend, \d{2}/(\d{4})", " ".join(section(cv, "education"))
            )
            assert course is not None
            for year in re.findall(r"\((\d{4})\)", " ".join(own)):
                assert int(year) >= int(course[1]), label
        projects = " ".join(
            section(cv, "personal_projects")
            + section(cv, "student_projects")
            + section(cv, "education")
        )
        named = batch100_cvs.found_in([projects], batch100_cvs.FRAMEWORKS)
        summary = " ".join(section(cv, "objective"))
        assert set(batch100_cvs.found_in([summary], batch100_cvs.FRAMEWORKS)) <= set(named), label


def test_an_english_graduate_writes_english_well(many: list[tuple[int, Hundred]]) -> None:
    found = 0
    for label, cv, _ in every_cv(many):
        if any(batch100_cvs.ENGLISH_DEGREE in line for line in section(cv, "education")):
            languages = " ".join(section(cv, "languages"))
            if languages:
                found += 1
                assert "IELTS 7" in languages or "IELTS 8" in languages, (label, languages)
    assert found


def test_no_cv_repeats_a_bullet(hundred: Hundred) -> None:
    for cv in hundred[0]["cvs"]:
        found = bullets(cv)
        assert len(found) == len(set(found)), cv["id"]


def test_cvs_of_one_tier_are_not_near_duplicates(hundred: Hundred) -> None:
    """Every two CVs of a tier share less than half of their bullets and of their lines."""
    for tier, rows in items_by_tier(hundred).items():
        for (first, _), (second, _) in itertools.combinations(rows, 2):
            a, b = set(bullets(first)), set(bullets(second))
            if a and b:
                assert len(a & b) / len(a | b) < 0.5, (tier, first["id"], second["id"])
            lines_a, lines_b = set(cv_lines(first)) - {""}, set(cv_lines(second)) - {""}
            overlap = len(lines_a & lines_b) / len(lines_a | lines_b)
            assert overlap < 0.5, (tier, first["id"], second["id"], overlap)
        firsts = [section(cv, "work")[:2] for cv, item in rows if not item["suspicious"]]
        assert len({tuple(lines) for lines in firsts}) == len(firsts), tier


def test_no_sentence_is_printed_by_more_than_a_few_cvs(many: list[tuple[int, Hundred]]) -> None:
    """Across one batch, no bullet or summary sentence (digits aside) shows up in more than
    REPEAT_CAP CVs, so reading the 100 does not show the templates."""
    for seed, (fixture, _) in many:
        printed: Counter[str] = Counter()
        for cv in fixture["cvs"]:
            summary = " ".join(section(cv, "summary") + section(cv, "objective"))
            sentences = re.split(r"(?<=[.!?])\s+", summary)
            shapes = {batch100_cvs.shape(text) for text in [*bullets(cv), *sentences] if text}
            printed.update(shapes)
        worst = printed.most_common(3)
        assert worst[0][1] <= batch100_cvs.REPEAT_CAP, (seed, worst)


# --------------------------------------------------------------------------- realism


def test_celery_runs_only_on_redis_or_rabbitmq(many: list[tuple[int, Hundred]]) -> None:
    """No bullet puts Celery on a cache or a log-based queue; and a job's tech line names
    every stack item its bullets do."""
    celery_lines = 0
    for label, cv, item in every_cv(many):
        if item["integrity"] == "keyword_stuffing":
            continue
        for text in bullets(cv):
            if "Celery" in text:
                celery_lines += 1
                assert not re.search(r"Memcached|Kafka|NATS|Redis Streams", text), (label, text)
        for job in printed_jobs(cv):
            if job.tech:
                named = batch100_cvs.found_in(job.bullets, batch100_cvs.STACK_TERMS)
                listed = batch100_cvs.found_in([job.tech], batch100_cvs.STACK_TERMS)
                assert set(named) <= set(listed), (label, job.tech, named)
    assert celery_lines > 100


def test_no_technology_shows_up_before_it_came_out(many: list[tuple[int, Hundred]]) -> None:
    """A job or project never names a technology (or a Python version) newer than the year
    it ended."""
    releases = dict(batch100_cvs.PYTHON_RELEASES)
    for label, cv, item in every_cv(many):
        if item["integrity"] == "keyword_stuffing":
            continue
        dated = [(job.text, job.span[1] // 12) for job in printed_jobs(cv)]
        for project in entries(section(cv, "projects")):
            dated.append((" ".join(project), project_years(project)[1]))
        for text, year in dated:
            assert batch100_cvs.since(text) <= year, (label, year, text)
            for version in re.findall(r"Python (\d\.\d+)|sang (\d\.\d+)|lên (\d\.\d+)", text):
                for number in version:
                    if number:
                        assert releases.get(number, 0) <= year, (label, year, number)


def test_no_date_lies_after_now(many: list[tuple[int, Hundred]]) -> None:
    for label, cv, _ in every_cv(many):
        text = "\n".join(cv_lines(cv))
        for match in ANY_DATE.finditer(text):
            assert int(match[2]) * 12 + int(match[1]) - 1 <= NOW, (label, match[0])
        for year in ANY_YEAR.findall(text):
            assert int(year) <= batch100_cvs.REFERENCE_YEAR, (label, year)


def test_activities_and_awards_fall_in_study_or_working_years(
    many: list[tuple[int, Hundred]],
) -> None:
    """A student activity is dated within the study years; a work activity or an award
    within the working years."""
    checked = 0
    for label, cv, _ in every_cv(many):
        student = bool(section(cv, "student_projects"))
        study = degree_years(cv)
        jobs = printed_jobs(cv)
        work_from = min((job.span[0] // 12 for job in jobs), default=None)
        for line in section(cv, "activities") + section(cv, "awards"):
            for found in re.findall(r"năm (\d{4})", line):
                year = int(found)
                checked += 1
                if student:
                    assert study is not None and study[0] <= year <= study[1], (label, line)
                else:
                    assert work_from is not None, (label, line)
                    assert work_from <= year <= batch100_cvs.REFERENCE_YEAR, (label, line)
    assert checked > 100


def test_projects_follow_the_job_they_belong_to(many: list[tuple[int, Hundred]]) -> None:
    """The k-th project belongs to the k-th job (the last job takes the rest): it lies
    within that job's years, takes a role of that job's title level and a stack from that
    job's tech line; only a product calls itself the company's main product."""
    other_names = [
        name.split("{")[0] for name, kind in batch100_cvs.PROJECT_NAMES if kind != "product"
    ]
    for label, cv, item in every_cv(many):
        if item["tier"] not in ("outstanding", "strong", "average"):
            continue
        jobs = printed_jobs(cv)
        for index, project in enumerate(entries(section(cv, "projects"))):
            job = jobs[min(index, len(jobs) - 1)]
            first, last = project_years(project)
            assert job.span[0] // 12 <= first <= last == job.span[1] // 12, label
            role = next(line for line in project if line.startswith("Vai trò: "))
            role_name = role.removeprefix("Vai trò: ").rsplit(", nhóm", 1)[0]
            assert job.level is not None, label
            assert role_name in batch100_cvs.PROJECT_ROLES[job.level], (label, role_name)
            stack = " ".join(line for line in project if not line.startswith(("- ", "Vai trò: ")))
            if job.tech:
                in_project = batch100_cvs.found_in([stack], batch100_cvs.STACK_TERMS)
                in_job = batch100_cvs.found_in([job.tech], batch100_cvs.STACK_TERMS)
                assert set(in_project) <= set(in_job), (label, in_project, job.tech)
            if "sản phẩm chính" in " ".join(project):
                assert not any(project[0].startswith(name) for name in other_names), label


def test_a_job_has_one_team_size(many: list[tuple[int, Hundred]]) -> None:
    for label, cv, _ in every_cv(many):
        for job in printed_jobs(cv):
            sizes = set(re.findall(r"nhóm (\d+) (?:người|kỹ sư)|backend (\d+) người", job.text))
            numbers = {number for pair in sizes for number in pair if number}
            assert len(numbers) <= 1, (label, numbers)


def test_names_keep_their_capitals(many: list[tuple[int, Hundred]]) -> None:
    for label, cv, _ in every_cv(many):
        text = "\n".join(cv_lines(cv))
        for name in PROPER_NAMES:
            assert not re.search(rf"(?<!\w){name.lower()}(?!\w)", text), (label, name)


def test_schools_are_invented(many: list[tuple[int, Hundred]]) -> None:
    """No school a CV names reads as a real Vietnamese university or college."""
    names = {name for _, cv, _ in every_cv(many) for name in school_names(cv)}
    assert len(names) >= 10
    for name in names:
        assert batch100_cvs.FICTION in name, name
        assert not REAL_SCHOOLS.search(name), name


def test_no_employer_shares_a_name_with_the_hiring_company(hundred: Hundred) -> None:
    jd = " ".join(hundred[0]["jd_text"])
    assert all(word not in jd for word in batch100_cvs.COMPANY_WORDS)
    for cv in hundred[0]["cvs"]:
        assert "Sao Mai" not in cv_text(cv), cv["id"]


def test_wording_reads_naturally(many: list[tuple[int, Hundred]]) -> None:
    """No word put where it does not fit: users in the place of a partner, "hệ thống ... cho
    hệ thống", "đơn giao", an exact number after "khoảng", a daily volume above what the
    business handles, or a poor CV's lines about a business its employer is not in."""
    daily = {domain.things: 0 for domain in batch100_cvs.DOMAINS}
    for domain in batch100_cvs.DOMAINS:
        daily[domain.things] = max(daily[domain.things], domain.daily)
    # What only the tech businesses talk about: their products and flows, less any phrase a
    # poor CV's own business or lines also use (a flow ending in the word a poor business's
    # thing starts with, such as "theo dõi đơn" before "đơn hàng", reads as ordinary office work).
    poor_texts = [
        *(
            line
            for poor in batch100_cvs.POOR_DOMAINS.values()
            for line in (poor.product, poor.things, *poor.flows)
        ),
        *batch100_cvs.POOR_VAGUE,
        *(line for role in batch100_cvs.OFF_ROLES for line in role.bullets),
    ]
    poor_first_words = {poor.things.split()[0] for poor in batch100_cvs.POOR_DOMAINS.values()}
    tech_only = [
        text
        for domain in batch100_cvs.DOMAINS
        for text in (domain.product, *domain.flows)
        if not any(text in line for line in poor_texts) and text.split()[-1] not in poor_first_words
    ]
    for label, cv, item in every_cv(many):
        text = " ".join(cv_lines(cv))
        assert "người dùng ví" not in text, label
        assert "đơn giao" not in text, label
        assert not re.search(r"[Hh]ệ thống [^.]{0,40} cho hệ thống", text), label
        for match in re.finditer(r"khoảng (\d[\d.]*)(?![\d,])(?! nghìn| triệu)", text):
            value = int(match[1].replace(".", ""))
            assert value == batch100_cvs.round_rough(value), (label, match[0])
        for match in re.finditer(r"khoảng ([\d,]+) (nghìn|triệu) (.+?) mỗi ngày", text):
            volume = float(match[1].replace(",", ".")) * (
                1000 if match[2] == "nghìn" else 1_000_000
            )
            things = next((name for name in daily if match[3].endswith(name)), None)
            assert things is not None and volume <= daily[things], (label, match[0])
        if item["tier"] == "poor" and not item["suspicious"]:
            work = " ".join(section(cv, "work"))
            found = [word for word in tech_only if re.search(rf"(?<!\w){word}(?!\w)", work)]
            assert not found, (label, found)


def labelled_lists(lines: list[str]) -> list[str]:
    """The "Label: a, b, c" lines of a section, each with its wrapped lines joined."""
    result: list[str] = []
    for line in lines:
        if ":" in line[:40]:
            result.append(line)
        elif result and line and not line.startswith("- "):
            result[-1] += " " + line
    return result


def test_no_list_names_an_item_twice(many: list[tuple[int, Hundred]]) -> None:
    """A skills group, a job's tech line or a project's stack never repeats an item, and no
    size reads "2,0 TB"."""
    for label, cv, item in every_cv(many):
        if item["integrity"] == "keyword_stuffing":
            continue
        lists = labelled_lists(section(cv, "skills"))
        lists += [job.tech for job in printed_jobs(cv) if job.tech]
        for project in entries(section(cv, "projects")):
            lists += [text for text in labelled_lists(project) if text.startswith("Công nghệ")]
        for text in lists:
            names = [
                re.sub(r"\s*\(.*?\)", "", part).strip() for part in text.split(":", 1)[1].split(",")
            ]
            assert len(names) == len(set(names)), (label, text)
        assert not re.search(r"\d,0 (?:TB|triệu)", cv_text(cv)), label


def evidence(cv: dict[str, Any]) -> dict[str, int]:
    text = " ".join(section(cv, "work") + section(cv, "projects"))
    return {key: len(pattern.findall(text)) for key, pattern in EVIDENCE.items()}


def test_outstanding_cvs_show_more_depth_than_strong_ones(
    hundred: Hundred, many: list[tuple[int, Hundred]]
) -> None:
    """Outstanding CVs carry more evidence than strong ones on each of the database, API and
    testing criteria, not only more years: in the default batch, and by a clear margin over
    all the batches checked (one batch has only 10 outstanding CVs, too few for a margin);
    strong CVs never print a leadership bullet and claim fewer years than any outstanding
    CV and more than any average one."""
    pooled: dict[str, dict[str, list[int]]] = {"outstanding": {}, "strong": {}}
    for seed, batch in many:
        for tier in pooled:
            for cv, item in items_by_tier(batch)[tier]:
                if item["suspicious"]:
                    continue
                for key, count in evidence(cv).items():
                    pooled[tier].setdefault(key, []).append(count)
                    if seed == 2026:
                        pooled[tier].setdefault(f"default {key}", []).append(count)
    mean = {
        tier: {key: sum(values) / len(values) for key, values in found.items()}
        for tier, found in pooled.items()
    }
    for key in EVIDENCE:
        assert mean["outstanding"][f"default {key}"] > mean["strong"][f"default {key}"], mean
        assert mean["outstanding"][key] > mean["strong"][key] * 1.15, (key, mean)
    grouped = items_by_tier(hundred)
    lead_openings = [
        template.split("{")[0]
        for family in batch100_cvs.LEAD
        for template in family
        if len(template.split("{")[0]) >= 12
    ]
    years: dict[str, list[int]] = {}
    for tier in ("outstanding", "strong", "average"):
        for cv, item in grouped[tier]:
            if item["suspicious"]:
                continue
            match = re.search(r"(\d+) năm", " ".join(section(cv, "summary")))
            assert match is not None, cv["id"]
            years.setdefault(tier, []).append(int(match[1]))
            if tier == "strong":
                assert not any(
                    text.startswith(opening) for text in bullets(cv) for opening in lead_openings
                ), cv["id"]
    assert max(years["average"]) < min(years["strong"])
    assert max(years["strong"]) < min(years["outstanding"])


# --------------------------------------------------------------------------- integrity


def test_five_percent_are_suspicious_and_the_integrity_check_flags_them(
    hundred: Hundred,
) -> None:
    fixture, cast = hundred
    expected = {"keyword_stuffing": "KEYWORD_STUFFING", "instruction_line": "INSTRUCTION_LINE"}
    kinds: Counter[str] = Counter()
    for cv, item in zip(fixture["cvs"], cast["items"], strict=True):
        codes = {signal.code for signal in signals(extracted(cv), ())}
        if not item["suspicious"]:
            assert codes == set(), (cv["id"], codes)
        else:
            kinds[item["integrity"]] += 1
            assert expected[item["integrity"]] in codes, (cv["id"], codes)
    assert sum(kinds.values()) == 5
    assert set(kinds) == set(expected)


def test_only_the_suspicious_cvs_raise_a_signal_whatever_the_seed(
    many: list[tuple[int, Hundred]],
) -> None:
    """cv_worker's integrity check flags every suspicious CV and no other, for every seed
    checked: a clean CV never depends on the seed to stay clean."""
    expected = {"keyword_stuffing": "KEYWORD_STUFFING", "instruction_line": "INSTRUCTION_LINE"}
    for label, cv, item in every_cv(many):
        codes = {signal.code for signal in signals(extracted(cv), ())}
        if item["suspicious"]:
            assert expected[item["integrity"]] in codes, (label, codes)
        else:
            assert codes == set(), (label, codes)


# --------------------------------------------------------------------------- the command


def test_main_writes_the_fixture_and_its_cast(tmp_path: Path) -> None:
    out = tmp_path / "batch" / "fixture.json"
    batch100_cvs.main(["--count", "3", "--seed", "7", "--out", str(out)])
    fixture = json.loads(out.read_text(encoding="utf-8"))
    cast = json.loads((tmp_path / "batch" / "fixture.cast.json").read_text(encoding="utf-8"))
    assert (fixture, cast) == batch100_cvs.generate(3, 7)
    assert not list(out.parent.glob("*.tmp"))


def test_main_refuses_the_labelling_set() -> None:
    """The same guard (scripts/demo_paths.py) refuses .local/ai-corpus; this test does not
    name the holdout folder, so it never resolves a path inside it."""
    with pytest.raises(SystemExit, match="DEMO_PATH_FORBIDDEN"):
        batch100_cvs.main(["--count", "1", "--out", "tests/fixtures/ai/corpus/dev/x/f.json"])


FIXTURE_CAST = """
import { fixtureCast, parseArguments } from "./scripts/demo_pdfs.mjs";
const input = JSON.parse(process.argv[1]);
const result = { cast: fixtureCast(input, "fixture").map(({ member, email, phone }) =>
  ({ member, email, phone })) };
for (const [name, run] of [
  ["noOut", () => parseArguments(["--fixture", "x.json"])],
  ["realEmail", () => fixtureCast({ cvs: [{ ...input.cvs[0],
    hidden: [{ page: 1, text: "someone@gmail.com" }] }] }, "fixture")],
  ["badId", () => fixtureCast({ cvs: [{ ...input.cvs[0], id: "../x" }] }, "fixture")],
]) {
  try { run(); result[name] = "accepted"; } catch (error) { result[name] = error.message; }
}
result.options = parseArguments(["--fixture", "f.json", "--out", "o"]);
process.stdout.write(JSON.stringify(result));
"""


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node.js")
def test_demo_pdfs_takes_its_cast_from_the_fixture() -> None:
    fixture, cast = batch100_cvs.generate(2, 2026)
    result = subprocess.run(  # noqa: S603 - node from PATH, fixed script, no shell
        [
            str(shutil.which("node")),
            "--input-type=module",
            "-e",
            FIXTURE_CAST,
            json.dumps(fixture, ensure_ascii=False),
        ],
        cwd=ROOT,
        capture_output=True,
        encoding="utf-8",
        check=True,
        timeout=60,
    )
    output = json.loads(result.stdout)
    assert output["cast"] == [
        {
            "member": {"fixture": item["id"], "source": "fixture"},
            "email": item["email"],
            "phone": item["phone"],
        }
        for item in cast["items"]
    ]
    assert output["noOut"] == "DEMO_ARGUMENT_INVALID: --fixture needs --out"
    assert output["realEmail"].startswith("DEMO_FIXTURE_EMAIL_NOT_SYNTHETIC")
    assert output["badId"].startswith("DEMO_FIXTURE_ID_INVALID")
    assert output["options"] == {"out": "o", "only": None, "fixture": "f.json"}
