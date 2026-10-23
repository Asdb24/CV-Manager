"""Actual filesystem and process publication failures on isolated temporary paths."""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from scripts.verification.baselines import create
from scripts.verification.core import (
    EvidenceError,
    baseline,
    contained,
    encoded,
    executable,
    read_json,
)
from scripts.verification.storage import Child, Coordinator, new_run_id, publish_file


def test_duplicate_snapshot_identifier_refused_without_new_baseline(
    sandbox: dict[str, Any],
) -> None:
    settings = read_json(sandbox["settings"])
    inventory = sandbox["external"] / settings["snapshot_id"] / "inventory.json"
    before = inventory.read_bytes()
    with pytest.raises(EvidenceError, match="BASELINE_SNAPSHOT_OCCUPIED"):
        create(
            sandbox["root"],
            sandbox["external"],
            sandbox["root"] / ".local/another.json",
            settings["snapshot_id"],
        )
    assert inventory.read_bytes() == before


def test_actual_windows_unwritable_baseline_is_refused(sandbox: dict[str, Any]) -> None:
    if os.name != "nt":
        pytest.skip("Windows ACL coverage requires Windows")
    destination = sandbox["tmp"] / "denied-external"
    destination.mkdir()
    identity = subprocess.check_output(  # noqa: S603 - fixed current-user SID query
        [executable("whoami"), "/user", "/fo", "csv", "/nh"], text=True
    )
    found = re.search(r"S-1-[0-9-]+", identity)
    assert found is not None
    sid = found.group()
    blocked = subprocess.run(  # noqa: S603 - exact disposable fixture and fixed executable
        [executable("icacls"), str(destination), "/deny", "*" + sid + ":(WD,AD)"],
        capture_output=True,
        check=False,
    )
    assert blocked.returncode == 0
    try:
        with pytest.raises(EvidenceError, match="BASELINE_DESTINATION_UNWRITABLE"):
            create(sandbox["root"], destination, sandbox["root"] / ".local/denied-settings.json")
    finally:
        restored = subprocess.run(  # noqa: S603 - exact disposable fixture and fixed executable
            [executable("icacls"), str(destination), "/remove:d", "*" + sid],
            capture_output=True,
            check=False,
        )
        assert restored.returncode == 0


def test_concurrent_coordinator_processes_cannot_reopen_one_run(
    make_run: Any, sandbox: dict[str, Any]
) -> None:
    seed = make_run()
    identity = new_run_id()
    code = (
        "from pathlib import Path;import sys;from scripts.verification.sto"
        'rage import Coordinator;Coordinator(Path(sys.argv[1]),"synthetic-'
        'test",sys.argv[2],"docs/verification-runs",Path(sys.argv[3]),"too'
        'ling-test","infra/verification/requirements.json")'
    )
    argv = [sys.executable, "-c", code, str(seed.root), identity, str(sandbox["settings"])]
    processes = [
        subprocess.Popen(  # noqa: S603 - identical disposable coordinator probes
            argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        )
        for _ in range(2)
    ]
    results = [p.communicate(timeout=30) for p in processes]
    assert sorted(p.returncode for p in processes) == [0, 1]
    assert any(b"RUN_ID_OCCUPIED" in err for _, err in results)


@pytest.mark.parametrize(
    "name",
    [
        "../escape",
        "/absolute",
        "C:/absolute",
        "a/../../b",
        "a\\b",
        "a/./b",
        "a//b",
        "a:",
        "trailing. ",
    ],
)
def test_unsafe_child_paths_refused(tmp_path: Path, name: str) -> None:
    with pytest.raises(EvidenceError):
        contained(tmp_path, name)


def test_publication_never_replaces_and_identical_is_read_only(tmp_path: Path) -> None:
    publish_file(tmp_path, "result.json", b"complete", limit=100)
    before = (tmp_path / "result.json").stat().st_mtime_ns
    with pytest.raises(EvidenceError, match="ARTIFACT_OCCUPIED"):
        publish_file(tmp_path, "result.json", b"truncated", limit=100)
    result = publish_file(tmp_path, "result.json", b"complete", identical=True, limit=100)
    assert result["identical_verified"] and (tmp_path / "result.json").read_bytes() == b"complete"
    assert (tmp_path / "result.json").stat().st_mtime_ns == before


def test_low_level_nested_root_cannot_bypass_a_parent_run_seal(tmp_path: Path) -> None:
    publish_file(tmp_path, "run.json", b"{}", limit=100)
    publish_file(tmp_path, "seal.json", b"{}", limit=100)
    with pytest.raises(EvidenceError, match="RUN_ALREADY_SEALED"):
        publish_file(tmp_path / "new-subdirectory", "late.json", b"bad", limit=100)
    assert not (tmp_path / "new-subdirectory").exists()


def test_occupied_corrupt_artifact_remains_unchanged(tmp_path: Path) -> None:
    (tmp_path / "receipt.json").write_bytes(b"corrupt but retained")
    with pytest.raises(EvidenceError, match="ARTIFACT_OCCUPIED"):
        publish_file(tmp_path, "receipt.json", b"new", identical=True, limit=100)
    assert (tmp_path / "receipt.json").read_bytes() == b"corrupt but retained"


