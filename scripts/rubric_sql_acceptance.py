"""Read-only repair acceptance from actual framework reports and retained SQL rows."""

from __future__ import annotations

import argparse
import json
import unicodedata
from pathlib import Path
from typing import Any

from scripts.rubric_sql_observations import migration_observation, runtime_observation
from scripts.rubric_sql_tooling import preserved
from scripts.verification.core import (
    EvidenceError,
    contained,
    fail,
    private_path,
    read_json,
    sha,
)
from scripts.verification.results import playwright_results, pytest_results
from scripts.verification.verify import verify

REQUIRED = {
    "preservation-pre",
    "predecessor",
    "unicode-predecessor",
    "backend",
    "regression",
    "migration-install",
    "migration-graph",
    "migration-lifecycle",
    "legacy-precision",
    "browser",
    "format",
    "lint",
    "types",
    "generated-clients",
    "transport-boundary",
    "verifier-controls",
    "preservation-post",
    "write-guard",
}


def raw_observations(root: Path, folder: Path, command: str) -> dict[str, dict[str, Any]]:
    namespace = f"commands/{command}/attempt-1/artifacts/"
    records = {}
    identity = read_json(folder / "run.json")["source"]["digest"]
    for receipt_path in (folder / namespace / "observations").glob("*.json"):
        receipt = read_json(receipt_path)
        expected = (
            Path(".local/rubric-sql-observations") / folder.name / namespace / receipt_path.name
        ).as_posix()
        fail("RSQL_RAW_LOCATION_CHANGED", receipt["path"] == expected)
        path = private_path(root, Path(expected))
        raw = path.read_bytes()
        fail(
            "RSQL_RAW_BYTES_CHANGED", sha(raw) == receipt["sha256"] and len(raw) == receipt["size"]
        )
        value = read_json(path)
        fail(
            "RSQL_RAW_BINDING_CHANGED",
            value["run"] == folder.relative_to(root).as_posix()
            and value["namespace"] == namespace
            and value["source_digest"] == identity,
        )
        records[receipt_path.stem] = value
    return records


