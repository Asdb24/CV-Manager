"""Repair-owned preservation and exact source-bound command adapters."""

from __future__ import annotations

import argparse
import json
import os
import stat
import subprocess
import sys
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from itertools import islice
from pathlib import Path
from queue import Empty, Queue
from threading import Thread
from typing import Any

from scripts.verification.core import (
    EvidenceError,
    baseline,
    command_argv,
    contained,
    encoded,
    fail,
    git,
    git_head,
    no_links,
    private_path,
    read_json,
    relative,
    safe_argv,
    sha,
    source,
    utc,
)
from scripts.verification.results import normalize
from scripts.verification.storage import Child, Coordinator, new_run_id
from scripts.verification.verify import verify as generic_verify
from scripts.verification.workspaces import PREFIXES, ROOT_FILES, WORKSPACE_LINKS

INPUTS = "infra/verification/prephase10-inputs.json"


def bounded_map[T, R](
    operation: Callable[[T], R], values: Iterable[T], workers: int
) -> Iterator[R]:
    """Bound pending futures while retaining every result/error in this snapshot."""
    fail("PRE10_INTEGRITY_WORKERS_INVALID", type(workers) is int and workers in {1, 2, 4})
    iterator = iter(values)
    with ThreadPoolExecutor(max_workers=workers) as executor:
        while batch := list(islice(iterator, workers * 8)):
            yield from executor.map(operation, batch)


def preservation(root: Path) -> dict[str, Any]:
    """Fresh reads per invocation; cache only ancestor checks in this one snapshot."""
    settings = read_json(root / INPUTS)
    workers = settings["integrity_read_workers"]
    fail("PRE10_INTEGRITY_WORKERS_INVALID", type(workers) is int and workers in {1, 2, 4})
    for name, digest in settings["private_pins"].items():
        fail("PRE10_PRIVATE_PIN_CHANGED:" + name, sha((root / name).read_bytes()) == digest)
    fail(
        "PRE10_BASELINE_SELECTOR_CHANGED",
        sha((root / settings["baseline_settings"]).read_bytes())
        == settings["baseline_settings_sha256"],
    )
    entry_file = root / settings["entry"]
    fail("PRE10_ENTRY_CHANGED", sha(entry_file.read_bytes()) == settings["entry_sha256"])
    entry = read_json(entry_file)
    fail(
        "PRE10_ACCEPTANCE_CHANGED",
        sha((root / settings["entry_acceptance"]).read_bytes())
        == settings["entry_acceptance_sha256"],
    )
    supplement = read_json(root / settings["migration_supplement"])
    outside = Path(entry["external"])
    fail("PRE10_BACKUP_INSIDE_REPOSITORY", not outside.resolve().is_relative_to(root.resolve()))
    checked: set[Path] = set()

    def raw(path: Path) -> bytes:
        ancestors = [] if path.parent in checked else [*reversed(path.parents)]
        for part in [*ancestors, path]:
            if part in checked:
                continue
            info = part.lstat()
            fail(
                "PRE10_REPARSE_FORBIDDEN",
                not part.is_symlink()
                and not (
                    getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                ),
            )
            checked.add(part)
        return path.read_bytes()

    fail("PRE10_EXTERNAL_ENTRY_CHANGED", raw(outside / "entry.json") == raw(entry_file))
    fail(
        "PRE10_EXTERNAL_SUPPLEMENT_CHANGED",
        raw(outside / "entry-migrations.json") == raw(root / settings["migration_supplement"]),
    )
    allowed = set(entry["allow_changed"])
    extra_copies = {}
    if "allowlist_supplement" in settings:
        addition_file = root / settings["allowlist_supplement"]
        fail(
            "PRE10_ALLOWLIST_SUPPLEMENT_CHANGED",
            sha(addition_file.read_bytes()) == settings["allowlist_supplement_sha256"],
        )
        addition = read_json(addition_file)
        extra_copies = addition["originals"]
        fail(
            "PRE10_ALLOWLIST_SUPPLEMENT_EXTERNAL_CHANGED",
            raw(outside / "allowlist-supplement.json") == raw(addition_file),
        )
        for name in addition["allow_changed"]:
            fail(
                "PRE10_ADDITIONAL_ORIGINAL_MISMATCH",
                addition["originals"][name] == entry["initial"][name],
            )
            fail(
                "PRE10_ADDITIONAL_ORIGINAL_COPY_CHANGED",
                sha(raw(outside / "files" / name)) == entry["initial"][name]["sha256"],
            )
        allowed.update(addition["allow_changed"])

    def check_original(item: tuple[str, Any]) -> None:
        name, expected = item
        path = root / name
        fail("PRE10_ENTRY_REMOVED:" + name, path.is_file())
        if name not in allowed:
            fail("PRE10_UNRELATED_BYTE_CHANGED:" + name, sha(raw(path)) == expected["sha256"])
            fail(
                "PRE10_UNRELATED_MTIME_CHANGED:" + name,
                path.stat().st_mtime_ns == expected["mtime_ns"],
            )

    copies = {
        **entry["copies"],
        **{n: entry["initial"][n] for n in supplement["files_sha256"]},
        **extra_copies,
    }

    def check_backup(item: tuple[str, Any]) -> None:
        name, expected = item
        fail(
            "PRE10_EXTERNAL_COPY_CHANGED:" + name,
            sha(raw(outside / "files" / name)) == expected["sha256"],
        )

    for _ in bounded_map(check_original, entry["initial"].items(), workers):
        pass
    for _ in bounded_map(check_backup, copies.items(), workers):
        pass
    for selected in settings["prior_runs"]:
        frozen = read_json(root / selected)
        folder = contained(root, frozen["run"])
        fail(
            "PRE10_PRIOR_RUN_FILE_SET_CHANGED",
            {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()}
            == set(frozen["files_sha256"]),
        )

        def check_prior(item: tuple[str, str], directory: Path = folder) -> None:
            name, digest = item
            fail("PRE10_PRIOR_RUN_CHANGED", sha(raw(directory / name)) == digest)

        for _ in bounded_map(check_prior, frozen["files_sha256"].items(), workers):
            pass
    current = source(root)
    additions = set(current["files"]) - set(entry["source"]["files"])
    fail("PRE10_UNADMITTED_SOURCE_ADDITION", additions.issubset(allowed))
    fail("PRE10_HEAD_CHANGED", git_head(root) == entry["head"])
    fail(
        "PRE10_INDEX_CHANGED",
        sha(raw(root / ".git/index"))
        == entry["raw_index_sha256"]
        == sha(raw(outside / "entry-index")),
    )
    fail(
        "PRE10_STAGED_CHANGED",
        sha((git(root, "ls-files", "--stage") + "\n").encode())
        == entry["staged_sha256"]
        == sha(raw(outside / "entry-staged.txt")),
    )
    before_exclude = raw(outside / "git-exclude-before")
    fail("PRE10_EXCLUSION_ORIGINAL_CHANGED", sha(before_exclude) == entry["exclude_sha256"])
    append = settings.get("exact_pointer_exclusion", "")
    fail(
        "PRE10_EXCLUSION_SCOPE_INVALID", append in {"", "/" + settings["generated_pointer"] + "\n"}
    )
    fail(
        "PRE10_EXCLUSION_CHANGED",
        raw(root / ".git/info/exclude") == before_exclude + append.encode(),
    )
    for name, digest in supplement["files_sha256"].items():
        fail("PRE10_MIGRATION_CHANGED", sha(raw(root / name)) == digest)
    protected = baseline(root, root / settings["baseline_settings"])
    fail("PRE10_BASELINE_IDENTITY_CHANGED", protected == entry["historical_baseline"])
    older = read_json(root / settings["older_external_inputs"])
    for name, digest in older["files"].items():
        path = Path(name)
        fail(
            "PRE10_OLDER_BACKUP_INSIDE_REPOSITORY",
            not path.resolve().is_relative_to(root.resolve()),
        )
        fail("PRE10_OLDER_EXTERNAL_CHANGED", sha(raw(path)) == digest)
    return {
        "entry_paths": len(entry["initial"]),
        "external_copies": len(copies),
        "older_external_files": len(older["files"]),
        "migrations": len(supplement["files_sha256"]),
        "head": entry["head"],
        "raw_index_sha256": entry["raw_index_sha256"],
        "staged_unchanged": True,
        "historical_baseline": protected,
        "historical_losses_restored": False,
        "fresh_source_digest": current["digest"],
    }


