"""Collect the license texts of everything the installed copy carries.

Called by scripts/release_payload.py once the payload is assembled. It writes
payload/licenses/ with one folder per component and an index, licenses/README.txt, that names
every component, its version, its declared license, and the files kept for it:

    project/          this application (MIT)
    vendored/         third-party code copied into this repository (a SOURCE.json beside it)
    python/           CPython and the libraries python-build-standalone bundles
    python-packages/  each runtime package installed in the payload's Python
    postgresql/       PostgreSQL and the libraries EDB bundles
    llama.cpp/        llama.cpp (CPU and Vulkan archives) and LLVM OpenMP
    msvc-runtime/     the note on the Microsoft C++ runtime DLLs
    desktop-npm/      each npm package the desktop interface bundles
    desktop-rust/     each crate linked into the desktop shell

A component that declares a license but ships no text of it is listed with "no license file
shipped"; the build stops only when a component has neither.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import zipfile
from dataclasses import dataclass, field
from email.parser import HeaderParser
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
# The CPython contracts/release-payload.json pins, as the notices name it.
PYTHON_VERSION = "3.13.15"
NOTICE = re.compile(
    r"^(licen[cs]e|copying|notice|copyright|authors|patents|third[_-]?party|.*_licen[cs]e)"
    r"([._-].*)?$",
    re.IGNORECASE,
)
SKIP_SUFFIXES = {".py", ".pyc", ".pyd", ".dll", ".exe", ".js", ".mjs", ".cjs", ".ts", ".rs"}


@dataclass
class Entry:
    group: str
    name: str
    version: str
    license: str
    files: list[str] = field(default_factory=list)


def notice_files(folder: Path, depth: int = 2) -> list[Path]:
    found: list[Path] = []
    if not folder.is_dir():
        return found
    for path in sorted(folder.rglob("*")):
        relative = path.relative_to(folder)
        if (
            path.is_file()
            and len(relative.parts) <= depth
            and NOTICE.match(path.name)
            and path.suffix.lower() not in SKIP_SUFFIXES
            and "node_modules" not in relative.parts
        ):
            found.append(path)
    return found


def keep(out: Path, entry: Entry, sources: list[Path], base: Path) -> Entry:
    target = out / entry.group / safe(f"{entry.name}-{entry.version}")
    for source in sources:
        destination = target / source.relative_to(base)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
        entry.files.append(destination.relative_to(out).as_posix())
    return entry


def safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._@+-]", "_", name)


def vendored(out: Path, root: Path = ROOT) -> list[Entry]:
    """Third-party code copied into the workspace packages, which the npm walk skips: each copy
    sits in a folder with a SOURCE.json (package, version, license) and its license text."""
    entries = []
    for folder in ("packages", "apps"):
        for source in sorted((root / folder).rglob("SOURCE.json")):
            parts = source.relative_to(root).parts
            if any(part in {"node_modules", "target", "dist"} for part in parts):
                continue
            facts = json.loads(source.read_text(encoding="utf-8"))
            entry = Entry(
                "vendored",
                str(facts["package"]),
                str(facts["version"]),
                str(facts.get("license") or ""),
            )
            texts = notice_files(source.parent, depth=1)
            if not texts:
                raise SystemExit(f"LICENSE_TEXT_MISSING: vendored {entry.name}")
            entries.append(keep(out, entry, texts, source.parent))
    return entries


def python_packages(payload: Path, out: Path) -> list[Entry]:
    site = payload / "python" / "Lib" / "site-packages"
    entries = []
    for info in sorted(site.glob("*.dist-info")):
        meta = HeaderParser().parsestr((info / "METADATA").read_text(encoding="utf-8"))
        declared = meta.get("License-Expression") or meta.get("License") or ""
        if not declared or len(declared) > 80:
            classifiers = [
                c.split("::")[-1].strip()
                for c in meta.get_all("Classifier") or []
                if c.startswith("License ::")
            ]
            declared = ", ".join(classifiers) or declared[:80]
        entry = Entry("python-packages", meta["Name"], meta["Version"], declared or "UNKNOWN")
        entries.append(keep(out, entry, notice_files(info, depth=3), info))
    return entries


def python_runtime(payload: Path, out: Path) -> Entry:
    base = payload / "python"
    files = [p for p in notice_files(base, depth=1)] + notice_files(base / "licenses", depth=2)
    return keep(out, Entry("python", "CPython", PYTHON_VERSION, "PSF-2.0"), files, base)


def from_archive(archive: Path, out: Path, entry: Entry, inside: str | None = None) -> Entry:
    """License-like members of a downloaded archive, optionally below one folder only."""
    target = out / entry.group / safe(f"{entry.name}-{entry.version}")
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.infolist():
            path = PurePosixPath(member.filename)
            if member.is_dir() or not NOTICE.match(path.name):
                continue
            if path.suffix.lower() in SKIP_SUFFIXES:
                continue
            if inside is not None and (not path.parts or path.parts[0] != inside):
                continue
            # The root's notices and those of doc folders; not every test fixture.
            if len(path.parts) > 4:
                continue
            destination = target / Path(*path.parts)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(member) as source, destination.open("wb") as copy:
                shutil.copyfileobj(source, copy)
            entry.files.append(destination.relative_to(out).as_posix())
    return entry


def resolve(lock: dict[str, dict[str, object]], at: str, name: str) -> str | None:
    """Node's lookup: the nearest node_modules/<name> above the requiring package."""
    base = at
    while True:
        candidate = f"{base}/node_modules/{name}" if base else f"node_modules/{name}"
        if candidate in lock:
            return candidate
        if not base:
            return None
        cut = base.rfind("/node_modules/")
        base = base[:cut] if cut >= 0 else ""


