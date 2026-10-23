"""Configured bounds, closed destinations and a live registered child process."""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

from scripts.verification.core import (
    EvidenceError,
    encoded,
    policy,
    private_path,
    read_json,
)
from scripts.verification.processes import process_identity, writer_is_running
from scripts.verification.runner import close, execute
from scripts.verification.storage import publish_file


def test_closed_history_cannot_be_a_low_level_publication_root(tmp_path: Path) -> None:
    target = tmp_path / "docs/phases/evidence-08"
    target.mkdir(parents=True)
    with pytest.raises(EvidenceError, match="CLOSED_LEGACY_EVIDENCE"):
        publish_file(target, "new.json", b"bad", limit=100)
    assert list(target.iterdir()) == []


def test_private_runtime_output_cannot_alias_published_evidence(sandbox: dict[str, Any]) -> None:
    with pytest.raises(EvidenceError, match="PRIVATE_OUTPUT_MUST_BE_IGNORED_LOCAL"):
        private_path(sandbox["root"], Path("docs/phases/evidence-08/private.json"))
    assert private_path(sandbox["root"], Path(".local/private.json")).is_relative_to(
        sandbox["root"] / ".local"
    )


@pytest.mark.parametrize("invalid", [0, -1, True, "1000", float("inf"), 1.5])
def test_invalid_integrity_policy_is_rejected(sandbox: dict[str, Any], invalid: Any) -> None:
    path = sandbox["root"] / "infra/verification/policy.json"
    value = read_json(path)
    value["max_log_bytes"] = invalid
    path.write_bytes(encoded(value))
    with pytest.raises(EvidenceError, match="EVIDENCE_POLICY_INVALID"):
        policy(sandbox["root"])


def test_missing_integrity_policy_member_is_rejected(sandbox: dict[str, Any]) -> None:
    path = sandbox["root"] / "infra/verification/policy.json"
    value = read_json(path)
    del value["max_log_bytes"]
    path.write_bytes(encoded(value))
    with pytest.raises(EvidenceError, match="EVIDENCE_POLICY_INVALID"):
        policy(sandbox["root"])


def test_two_valid_log_limits_change_real_command_outcome(
    sandbox: dict[str, Any], make_run: Any
) -> None:
    path = sandbox["root"] / "infra/verification/policy.json"
    value = read_json(path)
    observed = []
    for limit in [1024, 2048]:
        value["max_log_bytes"] = limit
        path.write_bytes(encoded(value))
        run = make_run(
            [
                {
                    "id": "bounded",
                    "kind": "check",
                    "cwd": ".",
                    "argv": ["{python}", "-c", 'print("x"*1500)'],
                }
            ]
        )
        end = execute(run, run.spec["commands"][0])
        observed.append(end["status"])
        assert (run.folder / end["stdout"]["path"]).stat().st_size == min(
            limit, 1502 if os.name == "nt" else 1501
        )
    assert observed == ["resource-limit", "completed"]


@pytest.mark.parametrize("invalid", [0, -1, True, "10", float("inf"), 601])
def test_command_timeout_cannot_escape_the_central_process_bound(
    make_run: Any, invalid: Any
) -> None:
    run = make_run(
        [
            {
                "id": "invalid-timeout",
                "kind": "check",
                "cwd": ".",
                "timeout_seconds": invalid,
                "argv": ["{python}", "-c", "print('must not run')"],
            }
        ]
    )
    with pytest.raises(EvidenceError, match="COMMAND_TIMEOUT_OUTSIDE_POLICY"):
        execute(run, run.spec["commands"][0])
    assert not (run.folder / "commands").exists()