def wrapped(command: str) -> int:
    child = Child.from_environment()
    run = read_json(child.folder / "run.json")
    definition = child.root / run["requirements_path"]
    fail(
        "PRE10_COMMAND_DEFINITION_CHANGED",
        sha(definition.read_bytes()) == run["requirements_sha256"],
    )
    registration = read_json(child.folder / child.context["registration"])
    fail("PRE10_COMMAND_CONTEXT_MISMATCH", registration["command"] == command)
    rows = [row for row in read_json(definition)["commands"] if row["id"] == command]
    fail("PRE10_COMMAND_NOT_UNIQUE", len(rows) == 1)
    spec = rows[0]
    argv = command_argv({"argv": spec["wrapped_argv"]})
    sanitized = safe_argv(argv, child.root)
    before = preservation(child.root)
    child.json("preservation-before.json", before)
    started = utc()
    result = subprocess.run(  # noqa: S603 - exact hash-bound argv under the parent-owned tree
        argv,
        cwd=child.root,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        check=False,
        shell=False,
    )
    after = preservation(child.root)
    child.json("preservation-after.json", after)
    child.json(
        "wrapped-execution.json",
        {
            "schema": "prephase10-real-command/v1",
            "command": command,
            "argv": sanitized,
            "cwd": ".",
            "started_at": started,
            "finished_at": utc(),
            "actual_exit_code": result.returncode,
            "source_before": before["fresh_source_digest"],
            "source_after": after["fresh_source_digest"],
        },
    )
    return result.returncode


def workspace_matrix() -> int:
    from scripts.verification.workspaces import Workspace

    child = Child.from_environment()
    workspace = Workspace.create(child)
    sequence = ["dev", "build", "build", "dev", "dev", "build"]
    observed: list[dict[str, Any]] = []
    previous: dict[str, Any] | None = None
    for index, mode in enumerate(sequence, 1):
        label = f"step-{index}-{mode}"
        if previous is not None:
            archive = workspace.archive_generated(f"step-{index - 1}", previous["generated"])
            observed[-1]["archive"] = archive
        if mode == "dev":
            result = workspace.serve("dev", stop_after_ready=True, label=label)
            if not isinstance(result, dict):
                raise ValueError("PRE10_DEVELOPMENT_OBSERVATION_INVALID")
            fail(
                "PRE10_DEVELOPMENT_OBSERVATION_INVALID",
                result["ready_http_status"] == 200
                and result["termination"] == "requested-fixture-stop-after-real-ready"
                and result["remaining_owned"] == []
                and result["typecheck"]["actual_exit_code"] == 0,
            )
        else:
            result = workspace.finite("build", label=label)
            fail(
                "PRE10_BUILD_OBSERVATION_INVALID",
                result["actual_exit_code"] == 0
                and result["process"]["status"] == "completed"
                and result["process"]["remaining_owned"] == [],
            )
        observed.append({"order": index, "mode": mode, "label": label, "result": result})
        previous = result
    child.json(
        "workspace-matrix.json",
        {
            "schema": "prephase10-workspace-matrix/v1",
            "source_digest": workspace.record["source_digest"],
            "workspace_id": workspace.record["id"],
            "sequence": sequence,
            "observations": observed,
            "count_rule": "Six lifecycle observations, not six new browser or business cases.",
            "development_stop": (
                "Intentional interruption after actual HTTP/owned listener/types; "
                "raw root exit retained."
            ),
        },
    )
    return 0


def verifier_controls() -> int:
    """Actual separate CLI rejection plus raw copies; no mutation of prior evidence."""
    import copy

    child = Child.from_environment()
    inputs = read_json(child.root / INPUTS)
    controls = read_json(child.root / inputs["negative_inputs"])
    observed = []
    for index, (name, expected) in enumerate(controls["rejected_runs"].items(), 1):
        argv = [sys.executable, "-B", "-m", "scripts.prephase10_tooling", "verify", "--run", name]
        result = subprocess.run(  # noqa: S603 - fixed own read-only CLI and hash-bound run names
            argv,
            cwd=child.root,
            capture_output=True,
            check=False,
            shell=False,
        )
        data = json.loads(result.stdout)
        fail(
            "PRE10_NEGATIVE_VERIFIER_ACCEPTED",
            result.returncode == 1 and data == {"verified": False, "code": expected},
        )
        observed.append(
            {
                "run": name,
                "actual_exit_code": result.returncode,
                "stdout": data,
                "argv": safe_argv(argv, child.root),
                "stdout_bytes": child.publish(f"negative-cli/{index}/stdout", result.stdout),
                "stderr_bytes": child.publish(f"negative-cli/{index}/stderr", result.stderr),
            }
        )
    raw = read_json(child.root / controls["collection_raw"])
    expected_ids = raw["collection"]
    exact_collection(raw, "pytest", expected_ids)
    rejected = []
    for mutation in ["missing", "duplicate", "substituted", "incomplete"]:
        candidate = copy.deepcopy(raw)
        expected_ids = list(raw["collection"])
        if mutation == "missing":
            expected_ids.pop()
        elif mutation == "duplicate":
            expected_ids.append(expected_ids[0])
        elif mutation == "substituted":
            expected_ids[0] += "-substituted"
        else:
            candidate["reports"].pop()
        try:
            exact_collection(candidate, "pytest", expected_ids)
        except EvidenceError as error:
            rejected.append({"mutation": mutation, "rejection": str(error)})
        else:
            raise EvidenceError("PRE10_NEGATIVE_COLLECTION_ACCEPTED")
    child.json(
        "negative-verifier-controls.json",
        {
            "actual_cli": observed,
            "raw_copy_rejections": rejected,
            "prior_raw_unchanged_sha256": sha(
                (child.root / controls["collection_raw"]).read_bytes()
            ),
        },
    )
    return 0


