"""Bound metadata publication and actual external verifier invocation receipts."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from uuid import uuid4

from .command_process import OwnedTree
from .core import encoded, fail, no_links, policy, read_json, safe_argv, sha, utc
from .processes import process_identity
from .storage import new_run_id


def atomic_new(path: Path, data: bytes) -> None:
    no_links(path)
    pending = path.with_name(".pending-" + path.name + "-" + uuid4().hex)
    with pending.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    os.link(pending, path)
    pending.unlink()


def check_verifier_receipts(folder: Path, completion: Path, run: str, identity: str) -> None:
    manifest_hash = sha((folder / "manifest.json").read_bytes())
    seal = read_json(folder / "seal.json")
    fail(
        "COMPLETION_SEAL_MISMATCH",
        seal["outcome"] == "PASS" and seal["manifest_sha256"] == manifest_hash,
    )
    for name, sealed in [("preseal.json", False), ("sealed.json", True)]:
        raw = (completion / name).read_bytes()
        receipt = read_json(completion / name)
        fail(
            "COMPLETION_VERIFIER_IDENTITY_MISMATCH",
            receipt["verified"] is True
            and receipt["source_digest"] == identity
            and receipt["run"] == run
            and receipt["outcome"] == "PASS"
            and receipt["sealed"] is sealed
            and receipt["manifest_sha256"] == manifest_hash,
        )
        if not sealed:
            fail(
                "COMPLETION_PRESEAL_BYTES_MISMATCH",
                sha(raw) == seal["preseal_verifier_output_sha256"],
            )


def commit_pointer(
    target: Path,
    data: bytes,
    expected_sha: str,
    completion: Path,
    authorization: dict[str, Any],
    final_checks: Callable[[], None],
    replace: Callable[[Path, Path], None] = os.replace,
) -> None:
    no_links(target)
    no_links(completion)
    fail("COMPLETION_PREVIOUS_POINTER_CHANGED", sha(target.read_bytes()) == expected_sha)
    fail("COMPLETION_VOLUME_MISMATCH", target.parent.stat().st_dev == completion.stat().st_dev)
    candidate = completion / "repair-pointer-candidate.md"
    with candidate.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    fail(
        "COMPLETION_CANDIDATE_CHANGED",
        candidate.read_bytes() == data
        and authorization["pointer_sha256"] == sha(data)
        and authorization["previous_pointer_sha256"] == expected_sha,
    )
    final_checks()
    atomic_new(completion / "repair-pointer-authorization.json", encoded(authorization))
    fail("COMPLETION_PREVIOUS_POINTER_CHANGED", sha(target.read_bytes()) == expected_sha)
    fail("COMPLETION_CANDIDATE_CHANGED", candidate.read_bytes() == data)
    replace(candidate, target)  # Commit last; no required fallible operation follows.


def capture_verifier(
    root: Path, run: Path, identity: str, phase: str, argv: list[str], timeout: int
) -> subprocess.CompletedProcess[bytes]:
    fail(
        "VERIFIER_PHASE_INVALID",
        phase
        in {"main-checks", "preseal", "postseal", "independent-preseal", "independent-postseal"},
    )
    completion = root / ".local/verification/completions" / run.name
    no_links(completion)
    completion.mkdir(parents=True, exist_ok=True)
    context = {
        "schema": "cv-completion-context/v1",
        "run": run.relative_to(root).as_posix(),
        "source_digest": identity,
    }
    marker = completion / "context.json"
    if marker.exists():
        fail("COMPLETION_CONTEXT_MISMATCH", read_json(marker) == context)
    else:
        atomic_new(marker, encoded(context))
    folder = completion / "verifier-invocations" / (phase + "-" + new_run_id())
    no_links(folder)
    folder.mkdir(parents=True, exist_ok=False)
    invocation = {
        "schema": "cv-actual-verifier-invocation/v1",
        "phase": phase,
        "run": context["run"],
        "source_digest": identity,
        "argv": safe_argv(argv, root),
        "cwd": ".",
        "started_at": utc(),
        "timeout_seconds": timeout,
        "streams": "actual captured byte streams; no reconstructed output",
    }
    atomic_new(folder / "invocation.json", encoded(invocation))
    limits = policy(root)
    fail("VERIFIER_TIMEOUT_OUTSIDE_POLICY", 0 < timeout <= limits["command_timeout_seconds"])
    grace = limits["process_grace_seconds"]
    tree = OwnedTree()
    process: subprocess.Popen[bytes] | None = None
    timed_out = False
    spawn_hash = ""
    root_identity: dict[str, Any] | None = None
    try:
        with (
            (folder / "stdout").open("xb") as stdout_stream,
            (folder / "stderr").open("xb") as stderr_stream,
        ):
            process = subprocess.Popen(  # noqa: S603 - trusted host, source-bound argv over private pipe
                [sys.executable, "-B", str(Path(__file__).with_name("command_host.py"))],
                cwd=root,
                stdin=subprocess.PIPE,
                stdout=stdout_stream,
                stderr=stderr_stream,
                shell=False,
                creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP | 0x4) if os.name == "nt" else 0,
                start_new_session=os.name != "nt",
            )
            tree.bind(process)
            root_identity = process_identity(process.pid)
            fail(
                "VERIFIER_CREATION_IDENTITY_UNAVAILABLE",
                root_identity is not None and root_identity["running"] is True,
            )
            spawn = {
                "schema": "cv-owned-verifier-spawn/v1",
                "phase": phase,
                "run": context["run"],
                "source_digest": identity,
                "identity": root_identity,
                "at": utc(),
                "release": "after-ownership-before-command",
                "ownership": "windows-job" if os.name == "nt" else "process-group",
            }
            spawn_hash = sha(encoded(spawn))
            atomic_new(
                folder / "spawn.json",
                encoded(spawn),
            )
            pipe = process.stdin
            fail("VERIFIER_RELEASE_PIPE_MISSING", pipe is not None)
            if pipe is not None:
                pipe.write(encoded(argv))
                pipe.close()
            deadline = time.monotonic() + timeout
            while process.poll() is None or tree.active():
                if time.monotonic() >= deadline:
                    timed_out = True
                    break
                time.sleep(limits["poll_seconds"])
    finally:
        try:
            if process is not None and (process.poll() is None or tree.active()):
                tree.stop(process, grace)
            remaining = tree.members()
            empty = not remaining and not tree.active()
        finally:
            tree.close()
    fail("VERIFIER_TREE_NOT_FINISHED", empty)
    stdout = (folder / "stdout").read_bytes()
    stderr = (folder / "stderr").read_bytes()
    code = process.returncode if process is not None else None
    atomic_new(
        folder / "exit.json",
        encoded(
            {
                "schema": "cv-actual-verifier-exit/v1",
                "phase": phase,
                "run": context["run"],
                "source_digest": identity,
                "actual_exit_code": None if timed_out else code,
                "terminated_root_exit_code": code if timed_out else None,
                "timeout": timed_out,
                "stdout_sha256": sha(stdout),
                "stderr_sha256": sha(stderr),
                "finished_at": utc(),
                "owned_tree_exited": empty,
                "remaining_owned": remaining,
                "root_identity": root_identity,
                "spawn_sha256": spawn_hash,
            }
        ),
    )
    if timed_out:
        raise subprocess.TimeoutExpired(argv, timeout, output=stdout, stderr=stderr)
    fail("VERIFIER_EXIT_UNAVAILABLE", type(code) is int)
    return subprocess.CompletedProcess(argv, code if code is not None else -1, stdout, stderr)
