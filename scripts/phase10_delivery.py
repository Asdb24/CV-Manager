"""Keep the Phase10 gate STOP until actual review, verification and publication finish."""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from typing import Any

from scripts.phase10_acceptance import (
    archived_inputs,
    exact_collection,
    migration_proof,
    native_proof,
)
from scripts.phase10_tooling import INPUTS, preserved
from scripts.verification.completion import atomic_new, check_verifier_receipts, commit_pointer
from scripts.verification.core import (
    EvidenceError,
    command_argv,
    contained,
    encoded,
    fail,
    private_path,
    read_json,
    safe_argv,
    sha,
    source,
)
from scripts.verification.runner import close, execute, main_checkpoint
from scripts.verification.storage import Coordinator, new_run_id
from scripts.verification.verify import inventory


def main_proof(root: Path, run: Coordinator) -> dict[str, Any]:
    counts = {}
    for command, framework in [
        ("backend", "pytest"),
        ("browser", "playwright"),
        ("verifier-controls", "pytest"),
    ]:
        raw = read_json(run.folder / f"commands/{command}/attempt-1/artifacts/raw/{framework}.json")
        counts[command] = exact_collection(
            raw, framework, run.spec["required_collections"][command]
        )
    return {
        "counts": counts,
        "native": [
            native_proof(root, run.folder, name, run.spec["native_expectations"][name])
            for name in ["native-1280", "native-1024"]
        ],
        "migrations": migration_proof(root, run.folder),
        "archive": archived_inputs(root, run.folder, run.source["digest"]),
    }


def invocation_readback(root: Path, run: Coordinator) -> dict[str, str]:
    completion = root / ".local/verification/completions" / run.folder.name
    expected = {
        "main-checks": "main-checks.json",
        "preseal": "preseal.json",
        "postseal": "sealed.json",
        "independent-preseal": "independent-preseal.json",
        "independent-postseal": "independent-postseal.json",
    }
    observed = {}
    name = run.folder.relative_to(root).as_posix()
    for path in (completion / "verifier-invocations").glob("*/invocation.json"):
        invocation = read_json(path)
        phase = invocation["phase"]
        fail("P10_VERIFIER_PHASE_DUPLICATE", phase in expected and phase not in observed)
        spawn = read_json(path.with_name("spawn.json"))
        end = read_json(path.with_name("exit.json"))
        for record in [invocation, spawn, end]:
            fail(
                "P10_VERIFIER_IDENTITY_CHANGED",
                record["phase"] == phase
                and record["run"] == name
                and record["source_digest"] == run.source["digest"],
            )
        fail(
            "P10_VERIFIER_NOT_OWNED",
            spawn["ownership"] == "windows-job"
            and spawn["release"] == "after-ownership-before-command"
            and spawn["identity"] == end["root_identity"]
            and spawn["identity"]["running"] is True
            and sha(path.with_name("spawn.json").read_bytes()) == end["spawn_sha256"],
        )
        fail(
            "P10_VERIFIER_ACTUAL_FAILURE",
            end["actual_exit_code"] == 0
            and end["timeout"] is False
            and end["owned_tree_exited"] is True
            and end["remaining_owned"] == [],
        )
        for stream in ["stdout", "stderr"]:
            fail(
                "P10_VERIFIER_STREAM_CHANGED",
                sha(path.with_name(stream).read_bytes()) == end[stream + "_sha256"],
            )
        fail(
            "P10_VERIFIER_RECEIPT_NOT_ACTUAL",
            (completion / expected[phase]).read_bytes() == path.with_name("stdout").read_bytes(),
        )
        argv = (
            command_argv(run.spec["independent_verifier"])
            if phase.startswith("independent-")
            else [
                sys.executable,
                "-B",
                "-m",
                "scripts.verification.verify",
                "--root",
                str(root),
                "--run",
                name,
                "--settings",
                str(run.settings),
            ]
        )
        argv = [name if a == "{run}" else a for a in argv]
        if phase == "main-checks":
            argv.append("--checkpoint")
        if phase in {"postseal", "independent-postseal"}:
            argv.append("--sealed")
        fail("P10_VERIFIER_ARGV_CHANGED", invocation["argv"] == safe_argv(argv, root))
        observed[phase] = sha(path.with_name("exit.json").read_bytes())
    fail("P10_VERIFIER_PHASE_MISSING", set(observed) == set(expected))
    fail(
        "P10_INDEPENDENT_PRESEAL_CHANGED",
        sha((completion / "independent-preseal.json").read_bytes())
        == read_json(run.folder / "seal.json")["independent_preseal_verifier_output_sha256"],
    )
    return observed


