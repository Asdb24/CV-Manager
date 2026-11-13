"""Bounded creator-process execution, immutable receipts, and separate verifier closure."""

from __future__ import annotations

import math
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from .command_process import OwnedTree
from .completion import capture_verifier
from .core import (
    baseline,
    command_argv,
    contained,
    encoded,
    fail,
    read_json,
    redact,
    redaction_sentinels,
    safe_argv,
    sha,
    source,
    utc,
)
from .processes import process_identity, writer_is_running
from .processes import wait_for_writer_exit as observe_writer_exit
from .results import aggregate, normalize
from .storage import Coordinator
from .verify import inventory


def auxiliary_policy(root: Path, spec: dict[str, Any]) -> dict[str, Any] | None:
    reference = spec.get("owned_auxiliary_policy")
    if reference is None:
        return None
    fail("AUXILIARY_POLICY_REFERENCE_INVALID", set(reference) == {"path", "sha256"})
    path = contained(root, reference["path"])
    fail("AUXILIARY_POLICY_CHANGED", sha(path.read_bytes()) == reference["sha256"])
    value = read_json(path)
    fail(
        "AUXILIARY_POLICY_INVALID",
        set(value) == {"schema", "command", "reason", "images", "required_build_files"}
        and value["schema"] == "cv-owned-auxiliary-policy/v1"
        and value["command"] == spec["id"]
        and bool(value["reason"])
        and bool(value["images"])
        and bool(value["required_build_files"]),
    )
    fail(
        "AUXILIARY_POLICY_DUPLICATE",
        isinstance(value["images"], list)
        and isinstance(value["required_build_files"], list)
        and all(isinstance(n, str) for n in value["required_build_files"])
        and len(set(value["required_build_files"])) == len(value["required_build_files"])
        and len({i["path"] for i in value["images"]}) == len(value["images"]),
    )
    for item in value["images"]:
        fail(
            "AUXILIARY_IMAGE_POLICY_INVALID",
            set(item) == {"path", "sha256"} and Path(item["path"]).is_absolute(),
        )
        image = Path(item["path"])
        fail("AUXILIARY_IMAGE_CHANGED", sha(image.read_bytes()) == item["sha256"])
    return {**value, "policy_sha256": reference["sha256"]}


def build_outputs(root: Path, names: list[str], started_ns: int) -> dict[str, Any]:
    outputs = {}
    for name in names:
        path = contained(root, name)
        fail("AUXILIARY_BUILD_OUTPUT_MISSING", path.is_file())
        fail("AUXILIARY_BUILD_OUTPUT_NOT_FRESH", path.stat().st_mtime_ns >= started_ns)
        data = path.read_bytes()
        outputs[name] = {
            "sha256": sha(data),
            "size": len(data),
            "mtime_ns": path.stat().st_mtime_ns,
        }
    return outputs