def exact_collection(raw: dict[str, Any], framework: str, expected: list[str]) -> dict[str, int]:
    rows = normalize(framework, raw)
    fail(
        "PRE10_COLLECTION_SUBSTITUTED",
        {r["test_id"] for r in rows} == set(expected)
        and len(rows) == len(expected) == len(set(expected)),
    )
    statuses = Counter(r["status"] for r in rows)
    fail("PRE10_TEST_NOT_PASSED", dict(statuses) == {"passed": len(rows)})
    return dict(statuses)


def process_readback(folder: Path, end: dict[str, Any]) -> dict[str, Any]:
    record = read_json(contained(folder, end["process_diagnostics"]["path"]))
    fail(
        "PRE10_PROCESS_RECEIPT_CHANGED",
        sha(contained(folder, end["process_diagnostics"]["path"]).read_bytes())
        == end["process_diagnostics"]["sha256"],
    )
    fail(
        "PRE10_TREE_NOT_FINISHED",
        record["whole_tree_exited"] is True
        and record["status"] == "completed"
        and record["root_exit_code"] == 0
        and record["ownership"] == "windows-job"
        and record["limit_seconds"] == 600
        and record["observations"][-1]["phase"] == "owned-tree-finished"
        and record["observations"][-1]["members"] == [],
    )
    for observation in record["observations"]:
        fail(
            "PRE10_TIMED_OUT_COMMAND",
            observation["phase"]
            not in {
                "timeout-before-owned-cleanup",
                "cancelled-before-owned-cleanup",
                "resource-limit-before-owned-cleanup",
            },
        )
        for member in observation["members"]:
            if member.get("identity") is not None:
                fail(
                    "PRE10_PROCESS_SAMPLE_INVALID",
                    member["identity"]["pid"] == member["pid"],
                )
            fail(
                "PRE10_PROCESS_MEMBERSHIP_SOURCE_INVALID",
                member["membership"] == "kernel-owned-job-list",
            )
    # The actual owned Job empty receipt proves termination. Historic PIDs may now
    # belong to unrelated protected processes; querying them cannot strengthen it.
    return record


def generated_readback(stage: Path, expected: dict[str, Any], archive: Path | None = None) -> None:
    for name, identity in expected.items():
        relative(name)
        fail(
            "PRE10_GENERATED_LOCATION_INVALID",
            name == "apps/web/next-env.d.ts" or name.startswith("apps/web/.next/"),
        )
        path = stage / name if archive is None else archive / name.removeprefix("apps/web/")
        no_links(path)
        raw = path.read_bytes()
        fail(
            "PRE10_GENERATED_CHANGED",
            len(raw) == identity["size"] and sha(raw) == identity["sha256"],
        )
    fail(
        "PRE10_REQUIRED_GENERATED_MISSING",
        "apps/web/next-env.d.ts" in expected
        and any(n.endswith("/types/routes.d.ts") for n in expected)
        and any(n.endswith("/types/root-params.d.ts") for n in expected),
    )


def authored_readback(stage: Path, expected: set[str]) -> None:
    """Independent set calculation includes added files, not merely expected-file hashes."""
    actual: set[str] = set()
    for base in [stage, stage / "node_modules/@cv/ui", stage / "node_modules/@cv/api-client"]:
        no_links(base)
        pending = [base]
        while pending:
            directory = pending.pop()
            for item in directory.iterdir():
                no_links(item)
                name = item.relative_to(stage).as_posix()
                if item.is_dir():
                    if name not in {"node_modules", "apps/web/.next", "generated-history"}:
                        pending.append(item)
                elif item.is_file():
                    actual.add(name)
    fail("PRE10_AUTHORED_PATH_SET_CHANGED", actual == expected)


def dependency_paths_readback(stage: Path, expected: set[str]) -> None:
    actual: set[str] = set()
    base = stage / "node_modules"
    no_links(base)
    for current, dirs, names in os.walk(base, followlinks=False):
        directory = Path(current)
        attrs = directory.lstat()
        fail(
            "PRE10_STAGING_REPARSE",
            not stat.S_ISLNK(attrs.st_mode)
            and not (getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT),
        )
        for name in dirs:
            item = directory / name
            child_attrs = item.lstat()
            fail(
                "PRE10_STAGING_REPARSE",
                not stat.S_ISLNK(child_attrs.st_mode)
                and not (
                    getattr(child_attrs, "st_file_attributes", 0)
                    & stat.FILE_ATTRIBUTE_REPARSE_POINT
                ),
            )
        actual.update((directory / name).relative_to(stage).as_posix() for name in names)
    fail("PRE10_DEPENDENCY_PATH_SET_CHANGED", actual == expected)


