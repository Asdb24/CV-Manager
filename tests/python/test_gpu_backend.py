"""scripts/gpu_backend.py: a GPU runtime comes only from the release's own archives, and the
comparison of two backends' ai_check reports (docs/design/GPU_DEVICE.md)."""

from __future__ import annotations

import hashlib
import zipfile
from pathlib import Path

import pytest
from test_ai_check import draft_of
from test_ai_dev_eval import record_of, report_of

from scripts import gpu_backend


def archive(path: Path, names: list[str]) -> Path:
    with zipfile.ZipFile(path, "w") as bundle:
        for name in names:
            bundle.writestr(f"build/bin/{name}", f"synthetic {name}")
    return path


def test_install_takes_only_the_pinned_files_of_an_official_archive(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    wanted = gpu_backend.runtime_files("vulkan")
    zipped = archive(tmp_path / "llama-b11681-bin-win-vulkan-x64.zip", [*wanted, "llama-cli.exe"])
    digest = hashlib.sha256(zipped.read_bytes()).hexdigest()
    monkeypatch.setitem(gpu_backend.OFFICIAL, "vulkan", {zipped.name: digest})
    runtime = tmp_path / "runtime-vulkan"
    written = gpu_backend.install("vulkan", [zipped], runtime)
    assert sorted(p.name for p in written) == sorted(wanted)
    assert sorted(p.name for p in runtime.iterdir()) == sorted(wanted)
    assert "ggml-vulkan.dll" in wanted and "llama-server.exe" in wanted


def test_install_refuses_an_archive_that_is_not_the_release(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    zipped = archive(tmp_path / "llama-b11681-bin-win-vulkan-x64.zip", ["llama-server.exe"])
    monkeypatch.setitem(gpu_backend.OFFICIAL, "vulkan", {zipped.name: "0" * 64})
    with pytest.raises(SystemExit):
        gpu_backend.install("vulkan", [zipped], tmp_path / "runtime")
    assert not (tmp_path / "runtime").exists()
    renamed = archive(tmp_path / "other.zip", ["llama-server.exe"])
    with pytest.raises(SystemExit):
        gpu_backend.install("vulkan", [renamed], tmp_path / "runtime")


def test_compare_counts_agreement_criterion_by_criterion(tmp_path: Path) -> None:
    same = draft_of({"a": (3, "MATCH", "SUPPORTED"), "b": (None, "PARTIAL", "DECLARED")})
    moved = draft_of({"a": (4, "MATCH", "SUPPORTED"), "b": (2, "PARTIAL", "DECLARED")})
    base = report_of([record_of("cv1", same), record_of("cv2", same)], "1" * 64)
    other = report_of([record_of("cv1", same), record_of("cv2", moved)], "1" * 64)
    # Another fixture's report is never paired with these.
    elsewhere = report_of([record_of("cv1", moved)], "2" * 64)
    (tmp_path / "cpu-g1.json").write_text(base.model_dump_json(), encoding="utf-8")
    (tmp_path / "gpu-g1.json").write_text(other.model_dump_json(), encoding="utf-8")
    (tmp_path / "gpu-g2.json").write_text(elsewhere.model_dump_json(), encoding="utf-8")
    result = gpu_backend.compare(str(tmp_path / "cpu-*.json"), str(tmp_path / "gpu-*.json"))
    assert (result.cvs, result.criteria) == (2, 4)
    assert (result.same_level, result.unknown_flips, result.same_status) == (2, 1, 4)
    assert [(d.cv, d.criterion, d.base_level, d.other_level) for d in result.differences] == [
        ("cv2", "a", 3, 4),
        ("cv2", "b", None, 2),
    ]
    assert "2/4 (50.0%)" in gpu_backend.summary(result)
