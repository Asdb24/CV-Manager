"""The AI model pack of the installed copy: status, scan, import from folder or files, download.

The two model files are too large for the installer (docs/architecture/PACKAGING.md, section
10). Each is pinned in contracts/model-manifest.json by repository, revision, file name, size
and SHA-256. A file is written under a temporary name, checked whole, and only then given its
final name in the data folder's models\\ directory, which the API reads (and checks again)
before every model start. Nothing here runs inside the API: its readiness never touches the
network.

Progress is printed as JSON lines: {"event": "progress", "file": ..., "done": ..., "total": ...}
(with "stage": "verify" while a file already in place is being checked), or
{"event": "progress", "place": ..., "folders": ..., "found": ...} during a drive scan.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cv_worker.local_ai.devices import DEVICE_FILE, read_device_in_use

from cv_api.standalone.errors import StandaloneError, no_room
from cv_api.standalone.layout import Layout

CHUNK = 1024 * 1024
HUB = "https://huggingface.co"
# Hugging Face answers a file request with a redirect to its storage hosts.
ALLOWED_HOSTS = ("huggingface.co", "hf.co")
# Room kept free on the drive besides the files themselves.
FREE_MARGIN = 512 * 1024 * 1024
REPORT_EVERY = 64 * CHUNK


@dataclass(frozen=True)
class Model:
    role: str
    file: str
    bytes: int
    sha256: str
    repo: str
    revision: str
    license: str


def manifest(layout: Layout) -> list[Model]:
    try:
        raw = json.loads((layout.contracts / "model-manifest.json").read_text(encoding="utf-8"))
        assets = {a["role"]: a for a in raw["assets"] if a["role"] != "runtime"}
        return [
            Model(
                role=role,
                file=assets[role]["path"],
                bytes=int(assets[role]["bytes"]),
                sha256=assets[role]["sha256"],
                repo=source["repo"],
                revision=source["revision"],
                license=source["license"],
            )
            for role, source in sorted(raw["models"].items())
        ]
    except (OSError, ValueError, KeyError, TypeError):
        raise StandaloneError("PAYLOAD_INCOMPLETE") from None


def report(**values: Any) -> None:
    sys.stdout.write(json.dumps({"event": "progress", **values}) + "\n")
    sys.stdout.flush()


def digest(path: Path, *, progress: str | None = None) -> str:
    """SHA-256 of a file; with `progress` (the file's name), reported as a "verify" stage."""
    hashed = hashlib.sha256()
    total = path.stat().st_size if progress else 0
    done = 0
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(CHUNK), b""):
            hashed.update(block)
            done += len(block)
            if progress and done % REPORT_EVERY < CHUNK:
                report(file=progress, done=done, total=total, stage="verify")
    return hashed.hexdigest()


def state(layout: Layout, *, verify: bool = False) -> dict[str, Any]:
    """Which model files are in place. Size only unless `verify`: hashing takes a while."""
    items = []
    for model in manifest(layout):
        path = layout.models / model.file
        info: os.stat_result | None = None
        try:
            if path.is_file() and not path.is_symlink():
                info = path.stat()
        except OSError:
            info = None
        valid = False
        if info is not None and info.st_size == model.bytes:
            if not verify:
                valid = True
            else:
                try:
                    valid = digest(path) == model.sha256
                except FileNotFoundError:
                    info = None
                except OSError:
                    raise StandaloneError("MODEL_FILE_IN_USE") from None
        present = info is not None
        partial = layout.models / (model.file + ".part")
        try:
            partial_bytes = partial.stat().st_size if partial.is_file() else 0
        except OSError:
            partial_bytes = 0
        items.append(
            {
                "role": model.role,
                "file": model.file,
                "bytes": model.bytes,
                "repo": model.repo,
                "revision": model.revision,
                "license": model.license,
                "state": "ready" if valid else ("damaged" if present else "missing"),
                "partial_bytes": partial_bytes,
                "modified_ns": str(info.st_mtime_ns) if info is not None else None,
            }
        )
    used = read_device_in_use(layout.ai_inputs / "local-ai" / DEVICE_FILE)
    return {
        "models": items,
        "folder": str(layout.models),
        "device": used.model_dump(mode="json") if used is not None else None,
    }


