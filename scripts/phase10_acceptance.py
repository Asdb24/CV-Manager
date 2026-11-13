"""Phase10 raw evidence reader and exact input archive; no product execution."""

from __future__ import annotations

import argparse
import io
import json
import sys
import zipfile
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from typing import Any

from scripts.phase09_prerequisites import closed
from scripts.phase10_tooling import INPUTS, preserved
from scripts.verification.core import (
    EvidenceError,
    contained,
    fail,
    policy,
    private_path,
    read_json,
    relative,
    sha,
    source,
)
from scripts.verification.results import playwright_results, pytest_results
from scripts.verification.storage import Child
from scripts.verification.verify import verify

REQUIRED_COMMANDS = {
    "preservation-pre",
    "prerequisites",
    "format",
    "lint",
    "strict-types",
    "helper-types",
    "generated-clients",
    "backend",
    "transport-boundary",
    "browser",
    "migration-graph",
    "migration-lifecycle",
    "legacy-precision",
    "native-1280",
    "native-1024",
    "source-archive",
    "preservation-post",
    "verifier-controls",
}
PREREQUISITES = dict(
    [
        (
            "fix-before-phase-09/20261015T154302902825Z-73730dd09e8f49a9",
            "cbde74d834f7259949ddd68a45335bda7b6716580165a9f9ac3bfb60d9c266f1",
        ),
        (
            "product-contract-amendment/20261016T003744395142Z-c17a838afff6fff4",
            "d8a0d08746162730ede02351a1a8ac5d9c9ea913e2b2b8d92f0f946a367d9b3d",
        ),
        (
            "local-ai-requalification-v2/20261017T092840482886Z-d948b517d47acb7d",
            "7e51084c0e420cb2f3815021c64c9ef3070c6bf281e77c004744526c34618b58",
        ),
        (
            "core-development-readiness/20261017T110712251184Z-636629891ecbae22",
            "14378099c897a55b6db1d9e856fc4e3a7283c040f36ee3a5b3c6e80c67e6eeee",
        ),
        (
            "phase-09/20261018T063113772107Z-4f1a759db3e958e5",
            "238fbf8a270f3320722c60d77ddf48c402de5fb117df7d676c3fce6d620fb2b4",
        ),
        (
            "phase-09-input-validation-repair/20261018T150042680921Z-12616a83374b05c5",
            "afe01d2f39ee4abb8bac771da3a02da9bc82ed709364c0842dee25393f63d7f9",
        ),
        (
            "pre-phase-10-tooling-repair/20261019T172144631658Z-2021d06591294108",
            "26d6e9e4f386ef27dc610e061fee2dc1c387f05501d241cee4b0055eb468aec5",
        ),
    ]
)


def prerequisites(root: Path) -> list[dict[str, Any]]:
    return [
        closed(root, "docs/verification-runs/" + name, digest)
        for name, digest in PREREQUISITES.items()
    ]


def archive_inputs(child: Child) -> None:
    current = source(child.root)
    inputs = read_json(child.root / INPUTS)
    names = set(current["files"]) | set(inputs["private_pins"])
    records = {}
    stream = io.BytesIO()
    total = 0
    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(names):
            path = contained(child.root, name)
            fail("P10_ARCHIVE_DELETED_INPUT", path.is_file())
            raw = path.read_bytes()
            expected = inputs["private_pins"].get(name, current["files"].get(name))
            fail("P10_ARCHIVE_INPUT_CHANGED:" + name, sha(raw) == expected)
            total += len(raw)
            fail("P10_ARCHIVE_BUDGET_EXCEEDED", total <= child.policy["max_artifact_bytes"])
            archive.writestr(name, raw)
            records[name] = {"sha256": sha(raw), "size": len(raw)}
    child.publish("source-inputs.zip", stream.getvalue())
    child.json("source-archive.json", {"source_digest": current["digest"], "files": records})


