"""Synthetic filesystem guards; real Next/build/browser proofs are separate commands."""

from __future__ import annotations

import copy
import os
import socket
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from scripts.prephase10_tooling import authored_readback, dependency_paths_readback
from scripts.verification import workspaces
from scripts.verification.core import EvidenceError, encoded, executable, read_json
from scripts.verification.runner import close, execute
from scripts.verification.storage import Child
from scripts.verification.workspaces import Workspace, listener_pids, workspace_policy

PROJECT = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def explicit_workspace_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_CONFIG_FILE", str(PROJECT / "infra/config/test.json"))
    monkeypatch.setenv("APP_PROFILE", "test")


def seed_inputs(sandbox: dict[str, Any]) -> None:
    root = sandbox["root"]
    content = {
        "package.json": encoded(
            {"name": "synthetic-copy-fixture", "private": True, "type": "module"}
        ),
        "package-lock.json": encoded({"lockfileVersion": 3, "packages": {}}),
        "tsconfig.base.json": encoded({"compilerOptions": {"strict": True, "noEmit": True}}),
        "scripts/config.mjs": (PROJECT / "scripts/config.mjs").read_bytes(),
        "apps/web/next-env.d.ts": b'/// <reference types="next" />\n',
        "apps/web/tsconfig.json": encoded({"extends": "../../tsconfig.base.json"}),
        "apps/web/app/page.tsx": b"export default function Page(){return <p>synthetic</p>;}\n",
        "packages/ui/package.json": encoded({"name": "@cv/ui"}),
        "packages/ui/src/index.tsx": b"export const synthetic = true;\n",
        "packages/api-client/package.json": encoded({"name": "@cv/api-client"}),
        "packages/api-client/src/public.ts": b"export const synthetic = true;\n",
        "node_modules/installed/data.js": b"synthetic dependency data, never executed\n",
        workspaces.POLICY: (PROJECT / workspaces.POLICY).read_bytes(),
    }
    for name, raw in content.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)


def child_for(run: Any) -> Child:
    _, context, _ = run.command_context("small", 1)
    return Child(context)


@pytest.mark.parametrize(
    "added",
    [
        "apps/web/app/unadmitted/page.tsx",
        "packages/ui/extra.d.ts",
        "node_modules/@cv/ui/src/hidden.tsx",
        "node_modules/@cv/api-client/src/hidden.ts",
        "scripts/postcss.config.mjs",
        "extra/tsconfig.json",
        "additional-root.d.ts",
    ],
)
def test_added_authored_file_is_rejected_by_runtime_and_independent_reader(
    sandbox: dict[str, Any], make_run: Any, added: str
) -> None:
    seed_inputs(sandbox)
    child = child_for(make_run())
    workspace = Workspace.create(child)
    added_file = workspace.folder / added
    added_file.parent.mkdir(parents=True, exist_ok=True)
    added_file.write_bytes(b"export const unadmitted = true;\n")
    with pytest.raises(EvidenceError, match="WORKSPACE_AUTHORED_PATH_SET_CHANGED"):
        workspace.check_inputs()
    with pytest.raises(EvidenceError, match="PRE10_AUTHORED_PATH_SET_CHANGED"):
        authored_readback(workspace.folder, set(workspace.record["physical_copies"]))
    assert not (child.folder / "seal.json").exists()


def test_declared_generated_roots_do_not_hide_extra_authored_files(
    sandbox: dict[str, Any], make_run: Any
) -> None:
    seed_inputs(sandbox)
    workspace = Workspace.create(child_for(make_run()))
    for name in [
        "apps/web/.next/types/generated.d.ts",
        "generated-history/step-1/.next/types/generated.d.ts",
    ]:
        path = workspace.folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"synthetic generated type\n")
    workspace.check_inputs()
    authored_readback(workspace.folder, set(workspace.record["physical_copies"]))
    extra = workspace.folder / "apps/web/app/another.d.ts"
    extra.write_bytes(b"export const extra = true;\n")
    with pytest.raises(EvidenceError, match="WORKSPACE_AUTHORED_PATH_SET_CHANGED"):
        workspace.check_inputs()