def workspace_readback(
    root: Path, run: dict[str, Any], attempt: Path, originals: dict[str, Any]
) -> dict[str, Any]:
    context = read_json(attempt / "child-context.json")
    locations = list((attempt / "artifacts/workspaces").iterdir())
    fail("PRE10_WORKSPACE_SET_INVALID", len(locations) == 1 and locations[0].is_dir())
    admission = read_json(locations[0] / "admission.json")
    fail(
        "PRE10_WORKSPACE_POLICY_CHANGED",
        admission["schema"] == "cv-next-workspace/v1"
        and admission["policy_sha256"]
        == run["source"]["files"]["infra/verification/prephase10-workspaces.json"]
        and admission["lock_sha256"] == run["source"]["files"]["package-lock.json"]
        and admission["links_into_protected_originals"] is False
        and admission["generated"] == ["apps/web/next-env.d.ts", "apps/web/.next/"],
    )
    identity = admission["id"]
    expected_folder = (
        f".local/verification-workspaces/{run['owner']}/{run['run_id']}/"
        f"{attempt.parent.name}/{attempt.name}/web workspace {identity}"
    )
    fail(
        "PRE10_WORKSPACE_IDENTITY_MISMATCH",
        admission["source_digest"] == run["source"]["digest"]
        and admission["run"] == context["run_relative"]
        and admission["namespace"] == context["namespace"]
        and admission["folder"] == expected_folder
        and locations[0].name == identity
        and admission["configuration_sha256"]
        == run["environment"]["application_configuration_sha256"]
        and admission["application_profile"] == run["environment"]["application_profile"],
    )
    stage = contained(root, expected_folder)
    selected = {
        n: h for n, h in run["source"]["files"].items() if n.startswith(PREFIXES) or n in ROOT_FILES
    }
    fail("PRE10_STAGING_INPUT_SET_MISMATCH", admission["selected_inputs"] == selected)
    expected_paths = set(selected)
    expected_origins = {name: name for name in selected}
    for package in ["ui", "api-client"]:
        prefix = WORKSPACE_LINKS[package] + "/"
        expected_paths.update(
            "node_modules/@cv/" + package + "/" + n.removeprefix(prefix)
            for n in selected
            if n.startswith(prefix)
        )
        expected_origins.update(
            {
                "node_modules/@cv/" + package + "/" + n.removeprefix(prefix): n
                for n in selected
                if n.startswith(prefix)
            }
        )
    fail("PRE10_STAGING_COPY_SET_MISMATCH", set(admission["physical_copies"]) == expected_paths)
    authored_readback(stage, expected_paths)
    dependency_paths_readback(
        stage,
        set(admission["dependencies"])
        | {name for name in expected_paths if name.startswith("node_modules/")},
    )
    original = (root / "scripts/config.mjs").read_text(encoding="utf-8")
    start = original.index("export const python = path.join(")
    end = original.index(");", start) + 2
    derived = (
        original[:start]
        + "export const python = "
        + json.dumps(sys.executable)
        + ";"
        + original[end:]
    ).encode()
    for name, item in admission["physical_copies"].items():
        fail("PRE10_STAGING_ORIGIN_MISMATCH", item["source"] == expected_origins[name])
        expected = sha(derived) if name == "scripts/config.mjs" else selected[item["source"]]
        fail("PRE10_STAGING_COPY_HASH_MISMATCH", item["sha256"] == expected)
        if name == "apps/web/next-env.d.ts":
            continue
        path = contained(stage, name)
        raw = path.read_bytes()
        fail("PRE10_STAGED_AUTHORED_CHANGED", sha(raw) == expected and path.stat().st_nlink == 1)
    checked: set[Path] = set()
    workers = read_json(root / INPUTS)["integrity_read_workers"]
    fail("PRE10_INTEGRITY_WORKERS_INVALID", type(workers) is int and workers in {1, 2, 4})

    def directory(path: Path) -> None:
        if path in checked:
            return
        for part in [*reversed(path.parents), path]:
            if part in checked:
                continue
            attrs = part.lstat()
            fail(
                "PRE10_STAGING_REPARSE",
                not stat.S_ISLNK(attrs.st_mode)
                and not (
                    getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                ),
            )
            checked.add(part)

    def file_bytes(path: Path, *, physical: bool) -> bytes:
        directory(path.parent)
        attrs = path.lstat()
        fail(
            "PRE10_STAGING_REPARSE",
            not stat.S_ISLNK(attrs.st_mode)
            and not (getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT),
        )
        fail("PRE10_STAGING_HARDLINK", not physical or attrs.st_nlink == 1)
        return path.read_bytes()

    if not originals:
        installed: set[str] = set()
        for current, dirs, names in os.walk(root / "node_modules", followlinks=False):
            directory(Path(current))
            for name in list(dirs):
                path = Path(current) / name
                if path.is_symlink() or path.is_junction():
                    rel = path.relative_to(root).as_posix()
                    fail(
                        "PRE10_INSTALLED_REPARSE",
                        rel == "node_modules/@cv/" + name
                        and name in WORKSPACE_LINKS
                        and path.resolve() == (root / WORKSPACE_LINKS[name]).resolve(),
                    )
                    dirs.remove(name)
                elif name in {".cache", ".vite"}:
                    dirs.remove(name)
            installed.update((Path(current) / name).relative_to(root).as_posix() for name in names)
        fail("PRE10_DEPENDENCY_SET_CHANGED", installed == set(admission["dependencies"]))

        def original_row(name: str) -> tuple[str, dict[str, Any]]:
            relative(name)
            fail("PRE10_DEPENDENCY_PATH_INVALID", name.startswith("node_modules/"))
            raw = file_bytes(root / name, physical=False)
            return name, {"sha256": sha(raw), "size": len(raw)}

        originals["files"] = dict(bounded_map(original_row, sorted(installed), workers))
        originals["root"] = str(root)
        originals["lock_sha256"] = run["source"]["files"]["package-lock.json"]
    fail(
        "PRE10_INSTALLED_SNAPSHOT_MISMATCH",
        originals["root"] == str(root)
        and originals["lock_sha256"] == run["source"]["files"]["package-lock.json"]
        and originals["files"] == admission["dependencies"],
    )

    def staged_row(item: tuple[str, Any]) -> int:
        name, expected = item
        relative(name)
        fail("PRE10_DEPENDENCY_PATH_INVALID", name.startswith("node_modules/"))
        raw = file_bytes(stage / name, physical=True)
        fail(
            "PRE10_STAGED_DEPENDENCY_CHANGED",
            sha(raw) == expected["sha256"] and len(raw) == expected["size"],
        )
        return len(raw)

    total = sum(bounded_map(staged_row, admission["dependencies"].items(), workers))
    fail("PRE10_DEPENDENCY_ACCOUNTING_CHANGED", total == admission["dependency_bytes"])
    limits = read_json(root / "infra/verification/prephase10-workspaces.json")
    fail(
        "PRE10_DEPENDENCY_LIMIT_CHANGED",
        total <= limits["max_dependency_bytes"]
        and len(admission["dependencies"]) <= limits["max_dependency_files"],
    )
    return {"id": identity, "stage": stage, "location": locations[0], "admission": admission}