def execute(run: Coordinator, spec: dict[str, Any], *, attempt: int = 1) -> dict[str, Any]:
    run.assert_owner()
    baseline(run.root, run.settings)
    timeout = spec.get("timeout_seconds", run.policy["command_timeout_seconds"])
    fail(
        "COMMAND_TIMEOUT_OUTSIDE_POLICY",
        type(timeout) in {int, float}
        and math.isfinite(timeout)
        and 0 < timeout <= run.policy["command_timeout_seconds"],
    )
    before = source(run.root)
    fail("SOURCE_CHANGED_BEFORE_COMMAND", before == run.source)
    argv = command_argv(spec)
    cleanup_policy = auxiliary_policy(run.root, spec)
    sanitized = safe_argv(argv, run.root)
    sentinels = redaction_sentinels()
    name, context, scratch = run.command_context(spec["id"], attempt)
    cwd_name = spec["cwd"]
    cwd = run.root if cwd_name == "." else contained(run.root, cwd_name)
    started = utc()
    run.write(
        name + "/start.json",
        {
            "command": spec["id"],
            "attempt": attempt,
            "argv": sanitized,
            "cwd": cwd_name,
            "started_at": started,
            "source": before,
            "environment": run.environment,
        },
    )
    child_env = {**os.environ, "CV_EVIDENCE_CONTEXT": str(context), "PYTHONUTF8": "1"}
    status = "incomplete"
    exit_code = -1
    process: subprocess.Popen[bytes] | None = None
    tree = OwnedTree()
    command_started_ns = time.time_ns()
    auxiliary_actions: list[dict[str, Any]] = []
    observations: list[dict[str, Any]] = []
    last_members: list[dict[str, Any]] | None = None
    root_exit_observed = False

    def observe(phase: str, *, force: bool = False) -> None:
        nonlocal last_members
        members = tree.members()
        if force or members != last_members:
            observations.append(
                {
                    "at": utc(),
                    "phase": phase,
                    "namespace": name + "/artifacts/",
                    "root_exit_code": process.poll() if process else None,
                    "members": members,
                }
            )
            last_members = members

    stdout_path, stderr_path = scratch / "stdout.incomplete", scratch / "stderr.incomplete"
    try:
        with stdout_path.open("xb") as stdout, stderr_path.open("xb") as stderr:
            process = subprocess.Popen(  # noqa: S603 - explicit local verified command, no shell
                [sys.executable, "-B", str(Path(__file__).with_name("command_host.py"))],
                cwd=cwd,
                env=child_env,
                stdout=stdout,
                stderr=stderr,
                stdin=subprocess.PIPE,
                # CREATE_SUSPENDED prevents a venv launcher spawning before job assignment.
                creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP | 0x4) if os.name == "nt" else 0,
                start_new_session=os.name != "nt",
            )
            run.children.add(process.pid)
            tree.bind(process)
            run.write(
                name + "/spawn.json",
                {
                    "pid": process.pid,
                    "at": utc(),
                    "namespace": name + "/artifacts/",
                    "tree_ownership": "windows-job" if os.name == "nt" else "process-group",
                    "host_release": "after-ownership-before-command",
                    "root_identity": process_identity(process.pid),
                },
            )
            input_pipe = process.stdin
            if input_pipe is None:
                raise RuntimeError("COMMAND_RELEASE_PIPE_MISSING")
            input_pipe.write(encoded(argv))
            input_pipe.close()
            observe("released", force=True)
            deadline = time.monotonic() + timeout
            while process.poll() is None or tree.active():
                if process.poll() is not None and not root_exit_observed:
                    root_exit_observed = True
                    observe("root-exited-with-owned-descendants", force=True)
                else:
                    observe("running")
                if time.monotonic() > deadline:
                    status = "timeout"
                    observe("timeout-before-owned-cleanup", force=True)
                    tree.stop(process, run.policy["process_grace_seconds"])
                    break
                if process.poll() == 0 and cleanup_policy is not None:
                    members = tree.members()
                    live = [
                        m
                        for m in members
                        if m.get("identity") is not None and m["identity"].get("running") is True
                    ]
                    images = {str(Path(i["path"]).resolve()): i for i in cleanup_policy["images"]}
                    # Unknown/incomplete samples and any necessary live child keep normal waiting.
                    eligible = (
                        bool(live)
                        and all(
                            m.get("identity") is not None
                            and m.get("in_owned_job") is True
                            and m.get("image_path") is not None
                            and str(Path(m["image_path"]).resolve()) in images
                            for m in live
                        )
                        and all(m.get("identity") is not None for m in members)
                    )
                    if eligible:
                        for writer in (run.folder / name / "artifacts/.writers").glob(
                            "*/start.json"
                        ):
                            start = read_json(writer)
                            done = read_json(writer.with_name("done.json"))
                            fail(
                                "AUXILIARY_WRITER_INCOMPLETE",
                                done["completed"] is True and done["identity"] == start["identity"],
                            )
                            fail(
                                "AUXILIARY_WRITER_STILL_ACTIVE",
                                not writer_is_running(start["identity"]),
                            )
                        outputs = build_outputs(
                            run.root, cleanup_policy["required_build_files"], command_started_ns
                        )
                        observe("expected-auxiliary-cleanup-before", force=True)
                        for member in live:
                            image = images[str(Path(member["image_path"]).resolve())]
                            action = tree.stop_expected_auxiliary(
                                member["identity"],
                                Path(image["path"]),
                                image["sha256"],
                                run.policy["process_grace_seconds"],
                            )
                            action.update(
                                {
                                    "root_exit_code": 0,
                                    "policy_sha256": cleanup_policy["policy_sha256"],
                                    "build_outputs_before": outputs,
                                    "build_outputs_after": build_outputs(
                                        run.root,
                                        cleanup_policy["required_build_files"],
                                        command_started_ns,
                                    ),
                                }
                            )
                            fail(
                                "AUXILIARY_BUILD_OUTPUT_CHANGED",
                                action["build_outputs_before"] == action["build_outputs_after"],
                            )
                            auxiliary_actions.append(action)
                        observe("expected-auxiliary-cleanup-after", force=True)
                if (
                    max(stdout_path.stat().st_size, stderr_path.stat().st_size)
                    > run.policy["max_log_bytes"]
                ):
                    status = "resource-limit"
                    observe("resource-limit-before-owned-cleanup", force=True)
                    tree.stop(process, run.policy["process_grace_seconds"])
                    break
                time.sleep(run.policy["poll_seconds"])
            exit_code = process.wait(timeout=run.policy["process_grace_seconds"] + 5)
            if status == "incomplete":
                status = "completed"
    except KeyboardInterrupt:
        status = "cancelled"
        if process:
            observe("cancelled-before-owned-cleanup", force=True)
            tree.stop(process, run.policy["process_grace_seconds"])
            exit_code = process.returncode if process.returncode is not None else -1
    except OSError:
        status = "spawn-failed"
    finally:
        try:
            if process and (process.poll() is None or tree.active()):
                try:
                    observe("finally-before-owned-cleanup", force=True)
                finally:
                    tree.stop(process, run.policy["process_grace_seconds"])
            observe("owned-tree-finished", force=True)
        finally:
            # Diagnostics must never prevent stop/kill-on-close from releasing ownership.
            tree.close()
            if process:
                run.children.discard(process.pid)
        streams = {}
        for stream, path in [("stdout", stdout_path), ("stderr", stderr_path)]:
            checked_log = contained(scratch, path.name)
            content = checked_log.read_bytes() if checked_log.exists() else b""
            if len(content) > run.policy["max_log_bytes"]:
                status = "resource-limit"
                content = content[: run.policy["max_log_bytes"]]
            streams[stream] = run.bytes(name + f"/{stream}.log", redact(content, sentinels))
        after = source(run.root)
        preservation = baseline(run.root, run.settings)
        for artifact in sorted(scratch.rglob("*")):
            checked = contained(scratch, artifact.relative_to(scratch).as_posix())
            if checked.is_file() and artifact.name not in {
                "stdout.incomplete",
                "stderr.incomplete",
            }:
                content = contained(scratch, artifact.relative_to(scratch).as_posix()).read_bytes()
                run.bytes(
                    name + "/artifacts/scratch/" + artifact.relative_to(scratch).as_posix(), content
                )
        end = {
            "started_at": started,
            "finished_at": utc(),
            "exit_code": exit_code,
            "status": status,
            "source": after,
            "source_drift": after != before,
            "process_tree_exited": True,
            "baseline": preservation,
            **streams,
        }
        if cleanup_policy is not None and status == "completed" and exit_code == 0:
            end["build_outputs"] = build_outputs(
                run.root, cleanup_policy["required_build_files"], command_started_ns
            )
        end["process_diagnostics"] = run.write(
            name + "/artifacts/process-tree.json",
            {
                "schema": "cv-owned-process-observations/v1",
                "root_identity": read_json(run.folder / name / "spawn.json").get("root_identity")
                if (run.folder / name / "spawn.json").exists()
                else None,
                "ownership": "windows-job" if os.name == "nt" else "process-group",
                "observations": observations,
                "root_exit_code": exit_code,
                "whole_tree_exited": True,
                "status": status,
                "limit_seconds": timeout,
                "auxiliary_actions": auxiliary_actions,
                "cleanup": "owned tree only; kill-on-close retained; no breakaway",
                "observation_limit": (
                    "Samples; processes that exit between samples may be absent. "
                    "Kernel active count governs completion."
                ),
            },
        )
        run.finish_command(name, end)
        run.active_commands.discard(name)
    return end