def archived_inputs(root: Path, folder: Path, identity: str) -> int:
    artifact = folder / "commands/source-archive/attempt-1/artifacts"
    metadata = read_json(artifact / "source-archive.json")
    expected_source = source(root)
    inputs = read_json(root / INPUTS)
    expected = set(expected_source["files"]) | set(inputs["private_pins"])
    fail("P10_ARCHIVE_SOURCE_MISMATCH", metadata["source_digest"] == identity)
    fail("P10_ARCHIVE_INVENTORY_MISMATCH", set(metadata["files"]) == expected)
    with zipfile.ZipFile(artifact / "source-inputs.zip") as archive:
        fail(
            "P10_ARCHIVE_DUPLICATE_OR_MISSING",
            len(archive.namelist()) == len(expected) and set(archive.namelist()) == expected,
        )
        total = 0
        for item in archive.infolist():
            relative(item.filename)
            total += item.file_size
            fail("P10_ARCHIVE_BUDGET_EXCEEDED", total <= policy(root)["max_artifact_bytes"])
            raw = archive.read(item)
            declared = metadata["files"][item.filename]
            fail(
                "P10_ARCHIVE_BYTES_CHANGED",
                declared == {"sha256": sha(raw), "size": len(raw)}
                and raw == contained(root, item.filename).read_bytes(),
            )
    return len(expected)


def approved_readback(data: dict[str, Any], expected_title: str) -> dict[str, Any]:
    """Recompute key persisted authoring invariants independently of quality flags."""
    matching = [item for item in data["positions"]["items"] if item["title"] == expected_title]
    fail("P10_NATIVE_POSITION_READBACK_MISSING", len(matching) == 1)
    position = matching[0]
    fail(
        "P10_NATIVE_FAKE_SCORE",
        position["readiness"]["total_out_of_5"] is None
        and position["readiness"]["ai_execution"] == "unavailable"
        and position["readiness"]["rubric_binding"] == "defined_unqualified",
    )
    histories = [h for h in data["histories"] if h["position_id"] == position["id"]]
    fail("P10_NATIVE_HISTORY_MISSING", len(histories) == 1)
    history = histories[0]
    records = history["rubric-definitions"]["items"]
    approved = [r for r in records if r["id"] == position["readiness"]["rubric_id"]]
    fail("P10_NATIVE_APPROVAL_MISSING", len(approved) == 1)
    rubric = approved[0]
    earlier = [r for r in records if r["id"] == rubric["previous_id"]]
    fail(
        "P10_NATIVE_IMMUTABLE_LINEAGE_MISSING",
        len(earlier) == 1
        and rubric["version"] > earlier[0]["version"]
        and rubric["definition"]["title"] != earlier[0]["definition"]["title"],
    )
    fail(
        "P10_NATIVE_UNQUALIFIED_STATE_CHANGED",
        rubric["status"] == "approved"
        and rubric["approved_by"] is not None
        and rubric["engine_binding_id"] is None
        and rubric["execution_state"] == "unqualified",
    )
    definition = rubric["definition"]
    fail(
        "P10_NATIVE_CALCULATION_REBOUND",
        definition["calculation"] == "ordinal-1-5-unknown-v1"
        and definition["rounding"] == "half_up_once_two_decimal_places"
        and definition["unknown"]
        == "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
    )
    criteria = definition["criteria"]
    fail("P10_NATIVE_CRITERIA_MISSING", bool(criteria))
    keys = [c["key"] for c in criteria]
    fail("P10_NATIVE_CRITERION_KEY_DUPLICATE", len(keys) == len(set(keys)))
    weights = [Fraction(c["weight"]) for c in criteria]
    fail("P10_NATIVE_WEIGHT_INVALID", sum(weights) == 100 and all(w >= 0 for w in weights))
    sources = {s["id"]: s for s in history["job-source-versions"]["items"]}
    for criterion in criteria:
        fail(
            "P10_NATIVE_ANCHORS_INCOMPLETE",
            sorted(a["level"] for a in criterion["levels"]) == [1, 2, 3, 4, 5]
            and all(a["description"].strip() for a in criterion["levels"]),
        )
        fail(
            "P10_NATIVE_EVIDENCE_UNDEFINED",
            bool(criterion["evidence_requirement"].strip()) and bool(criterion["source_ids"]),
        )
        for source_id in criterion["source_ids"]:
            fail(
                "P10_NATIVE_SOURCE_NOT_APPROVED",
                source_id in sources
                and sources[source_id]["status"] == "approved"
                and sources[source_id]["approved_by"] is not None,
            )
    jd = [j for j in history["jd-versions"]["items"] if j["id"] == definition["jd_id"]]
    fail("P10_NATIVE_JD_NOT_APPROVED", len(jd) == 1 and jd[0]["status"] == "approved")
    intervals = definition["policy"]["intervals"]
    fail(
        "P10_NATIVE_POLICY_INCOMPLETE",
        bool(intervals)
        and Fraction(intervals[0]["lower"]) == 1
        and intervals[0]["lower_closed"] is True
        and Fraction(intervals[-1]["upper"]) == 5
        and intervals[-1]["upper_closed"] is True,
    )
    for index, interval in enumerate(intervals):
        fail(
            "P10_NATIVE_POLICY_RANGE_INVALID",
            1 <= Fraction(interval["lower"]) < Fraction(interval["upper"]) <= 5,
        )
        if index:
            previous = intervals[index - 1]
            fail(
                "P10_NATIVE_POLICY_BOUNDARY_INVALID",
                Fraction(previous["upper"]) == Fraction(interval["lower"])
                and previous["upper_closed"] is not interval["lower_closed"],
            )
    fail(
        "P10_NATIVE_POLICY_LABELS_MISSING",
        {i["recommendation"] for i in intervals} == {"loai", "xem_xet", "tot"},
    )
    fail(
        "P10_NATIVE_POLICY_PRECEDENCE_MISSING",
        definition["policy"].get("precedence")
        == "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
    )
    return {
        "position_id": position["id"],
        "revision": position["revision"],
        "rubric_id": rubric["id"],
        "rubric_version": rubric["version"],
    }


