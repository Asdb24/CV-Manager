"""Read-only reconciliation of bound Phase 12 archived runs and private native evidence."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from collections import Counter
from pathlib import Path
from typing import Any

from scripts.phase12_backend_verify import READBACK_NAMES, REQUIRED_TESTS, verify_readbacks
from scripts.verification.completion import check_verifier_receipts
from scripts.verification.core import (
    RUN_ID,
    EvidenceError,
    command_argv,
    contained,
    encoded,
    fail,
    no_links,
    read_json,
    safe_argv,
    sha,
    source,
)
from scripts.verification.results import aggregate, normalize
from scripts.verification.verify import inventory

BUSINESS_PREFIXES = (
    "apps/api/",
    "apps/worker/",
    "packages/foundation/",
    "contracts/",
    "infra/config/",
    "scripts/verification/",
    "tests/auth/",
    "tests/python/",
    "tests/verification/",
)
BUSINESS_FILES = {
    "pyproject.toml",
    "uv.lock",
    "scripts/evidence_pytest.py",
    "scripts/phase12_backend_tests.py",
    "scripts/phase12_backend_verify.py",
    "packages/api-client/src/generated/staff.ts",
}
NEW_READERS = {
    "scripts/phase12_completion_verify.py",
    "scripts/phase12_final_verify.py",
    "tests/verification/test_phase12_completion_proof.py",
}
FEEDBACK_FILES = {"apps/desktop/src/applications/workspace.tsx", "tests/ui/phase12.spec.ts"}
HISTORICAL_NATIVE_ONLY = "tests/ui/.local/phase08/browser-results.json"
METADATA_FILES = {
    "docs/verification/phase-12/WRITE_GUARD_REVIEW.md",
    "infra/verification/write-exceptions.json",
}
STATE_KEYS = {"applications", "events", "receipts", "lifecycle", "audits", "candidate_changes"}
BACKEND_GROUPS = {
    "backend-http-postgresql": 20,
    "company-position-regression": 36,
    "candidate-regression": 32,
    "role-business-regression": 86,
    "configuration-regression": 41,
    "verification-regression": 71,
}


def digest(value: Any) -> str:
    return sha(encoded(value))


def bound_file(root: Path, binding: dict[str, Any]) -> Path:
    path = contained(root, binding["path"])
    fail("P12_BOUND_INPUT_CHANGED", sha(path.read_bytes()) == binding["sha256"])
    return path


def archived_receipts(
    root: Path,
    folder: Path,
    completion: Path,
    run: dict[str, Any],
    manifest: dict[str, Any],
    backend: bool,
) -> None:
    run_name = folder.relative_to(root).as_posix()
    identity = run["source"]["digest"]
    check_verifier_receipts(folder, completion, run_name, identity)
    fail(
        "P12_COMPLETION_CONTEXT",
        read_json(completion / "context.json")
        == {
            "schema": "cv-completion-context/v1",
            "run": run_name,
            "source_digest": identity,
        },
    )
    phases = {"preseal": "preseal.json", "postseal": "sealed.json"}
    if backend:
        phases.update(
            {
                "independent-preseal": "independent-preseal.json",
                "independent-postseal": "independent-postseal.json",
            }
        )
    seal = read_json(folder / "seal.json")
    for phase, filename in phases.items():
        receipt_path = completion / filename
        receipt = read_json(receipt_path)
        sealed = phase.endswith("postseal")
        fail(
            "P12_VERIFIER_RESULT",
            receipt["run"] == run_name
            and receipt["source_digest"] == identity
            and receipt["verified"] is True
            and receipt["outcome"] == "PASS"
            and receipt["sealed"] is sealed
            and receipt["manifest_sha256"] == sha((folder / "manifest.json").read_bytes())
            and receipt["artifact_files"] == len(manifest["files"])
            and receipt["accounting"] == read_json(folder / "outcome.json")["accounting"]
            and receipt["baseline"] == run["baseline"],
        )
        if phase == "independent-preseal":
            fail(
                "P12_INDEPENDENT_PRESEAL_HASH",
                sha(receipt_path.read_bytes())
                == seal["independent_preseal_verifier_output_sha256"],
            )
        candidates = [
            p
            for p in (completion / "verifier-invocations").glob(phase + "-*")
            if (p / "stdout").read_bytes() == receipt_path.read_bytes()
        ]
        fail("P12_VERIFIER_INVOCATION_MISSING", len(candidates) == 1)
        invocation_folder = candidates[0]
        invoked = read_json(invocation_folder / "invocation.json")
        spawned = read_json(invocation_folder / "spawn.json")
        exited = read_json(invocation_folder / "exit.json")
        for record in (invoked, spawned, exited):
            fail(
                "P12_VERIFIER_INVOCATION_IDENTITY",
                record["run"] == run_name
                and record["source_digest"] == identity
                and record["phase"] == phase,
            )
        fail(
            "P12_VERIFIER_EXECUTION",
            exited["actual_exit_code"] == 0
            and exited["timeout"] is False
            and exited["owned_tree_exited"] is True
            and exited["remaining_owned"] == []
            and exited["root_identity"] == spawned["identity"]
            and spawned["release"] == "after-ownership-before-command"
            and exited["spawn_sha256"] == sha((invocation_folder / "spawn.json").read_bytes())
            and exited["stdout_sha256"] == sha((invocation_folder / "stdout").read_bytes())
            and exited["stderr_sha256"] == sha((invocation_folder / "stderr").read_bytes())
            and invoked["cwd"] == "."
            and invoked["started_at"] <= exited["finished_at"],
        )
        fail(
            "P12_VERIFIER_SEAL_ORDER",
            (invoked["started_at"] >= seal["sealed_at"])
            if sealed
            else (exited["finished_at"] <= seal["sealed_at"]),
        )


def sealed_archive(root: Path, binding: dict[str, Any], owner: str) -> dict[str, Any]:
    folder = contained(root, binding["run"])
    parts = Path(binding["run"]).parts
    fail(
        "P12_RUN_OWNER",
        len(parts) == 4
        and parts[:3] == ("docs", "verification-runs", owner)
        and bool(RUN_ID.fullmatch(parts[3])),
    )
    run = read_json(folder / "run.json")
    fail(
        "P12_RUN_IDENTITY",
        run["schema"] == "cv-evidence/v1"
        and run["owner"] == owner
        and run["run_id"] == parts[3]
        and run["source"]["digest"] == binding["source_digest"],
    )
    fail(
        "P12_SOURCE_INVENTORY_DIGEST",
        run["source"]["digest"]
        == digest({k: v for k, v in run["source"].items() if k != "digest"}),
    )
    manifest = read_json(folder / "manifest.json")
    seal = read_json(folder / "seal.json")
    fail(
        "P12_ARCHIVE_BINDING",
        sha((folder / "manifest.json").read_bytes()) == binding["manifest_sha256"]
        and sha((folder / "seal.json").read_bytes()) == binding["seal_sha256"],
    )
    fail(
        "P12_MANIFEST",
        manifest["schema"] == "cv-artifact-manifest/v1"
        and manifest["exclusions"] == ["manifest.json", "seal.json"]
        and manifest["files"] == inventory(folder),
    )
    fail(
        "P12_SEAL",
        seal["schema"] == "cv-run-seal/v1"
        and seal["outcome"] == "PASS"
        and seal["manifest_sha256"] == binding["manifest_sha256"]
        and seal["payload_sha256"]
        == digest({k: v for k, v in seal.items() if k != "payload_sha256"}),
    )
    spec_path = contained(root, run["requirements_path"])
    fail("P12_REQUIREMENTS_CHANGED", sha(spec_path.read_bytes()) == run["requirements_sha256"])
    spec = read_json(spec_path)
    fail("P12_REQUIREMENTS_SCHEMA", spec["schema"] == "cv-acceptance/v1")
    commands = spec["commands"]
    ids = [c["id"] for c in commands]
    fail(
        "P12_COMMAND_SET",
        len(ids) == 14
        and len(set(ids)) == 14
        and {p.name for p in (folder / "commands").iterdir() if p.is_dir()} == set(ids),
    )
    rows: list[dict[str, Any]] = []
    outcomes = []
    counts = {}
    namespaces = []
    for requirement in commands:
        command = requirement["id"]
        attempts = list((folder / "commands" / command).glob("attempt-*"))
        fail("P12_COMMAND_ATTEMPTS", len(attempts) == 1 and attempts[0].name == "attempt-1")
        attempt = attempts[0]
        namespaces.append(attempt.relative_to(folder).as_posix())
        start, end = read_json(attempt / "start.json"), read_json(attempt / "end.json")
        fail(
            "P12_COMMAND_RECEIPT",
            start["command"] == command
            and start["attempt"] == 1
            and start["source"] == end["source"] == run["source"]
            and start["environment"] == run["environment"]
            and end["baseline"] == run["baseline"]
            and start["argv"] == safe_argv(command_argv(requirement), root)
            and start["cwd"] == requirement["cwd"]
            and end["started_at"] == start["started_at"]
            and end["finished_at"] >= start["started_at"]
            and type(end["exit_code"]) is int
            and end["exit_code"] == 0
            and end["status"] == "completed"
            and end["source_drift"] is False
            and end["process_tree_exited"] is True,
        )
        for stream in ("stdout", "stderr"):
            content = contained(folder, end[stream]["path"]).read_bytes()
            fail(
                "P12_COMMAND_LOG",
                sha(content) == end[stream]["sha256"] and len(content) == end[stream]["size"],
            )
        for name in requirement.get("required_artifacts", []):
            fail("P12_REQUIRED_ARTIFACT", contained(attempt / "artifacts", name).is_file())
        outcomes.append({"command": command, "attempt": 1, "exit_code": 0, "status": "completed"})
        if requirement["kind"] == "test":
            name = requirement["raw_report"]
            raw = read_json(contained(attempt / "artifacts", name))
            normalized = normalize(requirement["framework"], raw)
            fail(
                "P12_RAW_TESTS",
                all(r["status"] == "passed" for r in normalized)
                and len({r["test_id"] for r in normalized}) == len(normalized)
                and set(requirement.get("required_test_ids", []))
                <= {r["test_id"] for r in normalized},
            )
            if requirement["framework"] == "pytest":
                fail("P12_PYTEST_EXIT", raw["exitstatus"] == 0)
            counts[command] = len(normalized)
            rows.extend(
                {
                    **r,
                    "command": command,
                    "command_attempt": 1,
                    "evidence": f"commands/{command}/attempt-1/artifacts/{name}",
                }
                for r in normalized
            )
    fail(
        "P12_WRITERS_CLOSED",
        read_json(folder / "writers-closed.json")["namespaces"] == sorted(namespaces),
    )
    for start_path in folder.glob("commands/*/attempt-*/artifacts/.writers/*/start.json"):
        start, done = read_json(start_path), read_json(start_path.with_name("done.json"))
        fail(
            "P12_CHILD_WRITER", start["identity"] == done["identity"] and done["completed"] is True
        )
    coverage = []
    for criterion in spec["acceptance"]:
        fail(
            "P12_COVERAGE",
            bool(criterion["id"])
            and bool(criterion["commands"])
            and set(criterion["commands"]) <= set(ids),
        )
        coverage.append({"id": criterion["id"], "commands": criterion["commands"]})
    recomputed = {
        "outcome": "PASS",
        "errors": [],
        "accounting": aggregate(rows),
        "normalized_results": rows,
        "commands": outcomes,
        "coverage": coverage,
    }
    fail("P12_OUTCOME_RECONCILIATION", recomputed == read_json(folder / "outcome.json"))
    archived_receipts(
        root,
        folder,
        contained(root, binding["completion"]),
        run,
        manifest,
        owner == "phase-12-backend",
    )
    if owner == "phase-12-backend":
        fail("P12_BACKEND_GROUPS", counts == BACKEND_GROUPS)
        required = {
            f"tests/auth/test_phase12_{module}.py::{name}"
            for module, names in REQUIRED_TESTS.items()
            for name in names
        }
        actual = {r["test_id"] for r in rows if r["command"] == "backend-http-postgresql"}
        fail("P12_BACKEND_IDENTITIES", actual == required and len(actual) == 20)
        artifacts = folder / "commands/backend-http-postgresql/attempt-1/artifacts/phase12-readback"
        verify_readbacks({name: read_json(artifacts / (name + ".json")) for name in READBACK_NAMES})
    else:
        fail("P12_UI_TEST_COUNT", counts == {"browser-http-postgresql-public": 10})
        observed = read_json(
            folder
            / "commands/browser-http-postgresql-public/attempt-1/artifacts/phase12-ui-source.json"
        )
        fail(
            "P12_UI_RUNTIME_SOURCE",
            observed["changed"] == []
            and observed["stable"] is True
            and observed["before_sha256"] == observed["after_sha256"],
        )
    return {
        "run": run,
        "counts": counts,
        "identities_sha256": digest(sorted(r["test_id"] for r in rows)),
        "artifact_count": len(manifest["files"]),
        "backend_readback_count": len(READBACK_NAMES) if owner == "phase-12-backend" else 0,
    }


def relevant(name: str) -> bool:
    return name.startswith(BUSINESS_PREFIXES) or name in BUSINESS_FILES


def applicability(
    root: Path,
    archived: dict[str, str],
    current: dict[str, str],
    receipt: dict[str, Any],
    additions: dict[str, str],
) -> dict[str, Any]:
    selected = {k: v for k, v in archived.items() if relevant(k)}
    fail("P12_APPLICABILITY_SELECTION", selected == receipt["selected_existing_inputs"])
    fail("P12_UNREVIEWED_SOURCE_EXCEPTION", set(additions) <= NEW_READERS)
    for name, expected in additions.items():
        fail(
            "P12_NEW_READER_BINDING",
            current.get(name) == expected and sha(contained(root, name).read_bytes()) == expected,
        )
    now = {k: v for k, v in current.items() if relevant(k)}
    expected_files = {**selected, **{k: v for k, v in additions.items() if relevant(k)}}
    fail("P12_RELEVANT_SOURCE_DRIFT", now == expected_files)
    return {
        "matched_existing_inputs": len(selected),
        "scoped_inputs_sha256": digest(selected),
        "new_readonly_tools": sorted(additions),
        "exact_global_equality": archived == current,
        "scope": "Backend dependency applicability recomputed from source inventories",
    }


def state(envelope: dict[str, Any]) -> dict[str, Any]:
    fail(
        "P12_NATIVE_STATE_ENVELOPE",
        envelope.get("ok") is True
        and envelope.get("action") == "readback"
        and set(envelope["result"]) == STATE_KEYS,
    )
    result: dict[str, Any] = envelope["result"]
    return result


def current_ui_source(
    archived: dict[str, str],
    current: dict[str, str],
    additions: dict[str, str],
    metadata: list[dict[str, str]],
) -> dict[str, Any]:
    fail("P12_NEW_READER_SET", set(additions) == NEW_READERS)
    for name, expected in additions.items():
        fail("P12_CURRENT_READER_HASH", name not in archived and current.get(name) == expected)
    named = {row["path"]: row for row in metadata}
    fail("P12_METADATA_SCOPE", len(named) == len(metadata) and set(named) <= METADATA_FILES)
    for name, row in named.items():
        fail(
            "P12_METADATA_HASH",
            re.fullmatch(r"[0-9a-f]{64}", row["before_sha256"]) is not None
            and re.fullmatch(r"[0-9a-f]{64}", row["after_sha256"]) is not None
            and archived.get(name) == row["before_sha256"]
            and current.get(name) == row["after_sha256"]
            and row["before_sha256"] != row["after_sha256"]
            and isinstance(row["reason"], str)
            and bool(row["reason"].strip()),
        )
    changed = {
        name for name in archived.keys() | current.keys() if archived.get(name) != current.get(name)
    }
    fail("P12_CURRENT_UI_SOURCE_DRIFT", changed == set(additions) | set(named))
    return {
        "exact_global_equality": archived == current,
        "new_readonly_tools": sorted(additions),
        "metadata_changes": metadata,
        "matched_existing_files": len(archived) - len(named),
    }


def retained(before: list[Any], after: list[Any]) -> bool:
    return Counter(digest(row) for row in before) <= Counter(digest(row) for row in after)


def application_state(snapshot: dict[str, Any], expected_count: int) -> None:
    applications, events, receipts = (
        snapshot["applications"],
        snapshot["events"],
        snapshot["receipts"],
    )
    fail(
        "P12_NATIVE_APPLICATION_COUNT",
        len(applications) == expected_count
        and len({a["id"] for a in applications}) == expected_count
        and len({a["position_id"] for a in applications}) == expected_count
        and len({a["candidate_id"] for a in applications}) == 1,
    )
    for app in applications:
        history = sorted(
            (e for e in events if e["application_id"] == app["id"]), key=lambda e: e["revision"]
        )
        fail(
            "P12_NATIVE_PINS_HISTORY",
            app["jd_id"]
            and app["rubric_definition_id"]
            and app["removed_at"] is None
            and len(history) == app["revision"]
            and [e["revision"] for e in history] == list(range(1, app["revision"] + 1))
            and history[0]["from_stage"] is None
            and history[0]["to_stage"] == "received"
            and history[-1]["to_stage"] == app["stage"],
        )
        for index, event in enumerate(history):
            fail(
                "P12_NATIVE_EVENT_ATTRIBUTION",
                bool(event["actor_id"])
                and event["scope_id"] == app["scope_id"]
                and event["tenant_id"] == app["tenant_id"]
                and (index == 0 or event["from_stage"] == history[index - 1]["to_stage"]),
            )
        expected_results = {app["id"], *(e["id"] for e in history[1:])}
        matching = [r for r in receipts if r[2] in expected_results]
        fail(
            "P12_NATIVE_RECEIPTS",
            len(matching) == len(history)
            and {r[2] for r in matching} == expected_results
            and sum(r[0] == "application.create" for r in matching) == 1
            and sum(r[0] == "application.stage" for r in matching) == len(history) - 1,
        )
    fail(
        "P12_NATIVE_ORPHAN_EVENTS",
        len(events) == sum(a["revision"] for a in applications)
        and len(receipts) == len(events)
        and len({r[1] for r in receipts}) == len(receipts),
    )


def native_states(
    full: dict[str, dict[str, Any]], corrected: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    before, independent = full["before-business"], full["after-independent-stages"]
    fail(
        "P12_NATIVE_INITIAL_STATE",
        before["applications"] == before["events"] == before["receipts"] == [],
    )
    application_state(independent, 2)
    fail(
        "P12_NATIVE_INDEPENDENT_STAGES",
        sorted((a["stage"], a["revision"]) for a in independent["applications"])
        == [("evaluating", 2), ("not_continuing", 2)]
        and len({e["actor_id"] for e in independent["events"]}) == 1
        and before["lifecycle"] == independent["lifecycle"]
        and before["candidate_changes"] == independent["candidate_changes"]
        and retained(before["audits"], independent["audits"]),
    )
    competing = full["before-stale-submit"]
    application_state(competing, 2)
    old = {a["id"]: a for a in independent["applications"]}
    changed = [a for a in competing["applications"] if a != old[a["id"]]]
    fail("P12_NATIVE_COMPETING_COUNT", len(changed) == 1)
    app = changed[0]
    fail(
        "P12_NATIVE_COMPETING_WRITE",
        app["stage"] == "interview"
        and app["revision"] == 3
        and {**old[app["id"]], "stage": "interview", "revision": 3} == app
        and retained(independent["events"], competing["events"])
        and len(competing["events"]) == len(independent["events"]) + 1
        and retained(independent["audits"], competing["audits"])
        and len(competing["audits"]) == len(independent["audits"]) + 1
        and competing["lifecycle"] == independent["lifecycle"]
        and competing["candidate_changes"] == independent["candidate_changes"],
    )
    fail(
        "P12_NATIVE_REFUSAL_SIDE_EFFECT",
        competing == full["after-stale-submit"] == full["after-binding-refusal"],
    )
    restored = full["after-company-restore"]
    for key in STATE_KEYS - {"lifecycle", "audits"}:
        fail("P12_NATIVE_RESTORE_UNRELATED_CHANGE", restored[key] == competing[key])
    for key in ("position", "candidate_profile_v2"):
        fail(
            "P12_NATIVE_RESTORE_CASCADE", restored["lifecycle"][key] == competing["lifecycle"][key]
        )
    company_before = {r[0]: r for r in competing["lifecycle"]["company"]}
    companies = [r for r in restored["lifecycle"]["company"] if r != company_before[r[0]]]
    fail("P12_NATIVE_RESTORE_COUNT", len(companies) == 1)
    company = companies[0]
    children = [r for r in restored["lifecycle"]["position"] if r[1] == company[0]]
    new_audits = [r for r in restored["audits"] if r not in competing["audits"]]
    actor = independent["events"][0]["actor_id"]
    fail(
        "P12_NATIVE_RESTORE_HISTORY",
        company_before[company[0]][1] == 3
        and company_before[company[0]][2] is not None
        and company[1:] == [4, None]
        and len(children) == 1
        and children[0][2] == 7
        and children[0][3] is not None
        and retained(competing["audits"], restored["audits"])
        and len(restored["audits"]) == len(competing["audits"]) + 1
        and new_audits == [[actor, "company.restore", company[0], None]],
    )
    fail("P12_NATIVE_RECOVERY_CHANGE", restored == full["after-recovery"])
    fixed = corrected["before-refusal"]
    application_state(fixed, 1)
    fail(
        "P12_NATIVE_CORRECTED_STATE",
        fixed["applications"][0]["stage"] == "received"
        and fixed["applications"][0]["revision"] == 1
        and fixed == corrected["after-refusal"] == corrected["after-explicit-reload"],
    )
    return {
        "independent_applications": 2,
        "independent_events": len(independent["events"]),
        "competing_committed_events": 1,
        "refusal_side_effects": 0,
        "company_revision_before": 3,
        "company_revision_after": 4,
        "archived_child_revision": 7,
        "recovery_side_effects": 0,
        "corrected_application_count": 1,
        "corrected_side_effects": 0,
        "identities_sha256": digest(
            sorted(a["id"] for a in independent["applications"]) + [fixed["applications"][0]["id"]]
        ),
    }


def native_evidence(root: Path, plan: dict[str, Any], ui_source: dict[str, str]) -> dict[str, Any]:
    index = read_json(bound_file(root, plan["index"]))
    declared = index["private_input_sha256"]
    fail(
        "P12_NATIVE_INDEX",
        index["schema"] == "cv-phase12-native-main-readback/v1" and len(declared) == 48,
    )
    extra = plan["extra_inputs"]
    fail("P12_PRIVATE_INPUT_OVERLAP", not set(declared) & set(extra))
    inputs = {**declared, **extra}
    for name, expected in inputs.items():
        bound_file(root, {"path": name, "sha256": expected})

    def load(name: str) -> Any:
        fail("P12_PRIVATE_INPUT_UNBOUND", name in inputs)
        return read_json(contained(root, name))

    sources = []
    for role in ("full", "corrected"):
        base = plan[role]
        before, after = load(base + "/source-before.json"), load(base + "/source-after.json")
        fail("P12_NATIVE_SOURCE_CHANGED", before == after)
        sources.append(before)
        for service in ("tauri", "vite"):
            observed = load(base + f"/phase12-ui-{service}-lifetime.json")["observations"]
            fail(
                "P12_NATIVE_OWNED_JOB",
                len(observed) >= 2
                and observed[0]["event"] == "bound-before-release"
                and observed[0]["members"]
                and all(r["in_owned_job"] is True for r in observed[0]["members"])
                and observed[-1]["event"] == "stopped"
                and observed[-1]["active"] is False
                and observed[-1]["members"] == []
                and observed[0]["at"] <= observed[-1]["at"],
            )
        api = load(base + "/phase12-ui-api-lifetime.json")
        events = api["events"]
        expected = ["api-started", "api-stopped"] * (2 if role == "full" else 1)
        fail(
            "P12_NATIVE_API_LIFETIME",
            [e["event"] for e in events] == expected
            and [e["at"] for e in events] == sorted(e["at"] for e in events)
            and api["api_stopped"] is True
            and api["operator_stopped"] is True,
        )
        cleanup = load(base + "/phase12-ui-postgresql-cleanup.json")
        postgres = load(base + "/phase12-ui-postgresql.json")
        fail(
            "P12_NATIVE_DATABASE_CLEANUP",
            cleanup["port"] == 65229
            and cleanup["released"] is True
            and cleanup["process_still_running"] is False
            and type(cleanup["process"]["pid"]) is int
            and bool(cleanup["process"]["created"])
            and cleanup["process"] == postgres["process"]
            and postgres["port"] == 65229
            and postgres["assignment"] == "main-native",
        )
        fail(
            "P12_NATIVE_CACHE_RELEASE",
            load(base + "/phase12-native-cache-released.json")
            == {"exclusive_handle_closed": True, "owned_descendants_stopped_before_release": True},
        )
        fail(
            "P12_NATIVE_OPERATOR_FINISHED",
            load(base + "/phase12-native-operator-completion.json")["operator_finished"] is True,
        )
    changed = {
        k for k in sources[0].keys() | sources[1].keys() if sources[0].get(k) != sources[1].get(k)
    }
    fail("P12_NATIVE_UNEXPECTED_CORRECTION", changed == FEEDBACK_FILES)
    fail(
        "P12_NATIVE_HISTORICAL_SCOPE", set(sources[1]) - set(ui_source) == {HISTORICAL_NATIVE_ONLY}
    )
    for name in set(sources[1]) & set(ui_source):
        fail(
            "P12_NATIVE_CURRENT_SOURCE_DRIFT",
            sources[1][name] == ui_source[name]
            and sha(contained(root, name).read_bytes()) == ui_source[name],
        )
    full_names = (
        "before-business",
        "after-independent-stages",
        "before-stale-submit",
        "after-stale-submit",
        "after-binding-refusal",
        "after-company-restore",
        "after-recovery",
    )
    corrected_names = ("before-refusal", "after-refusal", "after-explicit-reload")
    full = {n: state(load(plan["full"] + "/main-observations/" + n + ".json")) for n in full_names}
    corrected = {
        n: state(load(plan["corrected"] + "/main-observations/" + n + ".json"))
        for n in corrected_names
    }
    data = native_states(full, corrected)
    for name, action, running in (
        ("api-paused", "pause-api", False),
        ("api-resumed", "resume-api", True),
    ):
        control = load(plan["full"] + "/main-observations/" + name + ".json")
        fail(
            "P12_NATIVE_PAUSE_CONTROL",
            control["action"] == action
            and control["ok"] is True
            and control["result"]["api_running"] is running,
        )
    control = load(plan["full"] + "/main-observations/competing-api-stage.json")
    competing_result = control["result"]
    event = competing_result["event"]
    application = competing_result["application"]
    stored = next(
        a for a in full["before-stale-submit"]["applications"] if a["id"] == application["id"]
    )
    fail(
        "P12_NATIVE_COMPETING_RESPONSE",
        control["ok"] is True
        and control["action"] == "stage"
        and competing_result["replayed"] is False
        and application["score"] is None
        and all(
            application[k] == stored[k]
            for k in ("id", "stage", "revision", "jd_id", "rubric_definition_id")
        )
        and any(
            e["id"] == event["id"]
            and e["actor_id"] == event["actor_id"]
            and e["revision"] == 3
            and e["application_id"] == stored["id"]
            for e in full["before-stale-submit"]["events"]
        )
        and event["actor_id"] != full["after-independent-stages"]["events"][0]["actor_id"],
    )
    images = []
    for capture in index["visual_captures"]:
        matches = [name for name in declared if name.endswith("/" + capture["file"])]
        fail("P12_VISUAL_INPUT_AMBIGUOUS", len(matches) == 1)
        name = matches[0]
        metadata = load(str(Path(name).with_suffix(".json")).replace("\\", "/"))
        fail(
            "P12_VISUAL_BINDING",
            declared[name] == capture["sha256"] == metadata["sha256"]
            and metadata["screenshot"] == capture["file"]
            and metadata["at"] == capture["observed_at"]
            and metadata["width"] > 0
            and metadata["height"] > 0,
        )
        images.append({"path": name, "sha256": declared[name]})
    fail("P12_VISUAL_COUNT", len(images) == 12 and len({r["path"] for r in images}) == 12)
    return {
        **data,
        "bound_private_inputs": len(inputs),
        "declared_index_inputs": len(declared),
        "input_identities_sha256": digest(inputs),
        "bound_images": images,
        "corrected_files": sorted(changed),
        "native_current_source_files": len(sources[1]) - 1,
        "historical_native_only_excluded": HISTORICAL_NATIVE_ONLY,
        "visual_limit": (
            "Image bytes and metadata are bound. Text, focus, layout and pixels "
            "require manual main/reviewer inspection."
        ),
        "history_limit": (
            "Native snapshots retain attributed audit history. Company change-row "
            "history is covered by the accepted backend readbacks."
        ),
    }


def reconcile(root: Path, plan: dict[str, Any]) -> dict[str, Any]:
    fail("P12_COMPLETION_PLAN_SCHEMA", plan["schema"] == "cv-phase12-completion-plan/v1")
    backend = sealed_archive(root, plan["backend"], "phase-12-backend")
    ui = sealed_archive(root, plan["ui"], "phase-12-ui")
    current = source(root)
    ui_applicability = current_ui_source(
        ui["run"]["source"]["files"],
        current["files"],
        plan["new_readonly_tools"],
        plan["metadata_changes"],
    )
    scoped = read_json(bound_file(root, plan["applicability"]))
    fail(
        "P12_APPLICABILITY_RUN",
        scoped["backend_run"] == plan["backend"]["run"]
        and scoped["backend_source"] == backend["run"]["source"]["digest"],
    )
    relevance = applicability(
        root,
        backend["run"]["source"]["files"],
        current["files"],
        scoped,
        plan["new_readonly_tools"],
    )
    native = native_evidence(root, plan["native"], ui["run"]["source"]["files"])
    fail("P12_SOURCE_CHANGED_DURING_RECONCILIATION", source(root) == current)
    return {
        "schema": "cv-phase12-completion-proof/v1",
        "verified": True,
        "scope": "Archived evidence integrity and current applicability reconciliation",
        "current_source_digest": current["digest"],
        "backend_applicability": relevance,
        "backend": {k: v for k, v in backend.items() if k != "run"},
        "ui": {k: v for k, v in ui.items() if k != "run"},
        "ui_current_source": ui_applicability,
        "native": native,
        "generic_current_source_verification": "Not asserted for the historical runs",
        "phase_gate": "Final main acceptance, reviewer and delivery are separately owned",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--plan", type=Path, required=True)
    args = parser.parse_args()
    try:
        no_links(args.root)
        root = args.root.resolve(strict=True)
        plan_name = args.plan.relative_to(root) if args.plan.is_absolute() else args.plan
        result = reconcile(root, read_json(contained(root, plan_name.as_posix())))
    except EvidenceError as error:
        print(json.dumps({"verified": False, "code": str(error)}))
        return 1
    except (
        OSError,
        KeyError,
        IndexError,
        StopIteration,
        TypeError,
        ValueError,
        subprocess.SubprocessError,
    ):
        # Raw errors can contain private rows or filesystem details.
        print(json.dumps({"verified": False, "code": "P12_COMPLETION_PROOF_REJECTED"}))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
