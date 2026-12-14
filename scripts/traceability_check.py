"""Check the requirement traceability table against the ledger, git and the CI workflows.

docs/product/TRUY_VET_YEU_CAU.md maps every requirement ID of the acceptance ledger to its
code, its tests and its evidence. A person chooses those; this script only checks that the
table is whole and that everything it points to exists:

(a) the main table holds exactly the ledger's IDs, once each and in the ledger's order;
(b) every status is one of the fixed words, dated where the word needs a date, and a partial
    row says what is missing;
(c) every path in backticks is tracked by git, and a ``::name`` after a path occurs in it;
(d) a XONG row names a test under tests/ that a workflow run on pull requests runs;
(e) the BỎ rows are exactly the requirements the owner dropped, as both the ledger and
    DEFERRED_SCOPE list them, and each links that decision;
(f) every relative markdown link in docs/product and docs/process reaches a tracked file,
    and the heading it names when it names one.

    uv run python scripts/traceability_check.py
"""

from __future__ import annotations

import posixpath
import re
import subprocess
import sys
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TABLE = "docs/product/TRUY_VET_YEU_CAU.md"
LEDGER = "docs/product/ACCEPTANCE_LEDGER.md"
DEFERRED = "docs/product/DEFERRED_SCOPE.md"
DECISION = "DEFERRED_SCOPE.md#owner-scope-decisions-2026-12-01-and-2026-12-08"
LINKED_DOCS = ("docs/product/", "docs/process/")
HEADER = ["ID", "Mô tả ngắn", "Trạng thái", "Mã", "Test", "Bằng chứng / tài liệu"]
STATUSES = ("XONG", "MỘT PHẦN", "CHỜ CHỦ DỰ ÁN", "CHƯA LÀM", "BỎ", "KHÔNG CHẠY", "QUY TRÌNH")
DATED = ("BỎ", "KHÔNG CHẠY")
# What a status must say besides its word.
MARKERS = {"MỘT PHẦN": "Thiếu:", "CHỜ CHỦ DỰ ÁN": "Chờ:"}

LEDGER_ROW = re.compile(r"^\| ([A-Z]{2,3}-\d{3}) \|", re.M)
LEDGER_ID = re.compile(r"^[A-Z]{2,3}-\d{3}$")
EXTRA_ID = re.compile(r"^(?:ROLE|RA|UPG|OWN)-\d+$")
STATUS = re.compile(r"^(?P<word>[^(]+?)(?: \((?P<date>\d{2}/\d{2}/\d{4})\))?$")
REFERENCES = re.compile(r"`[^`]+`(?:; `[^`]+`)*")
SPAN = re.compile(r"`([^`]+)`")
PATH = re.compile(r"^[\w.\-]+(?:/[\w.\-]+)*(?:::\w+)?$")
# In the evidence column only a span with a folder and an extension is a path: branch names and
# commands stay free text there.
EVIDENCE_PATH = re.compile(r"^(?:[\w.\-]+/)+[\w\-]+\.[\w.]+(?:::\w+)?$")
LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
IDS = re.compile(r"\b([A-Z]{2,3})-(\d{3})(?:\.\.(\d{3}))?\b")
HEADING = re.compile(r"^#{1,6}\s+(.+?)\s*#*\s*$")


@dataclass(frozen=True)
class Row:
    line: int
    cells: list[str]

    @property
    def id(self) -> str:
        return self.cells[0]

    @property
    def status(self) -> str:
        return self.cells[2]

    @property
    def code(self) -> str:
        return self.cells[3]

    @property
    def tests(self) -> str:
        return self.cells[4]

    @property
    def evidence(self) -> str:
        return self.cells[5]

    def word(self) -> str:
        match = STATUS.match(self.status)
        return match["word"] if match else self.status


