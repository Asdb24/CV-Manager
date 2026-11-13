"""Recompute framework result accounting from raw reports, never supplied totals."""

from __future__ import annotations

from collections import Counter, defaultdict
from typing import Any, cast

from .core import encoded, fail, sha

STATUSES = {"passed", "failed", "skipped", "xfailed", "xpassed"}


def pytest_results(raw: dict[str, Any]) -> list[dict[str, Any]]:
    fail("RAW_TEST_REPORT_INVALID", raw.get("schema") == "cv-pytest/v1")
    collection = raw.get("collection")
    fail(
        "RAW_COLLECTION_REQUIRED",
        isinstance(collection, list)
        and bool(collection)
        and all(isinstance(v, str) and v for v in collection)
        and len(set(collection)) == len(collection),
    )
    collection = cast(list[str], collection)
    collection_id = sha(encoded(sorted(collection)))
    fail("COLLECTION_ID_MISMATCH", raw.get("collection_id") == collection_id)
    reports = raw.get("reports")
    fail("RAW_TEST_REPORT_INVALID", isinstance(reports, list))
    reports = cast(list[dict[str, Any]], reports)
    by_test: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in reports:
        fail("UNKNOWN_TEST_ID", row.get("nodeid") in collection)
        fail(
            "RAW_TEST_STATUS_INVALID",
            row.get("outcome") in {"passed", "failed", "skipped"}
            and row.get("when") in {"setup", "call", "teardown"},
        )
        by_test[row["nodeid"]].append(row)
    result = []
    for test_id in collection:
        rows = by_test[test_id]
        setup = [r for r in rows if r["when"] == "setup"]
        teardown = [r for r in rows if r["when"] == "teardown"]
        calls = [r for r in rows if r["when"] == "call"]
        fail(
            "RAW_TEST_LIFECYCLE_INCOMPLETE",
            len(setup) == 1 and len(teardown) == 1 and len(calls) <= 1,
        )
        fail(
            "RAW_TEST_LIFECYCLE_INCOMPLETE",
            bool(calls) or setup[0]["outcome"] in {"skipped", "failed"},
        )
        chosen = next((r for r in rows if r["outcome"] == "failed"), None)
        if chosen:
            status = "failed"
        else:
            chosen = next((r for r in rows if r["outcome"] == "skipped"), None)
            chosen = chosen or (calls[0] if calls else setup[0])
            status = chosen["outcome"]
            if chosen.get("wasxfail"):
                status = "xpassed" if status == "passed" else "xfailed"
        result.append(
            {
                "framework": "pytest",
                "suite": raw.get("suite", "pytest"),
                "collection_id": collection_id,
                "test_id": test_id,
                "status": status,
            }
        )
    fail("RAW_REPORT_EXIT_MISSING", type(raw.get("exitstatus")) is int)
    return result


def playwright_results(raw: dict[str, Any]) -> list[dict[str, Any]]:
    rows = []

    def visit(suites: list[dict[str, Any]]) -> None:
        for suite in suites:
            visit(suite.get("suites", []))
            for spec in suite.get("specs", []):
                for test in spec.get("tests", []):
                    fail("RAW_BROWSER_TEST_ID_MISSING", bool(spec.get("id")))
                    outcomes = test.get("results", [])
                    fail("RAW_BROWSER_RESULTS_MISSING", bool(outcomes))
                    for index, result in enumerate(outcomes, 1):
                        outcome = result.get("status")
                        fail(
                            "RAW_BROWSER_STATUS_INVALID",
                            outcome in {"passed", "failed", "timedOut", "skipped", "interrupted"},
                        )
                        expected = test.get("expectedStatus", "passed")
                        status = {"timedOut": "failed", "interrupted": "failed"}.get(
                            outcome, outcome
                        )
                        if expected == "failed" and status in {"passed", "failed"}:
                            status = "xpassed" if status == "passed" else "xfailed"
                        rows.append(
                            {
                                "framework": "playwright",
                                "suite": spec.get("file", "browser"),
                                "test_id": spec["id"] + ":" + test.get("projectName", ""),
                                "attempt": index,
                                "status": status,
                            }
                        )

    fail("RAW_BROWSER_ERRORS", raw.get("errors") == [])
    visit(raw.get("suites", []))
    fail("RAW_BROWSER_RESULTS_MISSING", bool(rows))
    collection = sha(encoded(sorted({r["test_id"] for r in rows})))
    for row in rows:
        row["collection_id"] = collection
    # Supplied stats are checked for consistency, never used as the normalized totals.
    stats = raw.get("stats", {})
    expected_count = len({r["test_id"] for r in rows})
    fail(
        "RAW_BROWSER_COUNTER_DISAGREEMENT",
        sum(stats.get(k, 0) for k in ["expected", "unexpected", "skipped", "flaky"])
        == expected_count,
    )
    return rows


def normalize(framework: str, raw: dict[str, Any]) -> list[dict[str, Any]]:
    if framework == "pytest":
        return pytest_results(raw)
    if framework == "playwright":
        return playwright_results(raw)
    fail("UNSUPPORTED_RESULT_FRAMEWORK", False)
    return []


def aggregate(rows: list[dict[str, Any]]) -> dict[str, Any]:
    groups: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        fail("NORMALIZED_STATUS_INVALID", row.get("status") in STATUSES)
        groups[(row["framework"], row["suite"], row["collection_id"])].append(row)
    summaries = []
    for (framework, suite, collection), values in sorted(groups.items()):
        identities: dict[str, list[str]] = defaultdict(list)
        for row in values:
            identities[row["test_id"]].append(row["status"])
        final = Counter(statuses[-1] for statuses in identities.values())
        attempts = Counter(row["status"] for row in values)
        summaries.append(
            {
                "framework": framework,
                "suite": suite,
                "collection_id": collection,
                "unique_tests": len(identities),
                "unique_final_statuses": {s: final[s] for s in sorted(STATUSES)},
                "attempt_statuses": {s: attempts[s] for s in sorted(STATUSES)},
                "retry_observations": len(values) - len(identities),
                "flaky_ids": sorted(i for i, v in identities.items() if len(set(v)) > 1),
            }
        )
    return {
        "groups": summaries,
        "cross_framework_grand_total": None,
        "count_rule": (
            "Distinct identities within matching framework/suite/collection only; "
            "observations/readbacks/screenshots are separate."
        ),
    }