def desktop_npm(out: Path) -> list[Entry]:
    lock: dict[str, dict[str, object]] = json.loads(
        (ROOT / "package-lock.json").read_text(encoding="utf-8")
    )["packages"]
    seen: set[str] = set()
    queue = ["apps/desktop"]
    while queue:
        at = queue.pop()
        if at in seen:
            continue
        seen.add(at)
        record = lock.get(at, {})
        if record.get("link"):
            target = str(record.get("resolved", ""))
            if target:
                queue.append(target)
            continue
        dependencies: dict[str, object] = {}
        for key in ("dependencies", "optionalDependencies"):
            value = record.get(key)
            if isinstance(value, dict):
                dependencies.update(value)
        for name in dependencies:
            found = resolve(lock, at, name)
            if found:
                queue.append(found)
    entries = []
    for at in sorted(seen):
        if not at.startswith("node_modules/") and "/node_modules/" not in at:
            continue
        if lock.get(at, {}).get("link"):
            continue  # a package of this repository, under the project's own license
        folder = ROOT / at
        package_json = folder / "package.json"
        if not package_json.is_file():
            continue  # an optional package for another platform, not installed or bundled
        package = json.loads(package_json.read_text(encoding="utf-8"))
        declared = package.get("license") or package.get("licenses") or "UNKNOWN"
        if not isinstance(declared, str):
            declared = json.dumps(declared)
        entry = Entry("desktop-npm", package["name"], package["version"], declared)
        entries.append(keep(out, entry, notice_files(folder, depth=1), folder))
    return entries


