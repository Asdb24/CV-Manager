"""Read-only Phase11 entry preservation; never refresh an accepted baseline."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

from scripts.verification.core import (
    EvidenceError,
    baseline,
    contained,
    executable,
    fail,
    git,
    no_links,
    read_json,
    safe_argv,
    sha,
    source,
)
from scripts.verification.storage import Child

_DIGEST = re.compile(r"[a-f0-9]{64}\Z")
_CLOSED = (
    "docs/phases/",
    "docs/verification-runs/",
    "apps/api/migrations/versions/",
    "contracts/migration-state",
)


def _raw_git(root: Path, *args: str) -> bytes:
    return subprocess.check_output(  # noqa: S603 - fixed git, read-only argv
        [executable("git"), *args],
        cwd=root,
        env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
        stderr=subprocess.PIPE,
        timeout=30,
    )


def _digest(value: Any) -> bool:
    return isinstance(value, str) and bool(_DIGEST.fullmatch(value))


def verify_entry(root: Path, inputs: dict[str, Any]) -> dict[str, Any]:
    """Compare current bytes with the externally copied pre-edit authority.

    The caller's source-bound exact path allowlist admits current implementation
    edits only. It cannot waive closed records, applied migrations or the raw
    Git index. Final authorized delivery has its own transition receipt.
    """
    fail("PHASE11_INPUT_SCHEMA_INVALID", inputs.get("schema") == "cv-phase11-inputs/v1")
    entry_path = contained(root, inputs["entry"])
    entry_bytes = entry_path.read_bytes()
    fail("PHASE11_ENTRY_PIN_INVALID", _digest(inputs.get("entry_sha256")))
    fail("PHASE11_ENTRY_CHANGED", sha(entry_bytes) == inputs["entry_sha256"])
    entry = read_json(entry_path)
    fail("PHASE11_ENTRY_SCHEMA_INVALID", entry.get("schema") == "cv-phase11-entry/v1")
    fail("PHASE11_ENTRY_ROOT_MISMATCH", Path(entry["root"]).resolve() == root.resolve())
    outside = Path(entry["external"])
    no_links(outside)
    fail(
        "PHASE11_EXTERNAL_INSIDE_WORKTREE",
        outside.is_absolute() and not outside.resolve().is_relative_to(root.resolve()),
    )
    folder = entry_path.parent
    for name in ("entry.json", "index", "staged.entries", "predecessor-authority.json"):
        actual = contained(root, (folder / name).relative_to(root).as_posix())
        original = contained(outside, name)
        fail("PHASE11_EXTERNAL_COPY_CHANGED:" + name, actual.read_bytes() == original.read_bytes())
    for name, key in (("index", "raw_index_sha256"), ("staged.entries", "staged_entries_sha256")):
        fail(
            "PHASE11_GIT_SNAPSHOT_PIN_CHANGED:" + name,
            _digest(inputs.get(key)) and sha((outside / name).read_bytes()) == inputs[key],
        )
    fail(
        "PHASE11_PREDECESSOR_AUTHORITY_CHANGED",
        sha((folder / "predecessor-authority.json").read_bytes())
        == entry["predecessor_authority_sha256"],
    )
    index_name = git(root, "rev-parse", "--git-path", "index")
    index = Path(index_name)
    if not index.is_absolute():
        index = root / index
    no_links(index)
    fail("PHASE11_RAW_INDEX_CHANGED", index.read_bytes() == (outside / "index").read_bytes())
    fail(
        "PHASE11_STAGED_ENTRIES_CHANGED",
        _raw_git(root, "ls-files", "--stage", "-z") == (outside / "staged.entries").read_bytes(),
    )
    fail("PHASE11_HEAD_CHANGED", git(root, "rev-parse", "HEAD") == entry["head"])
    fail("PHASE11_BRANCH_CHANGED", git(root, "branch", "--show-current") == entry["branch"])
    exclude_name = git(root, "rev-parse", "--git-path", "info/exclude")
    exclude = Path(exclude_name)
    if not exclude.is_absolute():
        exclude = root / exclude
    no_links(exclude)
    fail("PHASE11_GIT_EXCLUDE_CHANGED", sha(exclude.read_bytes()) == entry["git_ignore_sha256"])

    files = entry["files"]
    ignored = entry["ignored_current_pointers"]
    fail("PHASE11_ENTRY_FILE_MAP_INVALID", isinstance(files, dict) and isinstance(ignored, dict))
    fail("PHASE11_DUPLICATE_ENTRY_PATH", not files.keys() & ignored.keys())
    identities = {**files, **ignored}
    fail(
        "PHASE11_CASE_COLLIDING_ENTRY_PATH",
        len({name.casefold() for name in identities}) == len(identities),
    )
    owned = inputs["owned_changed_paths"]
    append_only = inputs["append_only"]
    fail(
        "PHASE11_ALLOWLIST_INVALID",
        isinstance(owned, list)
        and all(isinstance(name, str) for name in owned)
        and owned == sorted(set(owned))
        and isinstance(append_only, list)
        and all(isinstance(name, str) for name in append_only)
        and append_only == sorted(set(append_only)),
    )
    allowed = set(owned)
    fail("PHASE11_ALLOWLIST_NOT_ENTRY_PATH", allowed <= identities.keys())
    fail("PHASE11_APPEND_ONLY_NOT_OWNED", set(append_only) <= allowed)
    fail(
        "PHASE11_CLOSED_PATH_WAIVER_FORBIDDEN",
        not any(name.startswith(_CLOSED) or name in ignored for name in allowed),
    )
    prefixes = inputs.get("append_prefixes", {})
    fail(
        "PHASE11_APPEND_PREFIX_MAP_INVALID",
        isinstance(prefixes, dict) and set(prefixes) == set(append_only),
    )
    changed = []
    for name, identity in identities.items():
        path = contained(root, name)
        if identity.get("missing") is True:
            fail("PHASE11_ENTRY_MISSING_PATH_CREATED:" + name, not path.exists())
            continue
        fail(
            "PHASE11_ENTRY_FILE_IDENTITY_INVALID:" + name,
            _digest(identity.get("sha256"))
            and type(identity.get("size")) is int
            and identity["size"] >= 0
            and type(identity.get("mtime_ns")) is int,
        )
        fail("PHASE11_ENTRY_FILE_MISSING:" + name, path.is_file())
        content = path.read_bytes()
        digest = sha(content)
        if name in allowed:
            if name in prefixes:
                prefix_bytes = contained(folder, prefixes[name]).read_bytes()
                fail(
                    "PHASE11_APPEND_PREFIX_CHANGED:" + name,
                    sha(prefix_bytes) == identity["sha256"],
                )
                fail("PHASE11_DATED_PREFIX_CHANGED:" + name, content.startswith(prefix_bytes))
            if digest != identity["sha256"]:
                changed.append({"path": name, "before": identity["sha256"], "after": digest})
        else:
            fail(
                "PHASE11_UNRELATED_OR_CLOSED_CHANGED:" + name,
                digest == identity["sha256"] and len(content) == identity["size"],
            )
            if name in ignored or name.startswith(("docs/phases/", "docs/verification-runs/")):
                fail(
                    "PHASE11_CLOSED_MTIME_CHANGED:" + name,
                    path.stat().st_mtime_ns == identity["mtime_ns"],
                )
    return {
        "entry_files": len(files),
        "ignored_current_pointers": len(ignored),
        "external_readback": True,
        "raw_index_staged_HEAD_preserved": True,
        "mutations": changed,
        "losses_restored": False,
    }


def preserved(root: Path, inputs_path: str) -> dict[str, Any]:
    inputs = read_json(contained(root, inputs_path))
    result = verify_entry(root, inputs)
    settings_path = contained(root, inputs["baseline_settings"])
    fail(
        "PHASE11_BASELINE_SETTINGS_CHANGED",
        _digest(inputs.get("baseline_settings_sha256"))
        and sha(settings_path.read_bytes()) == inputs["baseline_settings_sha256"],
    )
    historical = baseline(root, settings_path)
    from cv_foundation.migration_ledger import current_migrations

    migrations = current_migrations(root)
    for name, digest in migrations["files_sha256"].items():
        fail(
            "PHASE11_FROZEN_MIGRATION_CHANGED:" + name,
            sha(contained(root, name).read_bytes()) == digest,
        )
    return {
        **result,
        "historical_baseline": historical,
        "migration_head": migrations["head"],
        "frozen_migration_files": len(migrations["files_sha256"]),
        "current_source": source(root)["digest"],
    }


def wrapped(child: Child, inputs_path: str, *, database_tests: bool) -> int:
    """Run one registered command, optionally owning one assigned test cluster."""
    import socket

    from cv_foundation.settings import DatabaseTestSettings

    from scripts.verification.core import command_argv, policy

    child.json("preservation-before.json", preserved(child.root, inputs_path))
    database_attempted = False
    settings = None
    database_config = None
    try:
        run = read_json(child.folder / "run.json")
        requirements = read_json(contained(child.root, run["requirements_path"]))
        command_id = child.context["namespace"].split("/")[1]
        spec = next(item for item in requirements["commands"] if item["id"] == command_id)
        if database_tests:
            inputs = read_json(contained(child.root, inputs_path))
            assignment = inputs["database_assignments"][requirements["database_owner"]]
            fail("PHASE11_DATABASE_OWNER_MISMATCH", run["owner"] == assignment["owner"])
            database_config = assignment["config"]
            config_path = contained(child.root, database_config)
            fail(
                "PHASE11_DATABASE_CONFIG_CHANGED",
                _digest(assignment["sha256"])
                and sha(config_path.read_bytes()) == assignment["sha256"],
            )
            settings = DatabaseTestSettings.model_validate_json(config_path.read_bytes())
            fail(
                "PHASE11_DATABASE_ASSIGNMENT_MISMATCH",
                settings.cluster_directory == assignment["cluster_directory"]
                and settings.credential_file == assignment["credential_file"]
                and settings.port == assignment["port"]
                and settings.database == assignment["database"],
            )
            entry = read_json(contained(child.root, inputs["entry"]))
            owned_prefix = (Path(".local/phase03/phase11") / entry["run_id"]).as_posix() + "/"
            fail(
                "PHASE11_DATABASE_NOT_CURRENT_RUN_OWNED",
                settings.cluster_directory.startswith(owned_prefix)
                and settings.credential_file.startswith(owned_prefix),
            )
            with socket.socket() as probe:
                probe.settimeout(settings.connect_timeout_seconds)
                fail(
                    "PHASE11_DATABASE_ALREADY_LISTENING",
                    probe.connect_ex((settings.host, settings.port)) != 0,
                )
            database_attempted = True
            try:
                started = subprocess.run(  # noqa: S603 - fixed module, pinned fixture selector
                    [
                        sys.executable,
                        "-B",
                        "-m",
                        "scripts.database_cluster",
                        "start",
                        "--config",
                        database_config,
                    ],
                    cwd=child.root,
                    check=False,
                    timeout=child.policy["command_timeout_seconds"],
                )
            finally:
                log = (
                    contained(child.root, settings.cluster_directory).parent / "control-command.log"
                )
                if log.is_file():
                    no_links(log)
                    child.publish("database-start-control.log", log.read_bytes())
            fail("PHASE11_DATABASE_START_FAILED", started.returncode == 0)
        argv = command_argv({"argv": spec["wrapped_argv"]})
        child.json("wrapped-command.json", {"argv": safe_argv(argv, child.root)})
        result = subprocess.run(  # noqa: S603 - registered source-bound command, no shell
            argv,
            cwd=child.root,
            check=False,
            timeout=policy(child.root)["command_timeout_seconds"],
        )
        return result.returncode
    finally:
        try:
            if database_attempted and settings is not None:
                if database_config is None:
                    raise EvidenceError("PHASE11_DATABASE_CLEANUP_CONFIG_MISSING")
                directory = contained(child.root, settings.cluster_directory)
                marker = directory.parent / "cluster-owner.json"
                no_links(marker)
                if marker.exists():
                    fail(
                        "PHASE11_DATABASE_CLEANUP_OWNER_MISMATCH",
                        read_json(marker)
                        == {"project": str(child.root.resolve()), "cluster": str(directory)},
                    )
                    stopped = subprocess.run(  # noqa: S603 - same pinned owned cluster
                        [
                            sys.executable,
                            "-B",
                            "-m",
                            "scripts.database_cluster",
                            "stop",
                            "--config",
                            database_config,
                        ],
                        cwd=child.root,
                        check=False,
                        timeout=child.policy["command_timeout_seconds"],
                    )
                    log = directory.parent / "control-command.log"
                    if log.is_file():
                        no_links(log)
                        child.publish("database-stop-control.log", log.read_bytes())
                    fail("PHASE11_DATABASE_STOP_FAILED", stopped.returncode == 0)
                    child.json(
                        "database-cleanup.json",
                        {
                            "owned": True,
                            "stopped": True,
                            "cluster": settings.cluster_directory,
                            "port": settings.port,
                        },
                    )
        finally:
            child.json("preservation-after.json", preserved(child.root, inputs_path))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["preservation", "wrapped", "database-tests"])
    parser.add_argument("--inputs", required=True)
    args = parser.parse_args()
    child = Child.from_environment()
    if args.action == "preservation":
        child.json("preservation.json", preserved(child.root, args.inputs))
        return 0
    return wrapped(child, args.inputs, database_tests=args.action == "database-tests")


if __name__ == "__main__":
    raise SystemExit(main())