def outcome(run: Coordinator) -> dict[str, Any]:
    """Writer accounting is independently recomputed again by the read-only verifier."""
    errors = []
    rows = []
    commands = []
    for spec in run.spec["commands"]:
        for attempt in sorted(
            (run.folder / "commands" / spec["id"]).glob("attempt-*"),
            key=lambda p: int(p.name.split("-")[1]),
        ):
            end = read_json(attempt / "end.json")
            number = int(attempt.name.split("-")[1])
            if end["exit_code"] != 0 or end["status"] != "completed" or end["source_drift"]:
                errors.append("COMMAND_NOT_SUCCESSFUL:" + spec["id"])
            if spec["kind"] == "test":
                report = attempt / "artifacts" / spec["raw_report"]
                normalized = normalize(spec["framework"], read_json(report))
                for row in normalized:
                    rows.append(
                        {
                            **row,
                            "command": spec["id"],
                            "command_attempt": number,
                            "evidence": report.relative_to(run.folder).as_posix(),
                        }
                    )
                if any(row["status"] != "passed" for row in normalized):
                    errors.append("MANDATORY_TEST_NOT_PASSED:" + spec["id"])
            commands.append(
                {
                    "command": spec["id"],
                    "attempt": number,
                    "exit_code": end["exit_code"],
                    "status": end["status"],
                }
            )
    return {
        "outcome": "PASS" if not errors else "FAIL",
        "errors": errors,
        "accounting": aggregate(rows),
        "normalized_results": rows,
        "commands": commands,
        "coverage": [{"id": c["id"], "commands": c["commands"]} for c in run.spec["acceptance"]],
    }


