"""The AI model pack of the installed copy: what is there, import from a folder, download.

The two model files are too large for the installer (docs/architecture/PACKAGING.md, section
10). Each is pinned in contracts/model-manifest.json by repository, revision, file name, size
and SHA-256. A file is written under a temporary name, checked whole, and only then given its
final name in the data folder's models\\ directory, which the API reads (and checks again)
before every model start. Nothing here runs inside the API: its readiness never touches the
network.

Progress is printed as JSON lines: {"event": "progress", "file": ..., "done": ..., "total": ...},
with "stage": "verify" while a file already in place is being checked.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import shutil
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cv_api.standalone.errors import StandaloneError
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
        present = path.is_file() and not path.is_symlink() and path.stat().st_size == model.bytes
        valid = present and (not verify or digest(path) == model.sha256)
        partial = layout.models / (model.file + ".part")
        items.append(
            {
                "role": model.role,
                "file": model.file,
                "bytes": model.bytes,
                "repo": model.repo,
                "revision": model.revision,
                "license": model.license,
                "state": "ready" if valid else ("damaged" if present else "missing"),
                "partial_bytes": partial.stat().st_size if partial.is_file() else 0,
            }
        )
    return {"models": items, "folder": str(layout.models)}


def _discard_imports(layout: Layout, models: list[Model]) -> None:
    """Remove what a stopped import left (a cancel, the application closing mid-copy): the
    next import copies from the start anyway, and the space counts toward the room check."""
    for model in models:
        (layout.models / (model.file + ".import")).unlink(missing_ok=True)


def _room(layout: Layout, needed: int) -> None:
    layout.models.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(layout.models).free < needed + FREE_MARGIN:
        raise StandaloneError("MODEL_DISK_FULL")


def _finish(model: Model, pending: Path, target: Path) -> None:
    if pending.stat().st_size != model.bytes or digest(pending) != model.sha256:
        pending.unlink(missing_ok=True)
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


def import_from(layout: Layout, folder: Path) -> dict[str, Any]:
    """Copy the model files from a folder (a USB stick prepared on a machine with network)."""
    models = manifest(layout)
    folder = Path(os.path.abspath(folder))
    sources = {m.file: folder / m.file for m in models}
    wanted = [m for m in models if not intact(layout, m)]
    for model in wanted:
        source = sources[model.file]
        if not _plain_file(source):
            raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
        if source.stat().st_size != model.bytes:
            raise StandaloneError("MODEL_SOURCE_WRONG_SIZE")
    _discard_imports(layout, models)
    needed = sum(m.bytes for m in wanted)
    if wanted:
        try:
            _room(layout, needed)
        except StandaloneError:
            # A stopped download of these same files holds room this import gives back
            # anyway: its resume is given up only when the drive has no room for both.
            partials = [
                part for m in wanted if (part := layout.models / (m.file + ".part")).is_file()
            ]
            _room(layout, needed - sum(part.stat().st_size for part in partials))
            for part in partials:
                part.unlink()
    for model in wanted:
        pending = layout.models / (model.file + ".import")
        done = 0
        with sources[model.file].open("rb") as stream, pending.open("wb") as copy:
            while block := stream.read(CHUNK):
                copy.write(block)
                done += len(block)
                if done % REPORT_EVERY < CHUNK:
                    report(file=model.file, done=done, total=model.bytes)
        report(file=model.file, done=model.bytes, total=model.bytes)
        _finish(model, pending, layout.models / model.file)
        # An unfinished download of the same file is of no use any more.
        (layout.models / (model.file + ".part")).unlink(missing_ok=True)
    return state(layout)


def intact(layout: Layout, model: Model) -> bool:
    """Whether the installed file is whole: its size and its digest. An import or a download
    skips only such a file, so one damaged in place (same size, other bytes) is replaced."""
    path = layout.models / model.file
    return (
        path.is_file()
        and not path.is_symlink()
        and path.stat().st_size == model.bytes
        and digest(path, progress=model.file) == model.sha256
    )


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
        partial = layout.models / (model.file + ".part")
        remaining += model.bytes - (partial.stat().st_size if partial.is_file() else 0)
    if models:
        _room(layout, remaining)
    fetch = _opener(source)
    for model in models:
        url = f"{source}/{model.repo}/resolve/{model.revision}/{urllib.parse.quote(model.file)}"
        pending = layout.models / (model.file + ".part")
        have = pending.stat().st_size if pending.is_file() else 0
        if have > model.bytes:
            pending.unlink()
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
                done = have
                with pending.open("ab" if have else "wb") as out:
                    try:
                        while block := response.read(CHUNK):
                            done += len(block)
                            if done > model.bytes:
                                raise StandaloneError("MODEL_DIGEST_MISMATCH")
                            out.write(block)
                            if done % REPORT_EVERY < CHUNK:
                                report(file=model.file, done=done, total=model.bytes)
                    except (OSError, http.client.HTTPException):
                        # The file so far stays under .part; the next download resumes it.
                        raise StandaloneError("MODEL_DOWNLOAD_FAILED") from None
                if done < model.bytes:
                    # A connection that closed early reads as a short end, not an error.
                    raise StandaloneError("MODEL_DOWNLOAD_FAILED")
        report(file=model.file, done=model.bytes, total=model.bytes)
        _finish(model, pending, layout.models / model.file)
    return state(layout)


PACK_FOLDER = "CV-Manager-models"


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
