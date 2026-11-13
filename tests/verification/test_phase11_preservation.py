"""Negative preservation controls in disposable repositories, never old evidence."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any

import pytest

from scripts.phase11_tooling import verify_entry
from scripts.verification.core import EvidenceError, encoded, executable, sha


def _git(root: Path, *args: str) -> bytes:
    return subprocess.check_output(  # noqa: S603 - isolated fixture and fixed git
        [executable("git"), *args],
        cwd=root,
        env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
        stderr=subprocess.PIPE,
        timeout=30,
    )


@pytest.fixture
def entry_fixture(tmp_path: Path) -> dict[str, Any]:
    root = tmp_path / "root"
    root.mkdir()
    _git(root, "init", "--quiet")
    originals = {
        ".gitignore": b".local/\n",
        "source.py": b"VALUE = 'entry'\n",
        "partial.txt": b"committed\n",
        "absent.txt": b"will be absent at entry\n",
        "docs/STATUS.md": b"Dated status prefix\n",
        "docs/phases/PHASE_10_STATUS.md": b"Historical bounded gate\n",
        "apps/api/migrations/versions/0035.sql": b"-- frozen applied bytes\n",
    }
    for name, content in originals.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    _git(root, "add", "--", *originals)
    _git(
        root,
        "-c",
        "user.name=Synthetic preservation fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "--quiet",
        "-m",
        "Synthetic entry",
    )
    # Preserve a partially staged file, an unstaged deletion and an ignored pointer.
    (root / "partial.txt").write_bytes(b"staged portion\n")
    _git(root, "add", "--", "partial.txt")
    (root / "partial.txt").write_bytes(b"staged portion\nunstaged portion\n")
    (root / "absent.txt").unlink()
    pointer = "docs/verification/private/STATUS.md"
    target = root / pointer
    target.parent.mkdir(parents=True)
    target.write_bytes(b"Ignored historical pointer\n")
    exclude = root / ".git/info/exclude"
    exclude.write_bytes(exclude.read_bytes() + b"\n/" + pointer.encode() + b"\n")
    paths = _git(root, "ls-files", "-c", "-o", "--exclude-standard", "-z")
    files: dict[str, Any] = {}
    for name in paths.decode().rstrip("\0").split("\0"):
        path = root / name
        files[name] = (
            {
                "sha256": sha(path.read_bytes()),
                "size": path.stat().st_size,
                "mtime_ns": path.stat().st_mtime_ns,
            }
            if path.is_file()
            else {"missing": True}
        )
    ignored = {
        pointer: {
            "sha256": sha(target.read_bytes()),
            "size": target.stat().st_size,
            "mtime_ns": target.stat().st_mtime_ns,
        }
    }
    folder = root / ".local/run"
    folder.mkdir(parents=True)
    outside = tmp_path / "outside"
    outside.mkdir()
    authority = encoded({"synthetic": True})
    entry = {
        "schema": "cv-phase11-entry/v1",
        "root": str(root),
        "external": str(outside),
        "head": _git(root, "rev-parse", "HEAD").decode().strip(),
        "branch": _git(root, "branch", "--show-current").decode().strip(),
        "files": files,
        "ignored_current_pointers": ignored,
        "git_ignore_sha256": sha(exclude.read_bytes()),
        "predecessor_authority_sha256": sha(authority),
    }
    copies = {
        "entry.json": encoded(entry),
        "predecessor-authority.json": authority,
        "index": (root / ".git/index").read_bytes(),
        "staged.entries": _git(root, "ls-files", "--stage", "-z"),
    }
    for name, content in copies.items():
        (folder / name).write_bytes(content)
        (outside / name).write_bytes(content)
    (folder / "status-prefix").write_bytes(originals["docs/STATUS.md"])
    inputs = {
        "schema": "cv-phase11-inputs/v1",
        "entry": ".local/run/entry.json",
        "entry_sha256": sha(copies["entry.json"]),
        "raw_index_sha256": sha(copies["index"]),
        "staged_entries_sha256": sha(copies["staged.entries"]),
        "owned_changed_paths": ["docs/STATUS.md", "source.py"],
        "append_only": ["docs/STATUS.md"],
        "append_prefixes": {"docs/STATUS.md": "status-prefix"},
    }
    return {"root": root, "folder": folder, "outside": outside, "inputs": inputs}


def test_preserves_dirty_prefix_and_allows_only_declared_edits(
    entry_fixture: dict[str, Any],
) -> None:
    root, inputs = entry_fixture["root"], entry_fixture["inputs"]
    (root / "source.py").write_bytes(b"VALUE = 'owned edit'\n")
    path = root / "docs/STATUS.md"
    path.write_bytes(path.read_bytes() + b"New dated section\n")
    result = verify_entry(root, inputs)
    assert result["raw_index_staged_HEAD_preserved"] is True
    assert result["ignored_current_pointers"] == 1
    assert {row["path"] for row in result["mutations"]} == {"source.py", "docs/STATUS.md"}
    assert result["losses_restored"] is False


@pytest.mark.parametrize(
    "name",
    [
        "partial.txt",
        "docs/phases/PHASE_10_STATUS.md",
        "docs/verification/private/STATUS.md",
        "apps/api/migrations/versions/0035.sql",
    ],
)
def test_rejects_unrelated_frozen_and_ignored_mutations(
    entry_fixture: dict[str, Any],
    name: str,
) -> None:
    (entry_fixture["root"] / name).write_bytes(b"unauthorized bytes\n")
    with pytest.raises(EvidenceError, match="PHASE11_UNRELATED_OR_CLOSED_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


@pytest.mark.parametrize(
    "name", ["docs/phases/PHASE_10_STATUS.md", "docs/verification/private/STATUS.md"]
)
def test_rejects_closed_timestamp_rewrite(entry_fixture: dict[str, Any], name: str) -> None:
    path = entry_fixture["root"] / name
    before = path.stat()
    os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns + 10_000_000_000))
    with pytest.raises(EvidenceError, match="PHASE11_CLOSED_MTIME_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_index_bytes_even_with_unchanged_staged_tuples(
    entry_fixture: dict[str, Any],
) -> None:
    path = entry_fixture["root"] / ".git/index"
    path.write_bytes(path.read_bytes() + b"changed bytes")
    with pytest.raises(EvidenceError, match="PHASE11_RAW_INDEX_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_coordinated_index_snapshot_replacement(entry_fixture: dict[str, Any]) -> None:
    for base in (entry_fixture["root"] / ".git", entry_fixture["folder"], entry_fixture["outside"]):
        (base / "index").write_bytes(b"replacement index")
    with pytest.raises(EvidenceError, match="PHASE11_GIT_SNAPSHOT_PIN_CHANGED:index"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_staging_new_content(entry_fixture: dict[str, Any]) -> None:
    _git(entry_fixture["root"], "add", "--", "partial.txt")
    with pytest.raises(EvidenceError, match="PHASE11_RAW_INDEX_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


@pytest.mark.parametrize(
    "name", ["entry.json", "index", "staged.entries", "predecessor-authority.json"]
)
def test_rejects_external_copy_tampering(entry_fixture: dict[str, Any], name: str) -> None:
    path = entry_fixture["outside"] / name
    path.write_bytes(path.read_bytes() + b"drift")
    with pytest.raises(EvidenceError, match="PHASE11_EXTERNAL_COPY_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_historical_allowlist_waiver(entry_fixture: dict[str, Any]) -> None:
    inputs = entry_fixture["inputs"]
    inputs["owned_changed_paths"] = sorted(
        [
            *inputs["owned_changed_paths"],
            "apps/api/migrations/versions/0035.sql",
        ]
    )
    with pytest.raises(EvidenceError, match="PHASE11_CLOSED_PATH_WAIVER_FORBIDDEN"):
        verify_entry(entry_fixture["root"], inputs)


def test_rejects_creation_of_previously_missing_file(entry_fixture: dict[str, Any]) -> None:
    (entry_fixture["root"] / "absent.txt").write_bytes(b"new content")
    with pytest.raises(EvidenceError, match="PHASE11_ENTRY_MISSING_PATH_CREATED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_rewritten_dated_prefix(entry_fixture: dict[str, Any]) -> None:
    (entry_fixture["root"] / "docs/STATUS.md").write_bytes(b"rewritten history\n")
    with pytest.raises(EvidenceError, match="PHASE11_DATED_PREFIX_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_changed_git_exclude(entry_fixture: dict[str, Any]) -> None:
    path = entry_fixture["root"] / ".git/info/exclude"
    path.write_bytes(path.read_bytes() + b"\n/another-path\n")
    with pytest.raises(EvidenceError, match="PHASE11_GIT_EXCLUDE_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_changed_branch(entry_fixture: dict[str, Any]) -> None:
    _git(entry_fixture["root"], "branch", "-m", "synthetic-other-branch")
    with pytest.raises(EvidenceError, match="PHASE11_BRANCH_CHANGED"):
        verify_entry(entry_fixture["root"], entry_fixture["inputs"])


def test_rejects_noncanonical_path_in_entry(entry_fixture: dict[str, Any]) -> None:
    folder, outside, inputs = (entry_fixture[key] for key in ("folder", "outside", "inputs"))
    path = folder / "entry.json"
    entry = json.loads(path.read_bytes())
    entry["files"]["../escape"] = {"missing": True}
    content = encoded(entry)
    path.write_bytes(content)
    (outside / "entry.json").write_bytes(content)
    inputs["entry_sha256"] = sha(content)
    with pytest.raises(EvidenceError, match="EVIDENCE_CHILD_PATH_INVALID"):
        verify_entry(entry_fixture["root"], inputs)