def independent_acceptance(root: Path, run_name: str, *, sealed: bool) -> dict[str, Any]:
    inputs = read_json(root / INPUTS)
    folder = contained(root, run_name)
    run = read_json(folder / "run.json")
    fail("PRE10_OWNER_INVALID", run["owner"] == "pre-phase-10-tooling-repair")
    verified = generic_verify(root, run_name, root / inputs["baseline_settings"], sealed=sealed)
    protected = preservation(root)
    spec = read_json(root / run["requirements_path"])
    fail(
        "PRE10_NONCANONICAL_REQUIREMENTS",
        run["requirements_path"] == "infra/verification/prephase10-acceptance.json",
    )
    fail(
        "PRE10_REQUIREMENTS_MISSING",
        set(spec["repair_requirements"]) == {"AUD-01", "AUD-02", "AUD-03"},
    )
    counts = {}
    originals: dict[str, Any] = {}
    workspaces = {}
    processes = {}
    for command in spec["commands"]:
        attempts = folder / "commands" / command["id"]
        fail("PRE10_DUPLICATE_ATTEMPT", {p.name for p in attempts.iterdir()} == {"attempt-1"})
        attempt = attempts / "attempt-1"
        end = read_json(attempt / "end.json")
        wrapped = read_json(attempt / "artifacts/wrapped-execution.json")
        fail(
            "PRE10_WRAPPED_COMMAND_MISMATCH",
            wrapped["command"] == command["id"]
            and wrapped["actual_exit_code"] == end["exit_code"] == 0
            and wrapped["argv"] == safe_argv(command_argv({"argv": command["wrapped_argv"]}), root)
            and wrapped["source_before"] == wrapped["source_after"] == run["source"]["digest"],
        )
        for side in ["before", "after"]:
            preserved = read_json(attempt / f"artifacts/preservation-{side}.json")
            fail(
                "PRE10_COMMAND_PRESERVATION_MISMATCH",
                preserved["head"] == protected["head"]
                and preserved["raw_index_sha256"] == protected["raw_index_sha256"]
                and preserved["fresh_source_digest"] == run["source"]["digest"],
            )
        processes[command["id"]] = process_readback(folder, end)
        if command["kind"] == "test":
            counts[command["id"]] = exact_collection(
                read_json(attempt / "artifacts" / command["raw_report"]),
                command["framework"],
                command["required_test_ids"],
            )
        if (attempt / "artifacts/workspaces").exists():
            workspaces[command["id"]] = workspace_readback(root, run, attempt, originals)
    fail(
        "PRE10_RUNTIME_EVIDENCE_MISSING",
        {"workspace-matrix", "development-build", "development-browser"}.issubset(workspaces),
    )
    matrix_attempt = folder / "commands/workspace-matrix/attempt-1"
    matrix = read_json(matrix_attempt / "artifacts/workspace-matrix.json")
    sequence = ["dev", "build", "build", "dev", "dev", "build"]
    fail(
        "PRE10_SEQUENCE_MISMATCH",
        matrix["sequence"] == sequence and len(matrix["observations"]) == 6,
    )
    for index, (mode, row) in enumerate(zip(sequence, matrix["observations"], strict=True), 1):
        fail("PRE10_SEQUENCE_MISMATCH", row["order"] == index and row["mode"] == mode)
        result = row["result"]
        if mode == "dev":
            fail(
                "PRE10_DEV_OBSERVATION_INVALID",
                result["ready_http_status"] == 200
                and result["termination"] == "requested-fixture-stop-after-real-ready"
                and result["remaining_owned"] == []
                and result["typecheck"]["actual_exit_code"] == 0,
            )
        else:
            fail(
                "PRE10_BUILD_OBSERVATION_INVALID",
                result["actual_exit_code"] == 0
                and result["process"]["status"] == "completed"
                and result["process"]["remaining_owned"] == [],
            )
        archive = root / row["archive"]["archive"] if "archive" in row else None
        if archive is not None:
            fail(
                "PRE10_ARCHIVE_ESCAPE",
                archive.is_relative_to(workspaces["workspace-matrix"]["stage"]),
            )
        generated_readback(workspaces["workspace-matrix"]["stage"], result["generated"], archive)
    for command in ["development-build", "development-browser"]:
        data = workspaces[command]
        stage = data["stage"]
        location = data["location"]
        name = "build.json" if command == "development-build" else "browser-final.json"
        result = read_json(location / name)
        fail("PRE10_REAL_TYPECHECK_FAILED", result["typecheck"]["actual_exit_code"] == 0)
        generated_readback(stage, result["generated"])
        if command == "development-build":
            fail(
                "PRE10_REAL_BUILD_FAILED",
                result["actual_exit_code"] == 0
                and result["process"]["status"] == "completed"
                and result["process"]["remaining_owned"] == []
                and "apps/web/.next/BUILD_ID" in result["generated"],
            )
        else:
            ready = read_json(location / "server-ready.json")
            fail(
                "PRE10_REAL_BROWSER_FAILED",
                result["actual_browser_exit"] == 0
                and ready["status"] == 200
                and bool(ready["listeners"]),
            )
            for listener in ready["listeners"]:
                fail(
                    "PRE10_LISTENER_RECEIPT_INVALID",
                    listener["in_owned_job"] is True
                    and listener["identity"]["pid"] == listener["pid"],
                )
    typed_workspace = workspaces["typecheck"]
    typed_result = read_json(typed_workspace["location"] / "typegen.json")
    fail(
        "PRE10_REAL_TYPEGEN_FAILED",
        typed_result["mode"] == "typegen"
        and typed_result["actual_exit_code"] == 0
        and typed_result["typecheck"]["actual_exit_code"] == 0
        and typed_result["process"]["remaining_owned"] == [],
    )
    generated_readback(typed_workspace["stage"], typed_result["generated"])
    controls = read_json(root / inputs["negative_inputs"])
    negative = read_json(
        folder / "commands/negative-verifier/attempt-1/artifacts/negative-verifier-controls.json"
    )
    fail(
        "PRE10_NEGATIVE_CONTROL_SET_CHANGED",
        {r["run"] for r in negative["actual_cli"]} == set(controls["rejected_runs"])
        and len(negative["actual_cli"]) == len(controls["rejected_runs"]),
    )
    for row in negative["actual_cli"]:
        fail(
            "PRE10_NEGATIVE_EXIT_CHANGED",
            row["actual_exit_code"] == 1
            and row["stdout"] == {"verified": False, "code": controls["rejected_runs"][row["run"]]},
        )
        for stream in ["stdout", "stderr"]:
            item = row[stream + "_bytes"]
            raw = contained(folder, item["path"]).read_bytes()
            fail(
                "PRE10_NEGATIVE_STREAM_CHANGED",
                sha(raw) == item["sha256"] and len(raw) == item["size"],
            )
            if stream == "stdout":
                fail("PRE10_NEGATIVE_RAW_RESULT_CHANGED", json.loads(raw) == row["stdout"])
    fail(
        "PRE10_NEGATIVE_COLLECTION_MISSING",
        len(negative["raw_copy_rejections"]) == 4
        and {r["mutation"] for r in negative["raw_copy_rejections"]}
        == {"missing", "duplicate", "substituted", "incomplete"}
        and negative["prior_raw_unchanged_sha256"]
        == sha((root / controls["collection_raw"]).read_bytes()),
    )
    build_end = read_json(folder / "commands/development-build/attempt-1/end.json")
    fail("PRE10_BUILD_OUTPUT_RECEIPT_MISSING", bool(build_end["build_outputs"]))
    for name, expected in build_end["build_outputs"].items():
        path = contained(root, name)
        raw = path.read_bytes()
        fail(
            "PRE10_BUILD_OUTPUT_CHANGED",
            sha(raw) == expected["sha256"] and len(raw) == expected["size"],
        )
    for action in processes["development-build"]["auxiliary_actions"]:
        fail(
            "PRE10_AUXILIARY_ACTION_INVALID",
            action["root_exit_code"] == 0
            and action["in_owned_job"] is True
            and action["handle_creation_matched"] is True
            and action["actual_auxiliary_exit_code"] != 259
            and action["build_outputs_before"] == action["build_outputs_after"],
        )
        policy_ref = next(c for c in spec["commands"] if c["id"] == "development-build")[
            "owned_auxiliary_policy"
        ]
        policy = read_json(contained(root, policy_ref["path"]))
        fail(
            "PRE10_AUXILIARY_POLICY_CHANGED",
            sha(contained(root, policy_ref["path"]).read_bytes())
            == policy_ref["sha256"]
            == action["policy_sha256"],
        )
        fail(
            "PRE10_AUXILIARY_IMAGE_NOT_ADMITTED",
            {"path": action["image_path"], "sha256": action["image_sha256"]} in policy["images"],
        )
        fail(
            "PRE10_AUXILIARY_OBSERVATION_MISSING",
            any(
                m.get("identity") == action["identity"]
                and m.get("in_owned_job") is True
                and m.get("image_path") == action["image_path"]
                for observation in processes["development-build"]["observations"]
                for m in observation["members"]
            ),
        )
        fail(
            "PRE10_AUXILIARY_OUTPUT_SET_MISMATCH",
            set(policy["required_build_files"])
            == set(action["build_outputs_before"])
            == set(build_end["build_outputs"]),
        )
    review = read_json(folder / "attachments/review.json")
    review_binding(review, run_name, run["source"]["digest"])
    fail(
        "PRE10_REVIEW_NOT_CLOSED",
        review["outcome"] == "CLOSED"
        and review["confirmed_critical_or_high_open"] == []
        and review["other_actionable_findings_open"] == []
        and set(review["repairs_closed"]) == {"AUD-01", "AUD-02", "AUD-03"}
        and len(set(review["reviewer_ids"])) == 1
        and review["source_digest"] == run["source"]["digest"],
    )
    for name, digest in review["responses_sha256"].items():
        fail(
            "PRE10_REVIEW_RESPONSE_CHANGED",
            sha(contained(folder / "attachments", name).read_bytes()) == digest,
        )
    fail("PRE10_REVIEW_RESPONSE_MISSING", bool(review["responses_sha256"]))
    fail(
        "PRE10_REVIEW_RESPONSE_SET_CHANGED",
        set(review["responses_sha256"])
        == {p.name for p in (folder / "attachments").glob("review-response-*")},
    )
    coverage = read_json(root / "infra/verification/prephase10-coverage.json")
    entry = read_json(root / inputs["entry"])
    for name, digest in coverage["unchanged_inputs"].items():
        fail(
            "PRE10_HISTORICAL_DEPENDENCY_CHANGED",
            run["source"]["files"][name] == digest == entry["source"]["files"][name],
        )
    fail(
        "PRE10_UNAFFECTED_MAP_MISSING",
        {"foundation", "authentication-position", "postgresql-migrations"}
        == set(coverage["retained_scopes"]),
    )
    for name, digest in coverage["historical_receipts"].items():
        fail("PRE10_HISTORICAL_RECEIPT_CHANGED", sha(contained(root, name).read_bytes()) == digest)
    tasks = (root / "scripts/tasks.mjs").read_text(encoding="utf-8")
    previous_tasks = (Path(entry["external"]) / "files/scripts/tasks.mjs").read_text(
        encoding="utf-8"
    )
    for item in coverage["unchanged_launcher_sections"].values():
        for text in [tasks, previous_tasks]:
            start = text.index(item["start"])
            segment = text[start : text.index(item["end"], start)]
            fail(
                "PRE10_UNAFFECTED_LAUNCHER_BRANCH_CHANGED", sha(segment.encode()) == item["sha256"]
            )
    return {
        "verified": True,
        "run": run_name,
        "source_digest": run["source"]["digest"],
        "sealed": sealed,
        "repairs_verified": ["AUD-01", "AUD-02", "AUD-03"],
        "separate_counts": counts,
        "preservation": protected,
        "workspace_count": len(workspaces),
        "generic_verification_manifest": verified["manifest_sha256"],
        "scope": "Scoped tooling repair; no AI/product/release acceptance.",
    }


