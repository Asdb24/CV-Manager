"""scripts.verification.completion: the pointer commit, verifier capture and receipt checks.

Kept from the phase 10 verifier tests when that tooling was removed (14/12/2026): the module
is still used by the verification runner and by atomic_new's callers.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from scripts.verification.completion import (
    capture_verifier,
    check_verifier_receipts,
    commit_pointer,
)
from scripts.verification.core import EvidenceError, encoded, read_json, sha


def publication(tmp_path: Path) -> tuple[Path, Path, bytes, str, dict[str, Any]]:
    target = tmp_path / "STATUS.md"
    target.write_bytes(b"previous STOP\n")
    completion = tmp_path / "completion"
    completion.mkdir()
    data = b"new bounded PASS\n"
    before = sha(target.read_bytes())
    return (
        target,
        completion,
        data,
        before,
        {"pointer_sha256": sha(data), "previous_pointer_sha256": before},
    )


@pytest.mark.parametrize(
    "boundary",
    ["checks", "authorization", "replace", "previous", "candidate", "candidate-after-check"],
)
def test_commit_last_failure_keeps_previous_pointer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, boundary: str
) -> None:
    from scripts.verification import completion as module

    target, folder, data, before, authorization = publication(tmp_path)

    def checks() -> None:
        if boundary == "checks":
            raise OSError("controlled fresh-check failure")
        if boundary == "previous":
            target.write_bytes(b"concurrent STOP\n")
        if boundary == "candidate-after-check":
            (folder / "repair-pointer-candidate.md").write_bytes(b"substituted after checks")

    def replace(source: Path, destination: Path) -> None:
        raise OSError("controlled atomic replacement failure")

    if boundary == "authorization":

        def failed_new(path: Path, content: bytes) -> None:
            raise OSError("controlled authorization write failure")

        monkeypatch.setattr(module, "atomic_new", failed_new)
    if boundary == "candidate":
        authorization["pointer_sha256"] = "0" * 64
    with pytest.raises((EvidenceError, OSError)):
        commit_pointer(
            target,
            data,
            before,
            folder,
            authorization,
            checks,
            replace if boundary == "replace" else os.replace,
        )
    assert b"PASS" not in target.read_bytes()


def test_commit_last_success_has_no_fallible_work_after_replace(tmp_path: Path) -> None:
    target, folder, data, before, authorization = publication(tmp_path)
    observed = []

    def checks() -> None:
        observed.append("fresh-checks")

    def replace(source: Path, destination: Path) -> None:
        assert read_json(folder / "repair-pointer-authorization.json") == authorization
        observed.append("commit")
        source.replace(destination)

    commit_pointer(target, data, before, folder, authorization, checks, replace)
    assert observed == ["fresh-checks", "commit"] and target.read_bytes() == data


def test_actual_verifier_capture_keeps_streams_and_nonzero_exit(tmp_path: Path) -> None:
    settings = tmp_path / "infra/verification/policy.json"
    settings.parent.mkdir(parents=True)
    settings.write_bytes(
        (Path(__file__).resolve().parents[2] / "infra/verification/policy.json").read_bytes()
    )
    run = tmp_path / "docs/verification-runs/synthetic/actual-verifier"
    run.mkdir(parents=True)
    result = capture_verifier(
        tmp_path,
        run,
        "synthetic-source",
        "preseal",
        [
            sys.executable,
            "-B",
            "-c",
            "import sys;print('real stdout');print('real stderr',file=sys.stderr);sys.exit(7)",
        ],
        10,
    )
    assert result.returncode == 7
    folders = list(
        (tmp_path / ".local/verification/completions" / run.name / "verifier-invocations").iterdir()
    )
    assert len(folders) == 1
    folder = folders[0]
    receipt = read_json(folder / "exit.json")
    assert receipt["actual_exit_code"] == 7 and receipt["timeout"] is False
    assert receipt["owned_tree_exited"] is True and receipt["remaining_owned"] == []
    for name in ["stdout", "stderr"]:
        assert sha((folder / name).read_bytes()) == receipt[name + "_sha256"]
    assert b"real stdout" in (folder / "stdout").read_bytes()
    assert b"real stderr" in (folder / "stderr").read_bytes()


@pytest.mark.parametrize("mutation", ["phase", "source", "run", "manifest", "prebytes"])
def test_completion_refuses_mismatched_verifier_receipts(tmp_path: Path, mutation: str) -> None:
    folder = tmp_path / "run"
    folder.mkdir()
    completion = tmp_path / "completion"
    completion.mkdir()
    (folder / "manifest.json").write_bytes(encoded({"synthetic": "manifest"}))
    digest = sha((folder / "manifest.json").read_bytes())
    pre = {
        "verified": True,
        "outcome": "PASS",
        "source_digest": "source",
        "run": "run",
        "sealed": False,
        "manifest_sha256": digest,
    }
    post = {**pre, "sealed": True}
    original = encoded(pre)
    seal = {
        "outcome": "PASS",
        "manifest_sha256": digest,
        "preseal_verifier_output_sha256": sha(original),
    }
    if mutation == "phase":
        post["sealed"] = False
    elif mutation == "source":
        post["source_digest"] = "stale"
    elif mutation == "run":
        post["run"] = "substituted"
    elif mutation == "manifest":
        post["manifest_sha256"] = "0" * 64
    else:
        pre["additional"] = "changed preseal bytes"
    for name, value in [("preseal.json", pre), ("sealed.json", post)]:
        (completion / name).write_bytes(encoded(value))
    (folder / "seal.json").write_bytes(encoded(seal))
    with pytest.raises(EvidenceError):
        check_verifier_receipts(folder, completion, "run", "source")


def test_actual_verifier_timeout_closes_the_owned_tree(tmp_path: Path) -> None:
    settings = tmp_path / "infra/verification/policy.json"
    settings.parent.mkdir(parents=True)
    settings.write_bytes(
        (Path(__file__).resolve().parents[2] / "infra/verification/policy.json").read_bytes()
    )
    run = tmp_path / "docs/verification-runs/synthetic/timed-verifier"
    run.mkdir(parents=True)
    with pytest.raises(subprocess.TimeoutExpired):
        capture_verifier(
            tmp_path,
            run,
            "synthetic-source",
            "preseal",
            [sys.executable, "-B", "-c", "from threading import Event;Event().wait()"],
            1,
        )
    folder = next(
        (tmp_path / ".local/verification/completions" / run.name / "verifier-invocations").iterdir()
    )
    receipt = read_json(folder / "exit.json")
    assert receipt["timeout"] is True and receipt["actual_exit_code"] is None
    assert receipt["owned_tree_exited"] is True and receipt["remaining_owned"] == []
