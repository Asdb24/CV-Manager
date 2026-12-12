"""scripts/batch100_cvs.py: the synthetic 100-CV fixture, and the --fixture mode of
scripts/demo_pdfs.mjs that renders it. No PDF is rendered here."""

from __future__ import annotations

import itertools
import json
import re
import shutil
import subprocess
from collections import Counter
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


Hundred = tuple[dict[str, Any], dict[str, Any]]


@pytest.fixture(scope="module")
def hundred() -> Hundred:
    return batch100_cvs.generate(100, 2026)


def strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for item in value.values() for text in strings(item)]
    if isinstance(value, list):
        return [text for item in value for text in strings(item)]
    return []


def cv_lines(cv: dict[str, Any]) -> list[str]:
    """Every printed line, a blank line between pages (pages break between entries)."""
    lines: list[str] = []
    for page in cv["pages"]:
        if lines:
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
    # A page never carries only a stray line or two.
    for cv in fixture["cvs"]:
        assert all(len(page) >= batch100_cvs.SHORT_LAST_PAGE for page in cv["pages"]), cv["id"]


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