def exact_collection(raw: dict[str, Any], framework: str, expected: list[str]) -> int:
    rows = pytest_results(raw) if framework == "pytest" else playwright_results(raw)
    fail(
        "P10_TEST_COLLECTION_CHANGED",
        {r["test_id"] for r in rows} == set(expected)
        and len(rows) == len(expected) == len(set(expected)),
    )
    fail("P10_TEST_NOT_PASSED", all(r["status"] == "passed" for r in rows))
    return len(rows)


def migration_proof(root: Path, folder: Path) -> dict[str, Any]:
    from cv_foundation.migration_ledger import current_migrations

    expected = current_migrations(root)
    result = read_json(
        folder / "commands/migration-lifecycle/attempt-1/artifacts/migration-lifecycle.json"
    )
    fail("P10_MIGRATION_HEAD_CHANGED", result["head"] == expected["head"])
    lifecycle = private_migration_raw(root, folder, "migration-lifecycle")
    verify_lifecycle_observations(lifecycle, expected["head"])
    fail(
        "P10_MIGRATION_SUMMARY_CHANGED",
        result["preserved_table_row_counts"]
        == {name: len(rows) for name, rows in lifecycle["before"].items()}
        and result["preserved_snapshot_sha256"] == sha(json.dumps(lifecycle["after"]).encode()),
    )
    legacy = read_json(
        folder / "commands/legacy-precision/attempt-1/artifacts/legacy-precision.json"
    )
    raw_legacy = private_migration_raw(root, folder, "legacy-precision")
    verify_legacy_observations(raw_legacy)
    fail(
        "P10_LEGACY_SUMMARY_CHANGED",
        legacy["attempted_head"] == expected["head"]
        and Decimal(legacy["legacy_total_preserved"]) == Decimal("12.5")
        and type(legacy["legacy_final_integer_preserved"]) is int
        and legacy["legacy_final_integer_preserved"] == 13,
    )
    return {"head": expected["head"], "legacy": "original scale and bytes preserved"}