def test_interrupted_publication_retains_partial_and_prior(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    publish_file(tmp_path, "prior.json", b"original", limit=100)

    def interrupted(*args: Any) -> None:
        raise OSError("synthetic interruption")

    monkeypatch.setattr(os, "link", interrupted)
    with pytest.raises(EvidenceError, match="EXCLUSIVE_PUBLICATION_FAILED"):
        publish_file(tmp_path, "later.json", b"new complete content", limit=100)
    assert (tmp_path / "prior.json").read_bytes() == b"original"
    assert not (tmp_path / "later.json").exists()
    assert [p.read_bytes() for p in tmp_path.glob(".incomplete-*")] == [b"new complete content"]


def test_concurrent_processes_have_one_winner(tmp_path: Path) -> None:
    code = (
        "from pathlib import Path;import sys;from scripts.verification.sto"
        "rage import publish_file;publish_file(Path(sys.argv[1]),'one.json"
        "',sys.argv[2].encode(),limit=100)"
    )
    processes = [
        subprocess.Popen(  # noqa: S603 - fixed synthetic child, disposable fixture only
            [sys.executable, "-c", code, str(tmp_path), value],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        for value in ["first", "second"]
    ]
    outputs = [p.communicate(timeout=20) for p in processes]
    assert sorted(p.returncode for p in processes) == [0, 1]
    assert (tmp_path / "one.json").read_bytes() in {b"first", b"second"}
    assert any(b"ARTIFACT_OCCUPIED" in stderr for _, stderr in outputs)


def test_missing_child_context_fails_before_writing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CV_EVIDENCE_CONTEXT", raising=False)
    with pytest.raises(EvidenceError, match="EVIDENCE_CONTEXT_REQUIRED"):
        Child.from_environment()


@pytest.mark.parametrize("owner", ["", "../phase-07", "Phase08", "/absolute"])
def test_missing_or_invalid_owner_refused(sandbox: dict[str, Any], owner: str) -> None:
    with pytest.raises(EvidenceError, match="OWNER_REQUIRED"):
        Coordinator(
            sandbox["root"],
            owner,
            new_run_id(),
            "docs/verification-runs",
            sandbox["settings"],
            "tooling-test",
            "unused.json",
        )


def test_legacy_output_root_refused(sandbox: dict[str, Any]) -> None:
    with pytest.raises(EvidenceError, match="EVIDENCE_ROOT_INVALID"):
        Coordinator(
            sandbox["root"],
            "synthetic-test",
            new_run_id(),
            "docs/phases/evidence-08",
            sandbox["settings"],
            "tooling-test",
            "unused.json",
        )


def test_duplicate_coordinator_run_id_refused(make_run: Any, sandbox: dict[str, Any]) -> None:
    run = make_run()
    with pytest.raises(EvidenceError, match="RUN_ID_OCCUPIED"):
        Coordinator(
            run.root,
            "synthetic-test",
            run.folder.name,
            "docs/verification-runs",
            sandbox["settings"],
            "tooling-test",
            "infra/verification/requirements.json",
        )


def test_child_cannot_finalize_or_escape_namespace(make_run: Any) -> None:
    run = make_run()
    _, context, _ = run.command_context("owned", 1)
    child = Child(context)
    child.json("proof.json", {"synthetic": True})
    with pytest.raises(EvidenceError, match="CHILD_CANNOT_FINALIZE"):
        child.finalize()
    with pytest.raises(EvidenceError):
        child.json("../../another/end.json", {})
    run.write("seal.json", {"synthetic_test_only": True})
    with pytest.raises(EvidenceError, match="RUN_ALREADY_SEALED"):
        child.json("late.json", {})


def test_external_baseline_corruption_is_not_refreshed(sandbox: dict[str, Any]) -> None:
    settings = read_json(sandbox["settings"])
    folder = sandbox["external"] / settings["snapshot_id"]
    copy = folder / "files/docs/phases/evidence-07/company-query-plans.json"
    copy.write_bytes(b"synthetic corruption of a disposable copy")
    before = copy.read_bytes()
    with pytest.raises(EvidenceError, match="BASELINE_BYTE_MISMATCH"):
        baseline(sandbox["root"], sandbox["settings"])
    assert copy.read_bytes() == before


def test_baseline_cannot_be_inside_worktree_or_reuse_settings(sandbox: dict[str, Any]) -> None:
    with pytest.raises(EvidenceError, match="BASELINE_INSIDE_WORKTREE"):
        create(sandbox["root"], sandbox["root"] / "bad", sandbox["root"] / ".local/new.json")
    with pytest.raises(EvidenceError, match="BASELINE_SETTINGS_OCCUPIED"):
        create(sandbox["root"], sandbox["external"], sandbox["settings"])


def test_external_baseline_requires_explicit_setting(sandbox: dict[str, Any]) -> None:
    missing = sandbox["root"] / ".local/missing.json"
    missing.write_bytes(encoded({"schema": "cv-evidence-settings/v1"}))
    with pytest.raises(EvidenceError, match="BASELINE_ROOT_REQUIRED"):
        baseline(sandbox["root"], missing)


def test_windows_junction_rejected_for_child_and_external_root(sandbox: dict[str, Any]) -> None:
    if os.name != "nt":
        pytest.skip("Windows junction coverage runs on the required Windows environment")
    link = sandbox["tmp"] / "alias"
    # Exact disposable fixture paths. No deletion/move, shell input or real protected-tree mutation.
    result = subprocess.run(  # noqa: S603 - exact disposable fixture and fixed executable
        [executable("cmd.exe"), "/d", "/c", "mklink", "/J", str(link), str(sandbox["root"])],
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    with pytest.raises(EvidenceError, match="EVIDENCE_REPARSE_FORBIDDEN"):
        contained(link, "source.py")
    with pytest.raises(EvidenceError, match="EVIDENCE_REPARSE_FORBIDDEN"):
        create(sandbox["root"], link / "outside-claim", sandbox["root"] / ".local/alias.json")