def proof(root: Path, run_name: str) -> dict[str, Any]:
    folder = contained(root, run_name)
    run = read_json(folder / "run.json")
    spec = read_json(root / run["requirements_path"])
    fail("RSQL_REQUIRED_COMMAND_MISSING", {c["id"] for c in spec["commands"]} == REQUIRED)
    fail("RSQL_REVIEW_NOT_REQUIRED", spec.get("review_required") is True)
    counts = {}
    collections = {}
    for command in ["backend", "regression", "migration-install", "verifier-controls", "browser"]:
        framework = "playwright" if command == "browser" else "pytest"
        raw = read_json(folder / f"commands/{command}/attempt-1/artifacts/raw/{framework}.json")
        rows = playwright_results(raw) if framework == "playwright" else pytest_results(raw)
        expected = spec["required_collections"][command]
        fail(
            "RSQL_COLLECTION_CHANGED:" + command,
            {r["test_id"] for r in rows} == set(expected)
            and len(rows) == len(expected) == len(set(expected)),
        )
        fail("RSQL_TEST_NOT_PASSED:" + command, all(r["status"] == "passed" for r in rows))
        counts[command] = len(rows)
        collections[command] = expected
    before = read_json(
        folder / "commands/predecessor/attempt-1/artifacts/predecessor-observations.json"
    )
    expected_cases = {
        "control",
        "null_key",
        "mandatory_empty",
        "mandatory_kind_null",
        "mandatory_level_missing",
        "criterion_title_number",
        "engine_profile_number",
        "policy_fail_null",
    }
    fail(
        "RSQL_PREDECESSOR_COLLECTION_CHANGED",
        before["synthetic_only"] is True
        and {v["case"] for v in before["observations"]} == expected_cases
        and len(before["observations"]) == 8,
    )
    for value in before["observations"]:
        control = value["case"] == "control"
        fail(
            "RSQL_PREDECESSOR_PROOF_MISSING",
            value["head"] == "0030_rubric_feature_guard"
            and value["role"] == "cv_runtime"
            and value["persisted_status"] == "approved"
            and value["runtime_result"]["replayed"] is False
            and value["http_history_status"] == (200 if control else 500)
            and (control or value["api_post"] == 422),
        )
    text_before = read_json(
        folder
        / "commands/unicode-predecessor/attempt-1/artifacts/text-predecessor-observations.json"
    )
    fail(
        "RSQL_TEXT_PREDECESSOR_CASES_MISSING",
        text_before["synthetic_only"] is True
        and len(text_before["observations"]) == 8
        and {(v["head"], v["kind"], v["case"]) for v in text_before["observations"]}
        == {
            (h, k, c)
            for h in ["0030_rubric_feature_guard", "0031_rubric_json_structure"]
            for k in ["definition", "source"]
            for c in ["control", "format"]
        },
    )
    for value in text_before["observations"]:
        fail(
            "RSQL_TEXT_PREDECESSOR_NOT_OBSERVED",
            value["role"] == "cv_runtime"
            and value["persisted_status"] == "approved"
            and value["http_post"] == 422
            and value["history_status"] == (500 if value["kind"] == "definition" else 200)
            and value["codepoint"] == (1 if value["case"] == "control" else 0x202E),
        )
    all_runtime = raw_observations(root, folder, "regression")
    runtime = {n: v for n, v in all_runtime.items() if n.startswith("runtime-")}
    controls = {n: v for n, v in all_runtime.items() if n.startswith("control-")}
    expected_controls = {
        "control-null",
        "control-evidence_present",
        "control-minimum_level1",
        "control-minimum_level5",
        "control-incomplete",
        "control-allowed-text",
    }
    fail(
        "RSQL_POSITIVE_CONTROLS_MISSING",
        set(controls) == expected_controls and len(all_runtime) == len(runtime) + 7,
    )
    for name, value in controls.items():
        fail(
            "RSQL_POSITIVE_READBACK_FAILED",
            value["response_status"] == 200
            and value["result"]["observed_runtime_role"] == "cv_runtime",
        )
        if name == "control-incomplete":
            fail(
                "RSQL_DRAFT_COMPATIBILITY_FAILED",
                value["response"]["status"] == "draft"
                and value["response"]["quality"]["approval_ready"] is False
                and value["response"]["definition"] == value["definition"],
            )
        elif name == "control-allowed-text":
            fail(
                "RSQL_ALLOWED_TEXT_CHANGED",
                value["response"]["status"] == "approved"
                and value["response"]["definition"]["title"] == value["title"],
            )
        else:
            fail(
                "RSQL_MANDATORY_CONTROL_FAILED",
                value["response"]["status"] == "approved"
                and value["response"]["definition"]["criteria"][0]["mandatory"]
                == value["mandatory"],
            )
    expected_runtime = {
        "runtime-" + name.rsplit("[", 1)[1][:-1]
        for name in collections["regression"]
        if "::test_invalid_runtime_write_is_atomic_and_does_not_poison_key[" in name
        or "::test_invalid_source_text_is_atomic_and_does_not_poison_key[" in name
    }
    fail("RSQL_RAW_RUNTIME_CASES_MISSING", set(runtime) == expected_runtime and len(runtime) >= 100)
    for name, value in runtime.items():
        fail("RSQL_RUNTIME_CASE_CHANGED", name == "runtime-" + value["case"])
        runtime_observation(value)
    unicode = all_runtime["unicode-contract"]
    fail(
        "RSQL_UNICODE_VERSION_CHANGED",
        unicode["unicode_version"] == unicodedata.unidata_version == "15.1.0"
        and unicode["input_definition"] == "q + chr(codepoint) + r",
    )
    forbidden = {
        n
        for n in range(1, 0x110000)
        if unicodedata.category(chr(n)) in {"Cc", "Cf"} and n not in {9, 10}
    }
    expected_points = forbidden | {9, 10, 32, 65, 0x00E9, 0x0301, 0x1F600}
    expected_points |= {
        n + d
        for n in forbidden
        for d in [-1, 1]
        if 0 < n + d <= 0x10FFFF and not 0xD800 <= n + d <= 0xDFFF
    }
    fail(
        "RSQL_UNICODE_COLLECTION_MISSING",
        len(unicode["observations"]) == len(expected_points)
        and {v["codepoint"] for v in unicode["observations"]} == expected_points,
    )
    for item in unicode["observations"]:
        point = item["codepoint"]
        allowed = unicodedata.category(chr(point)) not in {"Cc", "Cf", "Cs"} or point in {9, 10}
        fail(
            "RSQL_UNICODE_PARITY_FAILED",
            item["sql_allowed"] is allowed and item["python_allowed"] is allowed,
        )
    migrations = raw_observations(root, folder, "migration-install")
    fail(
        "RSQL_RAW_MIGRATIONS_MISSING",
        set(migrations)
        == {
            "migration-" + name
            for name in [
                "valid",
                "null_key",
                "mandatory_empty",
                "mandatory_kind_null",
                "mandatory_level_missing",
                "empty",
                "valid_text_predecessor",
                "text_definition_control",
                "text_definition_format",
                "text_source_control",
                "text_source_format",
            ]
        },
    )
    for value in migrations.values():
        if value["case"] == "empty":
            fail(
                "RSQL_EMPTY_LIFECYCLE_FAILED",
                value["before"] == value["after_down"] == value["after_up"]
                and value["down_revision"] == [["0030_rubric_feature_guard"]]
                and value["up_revision"] == [["0032_rubric_text_readability"]],
            )
        else:
            migration_observation(value)
    # Existing exact legacy/lifecycle readers compare retained SQL observations,
    # including catalog equality after populated refusal and decimal12.5/integer13.
    from scripts.phase10_acceptance import (
        private_migration_raw,
        verify_legacy_observations,
        verify_lifecycle_observations,
    )

    verify_lifecycle_observations(
        private_migration_raw(root, folder, "migration-lifecycle"), "0032_rubric_text_readability"
    )
    verify_legacy_observations(private_migration_raw(root, folder, "legacy-precision"))
    return {
        "collections": counts,
        "runtime_rejection_cases": len(runtime),
        "migration_raw_cases": len(migrations),
        "predecessor_observations": 8,
        "preservation": preserved(root),
    }


