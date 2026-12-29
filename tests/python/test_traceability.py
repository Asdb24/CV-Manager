"""The traceability table stays whole and points only at what exists.

The first test checks the repository itself, so a renamed test, a moved file, a dead link or a
new ledger ID fails CI until docs/product/TRUY_VET_YEU_CAU.md follows. The others show what the
checker refuses, on small made-up tables.
"""

from __future__ import annotations

from pathlib import Path

from scripts import traceability_check as trace

ROOT = Path(__file__).resolve().parents[2]
HEAD = (
    "| ID | Mô tả ngắn | Trạng thái | Mã | Test | Bằng chứng / tài liệu |\n"
    "| --- | --- | --- | --- | --- | --- |\n"
)
DECISION = f"[quyết định](DEFERRED_SCOPE.md#{trace.DECISION.split('#', 1)[1]})"
CI = """on:
  pull_request:
jobs:
  checks:
    steps:
      - run: uv run --frozen python -m pytest tests/python -q
      - run: |
          foreach ($test in 'session-state', 'ui-format') {
            node "tests/$test.mjs"
          }
"""


def check_table(
    table: str, ledger: list[str], files: dict[str, str], workflows: dict[str, str] | None = None
) -> list[str]:
    checker = trace.Checker(set(files), files.__getitem__)
    checker.table(trace.rows(HEAD + table), ledger, workflows or {"ci.yml": CI})
    return checker.problems


def test_the_repository_table_matches_the_ledger_git_and_ci() -> None:
    problems, summary = trace.check(ROOT)
    assert problems == []
    ledger = trace.ledger_ids((ROOT / trace.LEDGER).read_text(encoding="utf-8"))
    assert len(ledger) == 93
    assert summary.startswith("TRACEABILITY_OK: 93 requirements")


def test_a_missing_a_repeated_or_a_foreign_id_is_reported() -> None:
    table = (
        "| AAA-001 | a | QUY TRÌNH | — | — | x |\n"
        "| AAA-001 | a | QUY TRÌNH | — | — | x |\n"
        "| BBB-001 | b | QUY TRÌNH | — | — | x |\n"
        "| XYZ-1 | c | QUY TRÌNH | — | — | x |\n"
    )
    problems = check_table(table, ["AAA-001", "AAA-002"], {})
    assert any("DUPLICATE_ID AAA-001" in p for p in problems)
    assert any("MISSING_IDS AAA-002" in p for p in problems)
    assert any("IDS_NOT_IN_LEDGER BBB-001" in p for p in problems)
    assert any("UNKNOWN_ID XYZ-1" in p for p in problems)


def test_the_rows_follow_the_ledger_order() -> None:
    table = "| AAA-002 | a | QUY TRÌNH | — | — | x |\n| AAA-001 | a | QUY TRÌNH | — | — | x |\n"
    assert any("ORDER_DIFFERS" in p for p in check_table(table, ["AAA-001", "AAA-002"], {}))


def test_a_status_is_one_fixed_word_dated_only_where_it_must_be() -> None:
    table = (
        "| AAA-001 | a | GẦN XONG | — | — | x |\n"
        f"| AAA-002 | a | BỎ | — | — | {DECISION} |\n"
        "| AAA-003 | a | XONG (01/12/2026) | — | `tests/python/test_a.py` | x |\n"
        f"| AAA-004 | a | BỎ (01/12/2026) | — | — | {DECISION} |\n"
    )
    ledger = ["AAA-001", "AAA-002", "AAA-003", "AAA-004"]
    problems = check_table(table, ledger, {"tests/python/test_a.py": ""})
    assert [p.split(": ", 1)[1] for p in problems] == [
        "UNKNOWN_STATUS GẦN XONG",
        "STATUS_DATE BỎ",
        "STATUS_DATE XONG (01/12/2026)",
    ]


def test_a_partial_row_says_what_is_missing_and_a_dropped_row_links_the_decision() -> None:
    table = (
        "| AAA-001 | a | MỘT PHẦN | — | — | còn việc |\n"
        "| AAA-002 | a | CHỜ CHỦ DỰ ÁN | — | — | máy sạch |\n"
        "| AAA-003 | a | BỎ (01/12/2026) | — | — | bỏ |\n"
        "| AAA-004 | a | MỘT PHẦN | — | — | Thiếu: hủy việc |\n"
    )
    problems = check_table(table, ["AAA-001", "AAA-002", "AAA-003", "AAA-004"], {})
    assert len(problems) == 3
    assert "AAA-001: MỘT PHẦN must say 'Thiếu:'" in problems[0]
    assert "AAA-002: CHỜ CHỦ DỰ ÁN must say 'Chờ:'" in problems[1]
    assert "AAA-003: BỎ must link" in problems[2]