def _try_unlink(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def _partial_size(path: Path) -> int:
    try:
        return path.stat().st_size if path.is_file() else 0
    except FileNotFoundError:
        return 0
    except OSError:
        raise StandaloneError("MODEL_FILE_IN_USE") from None


def _discard_imports(layout: Layout, models: list[Model]) -> None:
    """Remove what a stopped import left (a cancel, the application closing mid-copy): the
    next import copies from the start anyway, and the space counts toward the room check."""
    for model in models:
        _try_unlink(layout.models / (model.file + ".import"))


def _room(layout: Layout, needed: int) -> None:
    try:
        layout.models.mkdir(parents=True, exist_ok=True)
        free = shutil.disk_usage(layout.models).free
    except OSError:
        raise StandaloneError("MODEL_WRITE_FAILED") from None
    if free < needed + FREE_MARGIN:
        raise StandaloneError("MODEL_DISK_FULL")


def _source(path: Path) -> Iterator[bytes]:
    """The blocks of a file being imported. A stick pulled out, a bad sector or a file another
    program holds is a fault of the source, told apart from one of the data drive."""
    try:
        with path.open("rb") as stream:
            while block := stream.read(CHUNK):
                yield block
    except OSError:
        raise StandaloneError("MODEL_SOURCE_UNREADABLE") from None


def _received(response: Any, missing: int) -> Iterator[bytes]:
    """The blocks of a download, which may bring no more than the `missing` bytes."""
    try:
        while block := response.read(CHUNK):
            missing -= len(block)
            if missing < 0:
                raise StandaloneError("MODEL_DIGEST_MISMATCH")
            yield block
    except (OSError, http.client.HTTPException):
        raise StandaloneError("MODEL_DOWNLOAD_FAILED") from None


def _store(blocks: Iterable[bytes], model: Model, pending: Path, have: int = 0) -> int:
    """Write the blocks after the `have` bytes already there, and return the size reached.
    `blocks` names its own failures, so an OSError here is one of the data drive."""
    done = have
    try:
        with pending.open("ab" if have else "wb") as output:
            for block in blocks:
                output.write(block)
                done += len(block)
                if done % REPORT_EVERY < CHUNK:
                    report(file=model.file, done=done, total=model.bytes)
    except OSError as error:
        if no_room(error):
            code = "MODEL_DISK_FULL"
        elif isinstance(error, PermissionError):
            code = "MODEL_FILE_IN_USE"
        else:
            code = "MODEL_WRITE_FAILED"
        raise StandaloneError(code) from None
    return done


def _finish(model: Model, pending: Path, target: Path) -> None:
    try:
        matches = pending.stat().st_size == model.bytes and digest(pending) == model.sha256
    except OSError:
        raise StandaloneError("MODEL_FILE_IN_USE") from None
    if not matches:
        _try_unlink(pending)
        raise StandaloneError("MODEL_DIGEST_MISMATCH")
    try:
        os.replace(pending, target)
    except OSError:
        # The file being replaced is open elsewhere (the application checking it). The checked
        # copy stays under its temporary name and the next attempt checks it again.
        raise StandaloneError("MODEL_FILE_IN_USE") from None


def _plain_file(path: Path) -> bool:
    """A regular file reached without a symbolic link or junction on the way."""
    try:
        # Each part is asked in turn: comparing with the resolved path would also refuse a
        # mapped network drive or a subst drive, which resolve to another spelling.
        path = path.absolute()
        return path.is_file() and not any(
            part.is_symlink() or part.is_junction() for part in (path, *path.parents)
        )
    except OSError:
        return False


def _path_key(path: Path) -> str:
    return os.path.normcase(os.path.normpath(os.path.abspath(path)))


def _same_file(first: Path, second: Path) -> bool:
    if _path_key(first) == _path_key(second):
        return True
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False


def _import_sources(
    layout: Layout, all_models: list[Model], sources: dict[str, Path]
) -> dict[str, Any]:
    """Copy and check each source. One whose content is wrong does not keep the others out: it
    is told at the end."""
    selected = [m for m in all_models if m.role in sources]
    wanted = [m for m in selected if not intact(layout, m)]
    for model in wanted:
        source = sources[model.role]
        if _same_file(source, layout.models / model.file) or not _plain_file(source):
            raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
        try:
            source_size = source.stat().st_size
        except FileNotFoundError:
            raise StandaloneError("MODEL_SOURCE_NOT_FOUND") from None
        except OSError:
            raise StandaloneError("MODEL_SOURCE_UNREADABLE") from None
        if source_size != model.bytes:
            raise StandaloneError("MODEL_SOURCE_WRONG_SIZE")
    _discard_imports(layout, all_models)
    needed = sum(m.bytes for m in wanted)
    if wanted:
        try:
            _room(layout, needed)
        except StandaloneError as error:
            if error.code != "MODEL_DISK_FULL":
                raise
            # A stopped download of these same files holds room this import gives back
            # anyway: its resume is given up only when the drive has no room for both.
            partials: list[tuple[Path, int]] = []
            for model in wanted:
                part = layout.models / (model.file + ".part")
                size = _partial_size(part)
                if size:
                    partials.append((part, size))
            _room(layout, needed - sum(size for _, size in partials))
            for part, _ in partials:
                try:
                    part.unlink(missing_ok=True)
                except OSError:
                    raise StandaloneError("MODEL_FILE_IN_USE") from None
    mismatched = False
    for model in wanted:
        pending = layout.models / (model.file + ".import")
        try:
            _store(_source(sources[model.role]), model, pending)
        except StandaloneError:
            # Unlike a download, a copy is not taken up again where it stopped.
            _discard_imports(layout, [model])
            raise
        report(file=model.file, done=model.bytes, total=model.bytes)
        try:
            _finish(model, pending, layout.models / model.file)
        except StandaloneError as error:
            if error.code != "MODEL_DIGEST_MISMATCH":
                raise
            mismatched = True
            continue
        # An unfinished download of the same file is of no use any more.
        _try_unlink(layout.models / (model.file + ".part"))
    if mismatched:
        raise StandaloneError("MODEL_DIGEST_MISMATCH")
    return state(layout)


def import_from(layout: Layout, folder: Path) -> dict[str, Any]:
    """Copy the model files from a folder (a USB stick prepared on a machine with network)."""
    models = manifest(layout)
    folder = Path(os.path.abspath(folder))
    return _import_sources(layout, models, {m.role: folder / m.file for m in models})


def import_files(layout: Layout, files: dict[str, Path]) -> dict[str, Any]:
    """Copy specific model files into the installation, regardless of their source names."""
    models = manifest(layout)
    known = {m.role: m for m in models}
    if not files or any(role not in known for role in files):
        raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
    sources: dict[str, Path] = {}
    for role, path in files.items():
        source = Path(os.path.abspath(path))
        if _same_file(source, layout.models / known[role].file):
            raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
        sources[role] = source
    return _import_sources(layout, models, sources)


def intact(layout: Layout, model: Model) -> bool:
    """Whether the installed file is whole: its size and its digest. An import or a download
    skips only such a file, so one damaged in place (same size, other bytes) is replaced."""
    path = layout.models / model.file
    try:
        return (
            path.is_file()
            and not path.is_symlink()
            and path.stat().st_size == model.bytes
            and digest(path, progress=model.file) == model.sha256
        )
    except FileNotFoundError:
        return False
    except OSError:
        raise StandaloneError("MODEL_FILE_IN_USE") from None


class _HubRedirects(urllib.request.HTTPRedirectHandler):
    """Follow a redirect only to Hugging Face's own hosts, and never carry credentials."""

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        host = urllib.parse.urlsplit(newurl).hostname or ""
        if urllib.parse.urlsplit(newurl).scheme != "https" or not any(
            host == allowed or host.endswith("." + allowed) for allowed in ALLOWED_HOSTS
        ):
            raise StandaloneError("MODEL_REDIRECT_REFUSED")
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None:
            new.remove_header("Authorization")
        return new


def _opener(source: str) -> Callable[..., Any]:
    handlers: list[urllib.request.BaseHandler] = [_HubRedirects()]
    if not source.startswith("https://"):
        # A local test mirror (tests/standalone) only; the shell never passes one.
        handlers.append(urllib.request.ProxyHandler({}))
    return urllib.request.build_opener(*handlers).open


def download(layout: Layout, source: str = HUB) -> dict[str, Any]:
    """Fetch the missing model files from the pinned revisions; a stopped download resumes."""
    everything = manifest(layout)
    _discard_imports(layout, everything)
    models = [m for m in everything if not intact(layout, m)]
    remaining = 0
    for model in models:
        remaining += model.bytes - _partial_size(layout.models / (model.file + ".part"))
    if models:
        _room(layout, remaining)
    fetch = _opener(source)
    for model in models:
        url = f"{source}/{model.repo}/resolve/{model.revision}/{urllib.parse.quote(model.file)}"
        pending = layout.models / (model.file + ".part")
        have = _partial_size(pending)
        if have > model.bytes:
            try:
                pending.unlink(missing_ok=True)
            except OSError:
                raise StandaloneError("MODEL_FILE_IN_USE") from None
            have = 0
        if have < model.bytes:
            request = urllib.request.Request(  # noqa: S310 - https hub or a loopback test mirror
                url, headers={"User-Agent": "cv-manager-models"}
            )
            if have:
                request.add_header("Range", f"bytes={have}-")
            try:
                # https to the hub, or a test mirror on loopback; redirects are checked above.
                response = fetch(request, timeout=60)  # noqa: S310
            except urllib.error.HTTPError as error:
                if error.code in {401, 403, 404}:
                    raise StandaloneError("MODEL_NOT_AVAILABLE") from None
                raise StandaloneError("MODEL_DOWNLOAD_FAILED") from None
            except (urllib.error.URLError, OSError, http.client.HTTPException):
                raise StandaloneError("MODEL_DOWNLOAD_FAILED") from None
            with response:
                if have and response.status != 206:
                    have = 0  # the server ignored the range: start again
                # When it fails, the file so far stays under .part; the next download resumes it.
                blocks = _received(response, model.bytes - have)
                if _store(blocks, model, pending, have) < model.bytes:
                    # A connection that closed early reads as a short end, not an error.
                    raise StandaloneError("MODEL_DOWNLOAD_FAILED")
        report(file=model.file, done=model.bytes, total=model.bytes)
        _finish(model, pending, layout.models / model.file)
    return state(layout)


PACK_FOLDER = "CV-Manager-models"
# Windows drive types returned by GetDriveTypeW (removable and fixed local disks).
DRIVE_REMOVABLE = 2
DRIVE_FIXED = 3
# Windows file attributes marking cloud-only placeholders (OneDrive): reading them would pull
# the file from the network.
CLOUD_ONLY_ATTRIBUTES = 0x1000 | 0x40000 | 0x400000
# System folders skipped only directly under a drive root, never when nested elsewhere.
SKIP_ROOT_DIRS = frozenset({"windows", "$recycle.bin", "system volume information"})
# Names a download tool gives a file it has not finished: some reserve the full size up front,
# so the size alone would offer it (Ollama's blobs end in "-partial").
UNFINISHED_SUFFIXES = (
    "-partial",
    ".partial",
    ".part",
    ".incomplete",
    ".crdownload",
    ".download",
    ".opdownload",
    ".tmp",
    ".!ut",
    ".import",
)
# Minimum interval between scan progress lines (at most about two lines per second).
SCAN_REPORT_INTERVAL = 0.5


def _unfinished(path: Path) -> bool:
    """Whether a download tool still marks this file as not finished."""
    return path.name.casefold().endswith(UNFINISHED_SUFFIXES) or os.path.lexists(f"{path}.aria2")


def _cloud_only(info: object) -> bool:
    """Whether a stat result marks a cloud-only file (offline or recall on access)."""
    attributes = getattr(info, "st_file_attributes", 0)
    return isinstance(attributes, int) and bool(attributes & CLOUD_ONLY_ATTRIBUTES)


def _local_drives() -> list[Path]:
    """Fixed and removable Windows drives (types 2 and 3); skips network and optical drives."""
    if sys.platform != "win32":
        return []
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetLogicalDrives.restype = wintypes.DWORD
    kernel.GetDriveTypeW.argtypes = [wintypes.LPCWSTR]
    kernel.GetDriveTypeW.restype = wintypes.UINT
    mask = int(kernel.GetLogicalDrives())
    drives: list[Path] = []
    for index in range(26):
        if not (mask & (1 << index)):
            continue
        root = f"{chr(ord('A') + index)}:\\"
        if int(kernel.GetDriveTypeW(root)) in {DRIVE_REMOVABLE, DRIVE_FIXED}:
            drives.append(Path(root))
    return drives


def _place(path: Path) -> str:
    """Drive root for scan progress (for example D:\\), never a folder path."""
    anchor = Path(os.path.abspath(path)).anchor
    return anchor or str(path)


def find_packs(layout: Layout, roots: list[Path] | None = None) -> dict[str, Any]:
    """Folders named CV-Manager-models at the root of a drive (a USB stick) that hold every
    model file at its pinned size: what the import screen offers first."""
    wanted = manifest(layout)
    if roots is None:
        roots = [Path(f"{letter}:/") for letter in "DEFGHIJKLMNOPQRSTUVWXYZ"]
    found = []
    for root in roots:
        folder = root / PACK_FOLDER
        try:
            if all(
                _plain_file(folder / m.file) and (folder / m.file).stat().st_size == m.bytes
                for m in wanted
            ):
                found.append(str(folder))
        except OSError:
            continue  # an empty card reader, a drive that is not ready
    return {"packs": found}


def scan(
    layout: Layout,
    roots: list[Path] | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    """Find missing model files already on the machine by exact byte size, without opening them."""
    models = manifest(layout)
    missing = {item["role"] for item in state(layout)["models"] if item["state"] == "missing"}
    wanted = {m.role: m for m in models if m.role in missing}
    if not wanted:
        return {"found": [], "folders": 0}

    scan_roots = _local_drives() if roots is None else list(roots)
    found: dict[str, str] = {}
    by_size: dict[int, list[str]] = {}
    for model in wanted.values():
        by_size.setdefault(model.bytes, []).append(model.role)

    skip_dirs: set[str] = {_path_key(layout.data)}

    # 1. Pre-built CV-Manager-models packs at drive roots.
    for pack in find_packs(layout, scan_roots)["packs"]:
        folder = Path(os.path.abspath(pack))
        if any(_path_key(part) in skip_dirs for part in (folder, *folder.parents)):
            continue
        for role, model in wanted.items():
            if role in found:
                continue
            candidate = folder / model.file
            try:
                info = candidate.stat(follow_symlinks=False)
            except OSError:
                continue
            if _cloud_only(info) or info.st_size != model.bytes or not _plain_file(candidate):
                continue
            found[role] = str(candidate)
            roles = by_size.get(model.bytes)
            if roles and role in roles:
                roles.remove(role)
                if not roles:
                    del by_size[model.bytes]
        if not by_size:
            break

    folders = 0

    def walk(start: Path, *, at_drive_root: bool) -> None:
        nonlocal folders
        if not by_size:
            return
        try:
            if start.is_symlink() or start.is_junction() or not start.is_dir():
                return
        except OSError:
            return
        start_abs = Path(os.path.abspath(start))
        if any(_path_key(part) in skip_dirs for part in (start_abs, *start_abs.parents)):
            return
        place = _place(start_abs)
        report(place=place, folders=folders, found=len(found))
        last_report = time.monotonic()
        stack: list[tuple[Path, bool]] = [(start_abs, at_drive_root)]
        while stack and by_size:
            current, at_root = stack.pop()
            try:
                with os.scandir(current) as entries:
                    folders += 1
                    now = time.monotonic()
                    if now - last_report >= SCAN_REPORT_INTERVAL:
                        report(place=place, folders=folders, found=len(found))
                        last_report = now
                    for entry in entries:
                        try:
                            if entry.is_symlink() or entry.is_junction():
                                continue
                            if entry.is_dir(follow_symlinks=False):
                                if at_root and entry.name.casefold() in SKIP_ROOT_DIRS:
                                    continue
                                child = Path(entry.path)
                                if _path_key(child) in skip_dirs:
                                    continue
                                stack.append((child, False))
                                continue
                            if not entry.is_file(follow_symlinks=False):
                                continue
                            info = entry.stat(follow_symlinks=False)
                        except OSError:
                            continue
                        roles = by_size.get(info.st_size)
                        if not roles or _cloud_only(info):
                            continue
                        candidate = Path(entry.path)
                        if _unfinished(candidate) or not _plain_file(candidate):
                            continue
                        role = roles.pop(0)
                        if not roles:
                            del by_size[info.st_size]
                        found[role] = str(candidate)
                        if not by_size:
                            return
            except OSError:
                continue

    # 2. The user's home folder (browsers, LM Studio, Ollama, Hugging Face caches).
    if by_size:
        try:
            home_dir: Path | None = Path.home() if home is None else home
        except (RuntimeError, OSError):
            home_dir = None
        if home_dir is not None:
            walk(home_dir, at_drive_root=False)
            skip_dirs.add(_path_key(home_dir))

    # 3. Every fixed and removable drive, skipping what was already walked in step 2.
    for root in scan_roots:
        if not by_size:
            break
        walk(root, at_drive_root=True)

    return {
        "found": [{"role": role, "path": found[role]} for role in sorted(found)],
        "folders": folders,
    }