def test_added_installed_type_is_refused_by_final_dependency_set_guard(
    sandbox: dict[str, Any], make_run: Any
) -> None:
    seed_inputs(sandbox)
    workspace = Workspace.create(child_for(make_run()))
    expected = set(workspace.record["dependencies"]) | {
        n for n in workspace.record["physical_copies"] if n.startswith("node_modules/")
    }
    dependency_paths_readback(workspace.folder, expected)
    extra = workspace.folder / "node_modules/@types/unadmitted/index.d.ts"
    extra.parent.mkdir(parents=True)
    extra.write_bytes(b"declare const unadmitted: true;\n")
    with pytest.raises(EvidenceError, match="PRE10_DEPENDENCY_PATH_SET_CHANGED"):
        dependency_paths_readback(workspace.folder, expected)


@pytest.mark.parametrize("mutation", ["policy", "configuration", "profile", "copies", "hash"])
def test_substituted_workspace_admission_fails_closed(
    sandbox: dict[str, Any], make_run: Any, mutation: str
) -> None:
    seed_inputs(sandbox)
    child = child_for(make_run())
    workspace = Workspace.create(child)
    record = copy.deepcopy(workspace.record)
    if mutation == "policy":
        record["policy_sha256"] = "0" * 64
    elif mutation == "configuration":
        record["configuration_sha256"] = "0" * 64
    elif mutation == "profile":
        record["application_profile"] = "substituted"
    elif mutation == "copies":
        record["physical_copies"].pop("apps/web/app/page.tsx")
    else:
        record["physical_copies"]["scripts/config.mjs"]["sha256"] = "0" * 64
    with pytest.raises(EvidenceError):
        Workspace(child, workspace.folder, record)
    assert not (child.folder / "seal.json").exists()