def review_binding(review: dict[str, Any], run_name: str, identity: str) -> None:
    fail("PRE10_REVIEW_RUN_MISMATCH", review.get("run") == run_name)
    fail("PRE10_REVIEW_SOURCE_MISMATCH", review.get("source_digest") == identity)
    fail(
        "PRE10_REVIEW_NOT_CLOSED",
        review.get("read_only") is True
        and review.get("outcome") == "CLOSED"
        and review.get("confirmed_critical_or_high_open") == []
        and review.get("other_actionable_findings_open") == []
        and set(review.get("repairs_closed", [])) == {"AUD-01", "AUD-02", "AUD-03"}
        and len(set(review.get("reviewer_ids", []))) == 1,
    )


def probe_real_workspaces() -> int:
    """Positive reader diagnostic over pinned prior real workspaces; no current gate."""
    child = Child.from_environment()
    inputs = read_json(child.root / INPUTS)
    selected = read_json(child.root / inputs["workspace_probe"])
    folder = contained(child.root, selected["run"])
    fail(
        "PRE10_PROBE_RUN_CHANGED", sha((folder / "run.json").read_bytes()) == selected["run_sha256"]
    )
    run = read_json(folder / "run.json")
    fail("PRE10_PROBE_SOURCE_CHANGED", run["source"]["digest"] == selected["source_digest"])
    originals: dict[str, Any] = {}
    observed = {}
    for command in ["workspace-matrix", "development-build", "development-browser"]:
        attempt = folder / "commands" / command / "attempt-1"
        end = read_json(attempt / "end.json")
        process_readback(folder, end)
        data = workspace_readback(child.root, run, attempt, originals)
        location = data["location"]
        if command == "workspace-matrix":
            matrix = read_json(attempt / "artifacts/workspace-matrix.json")
            for row in matrix["observations"]:
                archive = child.root / row["archive"]["archive"] if "archive" in row else None
                generated_readback(data["stage"], row["result"]["generated"], archive)
        else:
            result = read_json(
                location
                / ("build.json" if command == "development-build" else "browser-final.json")
            )
            generated_readback(data["stage"], result["generated"])
        observed[command] = {
            "workspace_id": data["id"],
            "dependencies": len(data["admission"]["dependencies"]),
        }
    child.json(
        "real-workspace-reader-probe.json",
        {
            "old_run": selected["run"],
            "observed": observed,
            "scope": "Positive component readback; prior source is not current acceptance.",
        },
    )
    return 0