def private_migration_raw(root: Path, folder: Path, command: str) -> dict[str, Any]:
    namespace = f"commands/{command}/attempt-1/artifacts/"
    receipt = read_json(folder / namespace / "migration-raw-receipt.json")
    expected = (
        Path(".local/phase10") / folder.name / namespace / "raw-migration-observations.json"
    ).as_posix()
    fail("P10_MIGRATION_RAW_LOCATION_CHANGED", receipt["path"] == expected)
    path = private_path(root, Path(receipt["path"]))
    fail("P10_MIGRATION_RAW_MISSING", path.is_file())
    raw = path.read_bytes()
    fail(
        "P10_MIGRATION_RAW_BYTES_CHANGED",
        sha(raw) == receipt["sha256"] and len(raw) == receipt["size"],
    )
    data = read_json(path)
    fail(
        "P10_MIGRATION_RAW_BINDING_CHANGED",
        data["schema"] == "cv-phase10-migration-raw/v1"
        and data["run"] == folder.relative_to(root).as_posix()
        and data["namespace"] == namespace,
    )
    return data


def verify_lifecycle_observations(raw: dict[str, Any], head: str) -> None:
    fail("P10_MIGRATION_RAW_KIND_INVALID", raw["kind"] == "lifecycle")
    events = raw["events"]
    fail(
        "P10_MIGRATION_RAW_SEQUENCE_INVALID",
        [r["action"] for r in events]
        == [
            "empty-upgrade",
            "empty-downgrade",
            "empty-reupgrade",
            "populated-before",
            "populated-after",
            "denied-after",
        ],
    )
    expected = [[head], [], [head], ["0004_command_parameters"], [head], [head]]
    fail("P10_MIGRATION_RAW_REVISION_CHANGED", [r["versions"] for r in events] == expected)
    fail(
        "P10_EMPTY_DOWNGRADE_INCOMPLETE",
        events[1]["tables"] == []
        and bool(events[0]["tables"])
        and events[0]["tables"] == events[2]["tables"],
    )
    columns = raw["columns"]
    fail(
        "P10_MIGRATION_RAW_TABLES_MISSING",
        bool(columns)
        and set(columns) == set(events[3]["tables"])
        and set(columns) <= set(events[4]["tables"])
        and events[4]["tables"] == events[5]["tables"],
    )
    for side in ["before", "after", "after_denial"]:
        snapshot = raw[side]
        fail("P10_MIGRATION_RAW_TABLE_SET_CHANGED", set(snapshot) == set(columns))
        for table, rows in snapshot.items():
            fail(
                "P10_MIGRATION_RAW_ROWS_INVALID",
                isinstance(rows, list)
                and all(
                    isinstance(row, str)
                    and set(json.loads(row, parse_float=Decimal)) == set(columns[table])
                    for row in rows
                ),
            )
    fail("P10_MIGRATION_RAW_NO_POPULATED_DATA", any(raw["before"].values()))
    fail("P10_MIGRATION_RAW_DATA_CHANGED", raw["before"] == raw["after"] == raw["after_denial"])
    fail(
        "P10_MIGRATION_DOWNGRADE_DENIAL_MISSING",
        raw["denial"] == {"target": "base", "code": "POPULATED_DOWNGRADE_FORBIDDEN"},
    )


