"""For tests: the access list of a file or folder as Windows' own tool reads and changes it,
independent of the calls the product makes."""

from __future__ import annotations

import re
import subprocess
from pathlib import Path


def icacls(*arguments: str) -> None:
    subprocess.run(  # noqa: S603 - Windows' own program
        ["icacls.exe", *arguments],  # noqa: S607
        capture_output=True,
        check=True,
        timeout=120,
    )


def allowed(path: Path) -> set[str]:
    """The accounts the access list names, each as a SID or its two-letter form."""
    saved = path.parent / "access-list.txt"
    icacls(str(path), "/save", str(saved))
    try:
        return set(re.findall(r";;;([^)]+)[)]", saved.read_bytes().decode("utf-16-le")))
    finally:
        saved.unlink()


def inherit_again(folder: Path) -> None:
    """Drop what the folder and its contents were given of their own: they are left with what
    the folder above hands down, as a folder made under the profile is."""
    icacls(str(folder), "/reset", "/T")
