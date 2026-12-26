"""Extract pinned runtime members from an official llama.cpp zip archive."""

from __future__ import annotations

import shutil
import zipfile
from collections.abc import Collection
from pathlib import Path, PurePosixPath

CHUNK = 1024 * 1024


def extract(archive: Path, wanted: Collection[str], folder: Path) -> set[str]:
    """Write every non-directory member of `archive` whose base name is in `wanted` into
    `folder`, streamed, and return the names written."""
    wanted_names = set(wanted)
    folder.mkdir(parents=True, exist_ok=True)
    written: set[str] = set()
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.infolist():
            name = PurePosixPath(member.filename).name
            if member.is_dir() or name not in wanted_names:
                continue
            with bundle.open(member) as source, (folder / name).open("wb") as out:
                shutil.copyfileobj(source, out, CHUNK)
            written.add(name)
    return written
