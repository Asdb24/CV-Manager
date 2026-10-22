"""Phase 10 entry preservation and run-owned authoring verification."""

from __future__ import annotations

import argparse
import json
import stat
import subprocess
import sys
from pathlib import Path
from typing import Any, cast

from scripts.verification.core import (
    baseline,
    contained,
    fail,
    git,
    no_links,
    read_json,
    safe_argv,
    sha,
    source,
)
from scripts.verification.storage import Child

INPUTS = "infra/verification/phase10-inputs.json"


def preserved(root: Path) -> dict[str, Any]:
    inputs = read_json(root / INPUTS)
    for name, digest in inputs["private_pins"].items():
        path = contained(root, name)
        fail("PHASE10_PRIVATE_INPUT_CHANGED:" + name, sha(path.read_bytes()) == digest)
    entry = read_json(root / inputs["entry"])
    supplement = read_json(root / inputs["closed_records"])
    outside = Path(entry["external"])
    no_links(outside)
    fail("PHASE10_EXTERNAL_INSIDE_WORKTREE", not outside.resolve().is_relative_to(root.resolve()))
    for key, leaf in [("entry", "entry.json"), ("closed_records", "closed-records.json")]:
        fail(
            "PHASE10_EXTERNAL_RECEIPT_CHANGED",
            (outside / leaf).read_bytes() == (root / inputs[key]).read_bytes(),
        )
    fail(
        "PHASE10_ENTRY_SUPPLEMENT_CHANGED",
        supplement["entry_sha256"] == sha((root / inputs["entry"]).read_bytes()),
    )
    files = {**entry["files"], **supplement["files"]}
    changes = []
    allowed = set(inputs["owned_changed_paths"])
    checked: set[Path] = set()

    def safe_read(path: Path) -> bytes:
        for part in [*reversed(path.parents), path]:
            if part in checked:
                continue
            info = part.lstat()
            fail(
                "PHASE10_REPARSE_FORBIDDEN",
                not part.is_symlink()
                and not (
                    getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                ),
            )
            checked.add(part)
        return path.read_bytes()

    for name, identity in files.items():
        # Both sets come from hash-pinned entry records created before changes.
        # Validate their canonical containment once; no filesystem state is cached
        # across this invocation, and every file gets a fresh byte read.
        from scripts.verification.core import relative

        relative(name)
        path = root / name
        original = safe_read(outside / "files" / name)
        fail("PHASE10_ORIGINAL_COPY_CHANGED:" + name, sha(original) == identity["sha256"])
        actual = safe_read(path)
        if name not in allowed:
            fail("PHASE10_UNRELATED_OR_CLOSED_CHANGED:" + name, sha(actual) == identity["sha256"])
            if name.startswith(("docs/phases/", "docs/verification-runs/")):
                fail(
                    "PHASE10_CLOSED_MTIME_CHANGED:" + name,
                    path.stat().st_mtime_ns == identity["mtime_ns"],
                )
        elif actual != original:
            changes.append({"path": name, "before": identity["sha256"], "after": sha(actual)})
        if name in inputs["append_only"]:
            fail("PHASE10_DATED_PREFIX_CHANGED:" + name, actual.startswith(original))
    fail("PHASE10_HEAD_CHANGED", git(root, "rev-parse", "HEAD") == entry["git_head"])
    fail("PHASE10_STAGED_CHANGED", git(root, "ls-files", "--stage") == entry["staged"])
    prior = read_json(root / "infra/verification/prephase10-inputs.json")
    for name, digest in prior["private_pins"].items():
        fail(
            "PHASE10_PREDECESSOR_PIN_CHANGED:" + name,
            sha(contained(root, name).read_bytes()) == digest,
        )
    historical = baseline(root, root / entry["baseline_settings"])
    from cv_foundation.migration_ledger import current_migrations

    migrations = current_migrations(root)
    for name, digest in migrations["files_sha256"].items():
        fail("PHASE10_FROZEN_MIGRATION_CHANGED:" + name, sha(safe_read(root / name)) == digest)
    from scripts.phase10_history import check

    owned_history = sum(
        check(root, reference) for reference in inputs.get("history_extensions", [])
    )
    return {
        "entry_files": len(files),
        "external_readback": True,
        "mutations": changes,
        "historical_baseline": historical,
        "raw_index_unchanged": True,
        "migration_head": migrations["head"],
        "frozen_migration_files": len(migrations["files_sha256"]),
        "owned_history_files": owned_history,
        "losses_restored": False,
        "current_source": source(root)["digest"],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["preservation", "wrapped", "database-tests"])
    args = parser.parse_args()
    child = Child.from_environment()
    if args.action == "preservation":
        child.json("preservation.json", preserved(child.root))
        return 0
    from scripts.verification.core import command_argv, policy

    declaration = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    command_id = child.context["namespace"].split("/")[1]
    spec = next(item for item in declaration["commands"] if item["id"] == command_id)
    child.json("preservation-before.json", preserved(child.root))
    database_attempted = False
    database_config = cast(str, declaration.get("database_config"))
    database_settings = None
    try:
        if args.action == "database-tests":
            import socket

            from cv_foundation.settings import DatabaseTestSettings

            fail("PHASE10_DATABASE_CONFIG_REQUIRED", isinstance(database_config, str))
            database_path = contained(child.root, database_config)
            settings = DatabaseTestSettings.model_validate_json(database_path.read_bytes())
            database_settings = settings
            with socket.socket() as probe:
                probe.settimeout(settings.connect_timeout_seconds)
                fail(
                    "PHASE10_DATABASE_ALREADY_LISTENING",
                    probe.connect_ex((settings.host, settings.port)) != 0,
                )
            database_attempted = True
            started = subprocess.run(  # noqa: S603 - fixed module and source-bound selector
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
            fail("PHASE10_DATABASE_START_FAILED", started.returncode == 0)
        # The enclosing coordinator owns the actual Windows Job and whole tree.
        # This child cannot escape its timeout, cancel or descendant cleanup.
        argv = command_argv({"argv": spec["wrapped_argv"]})
        child.json("wrapped-command.json", {"argv": safe_argv(argv, child.root)})
        result = subprocess.run(  # noqa: S603 - source-fingerprinted acceptance argv; no shell
            argv,
            cwd=child.root,
            check=False,
            timeout=policy(child.root)["command_timeout_seconds"],
        )
        return result.returncode
    finally:
        try:
            if database_attempted and database_settings is not None:
                directory = contained(child.root, database_settings.cluster_directory)
                marker = directory.parent / "cluster-owner.json"
                # A start can fail after launching the server. Stop only when the
                # fresh marker identifies this exact project and selected cluster.
                if marker.exists():
                    fail(
                        "PHASE10_DATABASE_CLEANUP_OWNER_MISMATCH",
                        json.loads(marker.read_bytes())
                        == {"project": str(child.root.resolve()), "cluster": str(directory)},
                    )
                    stopped = subprocess.run(  # noqa: S603 - same explicitly owned selector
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
                    child.json(
                        "database-cleanup.json",
                        {"stop_exit": stopped.returncode, "exact_owner": True},
                    )
                    fail("PHASE10_DATABASE_STOP_FAILED", stopped.returncode == 0)
        finally:
            child.json("preservation-after.json", preserved(child.root))


if __name__ == "__main__":
    raise SystemExit(main())
