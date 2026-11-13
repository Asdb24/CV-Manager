"""Actual owned-job observations, explicit auxiliary cleanup and refusal boundaries."""

from __future__ import annotations

import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

from scripts.verification.command_process import OwnedTree
from scripts.verification.core import EvidenceError, encoded, read_json, sha
from scripts.verification.processes import process_identity, writer_is_running
from scripts.verification.runner import close, execute

from .test_execution import deadline_after_observable_marker


@contextmanager
def unrelated_process() -> Iterator[dict[str, Any]]:
    process = subprocess.Popen(  # noqa: S603 - one exact synthetic process, retained Popen handle
        [str(vars(sys)["_base_executable"]), "-B", "-c", "import sys;sys.stdin.buffer.read(1)"],
        stdin=subprocess.PIPE,
    )
    identity = process_identity(process.pid)
    assert identity is not None and identity["running"]
    try:
        yield identity
        assert writer_is_running(identity)
    finally:
        process.communicate(input=b"x", timeout=8)
        assert process.returncode == 0


def add_auxiliary_policy(sandbox: dict[str, Any], command: str) -> dict[str, str]:
    image = Path(str(vars(sys)["_base_executable"])).resolve()
    path = sandbox["root"] / "infra/verification/synthetic-auxiliary.json"
    path.write_bytes(
        encoded(
            {
                "schema": "cv-owned-auxiliary-policy/v1",
                "command": command,
                "reason": "Synthetic owned auxiliary; same-image unrelated process must survive.",
                "images": [{"path": str(image), "sha256": sha(image.read_bytes())}],
                "required_build_files": ["result.bin"],
            }
        )
    )
    return {"path": path.relative_to(sandbox["root"]).as_posix(), "sha256": sha(path.read_bytes())}


