"""Build the payload of the installed copy from pinned downloads and this repository.

    uv run --frozen python scripts/release_payload.py build --out <folder>

Meant for the GitHub-hosted release workflow, which has the network and Visual Studio's
redistributable runtime; release packages are never built on a personal machine. Steps:

1. download each archive of contracts/release-payload.json and refuse any other bytes;
2. python/: CPython 3.13.15, the locked runtime dependencies (hashes required) and this
   project's wheel, byte-compiled so the installed copy never writes into its own folder;
3. pgsql/: PostgreSQL 18 bin, lib and share only;
4. llama-cpu/ and llama-vulkan/: the pinned runtime files of contracts/model-manifest.json and
   contracts/model-manifest-vulkan.json, each checked;
5. app/ and release.json (scripts/standalone_payload.py);
6. the Microsoft C++ runtime DLLs a folder's programs import and do not carry, copied next
   to them from the runner's Visual Studio; driver-provided DLLs (driver_provided) are accepted
   only in llama-vulkan/; any other import that is neither beside the program nor part of
   Windows fails the build;
7. payload-manifest.json: every file with its size and SHA-256.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import llama_archive, release_licenses  # noqa: E402
from scripts.standalone_payload import write_app  # noqa: E402

LEDGER = ROOT / "contracts/release-payload.json"
MODEL_MANIFEST = ROOT / "contracts/model-manifest.json"
VULKAN_MANIFEST = ROOT / "contracts/model-manifest-vulkan.json"
# The EDB build the ledger pins, as the licence notices name it.
POSTGRESQL_VERSION = "18.6-1"
CHUNK = 1024 * 1024
WINDOWS_SETS = ("api-ms-win-", "ext-ms-win-")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch(pin: dict[str, Any], folder: Path) -> Path:
    name = PurePosixPath(urllib.request.url2pathname(pin["url"].rsplit("/", 1)[1])).name
    target = folder / name
    request = urllib.request.Request(pin["url"], headers={"User-Agent": "release-payload"})  # noqa: S310
    with urllib.request.urlopen(request, timeout=300) as response, target.open("wb") as out:  # noqa: S310
        shutil.copyfileobj(response, out, CHUNK)
    actual = sha256(target)
    if actual != pin["sha256"]:
        raise SystemExit(f"DOWNLOAD_DIGEST_MISMATCH {name}: {actual}")
    if "bytes" in pin and target.stat().st_size != pin["bytes"]:
        raise SystemExit(f"DOWNLOAD_SIZE_MISMATCH {name}")
    return target


def run(command: list[str]) -> None:
    print("+", " ".join(command), flush=True)
    subprocess.run(command, check=True)  # noqa: S603 - fixed tools of this recipe


def python_part(archive: Path, payload: Path, work: Path) -> None:
    with tarfile.open(archive) as tar:
        tar.extractall(work / "python-unpacked", filter="data")
    shutil.move(work / "python-unpacked" / "python", payload / "python")
    interpreter = payload / "python" / "python.exe"
    requirements = work / "requirements.txt"
    run(
        [
            "uv",
            "export",
            "--frozen",
            "--no-dev",
            "--no-emit-project",
            "--format",
            "requirements.txt",
            "--output-file",
            str(requirements),
        ]
    )
    install = ["uv", "pip", "install", "--python", str(interpreter), "--system"]
    install += ["--break-system-packages", "--link-mode", "copy", "--compile-bytecode"]
    run([*install, "--no-deps", "--require-hashes", "-r", str(requirements)])
    wheels = work / "wheels"
    run(["uv", "build", "--wheel", "--out-dir", str(wheels), str(ROOT)])
    [wheel] = list(wheels.glob("*.whl"))
    run([*install, "--no-deps", str(wheel)])


def postgresql_part(archive: Path, payload: Path, keep: list[str], leave: list[str]) -> None:
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.infolist():
            parts = PurePosixPath(member.filename).parts
            if len(parts) < 3 or parts[0] != "pgsql" or parts[1] not in keep or member.is_dir():
                continue
            # Procedural languages the application never uses; they need a Perl, Python or
            # Tcl the payload does not carry (the import check fails on them otherwise).
            if any(word in parts[-1].lower() for word in leave):
                continue
            target = payload / "pgsql" / Path(*parts[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(member) as source, target.open("wb") as out:
                shutil.copyfileobj(source, out, CHUNK)


def llama_part(archive: Path, manifest: Path, folder: Path) -> None:
    raw = json.loads(manifest.read_text(encoding="utf-8"))
    wanted = {a["path"]: a for a in raw["assets"] if a["role"] == "runtime"}
    llama_archive.extract(archive, wanted, folder)
    for name, asset in wanted.items():
        path = folder / name
        if not path.is_file() or sha256(path) != asset["sha256"]:
            raise SystemExit(f"LLAMA_RUNTIME_FILE_INVALID {name}")


def imports(path: Path) -> set[str]:
    """DLL names a PE file imports, normal and delay-loaded, lower case."""
    data = path.read_bytes()
    if data[:2] != b"MZ":
        return set()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe : pe + 4] != b"PE\0\0":
        return set()
    sections = struct.unpack_from("<H", data, pe + 6)[0]
    optional_size = struct.unpack_from("<H", data, pe + 20)[0]
    optional = pe + 24
    magic = struct.unpack_from("<H", data, optional)[0]
    directories = optional + (112 if magic == 0x20B else 96)
    table = optional + optional_size
    spans: list[tuple[int, int, int, int]] = [
        struct.unpack_from("<IIII", data, table + 40 * i + 8) for i in range(sections)
    ]

    def offset(rva: int) -> int | None:
        for size, address, raw_size, raw in spans:
            if address <= rva < address + max(size, raw_size):
                return raw + rva - address
        return None

    def name_at(rva: int) -> str:
        start = offset(rva)
        if start is None:
            return ""
        return data[start : data.index(b"\0", start)].decode("ascii", "replace").lower()

    names: set[str] = set()
    for index, width, name_field in [(1, 20, 12), (13, 32, 4)]:
        rva, _ = struct.unpack_from("<II", data, directories + 8 * index)
        position = offset(rva) if rva else None
        while position is not None and position + width <= len(data):
            entry = data[position : position + width]
            if not any(entry):
                break
            name_rva = struct.unpack_from("<I", entry, name_field)[0]
            if name_rva:
                names.add(name_at(name_rva))
            position += width
    names.discard("")
    return names


def visual_cpp_runtime() -> Path:
    vswhere = (
        Path(os.environ["ProgramFiles(x86)"]) / "Microsoft Visual Studio/Installer/vswhere.exe"
    )
    found = subprocess.run(  # noqa: S603
        [str(vswhere), "-latest", "-products", "*", "-property", "installationPath"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    folders = sorted(Path(found, "VC/Redist/MSVC").glob("*/x64/Microsoft.VC14*.CRT"))
    if not folders:
        raise SystemExit("MSVC_REDIST_NOT_FOUND")
    return folders[-1]


def resolve_imports(
    payload: Path, runtime_names: list[str], driver_names: list[str]
) -> dict[str, Any]:
    """Copy the C++ runtime where a folder needs it; fail on anything else unresolved."""
    crt = visual_cpp_runtime()
    system = Path(os.environ["SystemRoot"]) / "System32"
    runtime = {name.lower() for name in runtime_names}
    driver = {name.lower() for name in driver_names}
    groups = {
        "python": [payload / "python"],
        "pgsql": [payload / "pgsql" / "bin"],
        "llama-cpu": [payload / "llama-cpu"],
        "llama-vulkan": [payload / "llama-vulkan"],
    }
    # Wheels repaired by delvewheel load their own DLLs from a "<package>.libs" folder.
    groups["python"] += sorted((payload / "python" / "Lib" / "site-packages").glob("*.libs"))
    copied: dict[str, list[str]] = {}
    missing: list[str] = []
    for group, search in groups.items():
        top = payload / group
        for program in sorted(
            p for p in top.rglob("*") if p.suffix.lower() in {".exe", ".dll", ".pyd"}
        ):
            beside = [program.parent, *search]
            for name in sorted(imports(program)):
                if name.startswith(WINDOWS_SETS):
                    continue
                if any((folder / name).is_file() for folder in beside):
                    continue
                if group == "llama-vulkan" and name in driver:
                    continue
                if name in runtime:
                    source = crt / name
                    if not source.is_file():
                        missing.append(f"{program.relative_to(payload)} -> {name}")
                        continue
                    shutil.copyfile(source, search[0] / name)
                    copied.setdefault(group, []).append(name)
                    continue
                if (system / name).is_file():
                    continue
                missing.append(f"{program.relative_to(payload)} -> {name}")
    if missing:
        raise SystemExit("UNRESOLVED_IMPORTS\n" + "\n".join(sorted(set(missing))))
    return {
        "msvc_runtime_folder": crt.name,
        "msvc_runtime_version": crt.parent.parent.name,
        "copied": {k: sorted(set(v)) for k, v in copied.items()},
    }


def payload_manifest(payload: Path, extra: dict[str, Any]) -> None:
    files = [
        {"path": p.relative_to(payload).as_posix(), "bytes": p.stat().st_size, "sha256": sha256(p)}
        for p in sorted(payload.rglob("*"))
        if p.is_file()
    ]
    body = {"version": "payload-manifest-v1", **extra, "files": files}
    (payload / "payload-manifest.json").write_text(
        json.dumps(body, indent=2) + "\n", encoding="utf-8"
    )


def build(out: Path) -> None:
    ledger = json.loads(LEDGER.read_text(encoding="utf-8"))
    if out.exists():
        raise SystemExit("OUTPUT_EXISTS")
    payload = write_app(out)
    with tempfile.TemporaryDirectory() as temporary:
        work = Path(temporary)
        downloads = {key: fetch(pin, work) for key, pin in ledger["downloads"].items()}
        python_part(downloads["python"], payload, work)
        postgresql_part(
            downloads["postgresql"], payload, ledger["postgresql_keep"], ledger["postgresql_leave"]
        )
        llama_part(downloads["llama_cpu"], MODEL_MANIFEST, payload / "llama-cpu")
        llama_part(downloads["llama_vulkan"], VULKAN_MANIFEST, payload / "llama-vulkan")
        release_licenses.collect(
            payload,
            downloads,
            {
                "postgresql": POSTGRESQL_VERSION,
                "llama_cpu": ledger["llama_tag"],
                "llama_vulkan": ledger["llama_tag"],
            },
        )
    # Alembic loads the migrations from source; compiled now, the installed copy never writes
    # __pycache__ into its own folder (which an uninstall would then leave behind).
    run(
        [
            str(payload / "python" / "python.exe"),
            "-I",
            "-m",
            "compileall",
            "-q",
            str(payload / "app"),
        ]
    )
    resolved = resolve_imports(payload, ledger["msvc_runtime"], ledger["driver_provided"])
    payload_manifest(payload, {"imports": resolved})
    print(json.dumps({"payload": str(payload), **resolved}, indent=2))


def main() -> None:
    # Paths are Vietnamese on purpose; the runner's console code page cannot print them.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    built = commands.add_parser("build")
    built.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "build":
        build(args.out.resolve())


if __name__ == "__main__":
    main()