def verifier_process(
    run: Coordinator, *, sealed: bool, checkpoint: bool = False
) -> tuple[int, bytes]:
    phase = "main-checks" if checkpoint else "postseal" if sealed else "preseal"
    result = capture_verifier(
        run.root,
        run.folder,
        run.source["digest"],
        phase,
        [
            sys.executable,
            "-B",
            "-m",
            "scripts.verification.verify",
            "--root",
            str(run.root),
            "--run",
            run.folder.relative_to(run.root).as_posix(),
            "--settings",
            str(run.settings),
            *(["--sealed"] if sealed else []),
            *(["--checkpoint"] if checkpoint else []),
        ],
        run.policy["command_timeout_seconds"],
    )
    return result.returncode, result.stdout


def independent_verifier_process(run: Coordinator, *, sealed: bool) -> bytes:
    declared = run.spec["independent_verifier"]
    fail("INDEPENDENT_VERIFIER_DECLARATION_INVALID", set(declared) == {"argv"})
    argv = command_argv(declared)
    argv = [
        run.folder.relative_to(run.root).as_posix() if item == "{run}" else item for item in argv
    ]
    if sealed:
        argv.append("--sealed")
    result = capture_verifier(
        run.root,
        run.folder,
        run.source["digest"],
        "independent-postseal" if sealed else "independent-preseal",
        argv,
        run.policy["command_timeout_seconds"],
    )
    completion = run.root / ".local/verification/completions" / run.folder.name
    path = completion / ("independent-postseal.json" if sealed else "independent-preseal.json")
    with path.open("xb") as stream:
        stream.write(result.stdout)
    observed = read_json(path)
    fail(
        "INDEPENDENT_VERIFICATION_FAILED",
        result.returncode == 0
        and observed["verified"] is True
        and observed["source_digest"] == run.source["digest"]
        and observed["run"] == run.folder.relative_to(run.root).as_posix()
        and observed["sealed"] is sealed,
    )
    return result.stdout


def wait_for_writer_exit(identity: dict[str, Any], deadline: float, poll_seconds: float) -> None:
    """Retry an unreadable exiting PID within the existing grace, never infer exit."""
    observe_writer_exit(identity, deadline, poll_seconds, observe=writer_is_running)