def verify_legacy_observations(raw: dict[str, Any]) -> None:
    fail("P10_LEGACY_RAW_KIND_INVALID", raw["kind"] == "legacy")
    before, after = raw["before"], raw["after"]
    fail("P10_LEGACY_RAW_CHANGED", before == after)
    fail("P10_LEGACY_REVISION_CHANGED", before["versions"] == ["0010_final_command_authority"])
    fail(
        "P10_LEGACY_TABLES_MISSING", {"evaluation", "evaluation_component"} <= set(before["tables"])
    )
    evaluation = json.loads(before["evaluation"], parse_float=Decimal)
    total = evaluation["exact_total"]
    fail(
        "P10_LEGACY_EXACT_TOTAL_CHANGED",
        type(total) in {Decimal, int}
        and Decimal(total) == Decimal("12.5")
        and type(evaluation["total"]) is int
        and evaluation["total"] == 13,
    )
    components = [json.loads(row, parse_float=Decimal) for row in before["components"]]
    fail(
        "P10_LEGACY_COMPONENTS_MISSING",
        bool(components)
        and all(c["evaluation_id"] == evaluation["id"] for c in components)
        and all(
            {"rating", "weight", "contribution", "mandatory_status", "rubric_id"} <= set(c)
            for c in components
        )
        and len({c["criterion_key"] for c in components}) == len(components),
    )
    fail(
        "P10_LEGACY_DENIAL_INVALID",
        raw["denial"]
        == {"code": "LEGACY_ROUNDED_COMPONENT_REQUIRES_EXPLICIT_REPAIR", "sqlstate": "P0001"},
    )


def native_proof(
    root: Path, folder: Path, command: str, expected: dict[str, Any], *, admitted: bool = True
) -> dict[str, Any]:
    artifact = folder / "commands" / command / "attempt-1/artifacts"
    if admitted and (artifact / "native-admission.json").exists():
        from scripts.phase10_native_admission import exported

        run = read_json(folder / "run.json")
        exported(root, folder, command, read_json(root / run["requirements_path"]))
    ready = read_json(artifact / "native-process-ready.json")
    controls = [read_json(p) for p in (artifact / "native-controls").glob("*.json")]
    geometries = [row["geometry"] for row in controls if row["op"] == "geometry"]
    fail("P10_NATIVE_GEOMETRY_MISSING", bool(geometries))
    shell = ready["shell"]
    fail(
        "P10_NATIVE_BINARY_CHANGED",
        sha(private_path(root, Path(ready["binary_copy"])).read_bytes()) == ready["binary_sha256"],
    )
    for geometry in geometries:
        fail(
            "P10_NATIVE_GEOMETRY_MISMATCH",
            geometry["pid"] == shell["pid"]
            and geometry["client_logical_pixels"] == expected["viewport"]
            and geometry["dpi"] > 0
            and geometry["display_scale"] == geometry["dpi"] / 96
            and geometry["client_physical_pixels"]
            == [v * geometry["display_scale"] for v in expected["viewport"]]
            and shell["in_owned_job"] is True,
        )
    captures = [read_json(p) for p in (artifact / "native-captures").glob("*.json")]
    fail(
        "P10_NATIVE_ACTION_PROOF_MISSING",
        set(expected["capture_actions"]) <= {row["action"] for row in captures},
    )
    from scripts.phase10_native import capture_extension

    for capture in captures:
        fail(
            "P10_NATIVE_WRONG_WINDOW",
            capture["window"]["id"] in {g["hwnd"] for g in geometries}
            and any(s["pid"] == shell["pid"] for s in capture["owned_shell"]),
        )
        image = contained(artifact / "native-captures", capture["image_file"])
        raw = image.read_bytes()
        fail(
            "P10_NATIVE_IMAGE_CHANGED",
            sha(raw) == capture["image_sha256"] and image.suffix == capture_extension(raw),
        )
    reads = [row for row in controls if row["op"] == "readback"]
    fail("P10_NATIVE_READBACK_MISSING", bool(reads))
    matched = []
    for readback in reads:
        if any(
            p["title"] == expected["position_title"] and p["readiness"]["rubric_id"]
            for p in readback["positions"]["items"]
        ):
            matched.append(approved_readback(readback, expected["position_title"]))
    fail("P10_NATIVE_APPROVED_READBACK_MISSING", bool(matched))
    lifetime = read_json(artifact / "ui-service-lifetime.json")
    events = [e["phase"] for e in lifetime["api_events"]]
    fail(
        "P10_NATIVE_NETWORK_PROOF_MISSING",
        "actual-http-service-stopped" in events
        and "actual-http-service-resumed" in events
        and any(c["op"] == "expire-synthetic-recruiter" for c in controls)
        and lifetime["api_thread_stopped"] is True,
    )
    native_lifetime = read_json(artifact / "native-service-lifetime.json")["observations"]
    fail(
        "P10_NATIVE_TREE_NOT_EMPTY",
        native_lifetime[-1]["phase"] == "stopped"
        and native_lifetime[-1]["members"] == []
        and native_lifetime[-1]["active"] is False,
    )
    return {
        "command": command,
        "captures": len(captures),
        "readbacks": matched,
        "scope": "Native observations and persisted readback; "
        "no OS attestation or universal accessibility claim.",
    }


