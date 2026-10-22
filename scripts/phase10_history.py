"""Additive external preservation of owned failed/diagnostic Phase10 records."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from scripts.verification.completion import atomic_new
from scripts.verification.core import contained, encoded, fail, no_links, read_json, sha, utc
from scripts.verification.storage import new_run_id


def check(root: Path, reference: dict[str, str]) -> int:
    snapshot_path = contained(root, reference["path"])
    raw = snapshot_path.read_bytes()
    fail("P10_HISTORY_RECEIPT_CHANGED", sha(raw) == reference["sha256"])
    data = read_json(snapshot_path)
    outside = Path(data["external"])
    no_links(outside)
    fail(
        "P10_HISTORY_EXTERNAL_INVALID",
        outside.is_absolute() and not outside.resolve().is_relative_to(root.resolve()),
    )
    fail("P10_HISTORY_EXTERNAL_RECEIPT_CHANGED", (outside / "snapshot.json").read_bytes() == raw)
    for name, digest in data["files"].items():
        original = contained(outside / "files", name).read_bytes()
        fail("P10_HISTORY_ORIGINAL_CHANGED:" + name, sha(original) == digest)
        fail("P10_HISTORY_CHANGED:" + name, contained(root, name).read_bytes() == original)
    return len(data["files"])


def snapshot(root: Path) -> dict[str, Any]:
    from scripts.phase10_tooling import INPUTS, preserved
    from scripts.verification.processes import process_identity, writer_is_running

    preserved(root)
    inputs = read_json(root / INPUTS)
    entry = read_json(root / inputs["entry"])
    identity = new_run_id()
    outside = Path(entry["external"]) / "owned-history" / identity
    no_links(outside)
    outside.mkdir(parents=True, exist_ok=False)
    names: set[str] = set()
    runs = list((root / "docs/verification-runs/phase-10-development").iterdir())
    numbered = root / "docs/verification-runs/phase-10"
    if numbered.exists():
        for folder in numbered.iterdir():
            # Preserve abandoned partial runs without reopening or mutating them.
            coordinator = read_json(folder / "coordinator.json")
            process = process_identity(coordinator["pid"])
            if process is not None:
                # Windows can reuse historical PIDs. A process born after this
                # coordinator receipt cannot be its original writer.
                created = datetime.fromtimestamp(
                    (int(process["created"]) - 116444736000000000) / 10000000, UTC
                )
                fail(
                    "P10_HISTORY_ACTIVE_RUN",
                    created > datetime.fromisoformat(coordinator["created_at"]),
                )
            for writer in folder.glob("commands/*/attempt-*/artifacts/.writers/*/start.json"):
                fail(
                    "P10_HISTORY_ACTIVE_WRITER",
                    not writer_is_running(read_json(writer)["identity"]),
                )
            runs.append(folder)
    bases = [root / ".local/phase10", root / ".local/phase10-ui", *runs]
    bases.extend(root / ".local/verification/completions" / p.name for p in runs)
    for base in bases:
        if base.exists():
            names.update(p.relative_to(root).as_posix() for p in base.rglob("*") if p.is_file())
    files = {}
    covered = set()
    for reference in inputs.get("history_extensions", []):
        covered.update(read_json(root / reference["path"])["files"])
    for name in sorted(names - covered):
        raw = contained(root, name).read_bytes()
        destination = contained(outside / "files", name)
        destination.parent.mkdir(parents=True, exist_ok=True)
        atomic_new(destination, raw)
        fail("P10_HISTORY_COPY_FAILED", destination.read_bytes() == raw)
        files[name] = sha(raw)
    data = {
        "schema": "cv-phase10-owned-history/v1",
        "at": utc(),
        "external": str(outside),
        "files": files,
        "scope": "Additive current owned history; no original baseline refresh or loss repair.",
    }
    raw = encoded(data)
    atomic_new(outside / "snapshot.json", raw)
    local = root / ".local/phase10-history" / identity / "snapshot.json"
    local.parent.mkdir(parents=True, exist_ok=False)
    atomic_new(local, raw)
    reference = {"path": local.relative_to(root).as_posix(), "sha256": sha(raw)}
    check(root, reference)
    return reference


if __name__ == "__main__":
    print(json.dumps(snapshot(Path.cwd())))
