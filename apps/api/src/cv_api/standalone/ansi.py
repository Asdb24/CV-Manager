"""Paths that PostgreSQL's Windows programs can take.

`initdb`, `pg_ctl` and `postgres` read their arguments and find their own folder through the
ANSI code page. A folder whose name that code page cannot hold (a Windows user called
"Nguyễn" on a machine with code page 1252) reaches them as "Nguy?n": `initdb` then fails to
open its password file, and a program started from such a folder cannot find `postgres` beside
itself. Both work through the folder's short 8.3 name, which is ASCII (measured on PostgreSQL
18.6, 2026-12-08). Python and llama-server use the wide API and need none of this.
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
from pathlib import Path

from cv_api.standalone.errors import StandaloneError


def _short(path: str) -> str:
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetShortPathNameW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD]
    kernel.GetShortPathNameW.restype = wintypes.DWORD
    buffer = ctypes.create_unicode_buffer(32768)
    return buffer.value if kernel.GetShortPathNameW(path, buffer, len(buffer)) else ""


def ansi_safe(path: Path) -> str:
    """The path as PostgreSQL may receive it. Its nearest existing folder must exist, since
    only an existing name has a short form; the rest (a folder still to be made) must be
    ASCII already."""
    text = str(path)
    if text.isascii():
        return text
    existing = path
    tail: list[str] = []
    while not existing.exists():
        tail.append(existing.name)
        if existing.parent == existing:
            raise StandaloneError("PATH_NOT_SUPPORTED_BY_POSTGRESQL")
        existing = existing.parent
    short = _short(str(existing))
    candidate = str(Path(short, *reversed(tail))) if short else ""
    if candidate.isascii() and candidate:
        return candidate
    # Short names are turned off on this volume, so nothing ASCII names this folder.
    raise StandaloneError("PATH_NOT_SUPPORTED_BY_POSTGRESQL")