def test_diagnostic_failure_cannot_skip_owned_cleanup(
    make_run: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stopped = []
    original = OwnedTree.stop

    def stop(tree: OwnedTree, process: Any, grace: float) -> None:
        original(tree, process, grace)
        stopped.append(not tree.active())

    def failed_observation(tree: OwnedTree) -> list[dict[str, Any]]:
        raise EvidenceError("SYNTHETIC_DIAGNOSTIC_FAILURE")

    monkeypatch.setattr(OwnedTree, "stop", stop)
    monkeypatch.setattr(OwnedTree, "members", failed_observation)
    run = make_run(
        [
            {
                "id": "observation-failure",
                "kind": "check",
                "cwd": ".",
                "argv": ["{python}", "-c", "import time;time.sleep(20)"],
            }
        ]
    )
    with pytest.raises(EvidenceError, match="SYNTHETIC_DIAGNOSTIC_FAILURE"):
        execute(run, run.spec["commands"][0])
    spawn = read_json(run.folder / "commands/observation-failure/attempt-1/spawn.json")
    assert stopped == [True]
    assert not writer_is_running(spawn["root_identity"])
    assert not run.children and not (run.folder / "seal.json").exists()


@pytest.mark.parametrize("outcome", ["timeout", "cancelled"])
def test_lingering_owned_child_is_cleaned_without_touching_unrelated(
    make_run: Any,
    monkeypatch: pytest.MonkeyPatch,
    outcome: str,
) -> None:
    child = (
        "import os;from threading import Event;"
        "from scripts.verification.storage import Child;"
        "from scripts.verification.processes import process_identity;"
        "Child.from_environment().json('lingering-ready.json',process_identity(os.getpid()));"
        "Event().wait()"
    )
    parent = "import subprocess,sys;subprocess.Popen([sys.executable,'-c'," + repr(child) + "])"
    run = make_run(
        [
            {
                "id": "lingering",
                "kind": "check",
                "cwd": ".",
                "timeout_seconds": 1,
                "argv": ["{python}", "-c", parent],
            }
        ]
    )
    original = OwnedTree.active
    armed = outcome == "cancelled"
    observed_child: dict[str, Any] | None = None

    def interrupt_once(tree: OwnedTree) -> bool:
        nonlocal armed, observed_child
        active = original(tree)
        marker = run.folder / "commands/lingering/attempt-1/artifacts/lingering-ready.json"
        if active and observed_child is None and marker.exists():
            identity = read_json(marker)
            done = [read_json(p) for p in marker.parent.glob(".writers/*/done.json")]
            if any(d["completed"] is True and d["identity"] == identity for d in done):
                members = tree.members()
                assert writer_is_running(identity)
                assert identity["pid"] != tree.pid
                assert any(
                    m.get("identity") == identity and m["in_owned_job"] is True for m in members
                )
                observed_child = identity
        if armed and active and observed_child is not None:
            armed = False
            raise KeyboardInterrupt
        return active

    monkeypatch.setattr(OwnedTree, "active", interrupt_once)
    deadline_after_observable_marker(run, lambda: observed_child is not None, monkeypatch)
    with unrelated_process() as identity:
        end = execute(run, run.spec["commands"][0])
        assert end["status"] == outcome and end["process_tree_exited"]
        assert writer_is_running(identity)
    evidence = read_json(run.folder / end["process_diagnostics"]["path"])
    assert observed_child is not None and not writer_is_running(observed_child)
    assert evidence["root_exit_code"] == 0  # Parent finished before owned child cleanup.
    assert evidence["observations"][-1]["members"] == []
    assert evidence["auxiliary_actions"] == []
    assert any(x["phase"] == outcome + "-before-owned-cleanup" for x in evidence["observations"])
    with pytest.raises(EvidenceError, match="PRESEAL_VERIFICATION_FAILED"):
        close(run, b"A cancelled/timed-out tree is not an accepted build.")
    assert not (run.folder / "seal.json").exists()


def test_real_failing_next_invocation_is_not_completed_success(make_run: Any) -> None:
    project = Path(__file__).resolve().parents[2]
    run = make_run(
        [
            {
                "id": "invalid-next",
                "kind": "check",
                "cwd": ".",
                "argv": [
                    "node",
                    str(project / "node_modules/next/dist/bin/next"),
                    "--prephase10-invalid-option",
                ],
            }
        ]
    )
    end = execute(run, run.spec["commands"][0])
    assert end["exit_code"] != 0 and end["status"] == "completed"
    assert end["process_tree_exited"] and not end["source_drift"]
    assert (run.folder / end["stderr"]["path"]).stat().st_size > 0
    evidence = read_json(run.folder / end["process_diagnostics"]["path"])
    assert evidence["auxiliary_actions"] == []
    with pytest.raises(EvidenceError, match="PRESEAL_VERIFICATION_FAILED"):
        close(run, b"Actual nonzero tool exit remains failure.")


def test_expected_auxiliary_is_creation_and_job_bound(
    make_run: Any,
    sandbox: dict[str, Any],
) -> None:
    policy = add_auxiliary_policy(sandbox, "synthetic-build")
    image = str(vars(sys)["_base_executable"])
    parent = (
        "from pathlib import Path;import subprocess;"
        + "subprocess.Popen(["
        + repr(image)
        + ",'-B','-c','import time;time.sleep(20)']);"
        + "Path('result.bin').write_bytes(b'synthetic-built-artifact')"
    )
    run = make_run(
        [
            {
                "id": "synthetic-build",
                "kind": "check",
                "cwd": ".",
                "argv": ["{python}", "-c", parent],
                "owned_auxiliary_policy": policy,
            }
        ]
    )
    with unrelated_process() as identity:
        end = execute(run, run.spec["commands"][0])
        assert writer_is_running(identity)
    assert end["exit_code"] == 0 and end["status"] == "completed"
    evidence = read_json(run.folder / end["process_diagnostics"]["path"])
    assert len(evidence["auxiliary_actions"]) == 1
    action = evidence["auxiliary_actions"][0]
    assert action["actual_auxiliary_exit_code"] == 1 and action["root_exit_code"] == 0
    assert action["in_owned_job"] and action["handle_creation_matched"]
    assert action["build_outputs_before"] == action["build_outputs_after"]
    assert evidence["observations"][-1]["members"] == []
    assert not writer_is_running(action["identity"])


@pytest.mark.parametrize("wrong_creation", [False, True])
def test_auxiliary_stop_refuses_an_unrelated_process(wrong_creation: bool) -> None:
    tree = OwnedTree()
    image = Path(str(vars(sys)["_base_executable"])).resolve()
    try:
        with unrelated_process() as identity:
            selected = (
                {**identity, "created": identity["created"] + "-different"}
                if wrong_creation
                else identity
            )
            expected = "AUXILIARY_CREATION_MISMATCH" if wrong_creation else "AUXILIARY_NOT_OWNED"
            with pytest.raises(EvidenceError, match=expected):
                tree.stop_expected_auxiliary(selected, image, sha(image.read_bytes()), 3)
            assert writer_is_running(identity)
    finally:
        tree.close()


def test_auxiliary_policy_hash_drift_fails_before_command_registration(
    make_run: Any,
    sandbox: dict[str, Any],
) -> None:
    policy = add_auxiliary_policy(sandbox, "changed-policy")
    policy["sha256"] = "0" * 64
    run = make_run(
        [
            {
                "id": "changed-policy",
                "kind": "check",
                "cwd": ".",
                "argv": ["{python}", "-c", "print('must not run')"],
                "owned_auxiliary_policy": policy,
            }
        ]
    )
    with pytest.raises(EvidenceError, match="AUXILIARY_POLICY_CHANGED"):
        execute(run, run.spec["commands"][0])
    assert not (run.folder / "commands").exists()
