"""Admit completed native observations only when their application inputs still match."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from scripts.verification.core import (
    contained,
    environment,
    fail,
    read_json,
    sha,
    source,
)
from scripts.verification.storage import Child

# These paths implement evidence collection/publication only. Every other old
# or new source path, including UI/API/SQL/native helpers/config/locks, must match.
EVIDENCE_ONLY = {
    "scripts/phase10_native_admission.py",
    "scripts/phase10_acceptance.py",
    "scripts/phase10_delivery.py",
    "scripts/database_migration_check.py",
    "scripts/database_legacy_precision_check.py",
    "scripts/phase10_migration_raw.py",
    "infra/verification/phase10.json",
    "infra/verification/phase10-inputs.json",
    "infra/verification/phase10-development.json",
    "tests/ui/rubric.spec.ts",
    "tests/verification/test_phase10_native_admission.py",
    "tests/verification/test_phase10_migration_proof.py",
    "docs/verification/phase-10/REQUIREMENTS.md",
}


def compatible_sources(previous: dict[str, Any], current: dict[str, Any]) -> list[str]:
    for key in ["schema", "algorithm", "exclusions", "binary_suffixes"]:
        fail("P10_NATIVE_SOURCE_RULE_CHANGED", previous[key] == current[key])
    changes = sorted(
        name
        for name in set(previous["files"]) | set(current["files"])
        if previous["files"].get(name) != current["files"].get(name)
    )
    fail("P10_NATIVE_APPLICATION_SOURCE_CHANGED", set(changes) <= EVIDENCE_ONLY)
    return changes


def check(root: Path, spec: dict[str, Any], command: str) -> tuple[Path, dict[str, Any]]:
    from scripts.prephase10_tooling import process_readback

    reference = spec["native_reuse"][command]
    folder = contained(root, reference["run"])
    run = read_json(folder / "run.json")
    fail(
        "P10_NATIVE_REUSE_WRONG_OWNER", run["owner"] == "phase-10" and run["run_id"] == folder.name
    )
    fail(
        "P10_NATIVE_REUSE_WRONG_SOURCE",
        sha((folder / "run.json").read_bytes()) == reference["run_sha256"]
        and run["source"]["digest"] == reference["source_digest"],
    )
    changes = compatible_sources(run["source"], source(root))
    fail(
        "P10_NATIVE_ENVIRONMENT_CHANGED",
        environment(run["environment"]["profile"]) == run["environment"],
    )
    attempt = folder / "commands" / command / "attempt-1"
    end = read_json(attempt / "end.json")
    start = read_json(attempt / "start.json")
    fail(
        "P10_NATIVE_REUSE_INCOMPLETE",
        start["source"] == end["source"] == run["source"]
        and start["environment"] == run["environment"]
        and start["command"] == command
        and end["started_at"] == start["started_at"]
        and end["exit_code"] == 0
        and end["status"] == "completed"
        and end["source_drift"] is False
        and end["process_tree_exited"] is True,
    )
    for leaf, expected in reference["files"].items():
        fail(
            "P10_NATIVE_REUSE_BYTES_CHANGED", sha(contained(attempt, leaf).read_bytes()) == expected
        )
    actual = {p.relative_to(attempt).as_posix() for p in attempt.rglob("*") if p.is_file()}
    fail("P10_NATIVE_REUSE_INVENTORY_CHANGED", actual == set(reference["files"]))
    process_readback(folder, end)
    for stream in ["stdout", "stderr"]:
        fail(
            "P10_NATIVE_REUSE_LOG_CHANGED",
            sha(contained(folder, end[stream]["path"]).read_bytes()) == end[stream]["sha256"],
        )
    return attempt, {
        "schema": "cv-phase10-native-reuse/v1",
        "original_run": reference["run"],
        "original_source": run["source"]["digest"],
        "command": command,
        "evidence_only_changes": changes,
        "scope": "Retained actual native observations; no new Windows execution.",
    }


def exported(root: Path, folder: Path, command: str, spec: dict[str, Any]) -> None:
    original, expected = check(root, spec, command)
    target = folder / "commands" / command / "attempt-1/artifacts"
    fail("P10_NATIVE_ADMISSION_CHANGED", read_json(target / "native-admission.json") == expected)
    for path in (original / "artifacts").rglob("*"):
        if not path.is_file():
            continue
        name = path.relative_to(original / "artifacts").as_posix()
        if name.startswith(".writers/") or name in {
            "process-tree.json",
            "preservation-before.json",
            "preservation-after.json",
        }:
            continue
        fail(
            "P10_NATIVE_EXPORTED_BYTES_CHANGED",
            contained(target, name).read_bytes() == path.read_bytes(),
        )


def main() -> None:
    from scripts.phase10_tooling import preserved

    child = Child.from_environment()
    run = read_json(child.folder / "run.json")
    spec = read_json(child.root / run["requirements_path"])
    command = child.context["namespace"].split("/")[1]
    child.json("preservation-before.json", preserved(child.root))
    original, receipt = check(child.root, spec, command)
    from scripts.phase10_acceptance import native_proof

    native_proof(
        child.root,
        original.parents[2],
        command,
        spec["native_expectations"][command],
        admitted=False,
    )
    for path in (original / "artifacts").rglob("*"):
        if not path.is_file():
            continue
        name = path.relative_to(original / "artifacts").as_posix()
        if name.startswith(".writers/") or name in {
            "process-tree.json",
            "preservation-before.json",
            "preservation-after.json",
        }:
            continue
        child.publish(name, path.read_bytes())
    child.json("native-admission.json", receipt)
    child.json("preservation-after.json", preserved(child.root))


if __name__ == "__main__":
    main()
