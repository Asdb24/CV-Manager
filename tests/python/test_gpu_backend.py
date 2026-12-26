"""scripts/gpu_backend.py: a GPU runtime comes only from the release's own archives, and the
comparison of two backends' ai_check reports (docs/design/GPU_DEVICE.md)."""

from __future__ import annotations

import hashlib
import json
import zipfile
from pathlib import Path

import pytest
from test_ai_check import draft_of
from test_ai_dev_eval import record_of, report_of

from scripts import gpu_backend, llama_archive, release_payload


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


def test_llama_archive_extract_takes_nested_wanted_files_and_ignores_others(tmp_path: Path) -> None:
    zipped = tmp_path / "llama.zip"
    with zipfile.ZipFile(zipped, "w") as bundle:
        bundle.writestr("nested/dir/", "")
        bundle.writestr("nested/dir/llama-server.exe", b"server")
        bundle.writestr("deep/ggml-vulkan.dll", b"vulkan")
        bundle.writestr("nested/dir/llama-cli.exe", b"ignored")
    out = tmp_path / "out"
    written = llama_archive.extract(zipped, ["llama-server.exe", "ggml-vulkan.dll"], out)
    assert written == {"llama-server.exe", "ggml-vulkan.dll"}
    assert sorted(p.name for p in out.iterdir()) == ["ggml-vulkan.dll", "llama-server.exe"]
    assert (out / "llama-server.exe").read_bytes() == b"server"
    assert (out / "ggml-vulkan.dll").read_bytes() == b"vulkan"


@pytest.mark.parametrize("folder_name", ["llama-cpu", "llama-vulkan"])
def test_llama_part_stops_on_missing_or_changed_runtime_files(
    tmp_path: Path, folder_name: str
) -> None:
    good = {"llama-server.exe": b"server-bytes", "ggml.dll": b"ggml-bytes"}
    manifest = tmp_path / f"{folder_name}.json"
    manifest.write_text(
        json.dumps(
            {
                "assets": [
                    {
                        "role": "runtime",
                        "path": name,
                        "sha256": hashlib.sha256(body).hexdigest(),
                    }
                    for name, body in good.items()
                ]
            }
        ),
        encoding="utf-8",
    )

    def pack(path: Path, files: dict[str, bytes]) -> Path:
        with zipfile.ZipFile(path, "w") as bundle:
            for name, body in files.items():
                bundle.writestr(f"bin/{name}", body)
        return path

    ok_zip = pack(tmp_path / "ok.zip", good)
    target = tmp_path / folder_name
    release_payload.llama_part(ok_zip, manifest, target)
    assert sorted(p.name for p in target.iterdir()) == sorted(good)

    missing_zip = pack(tmp_path / "missing.zip", {"llama-server.exe": good["llama-server.exe"]})
    with pytest.raises(SystemExit, match="LLAMA_RUNTIME_FILE_INVALID ggml.dll"):
        release_payload.llama_part(missing_zip, manifest, tmp_path / f"{folder_name}-missing")

    changed_zip = pack(tmp_path / "changed.zip", {**good, "ggml.dll": b"tampered"})
    with pytest.raises(SystemExit, match="LLAMA_RUNTIME_FILE_INVALID ggml.dll"):
        release_payload.llama_part(changed_zip, manifest, tmp_path / f"{folder_name}-changed")


def test_resolve_imports_accepts_driver_dll_only_in_llama_vulkan(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    crt = tmp_path / "crt" / "14.40" / "x64" / "Microsoft.VC143.CRT"
    crt.mkdir(parents=True)
    (crt / "msvcp140.dll").write_bytes(b"crt")
    fake_windows = tmp_path / "windows"
    (fake_windows / "System32").mkdir(parents=True)
    monkeypatch.setenv("SystemRoot", str(fake_windows))
    monkeypatch.setattr(release_payload, "visual_cpp_runtime", lambda: crt)

    payload = tmp_path / "payload"
    for folder in [
        payload / "python" / "Lib" / "site-packages",
        payload / "pgsql" / "bin",
        payload / "llama-cpu",
        payload / "llama-vulkan",
    ]:
        folder.mkdir(parents=True)
    cpu_server = payload / "llama-cpu" / "llama-server.exe"
    vulkan_dll = payload / "llama-vulkan" / "ggml-vulkan.dll"
    cpu_server.write_bytes(b"MZ")
    vulkan_dll.write_bytes(b"MZ")

    table: dict[Path, set[str]] = {
        cpu_server: {"msvcp140.dll"},
        vulkan_dll: {"msvcp140.dll", "vulkan-1.dll"},
    }
    monkeypatch.setattr(release_payload, "imports", lambda p: table.get(p, set()))
    resolved = release_payload.resolve_imports(payload, ["msvcp140.dll"], ["vulkan-1.dll"])
    assert resolved["copied"] == {"llama-cpu": ["msvcp140.dll"], "llama-vulkan": ["msvcp140.dll"]}
    assert (payload / "llama-vulkan" / "msvcp140.dll").is_file()

    # The same driver DLL imported by llama-cpu must still stop the build.
    table[cpu_server] = {"msvcp140.dll", "vulkan-1.dll"}
    with pytest.raises(SystemExit, match="UNRESOLVED_IMPORTS"):
        release_payload.resolve_imports(payload, ["msvcp140.dll"], ["vulkan-1.dll"])