def prepare(run: Coordinator) -> None:
    run.assert_owner()
    fail("WRITERS_STILL_ACTIVE", not run.children and not run.active_commands)
    deadline = time.monotonic() + run.policy["process_grace_seconds"]
    for start_path in run.folder.glob("commands/*/attempt-*/artifacts/.writers/*/start.json"):
        started = read_json(start_path)
        done = read_json(start_path.with_name("done.json"))
        fail(
            "CHILD_WRITER_INCOMPLETE", done["identity"] == started["identity"] and done["completed"]
        )
        wait_for_writer_exit(started["identity"], deadline, run.policy["poll_seconds"])
    baseline(run.root, run.settings)
    fail("SOURCE_CHANGED_BEFORE_CLOSURE", source(run.root) == run.source)
    run.write(
        "writers-closed.json",
        {
            "namespaces": sorted(
                str(path.parent.relative_to(run.folder)).replace("\\", "/")
                for path in run.folder.glob("commands/*/attempt-*/registration.json")
            )
        },
    )
    run.write("outcome.json", outcome(run))


def close(
    run: Coordinator, report: bytes, *, attachments: dict[str, bytes] | None = None
) -> dict[str, Any]:
    if not (run.folder / "writers-closed.json").exists():
        prepare(run)
    run.assert_owner()
    fail("SOURCE_CHANGED_BEFORE_CLOSURE", source(run.root) == run.source)
    run.bytes("report.md", report)
    for name, content in (attachments or {}).items():
        run.bytes("attachments/" + name, content)
    run.write(
        "manifest.json",
        {
            "schema": "cv-artifact-manifest/v1",
            "exclusions": ["manifest.json", "seal.json"],
            "files": inventory(run.folder),
        },
    )
    return_code, output = verifier_process(run, sealed=False)
    completions = run.root / ".local/verification/completions" / run.folder.name
    completions.mkdir(parents=True, exist_ok=True)
    with (completions / "preseal.json").open("xb") as stream:
        stream.write(output)
    fail(
        "PRESEAL_VERIFICATION_FAILED",
        return_code == 0 and read_json(completions / "preseal.json")["verified"],
    )
    independent_preseal = (
        independent_verifier_process(run, sealed=False)
        if run.spec.get("independent_verifier")
        else None
    )
    seal = {
        "schema": "cv-run-seal/v1",
        "manifest_sha256": sha((run.folder / "manifest.json").read_bytes()),
        "outcome": "PASS",
        "coordinator_pid": os.getpid(),
        "sealed_at": utc(),
        "preseal_verifier_output_sha256": sha(output),
    }
    if independent_preseal is not None:
        seal["independent_preseal_verifier_output_sha256"] = sha(independent_preseal)
    run.write("seal.json", {**seal, "payload_sha256": sha(encoded(seal))})
    return_code, output = verifier_process(run, sealed=True)
    with (completions / "sealed.json").open("xb") as stream:
        stream.write(output)
    fail(
        "POSTSEAL_VERIFICATION_FAILED",
        return_code == 0 and read_json(completions / "sealed.json")["verified"],
    )
    if run.spec.get("independent_verifier"):
        independent_verifier_process(run, sealed=True)
    baseline(run.root, run.settings)
    return {
        "run": run.folder.relative_to(run.root).as_posix(),
        "seal": "PASS",
        "manifest_sha256": sha((run.folder / "manifest.json").read_bytes()),
        "readonly_verifier_receipt": (completions / "sealed.json").relative_to(run.root).as_posix(),
        "readonly_verifier_sha256": sha(output),
    }


def main_checkpoint(run: Coordinator) -> dict[str, Any]:
    prepare(run)
    run.write(
        "main-checkpoint-manifest.json",
        {"schema": "cv-main-checkpoint/v1", "files": inventory(run.folder)},
    )
    code, output = verifier_process(run, sealed=False, checkpoint=True)
    folder = run.root / ".local/verification/completions" / run.folder.name
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / "main-checks.json").open("xb") as stream:
        stream.write(output)
    fail(
        "MAIN_CHECKPOINT_VERIFICATION_FAILED",
        code == 0 and read_json(folder / "main-checks.json")["main_checks_verified"],
    )
    return {
        "run": run.folder.relative_to(run.root).as_posix(),
        "source_digest": run.source["digest"],
        "main_checks_verified": True,
        "fix_outcome": "NOT_DECIDED; reviewer and final sealing still required",
    }