def checkpoint(root: Path, control_file: Path | None = None) -> int:
    selector = read_json(root / "infra/verification/phase10.json")
    configuration = contained(root, selector["application_config"])
    fail(
        "P10_EXPLICIT_TEST_CONFIGURATION_REQUIRED",
        selector["application_profile"] == "test"
        and os.environ.get("APP_CONFIG_FILE") == str(configuration)
        and os.environ.get("APP_PROFILE") == selector["application_profile"],
    )
    inputs = read_json(root / INPUTS)
    entry = read_json(root / inputs["entry"])
    preserved(root)
    target = root / "docs/phases/PHASE_10_STATUS.md"
    before = target.read_bytes()
    fail("P10_STATUS_ALREADY_PASS", b"Gate decision: PASS" not in before)
    run = Coordinator(
        root,
        "phase-10",
        new_run_id(),
        "docs/verification-runs",
        root / entry["baseline_settings"],
        "test",
        "infra/verification/phase10.json",
    )
    name = run.folder.relative_to(root).as_posix()
    print(json.dumps({"allocated_run": name, "source_digest": run.source["digest"]}), flush=True)
    try:
        for command in run.spec["commands"]:
            end = execute(run, command)
            print(
                json.dumps(
                    {"command": command["id"], "exit": end["exit_code"], "status": end["status"]}
                ),
                flush=True,
            )
            fail(
                "P10_CHECK_FAILED:" + command["id"],
                end["status"] == "completed" and end["exit_code"] == 0 and not end["source_drift"],
            )
        checked = main_checkpoint(run)
        proof = main_proof(root, run)
        print(
            json.dumps(
                {
                    "main_checks": checked,
                    "owner_proof": proof,
                    "awaiting": "main self-review then exactly one new read-only reviewer",
                }
            ),
            flush=True,
        )
        if control_file is None:
            incoming: Queue[str] = Queue()
            Thread(target=lambda: incoming.put(sys.stdin.readline()), daemon=True).start()
            try:
                selection = json.loads(incoming.get(timeout=run.policy["review_timeout_seconds"]))
            except Empty:
                raise EvidenceError("P10_REVIEW_TIMEOUT") from None
        else:
            # A private, exclusive control file survives terminal/session loss.
            # It grants no approval: exact package/source/run checks still apply.
            deadline = time.monotonic() + run.policy["review_timeout_seconds"]
            while not control_file.exists():
                fail("P10_REVIEW_TIMEOUT", time.monotonic() < deadline)
                time.sleep(run.policy["poll_seconds"])
            selection = read_json(private_path(root, control_file))
        package_file = private_path(root, Path(selection["path"]))
        fail("P10_REVIEW_PACKAGE_CHANGED", sha(package_file.read_bytes()) == selection["sha256"])
        package = read_json(package_file)
        fail(
            "P10_REVIEW_PACKAGE_SOURCE_CHANGED",
            package["source_digest"] == run.source["digest"] == source(root)["digest"]
            and package["run"] == name,
        )
        attachments = {
            "review.json": encoded(package["review"]),
            "main-self-review.json": encoded(package["main_self_review"]),
        }
        for leaf, text in package["responses"].items():
            fail(
                "P10_REVIEW_RESPONSE_PATH_INVALID",
                leaf.startswith("review-response-") and "/" not in leaf and "\\" not in leaf,
            )
            attachments[leaf] = text.encode()
        report = package["report"].encode()
        closed = close(run, report, attachments=attachments)
        completion = root / ".local/verification/completions" / run.folder.name
        atomic_new(completion / "previous-phase10-status.md", before)
        data = (
            "# Phase 10 rubric and desktop workflow\n\n"
            + "Run: [immutable report](../verification-runs/phase-10/"
            + run.folder.name
            + "/report.md).\n\nSource: `"
            + run.source["digest"]
            + "`.\n\n"
            + "Manifest SHA256: `"
            + closed["manifest_sha256"]
            + "`.\n\n"
            + "Reviewed authoring and Windows workflows only; "
            "scores remain null and AI unavailable.\n\n"
            + "Historical ADR083/ADR101 and probability-byte losses remain disclosed.\n\n"
            + "Next: separately supplied PHASE_11_CANDIDATE_SOURCE_AND_CONSENT.md.\n\n"
            + "Gate decision: PASS\n"
        ).encode()

        def final_checks() -> None:
            preserved(root)
            fail("P10_FINAL_SOURCE_CHANGED", source(root) == run.source)
            fail(
                "P10_SEALED_BYTES_CHANGED",
                read_json(run.folder / "manifest.json")["files"] == inventory(run.folder),
            )
            check_verifier_receipts(run.folder, completion, name, run.source["digest"])
            invocation_readback(root, run)

        authorization = {
            "schema": "cv-phase10-commit-last/v1",
            "run": name,
            "source_digest": run.source["digest"],
            "manifest_sha256": closed["manifest_sha256"],
            "pointer_sha256": sha(data),
            "previous_pointer_sha256": sha(before),
            "state": "Effective only when the pointer matches these exact bytes.",
        }
        commit_pointer(target, data, sha(before), completion, authorization, final_checks)
        return 0
    except (EvidenceError, OSError, ValueError, KeyError, TypeError) as error:
        if not (run.folder / "seal.json").exists():
            run.write(
                "failure.json",
                {
                    "code": str(error)
                    if isinstance(error, EvidenceError)
                    else "P10_CHECKPOINT_INVALID",
                    "outcome": "INCOMPLETE_OR_FAILED",
                },
            )
        raise


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--control-file", type=Path)
    args = parser.parse_args()
    control = private_path(Path.cwd(), args.control_file) if args.control_file else None
    if control is not None:
        fail("P10_REVIEW_CONTROL_OCCUPIED", not control.exists())
    raise SystemExit(checkpoint(Path.cwd(), control))