def actual_invocations(root: Path, folder: Path, identity: str) -> dict[str, Any]:
    completion = root / ".local/verification/completions" / folder.name
    expected = {"main-checks", "preseal", "postseal", "independent-preseal", "independent-postseal"}
    observed: dict[str, Any] = {}
    for invocation_file in (completion / "verifier-invocations").glob("*/invocation.json"):
        invocation = read_json(invocation_file)
        phase = invocation["phase"]
        fail("PRE10_DUPLICATE_VERIFIER_PHASE", phase in expected and phase not in observed)
        fail(
            "PRE10_VERIFIER_ARGV_MISMATCH", invocation["argv"] == verifier_argv(root, folder, phase)
        )
        exit_record = read_json(invocation_file.with_name("exit.json"))
        spawn_file = invocation_file.with_name("spawn.json")
        spawn = read_json(spawn_file)
        child_identity = spawn.get("identity")
        fail(
            "PRE10_VERIFIER_SPAWN_INVALID",
            isinstance(child_identity, dict)
            and set(child_identity) == {"pid", "created", "running"}
            and type(child_identity.get("pid")) is int
            and child_identity["pid"] > 0
            and isinstance(child_identity.get("created"), str)
            and child_identity["created"].isdecimal()
            and int(child_identity["created"]) > 0
            and child_identity["running"] is True
            and spawn.get("schema") == "cv-owned-verifier-spawn/v1"
            and spawn.get("ownership") == "windows-job"
            and spawn.get("release") == "after-ownership-before-command",
        )
        fail(
            "PRE10_VERIFIER_SPAWN_CHANGED",
            sha(spawn_file.read_bytes()) == exit_record.get("spawn_sha256")
            and child_identity == exit_record.get("root_identity"),
        )
        fail(
            "PRE10_VERIFIER_ACTUAL_EXIT_FAILED",
            exit_record["actual_exit_code"] == 0
            and exit_record["timeout"] is False
            and exit_record["owned_tree_exited"] is True
            and exit_record["remaining_owned"] == [],
        )
        for record in [invocation, spawn, exit_record]:
            fail(
                "PRE10_VERIFIER_INVOCATION_MISMATCH",
                record["phase"] == phase
                and record["run"] == folder.relative_to(root).as_posix()
                and record["source_digest"] == identity,
            )
        for stream in ["stdout", "stderr"]:
            fail(
                "PRE10_VERIFIER_STREAM_CHANGED",
                sha(invocation_file.with_name(stream).read_bytes())
                == exit_record[stream + "_sha256"],
            )
        name = {
            "main-checks": "main-checks.json",
            "preseal": "preseal.json",
            "postseal": "sealed.json",
            "independent-preseal": "independent-preseal.json",
            "independent-postseal": "independent-postseal.json",
        }[phase]
        raw = (completion / name).read_bytes()
        fail(
            "PRE10_VERIFIER_STREAM_NOT_ACTUAL",
            raw == invocation_file.with_name("stdout").read_bytes(),
        )
        if phase != "main-checks":
            data = read_json(completion / name)
            fail(
                "PRE10_VERIFIER_PHASE_MISMATCH",
                data["sealed"] is (phase in {"postseal", "independent-postseal"})
                and data["source_digest"] == identity
                and data["run"] == folder.relative_to(root).as_posix(),
            )
        observed[phase] = {
            "invocation": invocation_file.relative_to(root).as_posix(),
            "exit_sha256": sha(invocation_file.with_name("exit.json").read_bytes()),
        }
    fail("PRE10_REQUIRED_VERIFIER_PHASE_MISSING", set(observed) == expected)
    seal = read_json(folder / "seal.json")
    fail(
        "PRE10_INDEPENDENT_PRESEAL_BYTES_CHANGED",
        sha((completion / "independent-preseal.json").read_bytes())
        == seal["independent_preseal_verifier_output_sha256"],
    )
    return observed


def verifier_argv(root: Path, folder: Path, phase: str) -> list[str]:
    run_name = folder.relative_to(root).as_posix()
    if phase.startswith("independent-"):
        run = read_json(folder / "run.json")
        spec = read_json(root / run["requirements_path"])
        argv = command_argv(spec["independent_verifier"])
        argv = [run_name if item == "{run}" else item for item in argv]
    else:
        settings = read_json(root / INPUTS)
        argv = [
            sys.executable,
            "-B",
            "-m",
            "scripts.verification.verify",
            "--root",
            str(root),
            "--run",
            run_name,
            "--settings",
            str(root / settings["baseline_settings"]),
        ]
    if phase in {"postseal", "independent-postseal"}:
        argv.append("--sealed")
    if phase == "main-checks":
        argv.append("--checkpoint")
    return safe_argv(argv, root)