def independent_acceptance(root: Path, run_name: str, *, sealed: bool) -> dict[str, Any]:
    inputs = read_json(root / INPUTS)
    entry = read_json(root / inputs["entry"])
    folder = contained(root, run_name)
    run = read_json(folder / "run.json")
    fail("P10_WRONG_OWNER", run["owner"] == "phase-10")
    result = verify(root, run_name, root / entry["baseline_settings"], sealed=sealed)
    declaration = read_json(root / run["requirements_path"])
    commands = {c["id"] for c in declaration["commands"]}
    fail("P10_MANDATORY_COMMAND_OMITTED", REQUIRED_COMMANDS <= commands)
    fail("P10_REVIEW_REQUIRED", declaration.get("review_required") is True)
    fail(
        "P10_REQUIREMENT_OMITTED",
        {c["id"] for c in declaration["acceptance"]} == {f"P10-{i:03}" for i in range(1, 15)},
    )
    for command, framework in [("backend", "pytest"), ("browser", "playwright")]:
        raw = read_json(folder / f"commands/{command}/attempt-1/artifacts/raw/{framework}.json")
        expected = declaration["required_collections"][command]
        exact_collection(raw, framework, expected)
    review = read_json(folder / "attachments/review.json")
    self_review = read_json(folder / "attachments/main-self-review.json")
    fail(
        "P10_SELF_REVIEW_BINDING_INVALID",
        self_review["run"] == run_name
        and self_review["source_digest"] == result["source_digest"]
        and self_review["mandatory_open"] == []
        and self_review["finished_at"] <= review["started_at"],
    )
    fail(
        "P10_REVIEW_RUN_MISMATCH",
        review["run"] == run_name
        and len(review["reviewer_ids"]) == 1
        and review["reviewer_ids"][0] != "01a154c1-4a73-7661-a869-c8771f213f5c"
        and review["other_actionable_findings_open"] == [],
    )
    proofs = [
        native_proof(root, folder, command, declaration["native_expectations"][command])
        for command in ["native-1280", "native-1024"]
    ]
    return {
        "verified": True,
        "run": run_name,
        "sealed": sealed,
        "source_digest": result["source_digest"],
        "preservation": preserved(root),
        "prerequisites": prerequisites(root),
        "native": proofs,
        "migrations": migration_proof(root, folder),
        "archived_inputs": archived_inputs(root, folder, result["source_digest"]),
        "accounting": result["accounting"],
        "scope": "Phase10 authoring/desktop only; scoring, AI and later owners remain UNVERIFIED",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["archive", "prerequisites", "verify"])
    parser.add_argument("--run")
    parser.add_argument("--sealed", action="store_true")
    args = parser.parse_args()
    try:
        if args.action == "verify":
            fail("P10_RUN_REQUIRED", isinstance(args.run, str))
            print(json.dumps(independent_acceptance(Path.cwd(), args.run, sealed=args.sealed)))
        else:
            child = Child.from_environment()
            if args.action == "archive":
                archive_inputs(child)
            else:
                child.json("prerequisites.json", {"closed": prerequisites(child.root)})
        return 0
    except (EvidenceError, OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as error:
        code = str(error) if isinstance(error, EvidenceError) else "P10_VERIFICATION_INPUT_INVALID"
        print(json.dumps({"verified": False, "code": code}))
        return 1


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    raise SystemExit(main())
