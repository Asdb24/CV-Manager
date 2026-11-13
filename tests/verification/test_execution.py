"""Actual processes, failed/incomplete runs, separate verifier and disposable corruption."""

from __future__ import annotations

import json
import os
import stat
import time
from types import SimpleNamespace
from typing import Any

import pytest

from scripts.verification.core import EvidenceError, encoded, read_json
from scripts.verification.runner import close, execute, verifier_process
from scripts.verification.verify import inventory


def deadline_after_observable_marker(run: Any, ready: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """Synthetic functional clock: actual elapsed time starts after real readiness.

    The real coordinator and build limits are untouched. Missing readiness still
    cannot pass, and the outer actual command bounds the whole fixture.
    """
    from scripts.verification import runner

    real = time
    origin = real.monotonic()
    observed: float | None = None

    def elapsed() -> float:
        nonlocal observed
        now = real.monotonic()
        assert now - origin < run.policy["command_timeout_seconds"], "fixture readiness missing"
        if observed is None and ready():
            observed = now
        return origin + (now - observed if observed is not None else 0)

    monkeypatch.setattr(
        runner, "time", SimpleNamespace(monotonic=elapsed, sleep=real.sleep, time_ns=real.time_ns)
    )


def run_small(make_run: Any) -> Any:
    run = make_run()
    execute(run, run.spec["commands"][0])
    close(run, b"# Synthetic successful check\n")
    return run


def refresh_disposable_inventory(run: Any) -> None:
    (run.folder / "manifest.json").write_bytes(
        encoded(
            {
                "schema": "cv-artifact-manifest/v1",
                "exclusions": ["manifest.json", "seal.json"],
                "files": inventory(run.folder),
            }
        )
    )


def test_real_successful_run_uses_fresh_readonly_verifier(make_run: Any) -> None:
    run = run_small(make_run)
    before = {
        p.relative_to(run.folder).as_posix(): (p.read_bytes(), p.stat().st_mtime_ns)
        for p in run.folder.rglob("*")
        if p.is_file()
    }
    code, output = verifier_process(run, sealed=True)
    assert code == 0 and json.loads(output)["verified"]
    after = {
        p.relative_to(run.folder).as_posix(): (p.read_bytes(), p.stat().st_mtime_ns)
        for p in run.folder.rglob("*")
        if p.is_file()
    }
    assert after == before
    assert "git_dirty_metadata" in read_json(run.folder / "run.json")
    assert "normalized_results" in read_json(run.folder / "outcome.json")
    with pytest.raises(EvidenceError, match="RUN_ALREADY_SEALED"):
        close(run, b"cannot seal twice")


@pytest.mark.parametrize(
    "target", ["report", "inventory", "outcome", "seal", "profile", "missing-receipt"]
)
def test_separate_verifier_rejects_disposable_sealed_corruption(make_run: Any, target: str) -> None:
    run = run_small(make_run)
    if target == "report":
        (run.folder / "report.md").write_bytes(b"replaced")
    if target == "inventory":
        value = read_json(run.folder / "manifest.json")
        value["files"]["report.md"]["size"] = 999
        (run.folder / "manifest.json").write_bytes(encoded(value))
    if target == "outcome":
        value = read_json(run.folder / "outcome.json")
        value["accounting"]["groups"] = [{"unique_tests": 1000000}]
        (run.folder / "outcome.json").write_bytes(encoded(value))
        refresh_disposable_inventory(run)
    if target == "seal":
        value = read_json(run.folder / "seal.json")
        value["sealed_at"] = "manufactured"
        (run.folder / "seal.json").write_bytes(encoded(value))
    if target == "profile":
        value = read_json(run.folder / "run.json")
        value["environment"]["profile"] = "incompatible-profile"
        (run.folder / "run.json").write_bytes(encoded(value))
        refresh_disposable_inventory(run)
    if target == "missing-receipt":
        (run.folder / "commands/small/attempt-1/end.json").unlink()
    code, output = verifier_process(run, sealed=True)
    assert code != 0 and not json.loads(output)["verified"]


def test_verifier_reads_actual_read_only_output_without_repairing_it(make_run: Any) -> None:
    run = run_small(make_run)
    report = run.folder / "report.md"
    original = report.read_bytes()
    report.chmod(stat.S_IREAD)
    try:
        code, output = verifier_process(run, sealed=True)
        assert code == 0 and json.loads(output)["verified"]
        assert report.read_bytes() == original
    finally:
        report.chmod(stat.S_IREAD | stat.S_IWRITE)


def test_fake_zero_without_required_machine_report_fails(make_run: Any) -> None:
    run = make_run(
        [
            {
                "id": "fake",
                "kind": "test",
                "framework": "pytest",
                "raw_report": "raw/pytest.json",
                "cwd": ".",
                "argv": ["{python}", "-c", 'print("zero without tests")'],
            }
        ]
    )
    result = execute(run, run.spec["commands"][0])
    assert result["exit_code"] == 0
    with pytest.raises(EvidenceError, match="EVIDENCE_JSON_MISSING_OR_INVALID"):
        close(run, b"missing raw data must fail")
    assert not (run.folder / "seal.json").exists()


def test_removed_mandatory_test_id_cannot_be_hidden_by_a_passing_report(make_run: Any) -> None:
    from scripts.verification.core import encoded, sha

    raw = {
        "schema": "cv-pytest/v1",
        "suite": "synthetic",
        "collection": ["existing"],
        "collection_id": sha(encoded(["existing"])),
        "exitstatus": 0,
        "reports": [
            {"nodeid": "existing", "when": stage, "outcome": "passed", "wasxfail": False}
            for stage in ["setup", "call", "teardown"]
        ],
    }
    code = (
        "from scripts.verification.storage import Child;"
        + "Child.from_environment().json('raw/pytest.json',"
        + repr(raw)
        + ")"
    )
    run = make_run(
        [
            {
                "id": "missing-case",
                "kind": "test",
                "framework": "pytest",
                "raw_report": "raw/pytest.json",
                "required_test_ids": ["mandatory-case"],
                "cwd": ".",
                "argv": ["{python}", "-c", code],
            }
        ]
    )
    execute(run, run.spec["commands"][0])
    with pytest.raises(EvidenceError, match="PRESEAL_VERIFICATION_FAILED"):
        close(run, b"A passing remaining case cannot prove a removed mandatory case.")
    assert not (run.folder / "seal.json").exists()


def test_new_successful_run_does_not_modify_the_preceding_completed_run(make_run: Any) -> None:
    first = run_small(make_run)
    before = {
        p.relative_to(first.folder).as_posix(): p.read_bytes()
        for p in first.folder.rglob("*")
        if p.is_file()
    }
    second = run_small(make_run)
    assert second.folder != first.folder
    assert before == {
        p.relative_to(first.folder).as_posix(): p.read_bytes()
        for p in first.folder.rglob("*")
        if p.is_file()
    }


def test_nonzero_command_keeps_actual_logs_and_no_pass_seal(make_run: Any) -> None:
    run = make_run(
        [
            {
                "id": "nonzero",
                "kind": "check",
                "cwd": ".",
                "argv": [
                    "{python}",
                    "-c",
                    'import sys; print("actual failure output"); sys.exit(7)',
                ],
            }
        ]
    )
    end = execute(run, run.spec["commands"][0])
    assert end["exit_code"] == 7
    assert b"actual failure output" in (run.folder / end["stdout"]["path"]).read_bytes()
    with pytest.raises(EvidenceError, match="PRESEAL_VERIFICATION_FAILED"):
        close(run, b"Expected negative verifier fixture")
    assert read_json(run.folder / "outcome.json")["outcome"] == "FAIL"
    assert not (run.folder / "seal.json").exists()


def test_bounded_interruption_keeps_output_and_redacts_synthetic_sentinel(
    make_run: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    sentinel = "SYNTHETIC_SECRET_DO_NOT_EXPORT"
    monkeypatch.setenv("CV_EVIDENCE_REDACTION_SENTINELS", json.dumps([sentinel]))
    run = make_run(
        [
            {
                "id": "interrupted",
                "kind": "check",
                "cwd": ".",
                "timeout_seconds": 0.4,
                "argv": [
                    "{python}",
                    "-c",
                    "import json,os,time;"
                    "print(json.loads(os.environ['CV_EVIDENCE_REDACTION_SENTINELS'])[0],"
                    "flush=True);time.sleep(20)",
                ],
            }
        ]
    )

    def printed() -> bool:
        context_file = run.folder / "commands/interrupted/attempt-1/child-context.json"
        if not context_file.exists():
            return False
        context = read_json(context_file)
        stream = run.root / context["scratch_relative"] / "stdout.incomplete"
        return stream.exists() and sentinel.encode() in stream.read_bytes()

    deadline_after_observable_marker(run, printed, monkeypatch)
    end = execute(run, run.spec["commands"][0])
    output = (run.folder / end["stdout"]["path"]).read_bytes()
    assert end["status"] == "timeout" and end["exit_code"] != 0
    assert b"[REDACTED]" in output and sentinel.encode() not in output
    assert all(
        sentinel.encode() not in path.read_bytes()
        for path in run.folder.rglob("*")
        if path.is_file()
    )
    assert read_json(run.folder / "commands/interrupted/attempt-1/end.json")["baseline"][
        "unchanged"
    ]


def test_sensitive_argv_is_rejected_before_any_command_receipt(
    make_run: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    sentinel = "SYNTHETIC_SECRET_DO_NOT_EXPORT"
    monkeypatch.setenv("CV_EVIDENCE_REDACTION_SENTINELS", json.dumps([sentinel]))
    run = make_run(
        [
            {
                "id": "sensitive",
                "kind": "check",
                "cwd": ".",
                "argv": ["{python}", "-c", "print(" + repr(sentinel) + ")"],
            }
        ]
    )
    with pytest.raises(EvidenceError, match="SENSITIVE_COMMAND_ARGUMENT"):
        execute(run, run.spec["commands"][0])
    assert not (run.folder / "commands").exists()
    assert all(
        sentinel.encode() not in p.read_bytes() for p in run.folder.rglob("*") if p.is_file()
    )


@pytest.mark.parametrize("delay,timeout,expected", [(0.4, 5, "completed"), (20, 2, "timeout")])
def test_exited_parent_cannot_leave_an_unregistered_descendant_writer(
    make_run: Any, delay: float, timeout: float, expected: str
) -> None:
    from scripts.verification.core import contained
    from scripts.verification.processes import writer_is_running

    code = (
        "import time;from scripts.verification.storage import Child;"
        "from scripts.verification.processes import process_identity;"
        "import os;child=Child.from_environment();"
        "child.scratch('descendant-identity.json').write_text(__import__('json').dumps("
        "process_identity(os.getpid())));"
        f"time.sleep({delay});child.json('late.json',{{'finished':True}})"
    )
    # Parent exits immediately, before the descendant's first adapter publication.
    parent = "import subprocess,sys;subprocess.Popen([sys.executable,'-c'," + repr(code) + "])"
    run = make_run(
        [
            {
                "id": "descendants",
                "kind": "check",
                "cwd": ".",
                "timeout_seconds": timeout,
                "argv": ["{python}", "-c", parent],
            }
        ]
    )
    result = execute(run, run.spec["commands"][0])
    assert result["status"] == expected and result["process_tree_exited"]
    context = read_json(run.folder / "commands/descendants/attempt-1/child-context.json")
    identity = read_json(
        contained(run.root, context["scratch_relative"]) / "descendant-identity.json"
    )
    assert not writer_is_running(identity)
    late = run.folder / "commands/descendants/attempt-1/artifacts/late.json"
    assert late.exists() == (expected == "completed")
    if expected == "timeout":
        with pytest.raises(EvidenceError, match="PRESEAL_VERIFICATION_FAILED"):
            close(run, b"Timeout cannot seal as PASS.")
    else:
        close(run, b"Every descendant exited before export and seal.")


@pytest.mark.parametrize("link_kind", ["file-reparse-attribute", "directory-junction"])
def test_scratch_export_rejects_links_created_after_allocation(
    make_run: Any, link_kind: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from pathlib import Path

    # Only disposable sandbox paths are mutated. Windows junction needs no symlink privilege.
    code = (
        "from scripts.verification.storage import Child;from pathlib import Path;"
        "import subprocess,sys;child=Child.from_environment();"
        "outside=Path('.local/outside');outside.mkdir();"
        "(outside/'secret.txt').write_text('synthetic-outside-namespace');"
        "target=child.scratch('escape');"
    )
    if link_kind == "file-reparse-attribute":
        # File symlink creation is unavailable here (Windows privilege1314).
        # Simulate its lstat reparse flag while exercising the actual exporter.
        original_lstat = Path.lstat

        def flagged_lstat(path: Path, *args: Any, **kwargs: Any) -> Any:
            value = original_lstat(path, *args, **kwargs)
            if path.name == "escape":
                return SimpleNamespace(
                    st_mode=value.st_mode, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT
                )
            return value

        monkeypatch.setattr(Path, "lstat", flagged_lstat)
        code += "target.write_text('synthetic-outside-namespace')"
    elif os.name == "nt":
        code += (
            "subprocess.run(['cmd','/c','mklink','/J',str(target),str(outside.resolve())],"
            "check=True,capture_output=True)"
        )
    else:
        code += "target.symlink_to(outside.resolve(),target_is_directory=True)"
    run = make_run(
        [
            {
                "id": "escape",
                "kind": "check",
                "cwd": ".",
                "argv": ["{python}", "-c", code],
            }
        ]
    )
    with pytest.raises(EvidenceError, match="EVIDENCE_REPARSE_FORBIDDEN"):
        execute(run, run.spec["commands"][0])
    assert not (run.folder / "seal.json").exists()
    assert not any(
        b"synthetic-outside-namespace" in p.read_bytes()
        for p in (run.folder / "commands/escape/attempt-1/artifacts").rglob("*")
        if p.is_file()
    )


def test_source_mutation_during_command_is_detected(make_run: Any) -> None:
    run = make_run(
        [
            {
                "id": "mutation",
                "kind": "check",
                "cwd": ".",
                "argv": [
                    "{python}",
                    "-c",
                    'from pathlib import Path;Path("source.py").write_text("CHANGED = True")',
                ],
            }
        ]
    )
    end = execute(run, run.spec["commands"][0])
    assert end["exit_code"] == 0 and end["source_drift"]
    with pytest.raises(EvidenceError, match="SOURCE_CHANGED_BEFORE_CLOSURE"):
        close(run, b"cannot reuse source-mismatched result")


def test_another_process_cannot_close_the_creator_coordinator(
    make_run: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    run = make_run()
    monkeypatch.setattr(os, "getpid", lambda: run.pid + 1)
    with pytest.raises(EvidenceError, match="COORDINATOR_OWNERSHIP_REQUIRED"):
        run.assert_owner()