def test_every_path_is_tracked_and_every_name_is_in_its_file() -> None:
    files = {
        "src/a.py": "def present() -> None: ...\n",
        "tests/python/test_a.py": "def test_a(): ...",
    }
    table = (
        "| AAA-001 | a | QUY TRÌNH | `src/a.py::present`; `src/gone.py` | — | "
        "`docs/gone.md`; branch `claude/x` stays text |\n"
        "| AAA-002 | a | QUY TRÌNH | `src/a.py::absent` | `src/a.py` | x |\n"
        "| AAA-003 | a | QUY TRÌNH | src/a.py | — | x |\n"
    )
    problems = check_table(table, ["AAA-001", "AAA-002", "AAA-003"], files)
    assert [p.split(": ", 1)[1] for p in problems] == [
        "NOT_TRACKED src/gone.py",
        "NOT_TRACKED docs/gone.md",
        "TEST_OUTSIDE_TESTS src/a.py",
        "NAME_NOT_IN_FILE src/a.py::absent",
        "Mã_NOT_A_PATH_LIST",
    ]


def test_a_done_row_needs_a_test_that_a_pull_request_workflow_runs() -> None:
    files = {
        "src/a.py": "",
        "tests/python/test_a.py": "",
        "tests/python/helper.py": "",
        "tests/ui-format.mjs": "",
        "tests/ui/a.spec.ts": "",
        "tests/smoke.ps1": "",
        "tests/unrun.mjs": "",
    }
    release = (
        "on:\n  pull_request:\n    paths:\n      - tests/unrun.mjs\n"
        "jobs:\n  - run: pwsh -File tests/smoke.ps1\n"
    )
    manual_release = "on:\n  workflow_dispatch:\njobs:\n  - run: node tests/unrun.mjs\n"
    workflows = {"ci.yml": CI, "release.yml": release}
    rows = {
        "tests/python/test_a.py": True,
        "tests/ui-format.mjs": True,
        "tests/smoke.ps1": True,
        "tests/python/helper.py": False,
        "tests/ui/a.spec.ts": False,
        "tests/unrun.mjs": False,
    }
    for test, runs in rows.items():
        table = f"| AAA-001 | a | XONG | `src/a.py` | `{test}` | x |\n"
        problems = check_table(table, ["AAA-001"], files, workflows)
        assert (problems == []) is runs, test
        if not runs:
            assert "XONG_WITHOUT_A_TEST_THAT_CI_RUNS" in problems[0]
    manual_problems = check_table(
        "| AAA-001 | a | XONG | `src/a.py` | `tests/unrun.mjs` | x |\n",
        ["AAA-001"],
        files,
        {"ci.yml": CI, "release.yml": manual_release},
    )
    assert manual_problems and "XONG_WITHOUT_A_TEST_THAT_CI_RUNS" in manual_problems[0]


def test_the_dropped_rows_match_the_owners_decision_in_both_documents() -> None:
    ledger = (ROOT / trace.LEDGER).read_text(encoding="utf-8")
    deferred = (ROOT / trace.DEFERRED).read_text(encoding="utf-8")
    dropped = trace.dropped_in_ledger(ledger)
    assert dropped == trace.dropped_in_deferred(deferred)
    assert {f"PUB-00{n}" for n in range(1, 9)} <= dropped
    # Only a part of these two is dropped, so they keep a status of their own.
    assert not {"SEC-003", "REL-008"} & dropped
    assert len(dropped) == 15

    checker = trace.Checker(set(), str)
    table = trace.rows(HEAD + f"| SEC-003 | a | BỎ (01/12/2026) | — | — | {DECISION} |\n")
    checker.dropped(table, ledger, deferred)
    (problem,) = checker.problems
    assert problem.startswith(f"{trace.TABLE}: BỎ_ROWS_DIFFER_FROM_DECISION AI-008")
    assert "SEC-003" in problem


def test_relative_links_reach_a_tracked_file_and_its_heading() -> None:
    files = {
        "docs/product/A.md": (
            "# A\n\n## Owner scope (2026-12-01)\n\n"
            "[ok](B.md) [up](../process/C.md#cách-làm-tiếp) [here](#owner-scope-2026-12-01)\n"
            "[folder](../../apps) [web](https://example.invalid/x)\n"
            "[dead](../DECISIONS.md) [bad anchor](B.md#nowhere)\n"
            "```\n[in code](nothing.md)\n```\n"
        ),
        "docs/product/B.md": "# B\n",
        "docs/process/C.md": "# C\n\n## Cách làm tiếp\n",
        "apps/api/x.py": "",
    }
    checker = trace.Checker(set(files), files.__getitem__)
    assert checker.links() == 6
    assert checker.problems == [
        "docs/product/A.md:7: DEAD_LINK ../DECISIONS.md",
        "docs/product/A.md:7: DEAD_ANCHOR B.md#nowhere",
    ]


def test_a_heading_gets_the_anchor_github_gives_it() -> None:
    assert trace.slug("Owner scope decisions (2026-12-01 and 2026-12-08)") == (
        "owner-scope-decisions-2026-12-01-and-2026-12-08"
    )
    assert trace.slug("8. Bảo mật, kiểm thử và bàn giao") == "8-bảo-mật-kiểm-thử-và-bàn-giao"
    assert trace.anchors("# A\n## A\n") == {"a", "a-1"}
