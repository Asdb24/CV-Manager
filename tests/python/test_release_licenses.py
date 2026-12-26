"""The license bundle keeps the notice of third-party code copied into the repository.

The npm walk skips the workspace's own packages, so code vendored inside them (the shadcn CSS
under packages/ui) is found by its SOURCE.json and its license text kept beside it.
"""

from __future__ import annotations

import json
import zipfile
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


def test_collect_includes_vulkan_archive_notices_and_requires_them(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    payload = tmp_path / "payload"
    (payload / "python").mkdir(parents=True)
    (payload / "python" / "LICENSE.txt").write_text("PSF", encoding="utf-8")

    def zip_with(name: str, files: dict[str, str]) -> Path:
        path = tmp_path / name
        with zipfile.ZipFile(path, "w") as bundle:
            for member, content in files.items():
                bundle.writestr(member, content)
        return path

    archives = {
        "postgresql": zip_with("pg.zip", {"pgsql/COPYRIGHT": "PostgreSQL License"}),
        "llama_cpu": zip_with("cpu.zip", {"LICENSE": "MIT CPU"}),
        "llama_vulkan": zip_with("vulkan.zip", {"LICENSE": "MIT Vulkan"}),
    }
    versions = {"postgresql": "18.6-1", "llama_cpu": "b11681", "llama_vulkan": "b11681"}
    monkeypatch.setattr(release_licenses, "vendored", lambda _out: [])
    monkeypatch.setattr(release_licenses, "python_packages", lambda _p, _o: [])
    monkeypatch.setattr(release_licenses, "desktop_npm", lambda _out: [])
    monkeypatch.setattr(release_licenses, "desktop_rust", lambda _out: [])

    release_licenses.collect(payload, archives, versions)
    index = (payload / "licenses" / "README.txt").read_text(encoding="utf-8")
    assert "[llama.cpp] llama.cpp b11681: MIT" in index
    assert "[llama.cpp] llama.cpp (Vulkan) b11681: MIT" in index
    assert "MIT Vulkan" in (
        payload / "licenses" / "llama.cpp" / "llama.cpp__Vulkan_-b11681" / "LICENSE"
    ).read_text(encoding="utf-8")

    archives["llama_vulkan"] = zip_with("vulkan-empty.zip", {"ggml-vulkan.dll": "bin"})
    with pytest.raises(SystemExit, match=r"LICENSE_TEXT_MISSING: llama\.cpp \(Vulkan\)"):
        release_licenses.collect(payload, archives, versions)
