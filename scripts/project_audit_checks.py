"""Explicitly owned audit repair checks; never refresh an existing baseline."""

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

from scripts.verification.core import (
    baseline,
    command_argv,
    contained,
    fail,
    git,
    no_links,
    policy,
    read_json,
    relative,
    sha,
)
from scripts.verification.storage import Child

INPUTS = "infra/verification/project-audit-repair-inputs.json"


def preserved(root: Path) -> dict[str, Any]:
    inputs = read_json(root / INPUTS)
    raw = contained(root, inputs["entry"]).read_bytes()
    fail("AUD_ENTRY_CHANGED", sha(raw) == inputs["entry_sha256"])
    entry = json.loads(raw)
    outside = Path(entry["external"])
    no_links(outside)
    fail("AUD_EXTERNAL_INSIDE_CHECKOUT", not outside.resolve().is_relative_to(root.resolve()))
    fail("AUD_EXTERNAL_ENTRY_CHANGED", (outside / "entry.json").read_bytes() == raw)
    changed = []
    checked: set[Path] = set()

    def read(path: Path) -> bytes:
        for part in [*reversed(path.parents), path]:
            if part not in checked:
                info = part.lstat()
                fail(
                    "AUD_REPARSE_FORBIDDEN",
                    not part.is_symlink()
                    and not (
                        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                    ),
                )
                checked.add(part)
        return path.read_bytes()

    for name, expected in entry["files"].items():
        relative(name)
        original = outside / "files" / name
        path = root / name
        fail("AUD_EXTERNAL_CHANGED:" + name, sha(read(original)) == expected["sha256"])
        current = sha(read(path))
        if current != expected["sha256"]:
            fail("AUD_UNRELATED_CHANGED:" + name, name in inputs["owned_changed_paths"])
            changed.append(name)
        if name.startswith(("docs/phases/", "docs/verification-runs/")):
            fail(
                "AUD_HISTORY_TIME_CHANGED:" + name, path.stat().st_mtime_ns == expected["mtime_ns"]
            )
    fail("AUD_HEAD_CHANGED", git(root, "rev-parse", "HEAD") == entry["head"])
    fail("AUD_STAGED_CHANGED", git(root, "ls-files", "--stage", "-z") == entry["staged"])
    index = Path(git(root, "rev-parse", "--git-path", "index"))
    index = index if index.is_absolute() else root / index
    fail("AUD_INDEX_CHANGED", sha(index.read_bytes()) == entry["index_sha256"])
    return {
        "files": len(entry["files"]),
        "changed_owned_paths": changed,
        "entry_sha256": sha(raw),
        "index_sha256": entry["index_sha256"],
        "baseline": baseline(root, root / inputs["baseline_settings"]),
        "old_baseline_replaced": False,
        "original_lost_bytes_restored": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["preservation", "database"])
    args = parser.parse_args()
    child = Child.from_environment()
    if args.action == "preservation":
        child.json("preservation.json", preserved(child.root))
        return 0
    declaration = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    command_id = child.context["namespace"].split("/")[1]
    spec = next(c for c in declaration["commands"] if c["id"] == command_id)
    selected = declaration["database_config"]
    settings = DatabaseTestSettings.model_validate_json(
        contained(child.root, selected).read_bytes()
    )
    child.json("preservation-before.json", preserved(child.root))
    with socket.socket() as probe:
        probe.settimeout(settings.connect_timeout_seconds)
        fail(
            "AUD_DATABASE_ALREADY_LISTENING", probe.connect_ex((settings.host, settings.port)) != 0
        )

    def cluster(action: str) -> int:
        return subprocess.run(  # noqa: S603 - fixed module and validated explicit configuration
            [sys.executable, "-B", "-m", "scripts.database_cluster", action, "--config", selected],
            cwd=child.root,
            check=False,
            timeout=policy(child.root)["command_timeout_seconds"],
        ).returncode

    try:
        fail("AUD_DATABASE_START_FAILED", cluster("start") == 0)
        return subprocess.run(  # noqa: S603 - source-bound acceptance argv, enclosing owned job
            command_argv({"argv": spec["wrapped_argv"]}),
            cwd=child.root,
            check=False,
            timeout=policy(child.root)["command_timeout_seconds"],
        ).returncode
    finally:
        marker = contained(child.root, settings.cluster_directory).parent / "cluster-owner.json"
        if marker.exists():
            fail(
                "AUD_DATABASE_OWNER_CHANGED",
                read_json(marker)
                == {
                    "project": str(child.root.resolve()),
                    "cluster": str(contained(child.root, settings.cluster_directory)),
                },
            )
            result = cluster("stop")
            child.json("database-cleanup.json", {"stop_exit": result, "exact_owner": True})
            fail("AUD_DATABASE_STOP_FAILED", result == 0)
        child.json("preservation-after.json", preserved(child.root))


if __name__ == "__main__":
    raise SystemExit(main())
