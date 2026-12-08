"""The license bundle keeps the notice of third-party code copied into the repository.

The npm walk skips the workspace's own packages, so code vendored inside them (the shadcn CSS
under packages/ui) is found by its SOURCE.json and its license text kept beside it.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts import release_licenses


def test_the_repository_vendored_shadcn_notice_is_kept(tmp_path: Path) -> None:
    entries = release_licenses.vendored(tmp_path)
    shadcn = [e for e in entries if e.name == "shadcn"]
    assert len(shadcn) == 1
    assert shadcn[0].license == "MIT"
    kept = tmp_path / shadcn[0].files[0]
    assert kept.name == "SHADCN_LICENSE.md"
    assert "Copyright (c) 2023 shadcn" in kept.read_text(encoding="utf-8")


def test_vendored_code_without_a_license_text_stops_the_build(tmp_path: Path) -> None:
    root = tmp_path / "repo"
    copy = root / "packages" / "x" / "vendor"
    copy.mkdir(parents=True)
    (copy / "SOURCE.json").write_text(
        json.dumps({"package": "lib", "version": "1.0.0", "license": "MIT"}), encoding="utf-8"
    )
    (copy / "lib.css").write_text("a{}", encoding="utf-8")
    out = tmp_path / "out"
    with pytest.raises(SystemExit, match="LICENSE_TEXT_MISSING: vendored lib"):
        release_licenses.vendored(out, root)
    (copy / "LICENSE").write_text("MIT License", encoding="utf-8")
    (entry,) = release_licenses.vendored(out, root)
    assert entry.files == ["vendored/lib-1.0.0/LICENSE"]
