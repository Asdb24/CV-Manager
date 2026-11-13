"""Independent raw collection and commit-last failure boundaries in disposable folders."""

from __future__ import annotations

import copy
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from scripts.prephase10_tooling import (
    INPUTS,
    actual_invocations,
    bounded_map,
    exact_collection,
    review_binding,
    verifier_argv,
)
from scripts.verification.completion import (
    capture_verifier,
    check_verifier_receipts,
    commit_pointer,
)
from scripts.verification.core import EvidenceError, encoded, read_json, sha


def raw_pytest() -> dict[str, Any]:
    ids = ["synthetic::one", "synthetic::two"]
    return {
        "schema": "cv-pytest/v1",
        "collection": ids,
        "collection_id": sha(encoded(sorted(ids))),
        "reports": [
            {"nodeid": n, "when": w, "outcome": "passed"}
            for n in ids
            for w in ["setup", "call", "teardown"]
        ],
        "exitstatus": 0,
    }


def test_exact_current_collection_accepts_complete_raw() -> None:
    raw = raw_pytest()
    assert exact_collection(raw, "pytest", raw["collection"]) == {"passed": 2}


@pytest.mark.parametrize(
    "mutation", ["substitute", "missing", "duplicate", "failed", "skipped", "incomplete"]
)
def test_exact_collection_refuses_mutation(mutation: str) -> None:
    raw = raw_pytest()
    expected = copy.deepcopy(raw["collection"])
    if mutation == "substitute":
        expected[0] = "synthetic::replacement"
    elif mutation == "missing":
        expected.pop()
    elif mutation == "duplicate":
        expected.append(expected[0])
    elif mutation in {"failed", "skipped"}:
        raw["reports"][1]["outcome"] = mutation
    else:
        raw["reports"].pop()
    with pytest.raises(EvidenceError):
        exact_collection(raw, "pytest", expected)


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