def test_interrupted_copy_retains_partial_private_tree_without_admission(
    sandbox: dict[str, Any], make_run: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    seed_inputs(sandbox)
    child = child_for(make_run())
    original = (sandbox["root"] / "apps/web/next-env.d.ts").read_bytes()
    real = workspaces.copy_exact
    calls = 0

    def interrupted(source_file: Path, target: Path, expected: str) -> None:
        nonlocal calls
        calls += 1
        real(source_file, target, expected)
        if calls == 2:
            raise KeyboardInterrupt("controlled interruption between actual copied files")

    monkeypatch.setattr(workspaces, "copy_exact", interrupted)
    with pytest.raises(KeyboardInterrupt):
        Workspace.create(child)
    assert calls == 2
    assert (sandbox["root"] / "apps/web/next-env.d.ts").read_bytes() == original
    assert not list(child.folder.glob("**/admission.json"))
    assert list((sandbox["root"] / ".local/verification-workspaces").rglob("next-env.d.ts"))
    assert not (child.folder / "seal.json").exists()


def test_physical_workspace_with_spaces_preserves_originals(
    sandbox: dict[str, Any],
    make_run: Any,
) -> None:
    seed_inputs(sandbox)
    run = make_run()
    child = child_for(run)
    before = {
        n: (sandbox["root"] / n).read_bytes()
        for n in run.source["files"]
        if (sandbox["root"] / n).is_file()
    }
    workspace = Workspace.create(child)
    assert "web workspace " in str(workspace.folder)
    assert workspace.record["links_into_protected_originals"] is False
    assert workspace.record["dependency_bytes"] > 0
    assert not (workspace.app / ".next").exists()
    for name, raw in before.items():
        assert (sandbox["root"] / name).read_bytes() == raw
    target = workspace.folder / "node_modules/@cv/ui/src/index.tsx"
    assert target.stat().st_nlink == 1
    target.write_bytes(b"changed only in disposable copy")
    assert (sandbox["root"] / "packages/ui/src/index.tsx").read_bytes() != target.read_bytes()
    with pytest.raises(EvidenceError, match="WORKSPACE_STAGED_AUTHORED_CHANGED"):
        workspace.check_inputs()


@pytest.mark.parametrize("limit", [16, 32])
def test_two_valid_copy_bounds_execute_actual_physical_copy(
    sandbox: dict[str, Any],
    make_run: Any,
    limit: int,
) -> None:
    seed_inputs(sandbox)
    path = sandbox["root"] / workspaces.POLICY
    value = read_json(path)
    value["max_dependency_files"] = limit
    path.write_bytes(encoded(value))
    workspace = Workspace.create(child_for(make_run()))
    assert len(workspace.record["dependencies"]) == 1
    assert (workspace.folder / "node_modules/installed/data.js").is_file()


@pytest.mark.parametrize("workers", [1, 2])
def test_bounded_copy_workers_preserve_all_bytes_and_owned_paths(
    sandbox: dict[str, Any], make_run: Any, workers: int
) -> None:
    seed_inputs(sandbox)
    root = sandbox["root"]
    for index in range(70):
        (root / "node_modules/installed" / f"file-{index}.txt").write_bytes(
            f"synthetic worker data {index}".encode()
        )
    path = root / workspaces.POLICY
    value = read_json(path)
    value.update(max_copy_workers=workers, copy_batch_files=4, parallel_copy_min_files=2)
    path.write_bytes(encoded(value))
    workspace = Workspace.create(child_for(make_run()))
    assert len(workspace.record["dependencies"]) == 71
    assert workspace.record["copy_execution"]["method"] == (
        "serial" if workers == 1 else "bounded-process-pool"
    )
    for name, expected in workspace.record["dependencies"].items():
        assert (workspace.folder / name).read_bytes() == (root / name).read_bytes()
        assert (workspace.folder / name).stat().st_nlink == 1
        assert (workspace.folder / name).stat().st_size == expected["size"]


def test_real_copy_worker_refuses_a_redirected_inner_output_directory(
    sandbox: dict[str, Any], make_run: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    seed_inputs(sandbox)
    root = sandbox["root"]
    outside = sandbox["tmp"] / "outside-copy-worker"
    outside.mkdir()
    marker = outside / "marker.txt"
    marker.write_bytes(b"must remain exact")
    path = root / workspaces.POLICY
    settings = read_json(path)
    settings.update(max_copy_workers=2, copy_batch_files=1, parallel_copy_min_files=1)
    path.write_bytes(encoded(settings))

    def redirected(*args: Any, **kwargs: Any) -> Any:
        folder = Path(kwargs["initargs"][1])
        target = folder / "node_modules/installed"
        if os.name == "nt":
            subprocess.run(  # noqa: S603 - exact synthetic junction; no deletion or shell text
                [executable("cmd"), "/c", "mklink", "/J", str(target), str(outside)],
                check=True,
                capture_output=True,
                shell=False,
            )
        else:
            target.symlink_to(outside, target_is_directory=True)
        return ProcessPoolExecutor(*args, **kwargs)

    monkeypatch.setattr(workspaces, "ProcessPoolExecutor", redirected)
    child = child_for(make_run())
    with pytest.raises(EvidenceError, match="WORKSPACE_OUTPUT_REDIRECTED"):
        Workspace.create(child)
    assert marker.read_bytes() == b"must remain exact"
    assert not (outside / "data.js").exists()
    assert not list(child.folder.glob("**/admission.json"))
    assert not (child.folder / "seal.json").exists()


@pytest.mark.parametrize(
    "field,value",
    [
        ("max_copy_workers", 3),
        ("copy_batch_files", 0),
        ("copy_batch_files", 65),
        ("parallel_copy_min_files", True),
    ],
)
def test_invalid_copy_worker_policy_fails_closed(
    sandbox: dict[str, Any], field: str, value: Any
) -> None:
    seed_inputs(sandbox)
    path = sandbox["root"] / workspaces.POLICY
    settings = read_json(path)
    settings[field] = value
    path.write_bytes(encoded(settings))
    with pytest.raises(EvidenceError, match="WORKSPACE_POLICY_INVALID"):
        workspace_policy(sandbox["root"])


@pytest.mark.parametrize("value", [None, 0, True, "100"])
def test_missing_invalid_copy_bounds_fail_explicitly(sandbox: dict[str, Any], value: Any) -> None:
    seed_inputs(sandbox)
    path = sandbox["root"] / workspaces.POLICY
    policy = read_json(path)
    if value is None:
        del policy["max_dependency_files"]
    else:
        policy["max_dependency_files"] = value
    path.write_bytes(encoded(policy))
    with pytest.raises(EvidenceError, match="WORKSPACE_POLICY_INVALID"):
        workspace_policy(sandbox["root"])


@pytest.mark.parametrize("mutation", ["source", "selected-inputs", "folder"])
def test_substituted_or_stale_workspace_binding_is_refused(
    sandbox: dict[str, Any],
    make_run: Any,
    mutation: str,
) -> None:
    seed_inputs(sandbox)
    child = child_for(make_run())
    workspace = Workspace.create(child)
    record = copy.deepcopy(workspace.record)
    if mutation == "source":
        record["source_digest"] = "0" * 64
    elif mutation == "selected-inputs":
        record["selected_inputs"].pop("apps/web/app/page.tsx")
    else:
        record["folder"] = "."
    expected = {
        "source": "WORKSPACE_ADMISSION_MISMATCH",
        "selected-inputs": "WORKSPACE_SELECTED_INPUTS_MISMATCH",
        "folder": "WORKSPACE_LOCATION_MISMATCH",
    }[mutation]
    with pytest.raises(EvidenceError, match=expected):
        Workspace(child, workspace.folder, record)


def test_occupied_output_is_not_reused_or_overwritten(
    sandbox: dict[str, Any],
    make_run: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seed_inputs(sandbox)
    child = child_for(make_run())
    workspace = Workspace.create(child)
    marker = workspace.folder / "keep.txt"
    marker.write_bytes(b"occupied-owned-output")
    monkeypatch.setattr(workspaces, "new_run_id", lambda: workspace.record["id"])
    with pytest.raises(EvidenceError, match="WORKSPACE_OUTPUT_OCCUPIED"):
        Workspace.create(child)
    assert marker.read_bytes() == b"occupied-owned-output"


def test_redirected_workspace_root_cannot_write_protected_originals(
    sandbox: dict[str, Any],
    make_run: Any,
) -> None:
    seed_inputs(sandbox)
    child = child_for(make_run())
    outside = sandbox["tmp"] / "protected originals"
    outside.mkdir()
    marker = outside / "keep.txt"
    marker.write_bytes(b"must remain exact")
    link = sandbox["root"] / ".local/verification-workspaces"
    subprocess.run(  # noqa: S603 - exact disposable junction fixture; no shell interpolation
        [executable("cmd"), "/c", "mklink", "/J", str(link), str(outside)],
        check=True,
        capture_output=True,
    )
    with pytest.raises(EvidenceError, match="EVIDENCE_REPARSE_FORBIDDEN"):
        Workspace.create(child)
    assert list(outside.iterdir()) == [marker] and marker.read_bytes() == b"must remain exact"


def test_unknown_dependency_junction_is_refused(sandbox: dict[str, Any], make_run: Any) -> None:
    seed_inputs(sandbox)
    outside = sandbox["tmp"] / "outside dependencies"
    outside.mkdir()
    link = sandbox["root"] / "node_modules/redirected"
    subprocess.run(  # noqa: S603 - exact disposable junction, never a real dependency directory
        [executable("cmd"), "/c", "mklink", "/J", str(link), str(outside)],
        check=True,
        capture_output=True,
    )
    with pytest.raises(EvidenceError, match="WORKSPACE_DEPENDENCY_REPARSE_FORBIDDEN"):
        Workspace.create(child_for(make_run()))
    assert not list(outside.iterdir())


def test_zero_tool_exit_without_generated_files_is_refused(
    sandbox: dict[str, Any],
    make_run: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seed_inputs(sandbox)
    workspace = Workspace.create(child_for(make_run()))
    monkeypatch.setattr(
        Workspace,
        "_finite_owned",
        lambda *args, **kwargs: {
            "actual_root_exit_code": 0,
            "status": "completed",
            "remaining_owned": [],
        },
    )
    with pytest.raises(EvidenceError, match="WORKSPACE_GENERATED_TYPES_MISSING"):
        workspace.finite("build")


def test_stale_generated_output_cannot_qualify_a_new_operation(
    sandbox: dict[str, Any],
    make_run: Any,
) -> None:
    seed_inputs(sandbox)
    workspace = Workspace.create(child_for(make_run()))
    path = workspace.app / ".next/types"
    path.mkdir(parents=True)
    (path / "routes.d.ts").write_bytes(b"stale synthetic types")
    with pytest.raises(EvidenceError, match="WORKSPACE_OUTPUT_OCCUPIED"):
        workspace.finite("build")


def test_authored_page_edit_during_staged_command_still_causes_source_drift(
    sandbox: dict[str, Any],
    make_run: Any,
) -> None:
    seed_inputs(sandbox)
    code = (
        "from pathlib import Path;from scripts.verification.storage import Child;"
        "from scripts.verification.workspaces import Workspace;"
        "w=Workspace.create(Child.from_environment());"
        "Path('apps/web/app/page.tsx').write_text('changed authored page');w.check_inputs()"
    )
    run = make_run(
        [{"id": "authored-edit", "kind": "check", "cwd": ".", "argv": ["{python}", "-c", code]}]
    )
    end = execute(run, run.spec["commands"][0])
    assert end["exit_code"] != 0 and end["source_drift"] and end["process_tree_exited"]
    with pytest.raises(EvidenceError, match="SOURCE_CHANGED_BEFORE_CLOSURE"):
        close(run, b"Running in a copy cannot hide an original authored-source edit.")
    assert not (run.folder / "seal.json").exists()


def test_kernel_listener_owner_is_observed_without_reusing_a_server() -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        assert os.getpid() in listener_pids("127.0.0.1", listener.getsockname()[1])


@pytest.mark.parametrize("limit_kind", ["files", "bytes"])
@pytest.mark.parametrize("excess", [False, True])
def test_dependency_admission_enforces_exact_count_and_byte_bounds(
    sandbox: dict[str, Any], make_run: Any, limit_kind: str, excess: bool
) -> None:
    seed_inputs(sandbox)
    root = sandbox["root"]
    extra = root / "node_modules/installed/extra.js"
    extra.write_bytes(b"second synthetic dependency file\n")
    dependency_bytes = sum(
        path.stat().st_size for path in (root / "node_modules/installed").iterdir()
    )
    path = root / workspaces.POLICY
    value = read_json(path)
    value.update(max_dependency_files=2, max_dependency_bytes=dependency_bytes)
    key = "max_dependency_files" if limit_kind == "files" else "max_dependency_bytes"
    if excess:
        value[key] -= 1
    path.write_bytes(encoded(value))
    child = child_for(make_run())
    if excess:
        with pytest.raises(EvidenceError, match="WORKSPACE_DEPENDENCY_LIMIT"):
            Workspace.create(child)
        assert not list(child.folder.glob("**/admission.json"))
    else:
        workspace = Workspace.create(child)
        assert len(workspace.record["dependencies"]) == 2
        assert sum(row["size"] for row in workspace.record["dependencies"].values()) == (
            dependency_bytes
        )
        assert (workspace.folder / "node_modules/installed/extra.js").read_bytes() == (
            extra.read_bytes()
        )