def independent(root: Path, run_name: str, *, sealed: bool) -> dict[str, Any]:
    inputs = read_json(root / "infra/verification/rubric-sql-repair-inputs.json")
    settings = private_path(root, Path(inputs["baseline_settings"]))
    fail(
        "RSQL_BASELINE_SETTINGS_CHANGED",
        sha(settings.read_bytes()) == inputs["baseline_settings_sha256"],
    )
    result = verify(root, run_name, settings, sealed=sealed)
    folder = contained(root, run_name)
    review = read_json(folder / "attachments/review.json")
    self_review = read_json(folder / "attachments/main-self-review.json")
    fail("RSQL_ACTIONABLE_FINDINGS_OPEN", review.get("other_actionable_findings_open") == [])
    fail(
        "RSQL_SELF_REVIEW_NOT_BOUND",
        self_review["source_digest"] == result["source_digest"] and self_review["run"] == run_name,
    )
    fail(
        "RSQL_DELIVERY_SCOPE_NOT_REVIEWED",
        review.get("delivery_plan_sha256")
        == sha((root / "docs/verification/rubric-sql-repair/DELIVERY_PLAN.json").read_bytes()),
    )
    return {**result, "repair_proof": proof(root, run_name)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", required=True)
    parser.add_argument("--sealed", action="store_true")
    args = parser.parse_args()
    try:
        print(json.dumps(independent(Path.cwd(), args.run, sealed=args.sealed), ensure_ascii=False))
        return 0
    except (EvidenceError, OSError, KeyError, TypeError, ValueError) as error:
        print(
            json.dumps(
                {
                    "verified": False,
                    "code": str(error)
                    if isinstance(error, EvidenceError)
                    else "RSQL_VERIFICATION_INPUT_INVALID",
                }
            )
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
