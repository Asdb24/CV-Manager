"""Paths that PostgreSQL's Windows programs can take.

`initdb`, `pg_ctl` and `postgres` read their arguments and find their own folder through the
ANSI code page. A folder whose name that code page cannot hold (a Windows user called
"Nguyễn" on a machine with code page 1252) reaches them as "Nguy?n": `initdb` then fails to
open its password file, and a program started from such a folder cannot find `postgres` beside
itself. Both work through the folder's short 8.3 name, and under any name the code page does
hold, such as "Hà" (measured on PostgreSQL 18.6, 2026-12-08 and 2026-12-23). Python and
llama-server use the wide API and need none of this. The installer applies the same rule to its
own folder (installer-hooks.nsh).
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
from pathlib import Path

from cv_api.standalone.errors import StandaloneError

CP_ACP = 0
WC_NO_BEST_FIT_CHARS = 0x400


def _short(path: str) -> str:
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetShortPathNameW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.DWORD]
    kernel.GetShortPathNameW.restype = wintypes.DWORD
    buffer = ctypes.create_unicode_buffer(32768)
    return buffer.value if kernel.GetShortPathNameW(path, buffer, len(buffer)) else ""


def _held(path: str) -> bool:
    """Whether the ANSI code page holds every letter of the path, without a look-alike. UTF-8,
    which Windows can be set to use as that code page, holds all: there the call refuses the
    question and leaves the answer at "nothing replaced"."""
    kernel = ctypes.WinDLL("kernel32")
    replaced = wintypes.BOOL()
    kernel.WideCharToMultiByte(
        CP_ACP, WC_NO_BEST_FIT_CHARS, path, -1, None, 0, None, ctypes.byref(replaced)
    )
    return not replaced.value


def ansi_safe(path: Path) -> str:
    """The path as PostgreSQL may receive it. Its nearest existing folder must exist, since
    only an existing name has a short form; the rest (a folder still to be made) keeps its
    name."""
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
    # A volume without short names answers with the long ones.
    short = _short(str(existing))
    candidate = str(Path(short, *reversed(tail)))
    if short and _held(candidate):
        return candidate
    raise StandaloneError("PATH_NOT_SUPPORTED_BY_POSTGRESQL")
