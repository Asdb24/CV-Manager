"""Raw identities and status accounting; fixture failures are verifier test data."""

from typing import Any

import pytest

from scripts.verification.core import EvidenceError, encoded, sha
from scripts.verification.results import aggregate, pytest_results


def raw(statuses: dict[str, str]) -> dict[str, Any]:
    reports = []
    for identity, status in statuses.items():
        outcome = (
            "skipped"
            if status in {"skipped", "xfailed"}
            else "failed"
            if status == "failed"
            else "passed"
        )
        reports.extend(
            [
                {
                    "nodeid": identity,
                    "when": stage,
                    "outcome": outcome if stage == "call" else "passed",
                    "wasxfail": stage == "call" and status in {"xfailed", "xpassed"},
                }
                for stage in ["setup", "call", "teardown"]
            ]
        )
    return {
        "schema": "cv-pytest/v1",
        "collection": list(statuses),
        "collection_id": sha(encoded(sorted(statuses))),
        "reports": reports,
        "exitstatus": 1 if "failed" in statuses.values() else 0,
    }


def test_every_status_is_counted_separately_and_reruns_are_not_new_tests() -> None:
    normalized = pytest_results(
        raw(
            {
                "case[a]": "passed",
                "case[b]": "failed",
                "skip": "skipped",
                "expected": "xfailed",
                "unexpected": "xpassed",
            }
        )
    )
    summary = aggregate(normalized + normalized)
    group = summary["groups"][0]
    assert group["unique_tests"] == 5 and group["retry_observations"] == 5
    assert group["unique_final_statuses"] == {
        s: 1 for s in ["passed", "failed", "skipped", "xfailed", "xpassed"]
    }
    assert group["attempt_statuses"] == {
        s: 2 for s in ["passed", "failed", "skipped", "xfailed", "xpassed"]
    }
    assert summary["cross_framework_grand_total"] is None


def test_retry_flakiness_is_visible() -> None:
    first = pytest_results(raw({"case": "failed"}))
    second = pytest_results(raw({"case": "passed"}))
    group = aggregate(first + second)["groups"][0]
    assert group["unique_tests"] == 1 and group["retry_observations"] == 1
    assert group["flaky_ids"] == ["case"]


@pytest.mark.parametrize("stage", ["setup", "teardown"])
@pytest.mark.parametrize("xfail", [False, True])
def test_skipped_lifecycle_cannot_be_normalized_as_passed(stage: str, xfail: bool) -> None:
    value = raw({"case": "passed"})
    for report in value["reports"]:
        if report["when"] == stage:
            report.update(outcome="skipped", wasxfail=xfail)
    normalized = pytest_results(value)
    assert normalized[0]["status"] == ("xfailed" if xfail else "skipped")
    assert aggregate(normalized)["groups"][0]["unique_final_statuses"]["passed"] == 0


@pytest.mark.parametrize(
    "mutation",
    [
        "missing-id",
        "duplicate-collection",
        "unknown-status",
        "incomplete-lifecycle",
        "wrong-collection-digest",
    ],
)
def test_incomplete_or_forged_raw_reports_are_refused(mutation: str) -> None:
    value = raw({"case": "passed"})
    if mutation == "missing-id":
        value["reports"][0]["nodeid"] = "invented"
    if mutation == "duplicate-collection":
        value["collection"].append("case")
    if mutation == "unknown-status":
        value["reports"][0]["outcome"] = "maybe"
    if mutation == "incomplete-lifecycle":
        value["reports"].pop()
    if mutation == "wrong-collection-digest":
        value["collection_id"] = "0" * 64
    with pytest.raises(EvidenceError):
        pytest_results(value)