def cells(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def rows(text: str) -> list[Row]:
    """Every row of every table in the text whose header is HEADER."""
    found: list[Row] = []
    lines = text.splitlines()
    index = 0
    while index < len(lines):
        if lines[index].startswith("|") and cells(lines[index]) == HEADER:
            index += 2
            while index < len(lines) and lines[index].startswith("|"):
                found.append(Row(index + 1, cells(lines[index])))
                index += 1
        index += 1
    return found


def ledger_ids(text: str) -> list[str]:
    return LEDGER_ROW.findall(text)


def expand(text: str, skip: Callable[[int], bool] = lambda _: False) -> set[str]:
    """IDs named in the text, a range like PUB-001..008 counting each ID in it."""
    found: set[str] = set()
    for match in IDS.finditer(text):
        if skip(match.start()):
            continue
        prefix, first, last = match.group(1), int(match.group(2)), match.group(3)
        for number in range(first, int(last) + 1 if last else first + 1):
            found.add(f"{prefix}-{number:03d}")
    return found


def dropped_in_ledger(text: str) -> set[str]:
    section = text.split("## Owner scope decisions, 2026-12-08", 1)
    if len(section) != 2 or "are DROPPED" not in section[1]:
        raise ValueError("LEDGER_DECISION_NOT_FOUND")
    return expand(section[1].split("are DROPPED", 1)[0])


def dropped_in_deferred(text: str) -> set[str]:
    """IDs of the offline-only decision, except those of which only a part is dropped."""
    match = re.search(
        r"^- \*\*Offline only \(2026-12-01\)\.\*\*(.*?)(?=^- \*\*)", text, re.M | re.S
    )
    if match is None:
        raise ValueError("DEFERRED_DECISION_NOT_FOUND")
    body = match.group(1)
    return expand(body, lambda start: re.search(r"parts? of\s+$", body[:start]) is not None)


def ci_tests(workflows: dict[str, str], tracked: set[str]) -> set[str]:
    """Tracked test files that a workflow started by pull requests runs."""
    run: set[str] = set()
    for text in workflows.values():
        if "pull_request" not in text.split("\njobs:", 1)[0]:
            continue
        for folder in re.findall(r"pytest\s+(tests/[\w\-/]+)", text):
            prefix = folder.rstrip("/") + "/"
            run |= {
                p
                for p in tracked
                if p.startswith(prefix) and posixpath.basename(p).startswith("test_")
            }
        for names, body in re.findall(r"foreach \(\$test in (.*?)\)\s*\{(.*?)\}", text, re.S):
            if "tests/$test.mjs" in body:
                run |= {f"tests/{name}.mjs" for name in re.findall(r"'([\w\-]+)'", names)}
        run |= {p for p in tracked if re.search(r"(?:node|-File)\s+\"?" + re.escape(p), text)}
    return run & tracked


def slug(heading: str) -> str:
    """The anchor GitHub gives a heading."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading).strip().lower()
    return re.sub(r"[^\w\- ]", "", text).replace(" ", "-")


def anchors(text: str) -> set[str]:
    seen: Counter[str] = Counter()
    found: set[str] = set()
    for _, line in prose(text):
        match = HEADING.match(line)
        if match:
            base = slug(match.group(1))
            found.add(base if seen[base] == 0 else f"{base}-{seen[base]}")
            seen[base] += 1
    return found


def prose(text: str) -> Iterable[tuple[int, str]]:
    """The numbered lines of a markdown text outside fenced code blocks."""
    fenced = False
    for number, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("```"):
            fenced = not fenced
            continue
        if not fenced:
            yield number, line


class Checker:
    def __init__(self, tracked: set[str], read: Callable[[str], str]) -> None:
        self.tracked = tracked
        self.read = read
        self.problems: list[str] = []
        self.folders: set[str] = set()
        for name in tracked:
            folder = posixpath.dirname(name)
            while folder:
                self.folders.add(folder)
                folder = posixpath.dirname(folder)

    def fail(self, where: str, message: str) -> None:
        self.problems.append(f"{where}: {message}")

    def table(self, table: list[Row], ledger: list[str], workflows: dict[str, str]) -> None:
        main = [row for row in table if LEDGER_ID.match(row.id)]
        for row in table:
            if len(row.cells) != len(HEADER):
                self.fail(f"{TABLE}:{row.line}", f"ROW_HAS_{len(row.cells)}_CELLS")
            elif not LEDGER_ID.match(row.id) and not EXTRA_ID.match(row.id):
                self.fail(f"{TABLE}:{row.line}", f"UNKNOWN_ID {row.id}")
        counts = Counter(row.id for row in table)
        for name, count in sorted(counts.items()):
            if count > 1:
                self.fail(TABLE, f"DUPLICATE_ID {name}")
        missing = sorted(set(ledger) - set(counts))
        extra = sorted({row.id for row in main} - set(ledger))
        if missing:
            self.fail(TABLE, "MISSING_IDS " + ", ".join(missing))
        if extra:
            self.fail(TABLE, "IDS_NOT_IN_LEDGER " + ", ".join(extra))
        if not missing and not extra and [row.id for row in main] != ledger:
            self.fail(TABLE, "ORDER_DIFFERS_FROM_LEDGER")
        run = ci_tests(workflows, self.tracked)
        for row in table:
            if len(row.cells) == len(HEADER):
                self.row(row, run)

    def row(self, row: Row, run: set[str]) -> None:
        where = f"{TABLE}:{row.line} {row.id}"
        match = STATUS.match(row.status)
        word = row.word()
        if match is None or word not in STATUSES:
            self.fail(where, f"UNKNOWN_STATUS {row.status}")
            return
        if (match["date"] is None) == (word in DATED):
            self.fail(where, f"STATUS_DATE {row.status}")
        marker = MARKERS.get(word)
        if marker and marker not in row.evidence:
            self.fail(where, f"{word} must say '{marker}'")
        if word in DATED and DECISION not in row.evidence:
            self.fail(where, f"{word} must link {DECISION}")
        for column, cell in (("Mã", row.code), ("Test", row.tests)):
            if cell != "—" and not REFERENCES.fullmatch(cell):
                self.fail(where, f"{column}_NOT_A_PATH_LIST")
        spans = SPAN.findall(row.code) + SPAN.findall(row.tests)
        for span in spans:
            if not PATH.match(span):
                self.fail(where, f"NOT_A_PATH {span}")
        for span in SPAN.findall(row.tests):
            if not span.startswith("tests/"):
                self.fail(where, f"TEST_OUTSIDE_TESTS {span}")
        evidence = [span for span in SPAN.findall(row.evidence) if EVIDENCE_PATH.match(span)]
        for span in [*spans, *evidence]:
            if PATH.match(span):
                self.reference(where, span)
        if word == "XONG":
            tests = {span.split("::", 1)[0] for span in SPAN.findall(row.tests)}
            if not tests & run:
                self.fail(where, "XONG_WITHOUT_A_TEST_THAT_CI_RUNS")

    def reference(self, where: str, span: str) -> None:
        path, _, name = span.partition("::")
        if path not in self.tracked:
            self.fail(where, f"NOT_TRACKED {path}")
        elif name and not re.search(rf"\b{re.escape(name)}\b", self.read(path)):
            self.fail(where, f"NAME_NOT_IN_FILE {span}")

    def dropped(self, table: list[Row], ledger_text: str, deferred_text: str) -> None:
        ledger = dropped_in_ledger(ledger_text)
        deferred = dropped_in_deferred(deferred_text)
        marked = {row.id for row in table if row.word() == "BỎ"}
        if ledger != deferred:
            self.fail(DEFERRED, "DROPPED_LISTS_DIFFER " + ", ".join(sorted(ledger ^ deferred)))
        if marked != ledger:
            self.fail(TABLE, "BỎ_ROWS_DIFFER_FROM_DECISION " + ", ".join(sorted(marked ^ ledger)))

    def links(self) -> int:
        checked = 0
        for name in sorted(self.tracked):
            if not name.startswith(LINKED_DOCS) or not name.endswith(".md"):
                continue
            text = self.read(name)
            for number, line in prose(text):
                for target in LINK.findall(line):
                    if re.match(r"^[a-z][a-z0-9+.\-]*:", target):
                        continue
                    checked += 1
                    self.link(name, number, target, text)
        return checked

    def link(self, name: str, number: int, target: str, text: str) -> None:
        path, _, anchor = target.strip("<>").partition("#")
        if path:
            resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), path))
            if resolved not in self.tracked and resolved not in self.folders:
                self.fail(f"{name}:{number}", f"DEAD_LINK {target}")
                return
            if not anchor or not resolved.endswith(".md"):
                return
            text = self.read(resolved)
        if anchor and anchor not in anchors(text):
            self.fail(f"{name}:{number}", f"DEAD_ANCHOR {target}")


def tracked_files(root: Path) -> set[str]:
    result = subprocess.run(  # noqa: S603 - fixed argv, no shell
        ["git", "ls-files", "-z"],  # noqa: S607 - developer tool, git from PATH
        cwd=root,
        capture_output=True,
        check=True,
    )
    return {name for name in result.stdout.decode("utf-8").split("\0") if name}


def check(root: Path) -> tuple[list[str], str]:
    tracked = tracked_files(root)

    def read(name: str) -> str:
        return (root / name).read_text(encoding="utf-8")

    checker = Checker(tracked, read)
    if TABLE not in tracked:
        return [f"{TABLE}: NOT_TRACKED"], ""
    table = rows(read(TABLE))
    workflows = {
        name: read(name)
        for name in tracked
        if name.startswith(".github/workflows/") and name.endswith(".yml")
    }
    ledger_text = read(LEDGER)
    checker.table(table, ledger_ids(ledger_text), workflows)
    checker.dropped(table, ledger_text, read(DEFERRED))
    links = checker.links()
    main = [row for row in table if LEDGER_ID.match(row.id)]
    counts = Counter(row.word() for row in main)
    summary = ", ".join(f"{word} {counts[word]}" for word in STATUSES if counts[word])
    return checker.problems, (
        f"TRACEABILITY_OK: {len(main)} requirements ({summary}); "
        f"{len(table) - len(main)} rows without a ledger ID; {links} links checked"
    )


def main() -> int:
    problems, summary = check(ROOT)
    for problem in problems:
        print(problem)
    if problems:
        print(f"TRACEABILITY_FAILED: {len(problems)} problems")
        return 1
    print(summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
