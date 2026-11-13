"""Run-owned repair checks with exact entry preservation and bounded database lifetime."""

from __future__ import annotations

import argparse
import json
import socket
import stat
import subprocess
import sys
from pathlib import Path
from typing import Any

from cv_foundation.settings import DatabaseTestSettings

from scripts.verification.core import contained, fail, git, no_links, read_json, relative, sha
from scripts.verification.storage import Child


def preserved(root: Path) -> dict[str, Any]:
    inputs = read_json(root / "infra/verification/rubric-sql-repair-inputs.json")
    entry_path = contained(root, inputs["entry"])
    raw = entry_path.read_bytes()
    fail("RSQL_ENTRY_CHANGED", sha(raw) == inputs["entry_sha256"])
    entry = read_json(entry_path)
    outside = Path(entry["external"])
    no_links(outside)
    fail("RSQL_BASELINE_INSIDE_CHECKOUT", not outside.resolve().is_relative_to(root.resolve()))
    fail("RSQL_ENTRY_COPY_CHANGED", (outside / "entry.json").read_bytes() == raw)
    allowed = set(inputs["owned_changed_paths"])
    changes = []
    checked: set[Path] = set()

    def read(path: Path) -> bytes:
        for part in [*reversed(path.parents), path]:
            if part not in checked:
                info = part.lstat()
                fail(
                    "RSQL_REPARSE_FORBIDDEN",
                    not part.is_symlink()
                    and not (
                        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                    ),
                )
                checked.add(part)
        return path.read_bytes()

    for name, expected in entry["files"].items():
        relative(name)
        original = read(outside / "files" / name)
        fail("RSQL_EXTERNAL_FILE_CHANGED:" + name, sha(original) == expected["sha256"])
        path = root / name
        current = read(path)
        if current != original:
            fail("RSQL_UNRELATED_FILE_CHANGED:" + name, name in allowed)
            changes.append({"path": name, "before": expected["sha256"], "after": sha(current)})
        if name.startswith(("docs/phases/", "docs/verification-runs/")):
            fail(
                "RSQL_CLOSED_TIMESTAMP_CHANGED:" + name,
                path.stat().st_mtime_ns == expected["mtime_ns"],
            )
    fail("RSQL_HEAD_CHANGED", git(root, "rev-parse", "HEAD") == entry["git_head"])
    fail("RSQL_STAGED_CHANGED", git(root, "ls-files", "--stage") == entry["staged"])
    index = Path(git(root, "rev-parse", "--git-path", "index"))
    index = index if index.is_absolute() else root / index
    fail("RSQL_INDEX_CHANGED", sha(index.read_bytes()) == entry["raw_index_sha256"])
    for label in ["additive_history", "source_history"]:
        reference = inputs[label]
        manifest_path = contained(root, reference["path"])
        manifest_raw = manifest_path.read_bytes()
        fail("RSQL_HISTORY_MANIFEST_CHANGED", sha(manifest_raw) == reference["sha256"])
        history = read_json(manifest_path)
        history_root = Path(history["external"])
        no_links(history_root)
        fail(
            "RSQL_HISTORY_INSIDE_CHECKOUT",
            not history_root.resolve().is_relative_to(root.resolve()),
        )
        fail(
            "RSQL_HISTORY_EXTERNAL_MANIFEST_CHANGED",
            (history_root / "manifest.json").read_bytes() == manifest_raw,
        )
        for name, expected in history["files"].items():
            relative(name)
            fail(
                "RSQL_HISTORY_COPY_CHANGED:" + name,
                sha(read(history_root / "files" / name)) == expected["sha256"],
            )
            if label == "additive_history":
                fail(
                    "RSQL_RETAINED_ATTEMPT_CHANGED:" + name,
                    sha(read(root / name)) == expected["sha256"],
                )
                if name.startswith("docs/verification-runs/"):
                    fail(
                        "RSQL_RETAINED_ATTEMPT_TIMESTAMP_CHANGED:" + name,
                        (root / name).stat().st_mtime_ns == expected["mtime_ns"],
                    )
    for name, digest in entry["frozen_migrations"]["files_sha256"].items():
        fail("RSQL_APPLIED_BYTES_CHANGED:" + name, sha(read(root / name)) == digest)
    return {
        "entry_sha256": sha(raw),
        "files": len(entry["files"]),
        "changes": changes,
        "head": entry["git_head"],
        "raw_index_sha256": entry["raw_index_sha256"],
        "closed_records": entry["closed_records"],
        "original_lost_bytes_restored": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["preservation", "database-tests", "write-guard"])
    args = parser.parse_args()
    child = Child.from_environment()
    if args.action == "write-guard":
        from scripts.verification.guard import validate

        inputs = read_json(child.root / "infra/verification/rubric-sql-repair-inputs.json")
        guard_result = validate(
            child.root,
            read_json(child.root / "infra/verification/rubric-sql-write-exceptions.json"),
            files=inputs["guarded_paths"],
        )
        child.json("write-guard.json", guard_result)
        return 0
    if args.action == "preservation":
        child.json("preservation.json", preserved(child.root))
        return 0
    from scripts.verification.core import command_argv, policy, safe_argv

    declaration = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    command_id = child.context["namespace"].split("/")[1]
    spec = next(item for item in declaration["commands"] if item["id"] == command_id)
    child.json("preservation-before.json", preserved(child.root))
    selected = declaration["database_config"]
    settings = DatabaseTestSettings.model_validate_json(
        contained(child.root, selected).read_bytes()
    )
    with socket.socket() as probe:
        probe.settimeout(settings.connect_timeout_seconds)
        fail(
            "RSQL_DATABASE_ALREADY_LISTENING", probe.connect_ex((settings.host, settings.port)) != 0
        )
    attempted = False

    def cluster(action: str) -> int:
        return subprocess.run(  # noqa: S603 - fixed module, source-bound private selector, no shell
            [sys.executable, "-B", "-m", "scripts.database_cluster", action, "--config", selected],
            cwd=child.root,
            check=False,
            timeout=policy(child.root)["command_timeout_seconds"],
        ).returncode

    try:
        attempted = True
        fail("RSQL_DATABASE_START_FAILED", cluster("start") == 0)
        argv = command_argv({"argv": spec["wrapped_argv"]})
        child.json("wrapped-command.json", {"argv": safe_argv(argv, child.root)})
        return subprocess.run(  # noqa: S603 - explicit acceptance argv, owned enclosing Windows Job
            argv,
            cwd=child.root,
            check=False,
            timeout=policy(child.root)["command_timeout_seconds"],
        ).returncode
    finally:
        try:
            marker = contained(child.root, settings.cluster_directory).parent / "cluster-owner.json"
            if attempted and marker.exists():
                fail(
                    "RSQL_CLEANUP_OWNER_MISMATCH",
                    json.loads(marker.read_bytes())
                    == {
                        "project": str(child.root.resolve()),
                        "cluster": str(contained(child.root, settings.cluster_directory)),
                    },
                )
                result = cluster("stop")
                child.json("database-cleanup.json", {"stop_exit": result, "exact_owner": True})
                fail("RSQL_DATABASE_STOP_FAILED", result == 0)
        finally:
            child.json("preservation-after.json", preserved(child.root))


if __name__ == "__main__":
    raise SystemExit(main())
