"""Explicit external snapshot creation. Existing snapshots/settings are never refreshed."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from .core import (
    SECRET,
    EvidenceError,
    contained,
    encoded,
    fail,
    git,
    git_head,
    historical_manifests,
    no_links,
    protected_paths,
    sha,
    utc,
)
from .storage import new_run_id


def create(
    root: Path, external_root: Path, settings_path: Path, snapshot_id: str | None = None
) -> dict[str, Any]:
    fail("BASELINE_ROOT_REQUIRED", external_root.is_absolute())
    no_links(external_root)
    fail("BASELINE_INSIDE_WORKTREE", not external_root.resolve().is_relative_to(root.resolve()))
    fail("BASELINE_SETTINGS_OCCUPIED", not settings_path.exists())
    validated = historical_manifests(root)
    values = {}
    content_by_path = {}
    for name in sorted(protected_paths(root)):
        path = contained(root, name)
        content = path.read_bytes()
        if path.suffix.lower() in {".json", ".log", ".md", ".txt", ".py", ".mjs", ".sql"}:
            fail("SENSITIVE_PROTECTED_SOURCE", not SECRET.search(content))
        values[name] = {"size": len(content), "sha256": sha(content)}
        content_by_path[name] = content
    try:
        external_root.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise EvidenceError("BASELINE_DESTINATION_UNWRITABLE") from error
    no_links(external_root)
    snapshot_id = snapshot_id or new_run_id()
    from .core import RUN_ID

    fail("BASELINE_ID_INVALID", bool(RUN_ID.fullmatch(snapshot_id)))
    folder = contained(external_root, snapshot_id)
    try:
        folder.mkdir(exist_ok=False)
    except FileExistsError:
        fail("BASELINE_SNAPSHOT_OCCUPIED", False)
    except OSError as error:
        raise EvidenceError("BASELINE_DESTINATION_UNWRITABLE") from error
    for name, content in content_by_path.items():
        target = contained(folder / "files", name)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        fail("BASELINE_READBACK_FAILED", sha(target.read_bytes()) == values[name]["sha256"])
    index = Path(git(root, "rev-parse", "--git-path", "index"))
    if not index.is_absolute():
        index = root / index
    inventory = {
        "schema": "cv-evidence-baseline/v1",
        "snapshot_id": snapshot_id,
        "created_at": utc(),
        "files": values,
        "git_head": git_head(root),
        "git_index_sha256": sha(index.read_bytes()),
        "index_entries_sha256": sha(git(root, "ls-files", "--stage").encode()),
        "historical_manifest_validation": validated,
    }
    raw = encoded(inventory)
    with (folder / "inventory.json").open("xb") as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    fail("BASELINE_READBACK_FAILED", (folder / "inventory.json").read_bytes() == raw)
    complete = {"snapshot_id": snapshot_id, "inventory_sha256": sha(raw)}
    with (folder / "COMPLETE.json").open("xb") as stream:
        stream.write(encoded(complete))
    settings_path.parent.mkdir(parents=True, exist_ok=True)
    with settings_path.open("xb") as stream:
        stream.write(
            encoded(
                {
                    "schema": "cv-evidence-settings/v1",
                    "external_baseline_root": str(external_root),
                    **complete,
                }
            )
        )
    return {**complete, "protected_files": len(values), "readback_verified": True}