@contextmanager
def writer_barrier(run: Any, phase: str) -> Iterator[tuple[Any, Path, dict[str, Any]]]:
    """A stdout handshake holds the actual publisher at a declared publication boundary."""
    name, context, _ = run.command_context("small", 1)
    code = """
import json,os,sys
from scripts.verification import storage
from scripts.verification.processes import process_identity
child=storage.Child.from_environment()
phase=sys.argv[1]
original=storage.publish_file
def signal_ready():
    print(json.dumps({'identity':process_identity(os.getpid()),
                      'namespace':child.context['namespace'],'phase':phase}),flush=True)
def gated(root,name,content,**kwargs):
    if phase=='before-artifact' and name.endswith('/proof.json'):
        (root/(name+'.incomplete-controlled')).write_bytes(b'partial synthetic bytes')
        signal_ready();sys.stdin.buffer.read(1)
    if phase=='before-done' and name.endswith('/done.json'):
        signal_ready();sys.stdin.buffer.read(1)
    return original(root,name,content,**kwargs)
storage.publish_file=gated
child.json('proof.json',{'synthetic':True})
if phase=='after-done':signal_ready()
sys.stdin.buffer.read(1)
"""
    process = subprocess.Popen(  # noqa: S603 - fixed synthetic child, disposable fixture only
        # The base executable avoids a venv redirector: this PID is the publishing child.
        [str(vars(sys)["_base_executable"]), "-B", "-c", code, phase],
        cwd=run.root,
        env={**os.environ, "CV_EVIDENCE_CONTEXT": str(context)},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
        start_new_session=os.name != "nt",
    )
    try:
        incoming: queue.Queue[bytes] = queue.Queue()
        stdout = process.stdout
        assert stdout is not None
        reader = threading.Thread(target=lambda: incoming.put(stdout.readline()), daemon=True)
        reader.start()
        ready = json.loads(incoming.get(timeout=run.policy["process_grace_seconds"] + 5))
        reader.join(timeout=run.policy["process_grace_seconds"])
        assert not reader.is_alive()
        assert ready["namespace"] == name + "/artifacts/" and ready["phase"] == phase
        assert ready["identity"]["pid"] == process.pid
        assert ready["identity"] == process_identity(process.pid)
        assert writer_is_running(ready["identity"]) and process.poll() is None
        writers = list((run.folder / name / "artifacts/.writers").iterdir())
        assert len(writers) == 1
        writer = writers[0]
        assert read_json(writer / "start.json")["identity"] == ready["identity"]
        run.active_commands.discard(name)
        yield process, writer, ready
    finally:
        if process.poll() is None:
            process.communicate(input=b"xx", timeout=run.policy["process_grace_seconds"] + 5)
        else:
            process.communicate(timeout=run.policy["process_grace_seconds"] + 5)
        assert process.poll() is not None


def test_registered_child_still_alive_prevents_closure(make_run: Any) -> None:
    run = make_run()
    with writer_barrier(run, "after-done") as (_, writer, ready):
        done = read_json(writer / "done.json")
        assert done["completed"] is True and done["identity"] == ready["identity"]
        assert (writer.parent.parent / "proof.json").read_bytes() == encoded({"synthetic": True})
        assert writer_is_running(done["identity"])
        with pytest.raises(EvidenceError, match="WRITERS_STILL_ACTIVE"):
            close(run, b"live writer must prevent sealing")
        assert not (run.folder / "seal.json").exists()


def test_artifact_visible_before_done_refuses_closure(make_run: Any) -> None:
    run = make_run()
    with writer_barrier(run, "before-done") as (_, writer, _):
        assert (writer.parent.parent / "proof.json").exists()
        assert not (writer / "done.json").exists()
        with pytest.raises(EvidenceError, match="EVIDENCE_JSON_MISSING_OR_INVALID"):
            close(run, b"visible artifact alone is not completed publication")
        assert not (run.folder / "seal.json").exists()


@pytest.mark.parametrize("phase", ["before-artifact", "before-done"])
def test_interrupted_publication_refuses_closure(make_run: Any, phase: str) -> None:
    run = make_run()
    with writer_barrier(run, phase) as (process, writer, ready):
        assert not (writer / "done.json").exists()
        # Popen retains the exact handle; only this known barrier child is terminated.
        if writer_is_running(ready["identity"]):
            process.kill()
        process.wait(timeout=run.policy["process_grace_seconds"] + 5)
        assert not writer_is_running(ready["identity"])
        proof = writer.parent.parent / "proof.json"
        assert proof.exists() is (phase == "before-done")
        assert proof.with_name("proof.json.incomplete-controlled").exists() is (
            phase == "before-artifact"
        )
        with pytest.raises(EvidenceError, match="EVIDENCE_JSON_MISSING_OR_INVALID"):
            close(run, b"an interrupted publisher cannot be sealed")
        assert not (run.folder / "seal.json").exists()


@pytest.mark.parametrize("mutation", ["missing", "malformed", "wrong-identity", "not-completed"])
def test_invalid_writer_done_receipt_refuses_closure(make_run: Any, mutation: str) -> None:
    run = make_run()
    with writer_barrier(run, "after-done") as (_, writer, _):
        target = writer / "done.json"
        done = read_json(target)
        assert done["completed"] is True
        if mutation == "missing":
            target.unlink()
        elif mutation == "malformed":
            target.write_bytes(b"not-json")
        elif mutation == "wrong-identity":
            done["identity"]["created"] += "-different-creation"
            target.write_bytes(encoded(done))
        else:
            done["completed"] = False
            target.write_bytes(encoded(done))
        expected = (
            "EVIDENCE_JSON_MISSING_OR_INVALID"
            if mutation in {"missing", "malformed"}
            else "CHILD_WRITER_INCOMPLETE"
        )
        with pytest.raises(EvidenceError, match=expected):
            close(run, b"invalid completion cannot become publication success")
        assert not (run.folder / "seal.json").exists()