@pytest.mark.parametrize(
    "mutation",
    [
        "valid",
        "missing",
        "duplicate",
        "source",
        "stream",
        "exit",
        "argv",
        "phase",
        "missing-spawn",
        "spawn-identity",
        "spawn-owner",
        "spawn-release",
        "spawn-run",
        "spawn-source",
        "spawn-phase",
        "spawn-hash",
    ],
)
def test_actual_invocations_recompute_external_exits_and_identity(
    tmp_path: Path, mutation: str
) -> None:
    run = tmp_path / "docs/verification-runs/synthetic/run"
    run.mkdir(parents=True)
    settings = tmp_path / INPUTS
    settings.parent.mkdir(parents=True)
    settings.write_bytes(encoded({"baseline_settings": ".local/settings.json"}))
    spec = {
        "independent_verifier": {
            "argv": [
                "{python}",
                "-B",
                "-m",
                "scripts.prephase10_tooling",
                "verify",
                "--run",
                "{run}",
            ]
        }
    }
    (tmp_path / "spec.json").write_bytes(encoded(spec))
    (run / "run.json").write_bytes(encoded({"requirements_path": "spec.json"}))
    completion = tmp_path / ".local/verification/completions/run"
    phases = {
        "main-checks": "main-checks.json",
        "preseal": "preseal.json",
        "postseal": "sealed.json",
        "independent-preseal": "independent-preseal.json",
        "independent-postseal": "independent-postseal.json",
    }
    for phase, name in phases.items():
        folder = completion / "verifier-invocations" / phase
        folder.mkdir(parents=True)
        context = {
            "phase": phase,
            "run": run.relative_to(tmp_path).as_posix(),
            "source_digest": "source",
        }
        raw = encoded(
            {
                "verified": True,
                "sealed": phase in {"postseal", "independent-postseal"},
                "source_digest": "source",
                "run": context["run"],
            }
        )
        (folder / "invocation.json").write_bytes(
            encoded({**context, "argv": verifier_argv(tmp_path, run, phase)})
        )
        (folder / "stdout").write_bytes(raw)
        (folder / "stderr").write_bytes(b"")
        spawn = {
            **context,
            "schema": "cv-owned-verifier-spawn/v1",
            "identity": {"pid": 101, "created": "123456789", "running": True},
            "ownership": "windows-job",
            "release": "after-ownership-before-command",
        }
        (folder / "spawn.json").write_bytes(encoded(spawn))
        (folder / "exit.json").write_bytes(
            encoded(
                {
                    **context,
                    "actual_exit_code": 0,
                    "owned_tree_exited": True,
                    "remaining_owned": [],
                    "timeout": False,
                    "stdout_sha256": sha(raw),
                    "stderr_sha256": sha(b""),
                    "root_identity": spawn["identity"],
                    "spawn_sha256": sha(encoded(spawn)),
                }
            )
        )
        (completion / name).write_bytes(raw)
    (run / "seal.json").write_bytes(
        encoded(
            {
                "independent_preseal_verifier_output_sha256": sha(
                    (completion / "independent-preseal.json").read_bytes()
                )
            }
        )
    )
    selected = completion / "verifier-invocations/postseal"
    if mutation == "missing":
        (selected / "invocation.json").unlink()
    elif mutation == "duplicate":
        import shutil

        shutil.copytree(selected, selected.with_name("duplicate-postseal"))
    elif mutation in {"source", "exit", "phase"}:
        file = selected / "exit.json"
        data = read_json(file)
        key = {"source": "source_digest", "exit": "actual_exit_code", "phase": "phase"}[mutation]
        data[key] = 5 if mutation == "exit" else "substituted"
        file.write_bytes(encoded(data))
    elif mutation == "stream":
        (selected / "stdout").write_bytes(b"substituted")
    elif mutation == "argv":
        file = selected / "invocation.json"
        data = read_json(file)
        data["argv"].append("--checkpoint")
        file.write_bytes(encoded(data))
    elif mutation == "missing-spawn":
        (selected / "spawn.json").unlink()
    elif mutation == "spawn-hash":
        file = selected / "exit.json"
        data = read_json(file)
        data["spawn_sha256"] = "0" * 64
        file.write_bytes(encoded(data))
    elif mutation.startswith("spawn-"):
        file = selected / "spawn.json"
        data = read_json(file)
        if mutation == "spawn-identity":
            data["identity"]["created"] = "different-process"
        else:
            key = {
                "spawn-owner": "ownership",
                "spawn-release": "release",
                "spawn-run": "run",
                "spawn-source": "source_digest",
                "spawn-phase": "phase",
            }[mutation]
            data[key] = "substituted"
        file.write_bytes(encoded(data))
        # Even a matching file hash cannot excuse wrong run/source/ownership metadata.
        exit_file = selected / "exit.json"
        exit_data = read_json(exit_file)
        exit_data["spawn_sha256"] = sha(file.read_bytes())
        exit_file.write_bytes(encoded(exit_data))
    if mutation == "valid":
        assert len(actual_invocations(tmp_path, run, "source")) == 5
    else:
        with pytest.raises(EvidenceError):
            actual_invocations(tmp_path, run, "source")


@pytest.mark.parametrize("mutation", ["valid", "wrong-run", "missing-run", "wrong-source", "open"])
def test_review_closure_is_bound_to_exact_run_and_source(mutation: str) -> None:
    review: dict[str, Any] = {
        "run": "current-run",
        "source_digest": "current-source",
        "reviewer_ids": ["the-one-reviewer"],
        "read_only": True,
        "outcome": "CLOSED",
        "confirmed_critical_or_high_open": [],
        "other_actionable_findings_open": [],
        "repairs_closed": ["AUD-01", "AUD-02", "AUD-03"],
    }
    if mutation == "wrong-run":
        review["run"] = "different-run-same-source"
    elif mutation == "missing-run":
        review.pop("run")
    elif mutation == "wrong-source":
        review["source_digest"] = "stale-source"
    elif mutation == "open":
        review["other_actionable_findings_open"] = ["unresolved-medium"]
    if mutation == "valid":
        review_binding(review, "current-run", "current-source")
    else:
        with pytest.raises(EvidenceError):
            review_binding(review, "current-run", "current-source")


def test_bounded_snapshot_reads_every_input_and_propagates_a_late_error() -> None:
    assert list(bounded_map(lambda n: n * 2, range(129), 4)) == [n * 2 for n in range(129)]

    def failed(n: int) -> int:
        if n == 97:
            raise OSError("controlled later batch read failure")
        return n

    with pytest.raises(OSError, match="later batch"):
        list(bounded_map(failed, range(129), 4))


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