def desktop_rust(out: Path) -> list[Entry]:
    metadata = json.loads(
        subprocess.run(  # noqa: S603 - cargo of the pinned toolchain, no shell
            [  # noqa: S607
                "cargo",
                "metadata",
                "--locked",
                "--format-version",
                "1",
                "--filter-platform",
                "x86_64-pc-windows-msvc",
                "--manifest-path",
                str(ROOT / "apps/desktop/src-tauri/Cargo.toml"),
            ],
            capture_output=True,
            encoding="utf-8",
            check=True,
        ).stdout
    )
    nodes = {node["id"]: node for node in metadata["resolve"]["nodes"]}
    root = metadata["resolve"]["root"]
    linked: set[str] = set()
    queue = [root]
    while queue:
        current = queue.pop()
        if current in linked:
            continue
        linked.add(current)
        for dependency in nodes[current]["deps"]:
            # Only what is compiled into the program: not build scripts or dev-dependencies.
            if any(kind["kind"] is None for kind in dependency["dep_kinds"]):
                queue.append(dependency["pkg"])
    entries = []
    for package in metadata["packages"]:
        if package["id"] not in linked or package["id"] == root:
            continue
        folder = Path(package["manifest_path"]).parent
        entry = Entry(
            "desktop-rust", package["name"], package["version"], package.get("license") or "UNKNOWN"
        )
        entries.append(keep(out, entry, notice_files(folder, depth=1), folder))
    return entries


MSVC_NOTE = """Microsoft Visual C++ runtime DLLs (vcruntime140.dll, msvcp140.dll and the like)

Some folders of this payload carry DLLs of the Microsoft Visual C++ Redistributable, copied
from the Visual Studio installation that built it and listed with their SHA-256 in
payload-manifest.json. They are distributed under the Microsoft Software License Terms of
Visual Studio, which allow redistributing the files of its REDIST list together with an
application. Microsoft's terms: https://visualstudio.microsoft.com/license-terms/
"""


def product_version() -> str:
    release = json.loads((ROOT / "infra/config/release-installed.json").read_text(encoding="utf-8"))
    return str(release["manifest_version"])


def collect(payload: Path, archives: dict[str, Path], versions: dict[str, str]) -> None:
    out = payload / "licenses"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir()
    entries = [
        keep(
            out, Entry("project", "agency-cv", product_version(), "MIT"), [ROOT / "LICENSE"], ROOT
        ),
        *vendored(out),
        python_runtime(payload, out),
        *python_packages(payload, out),
        from_archive(
            archives["postgresql"],
            out,
            Entry("postgresql", "PostgreSQL", versions["postgresql"], "PostgreSQL"),
            inside="pgsql",
        ),
        from_archive(
            archives["llama_cpu"],
            out,
            Entry("llama.cpp", "llama.cpp", versions["llama_cpu"], "MIT"),
        ),
        from_archive(
            archives["llama_vulkan"],
            out,
            Entry("llama.cpp", "llama.cpp (Vulkan)", versions["llama_vulkan"], "MIT"),
        ),
        *desktop_npm(out),
        *desktop_rust(out),
    ]
    note = out / "msvc-runtime" / "NOTICE.txt"
    note.parent.mkdir()
    note.write_text(MSVC_NOTE, encoding="utf-8")
    entries.append(
        Entry(
            "msvc-runtime",
            "Microsoft Visual C++ Redistributable",
            "see payload-manifest.json",
            "Microsoft Software License Terms",
            ["msvc-runtime/NOTICE.txt"],
        )
    )
    for required in ("PostgreSQL", "llama.cpp", "llama.cpp (Vulkan)", "CPython"):
        if not any(e.name == required and e.files for e in entries):
            raise SystemExit(f"LICENSE_TEXT_MISSING: {required}")
    missing = [e for e in entries if not e.files and e.license in {"", "UNKNOWN"}]
    if missing:
        raise SystemExit(
            "LICENSE_UNKNOWN: " + ", ".join(f"{e.group}/{e.name} {e.version}" for e in missing)
        )
    lines = [
        "Third-party components of this installation and their licenses.",
        "Thành phần bên thứ ba của bản cài và giấy phép của chúng.",
        "",
    ]
    for entry in entries:
        lines.append(f"[{entry.group}] {entry.name} {entry.version}: {entry.license}")
        lines.extend(f"    {name}" for name in entry.files)
        if not entry.files:
            lines.append("    (no license file shipped by the package; declared license above)")
    (out / "README.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"LICENSES: {len(entries)} components, {sum(len(e.files) for e in entries)} files")