def checkpoint(root: Path) -> int:
    """One live creator waits for hash-bound reviewer data; no reopen or lock stealing."""
    from scripts.verification.completion import atomic_new, check_verifier_receipts, commit_pointer
    from scripts.verification.runner import close, execute, main_checkpoint

    inputs = read_json(root / INPUTS)
    preservation(root)
    run = Coordinator(
        root,
        "pre-phase-10-tooling-repair",
        new_run_id(),
        "docs/verification-runs",
        root / inputs["baseline_settings"],
        "test",
        "infra/verification/prephase10-acceptance.json",
    )
    print(
        json.dumps(
            {
                "allocated_run": run.folder.relative_to(root).as_posix(),
                "source_digest": run.source["digest"],
            }
        ),
        flush=True,
    )
    for command in run.spec["commands"]:
        end = execute(run, command)
        print(
            json.dumps(
                {
                    "command": command["id"],
                    "status": end["status"],
                    "actual_exit_code": end["exit_code"],
                    "source_drift": end["source_drift"],
                }
            ),
            flush=True,
        )
        fail(
            "PRE10_CHECKPOINT_COMMAND_FAILED",
            end["status"] == "completed" and end["exit_code"] == 0 and not end["source_drift"],
        )
    main_result = main_checkpoint(run)
    print(
        json.dumps(
            {
                "main_checkpoint": main_result,
                "awaiting": "exact hash-bound main self-review and one reviewer closure",
            }
        ),
        flush=True,
    )
    lines: Queue[str] = Queue()
    Thread(target=lambda: lines.put(sys.stdin.readline()), daemon=True).start()
    try:
        line = lines.get(timeout=run.policy["review_timeout_seconds"])
    except Empty:
        raise EvidenceError("PRE10_REVIEW_INPUT_TIMEOUT") from None
    fail("PRE10_REVIEW_INPUT_MISSING", bool(line))
    selection = json.loads(line)
    package_file = private_path(root, Path(selection["path"]))
    fail("PRE10_REVIEW_PACKAGE_CHANGED", sha(package_file.read_bytes()) == selection["sha256"])
    package = read_json(package_file)
    fail(
        "PRE10_REVIEW_PACKAGE_RUN_MISMATCH",
        package.get("run") == run.folder.relative_to(root).as_posix(),
    )
    fail(
        "PRE10_REVIEW_PACKAGE_SOURCE_CHANGED",
        package["source_digest"] == run.source["digest"] == source(root)["digest"],
    )
    review_binding(package["review"], run.folder.relative_to(root).as_posix(), run.source["digest"])
    attachments = {
        "review.json": encoded(package["review"]),
        "main-self-review.json": encoded(package["main_self_review"]),
    }
    for name, text in package["responses"].items():
        relative(name)
        fail(
            "PRE10_REVIEW_RESPONSE_SCOPE_INVALID",
            name.startswith("review-response-") and "/" not in name,
        )
        attachments[name] = text.encode()
    fail(
        "PRE10_SELF_REVIEW_MISSING",
        package["main_self_review"]["source_digest"] == run.source["digest"]
        and package["main_self_review"]["checks_run"] == main_result["run"]
        and package["main_self_review"]["actionable_open"] == [],
    )
    report = (
        "# Pre-Phase10 tooling repair\n\n"
        + "Source: "
        + run.source["digest"]
        + "\n\n"
        + "Three repairs require raw checks, one reviewer and separate seal verification.\n\n"
        + "See outcome.json, attachments/review.json, main-self-review.json and external exits.\n\n"
        + "Historical losses/gates remain. No numbered phase or AI/release qualification.\n\n"
        + "Pre-Phase10 tooling repair decision: PASS\n"
    ).encode()
    closed = close(run, report, attachments=attachments)
    completion = root / ".local/verification/completions" / run.folder.name
    target = root / inputs["generated_pointer"]
    before = target.read_bytes()
    fail("PRE10_PREVIOUS_POINTER_CHANGED", sha(before) == inputs["pointer_before_sha256"])
    atomic_new(completion / "previous-pointer.md", before)
    data = (
        "# Pre-Phase10 tooling repair\n\n"
        + "Run: [immutable evidence](../../verification-runs/"
        + "pre-phase-10-tooling-repair"
        + "/"
        + run.folder.name
        + "/report.md).\n\n"
        + "Source: `"
        + run.source["digest"]
        + "`.\n\n"
        + "AUD-01–03: CLOSED. See manifest, raw results and actual verifier exits.\n\n"
        + "Manifest SHA256: `"
        + closed["manifest_sha256"]
        + "`.\n\n"
        + "External completion receipts: `.local/verification/completions/"
        + run.folder.name
        + "`.\n\n"
        + "Historical losses remain; Phase10 requires its separately supplied prompt.\n\n"
        + "Pre-Phase10 tooling repair decision: PASS\n"
    ).encode()

    def final_checks() -> None:
        from scripts.verification.verify import inventory

        preservation(root)
        fail("PRE10_FINAL_SOURCE_CHANGED", source(root) == run.source)
        fail(
            "PRE10_SEALED_CONTENT_CHANGED",
            read_json(run.folder / "manifest.json")["files"] == inventory(run.folder),
        )
        check_verifier_receipts(
            run.folder, completion, run.folder.relative_to(root).as_posix(), run.source["digest"]
        )
        actual_invocations(root, run.folder, run.source["digest"])

    authorization = {
        "schema": "prephase10-commit-last/v1",
        "run": run.folder.relative_to(root).as_posix(),
        "source_digest": run.source["digest"],
        "manifest_sha256": closed["manifest_sha256"],
        "pointer_sha256": sha(data),
        "previous_pointer_sha256": sha(before),
        "state": "Pending until the actual pointer matches these authorized bytes.",
    }
    commit_pointer(target, data, sha(before), completion, authorization, final_checks)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("preserve")
    sub.add_parser("workspace-matrix")
    sub.add_parser("probe-real-workspaces")
    sub.add_parser("verifier-controls")
    sub.add_parser("checkpoint")
    verifier = sub.add_parser("verify")
    verifier.add_argument("--run", required=True)
    verifier.add_argument("--sealed", action="store_true")
    run = sub.add_parser("wrapped")
    run.add_argument("--command", required=True)
    args = parser.parse_args()
    if args.action == "checkpoint":
        return checkpoint(Path.cwd())
    if args.action == "verify":
        try:
            print(json.dumps(independent_acceptance(Path.cwd(), args.run, sealed=args.sealed)))
            return 0
        except (EvidenceError, OSError, ValueError, KeyError, TypeError) as error:
            print(
                json.dumps(
                    {
                        "verified": False,
                        "code": str(error)
                        if isinstance(error, EvidenceError)
                        else "PRE10_INPUT_INVALID",
                    }
                )
            )
            return 1
    if args.action == "wrapped":
        return wrapped(args.command)
    if args.action == "workspace-matrix":
        return workspace_matrix()
    if args.action == "probe-real-workspaces":
        return probe_real_workspaces()
    if args.action == "verifier-controls":
        return verifier_controls()
    child = Child.from_environment()
    child.json("preservation.json", preservation(child.root))
    return 0


if __name__ == "__main__":
    sys.exit(main())
