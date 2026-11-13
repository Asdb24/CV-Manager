"""Read-only verifier. Run with python -B -m scripts.verification.verify."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

sys.dont_write_bytecode = True

from .core import (  # noqa: E402
    OWNER,
    RUN_ID,
    SCHEMA,
    EvidenceError,
    baseline,
    command_argv,
    contained,
    encoded,
    environment,
    fail,
    no_links,
    policy,
    project_root,
    read_json,
    safe_argv,
    sha,
    source,
)
from .processes import wait_for_writer_exit  # noqa: E402
from .results import aggregate, normalize  # noqa: E402


def inventory(folder: Path) -> dict[str, dict[str, Any]]:
    result = {}
    for path in sorted(folder.rglob("*")):
        no_links(path)
        if (
            not path.is_file()
            or path.name in {"manifest.json", "seal.json"}
            and path.parent == folder
        ):
            continue
        name = path.relative_to(folder).as_posix()
        fail(
            "INCOMPLETE_ARTIFACT_PRESENT",
            ".incomplete-" not in path.name and path.name != ".writer.lock",
        )
        result[name] = {"size": path.stat().st_size, "sha256": sha(path.read_bytes())}
    return result


def verify(
    root: Path, run_name: str, settings: Path, *, sealed: bool, checkpoint: bool = False
) -> dict[str, Any]:
    folder = contained(root, run_name)
    parts = Path(run_name).parts
    fail(
        "RUN_LOCATION_INVALID",
        len(parts) == 4
        and parts[:2] == ("docs", "verification-runs")
        and bool(OWNER.fullmatch(parts[2]))
        and bool(RUN_ID.fullmatch(parts[3])),
    )
    run = read_json(folder / "run.json")
    process_policy = policy(root)
    deadline = time.monotonic() + process_policy["process_grace_seconds"]
    for writer_start in folder.glob("commands/*/attempt-*/artifacts/.writers/*/start.json"):
        started = read_json(writer_start)
        done = read_json(writer_start.with_name("done.json"))
        fail(
            "CHILD_WRITER_INCOMPLETE", done["identity"] == started["identity"] and done["completed"]
        )
        wait_for_writer_exit(started["identity"], deadline, process_policy["poll_seconds"])
    fail(
        "RUN_IDENTITY_INVALID",
        run.get("schema") == SCHEMA
        and run.get("owner") == parts[2]
        and run.get("run_id") == parts[3],
    )
    current_source = source(root)
    fail("CURRENT_SOURCE_MISMATCH", current_source == run["source"])
    fail(
        "CURRENT_ENVIRONMENT_MISMATCH",
        environment(run["environment"]["profile"]) == run["environment"],
    )
    baseline_now = baseline(root, settings)
    fail("BASELINE_IDENTITY_MISMATCH", baseline_now == run["baseline"])
    spec_file = contained(root, run["requirements_path"])
    fail(
        "ACCEPTANCE_REQUIREMENTS_CHANGED", sha(spec_file.read_bytes()) == run["requirements_sha256"]
    )
    spec = read_json(spec_file)
    fail(
        "ACCEPTANCE_REQUIREMENTS_INVALID",
        spec.get("schema") == "cv-acceptance/v1"
        and bool(spec.get("commands"))
        and bool(spec.get("acceptance")),
    )
    command_ids = [row["id"] for row in spec["commands"]]
    fail("DUPLICATE_REQUIRED_COMMAND", len(command_ids) == len(set(command_ids)))
    fail(
        "WRITERS_NOT_CLOSED",
        read_json(folder / "writers-closed.json")["namespaces"]
        == sorted(
            str(p.parent.relative_to(folder)).replace("\\", "/")
            for p in folder.glob("commands/*/attempt-*/registration.json")
        ),
    )
    rows = []
    errors = []
    command_outcomes = []
    actual_ids = {p.name for p in (folder / "commands").iterdir() if p.is_dir()}
    fail("COMMAND_SET_MISMATCH", actual_ids == set(command_ids))
    for requirement in spec["commands"]:
        command_id = requirement["id"]
        attempts = sorted(
            (folder / "commands" / command_id).glob("attempt-*"),
            key=lambda p: int(p.name.removeprefix("attempt-")),
        )
        fail("COMMAND_RESULT_MISSING", bool(attempts))
        for attempt_index, attempt_folder in enumerate(attempts, 1):
            fail("COMMAND_ATTEMPT_GAP", attempt_folder.name == f"attempt-{attempt_index}")
            start = read_json(attempt_folder / "start.json")
            end = read_json(attempt_folder / "end.json")
            fail(
                "COMMAND_IDENTITY_MISMATCH",
                start["command"] == command_id and start["attempt"] == attempt_index,
            )
            fail(
                "COMMAND_SOURCE_MISMATCH",
                start["source"] == current_source and end["source"] == current_source,
            )
            fail("COMMAND_ENVIRONMENT_MISMATCH", start["environment"] == run["environment"])
            fail("COMMAND_BASELINE_MISMATCH", end["baseline"] == baseline_now)
            fail("PROCESS_TREE_NOT_CLOSED", end.get("process_tree_exited") is True)
            fail(
                "COMMAND_EXECUTION_UNPROVEN",
                start["argv"] == safe_argv(command_argv(requirement), root)
                and start["cwd"] == requirement["cwd"]
                and end["started_at"] == start["started_at"]
                and isinstance(end.get("exit_code"), int)
                and end.get("finished_at") >= start["started_at"],
            )
            for stream in ["stdout", "stderr"]:
                data = contained(folder, end[stream]["path"]).read_bytes()
                fail(
                    "COMMAND_LOG_CHECKSUM_MISMATCH",
                    sha(data) == end[stream]["sha256"] and len(data) == end[stream]["size"],
                )
            for required_artifact in requirement.get("required_artifacts", []):
                fail(
                    "REQUIRED_COMMAND_ARTIFACT_MISSING",
                    contained(attempt_folder / "artifacts", required_artifact).is_file(),
                )
            expected_ok = (
                end["exit_code"] == 0 and end["status"] == "completed" and not end["source_drift"]
            )
            if not expected_ok:
                errors.append("COMMAND_NOT_SUCCESSFUL:" + command_id)
            if requirement["kind"] == "test":
                report_path = attempt_folder / "artifacts" / requirement["raw_report"]
                raw = read_json(report_path)
                normalized = normalize(requirement["framework"], raw)
                fail(
                    "MANDATORY_TEST_ID_MISSING",
                    set(requirement.get("required_test_ids", [])).issubset(
                        {row["test_id"] for row in normalized}
                    ),
                )
                if requirement["framework"] == "pytest":
                    fail("FRAMEWORK_EXIT_DISAGREEMENT", raw["exitstatus"] == end["exit_code"])
                for row in normalized:
                    rows.append(
                        {
                            **row,
                            "command": command_id,
                            "command_attempt": attempt_index,
                            "evidence": report_path.relative_to(folder).as_posix(),
                        }
                    )
                if any(row["status"] != "passed" for row in normalized):
                    errors.append("MANDATORY_TEST_NOT_PASSED:" + command_id)
            else:
                fail("COMMAND_KIND_INVALID", requirement["kind"] == "check")
            command_outcomes.append(
                {
                    "command": command_id,
                    "attempt": attempt_index,
                    "exit_code": end["exit_code"],
                    "status": end["status"],
                }
            )
    coverage = []
    for criterion in spec["acceptance"]:
        fail(
            "ACCEPTANCE_COVERAGE_MISSING",
            criterion.get("id")
            and criterion.get("commands")
            and set(criterion["commands"]).issubset(command_ids),
        )
        coverage.append({"id": criterion["id"], "commands": criterion["commands"]})
    accounting = aggregate(rows)
    outcome = "PASS" if not errors else "FAIL"
    declared = read_json(folder / "outcome.json")
    recomputed = {
        "outcome": outcome,
        "errors": errors,
        "accounting": accounting,
        "normalized_results": rows,
        "commands": command_outcomes,
        "coverage": coverage,
    }
    fail("MANUFACTURED_OUTCOME_OR_COUNTERS", declared == recomputed)
    if checkpoint:
        fail("UNEXPECTED_SEAL", not (folder / "seal.json").exists())
        snapshot = read_json(folder / "main-checkpoint-manifest.json")
        actual = inventory(folder)
        actual.pop("main-checkpoint-manifest.json", None)
        fail(
            "MAIN_CHECKPOINT_INVENTORY_MISMATCH",
            snapshot.get("schema") == "cv-main-checkpoint/v1" and snapshot.get("files") == actual,
        )
        fail("ACCEPTANCE_NOT_PASSED", outcome == "PASS")
        return {
            "schema": "cv-main-checkpoint-verification/v1",
            "main_checks_verified": True,
            "source_digest": current_source["digest"],
            "baseline": baseline_now,
            "accounting": accounting,
            "fix_outcome": "NOT_DECIDED; no final manifest, review or seal claim",
        }
    if spec.get("review_required"):
        review = read_json(folder / "attachments/review.json")
        identities = review.get("reviewer_ids", [])
        fail(
            "REVIEW_NOT_CLOSED",
            bool(identities)
            and len(set(identities)) == 1
            and review.get("read_only") is True
            and review.get("source_digest") == current_source["digest"]
            and review.get("confirmed_critical_or_high_open") == []
            and review.get("outcome") == "CLOSED"
            and bool(review.get("findings_and_responses")),
        )
    manifest = read_json(folder / "manifest.json")
    fail(
        "MANIFEST_SCHEMA_INVALID",
        manifest.get("schema") == "cv-artifact-manifest/v1"
        and manifest.get("exclusions") == ["manifest.json", "seal.json"],
    )
    fail("ARTIFACT_INVENTORY_MISMATCH", manifest.get("files") == inventory(folder))
    fail("RUN_REPORT_REQUIRED", (folder / "report.md").is_file())
    if sealed:
        seal = read_json(folder / "seal.json")
        fail(
            "SEAL_CONTENT_MISMATCH",
            seal.get("payload_sha256")
            == sha(encoded({k: v for k, v in seal.items() if k != "payload_sha256"})),
        )
        fail(
            "SEAL_INVALID",
            seal.get("schema") == "cv-run-seal/v1"
            and seal.get("manifest_sha256") == sha((folder / "manifest.json").read_bytes())
            and seal.get("outcome") == outcome,
        )
    else:
        fail("UNEXPECTED_SEAL", not (folder / "seal.json").exists())
    fail("ACCEPTANCE_NOT_PASSED", outcome == "PASS")
    return {
        "schema": "cv-readonly-verification/v1",
        "verified": True,
        "outcome": outcome,
        "sealed": sealed,
        "run": run_name,
        "source_digest": current_source["digest"],
        "manifest_sha256": sha((folder / "manifest.json").read_bytes()),
        "artifact_files": len(manifest["files"]),
        "baseline": baseline_now,
        "accounting": accounting,
        "limitations": (
            "Consistency and scoped writer guards; no administrator-resistant "
            "authenticity or independent human review."
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--run", required=True)
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--sealed", action="store_true")
    parser.add_argument("--checkpoint", action="store_true")
    args = parser.parse_args()
    try:
        print(
            json.dumps(
                verify(
                    project_root(args.root),
                    args.run,
                    args.settings,
                    sealed=args.sealed,
                    checkpoint=args.checkpoint,
                ),
                ensure_ascii=False,
            )
        )
        return 0
    except (EvidenceError, OSError, KeyError, TypeError, ValueError) as error:
        code = str(error) if isinstance(error, EvidenceError) else "VERIFICATION_INPUT_INVALID"
        print(json.dumps({"verified": False, "code": code}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
