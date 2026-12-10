"""The database passwords of this installation, sealed for one Windows user.

Two files, so that the API process can open the password it runs with and nothing else:

    owner.secret     cluster superuser and migration owner (the standalone commands)
    runtime.secret   cv_runtime (the API)

Each is sealed with DPAPI under the current Windows user. That keeps other Windows users of
the machine out; it does not keep out a machine administrator or a program running as this
same user (RELEASE_CONTRACT.md, section 2).
"""

from __future__ import annotations

import ctypes
import json
import os
import secrets
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import Path

from cv_api.standalone.errors import StandaloneError

OWNER, RUNTIME = "owner.secret", "runtime.secret"
# Not a secret: it keeps a blob sealed for another purpose from being accepted here.
PURPOSE = b"cv-manager/standalone/database/v1"
UI_FORBIDDEN = 0x1


class _Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_char))]


def _blob(value: bytes) -> _Blob:
    buffer = ctypes.create_string_buffer(value, len(value))
    return _Blob(len(value), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))


def _crypt(name: str, value: bytes) -> bytes:
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    function = getattr(crypt, name)
    function.argtypes = [
        ctypes.POINTER(_Blob),
        ctypes.c_void_p,
        ctypes.POINTER(_Blob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_Blob),
    ]
    function.restype = wintypes.BOOL
    source, purpose, result = _blob(value), _blob(PURPOSE), _Blob()
    if not function(
        ctypes.byref(source), None, ctypes.byref(purpose), None, None, UI_FORBIDDEN, result
    ):
        raise StandaloneError("SECRET_PROTECTION_FAILED")
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        kernel.LocalFree(ctypes.cast(result.data, ctypes.c_void_p))


def seal(value: bytes) -> bytes:
    return _crypt("CryptProtectData", value)


def unseal(value: bytes) -> bytes:
    return _crypt("CryptUnprotectData", value)


@dataclass(frozen=True, repr=False)
class OwnerPasswords:
    cluster_admin: str
    migrator: str


def _write(path: Path, value: dict[str, str]) -> None:
    # Written whole under another name first, so a crash never leaves half a secret.
    pending = path.with_name(path.name + ".new")
    pending.write_bytes(seal(json.dumps(value).encode("utf-8")))
    os.replace(pending, path)


def _read(path: Path, names: tuple[str, ...]) -> dict[str, str]:
    try:
        value = json.loads(unseal(path.read_bytes()).decode("utf-8"))
    except (OSError, ValueError, StandaloneError):
        # Missing, damaged, or sealed for another Windows user (a data folder copied from
        # another machine or account cannot be opened here).
        raise StandaloneError("SECRETS_UNREADABLE") from None
    if (
        not isinstance(value, dict)
        or set(value) != set(names)
        or not all(isinstance(value[name], str) and value[name] for name in names)
    ):
        raise StandaloneError("SECRETS_UNREADABLE")
    return value


def establish(directory: Path, *, cluster_exists: bool) -> None:
    """Make the passwords once, before the cluster that is initialized with them.

    They are never replaced afterwards: a cluster whose secrets are gone cannot be opened,
    and saying so is better than inventing passwords that will not work.
    """
    if all((directory / name).is_file() for name in (OWNER, RUNTIME)):
        return
    if cluster_exists:
        raise StandaloneError("SECRETS_MISSING")
    try:
        # No cluster yet, so whatever an interrupted first run left is replaced whole.
        _write(
            directory / OWNER,
            {"cluster_admin": secrets.token_urlsafe(32), "migrator": secrets.token_urlsafe(32)},
        )
        _write(directory / RUNTIME, {"runtime": secrets.token_urlsafe(32)})
    except OSError:
        raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None


def replace(directory: Path, passwords: OwnerPasswords, runtime_password: str) -> None:
    """Seal new passwords after `recover-secrets` set them in the cluster. The two files are
    replaced one after the other: a stop between them leaves a runtime.secret the server
    refuses (SECRETS_REJECTED), which running the recovery again repairs."""
    _write(
        directory / OWNER,
        {"cluster_admin": passwords.cluster_admin, "migrator": passwords.migrator},
    )
    _write(directory / RUNTIME, {"runtime": runtime_password})


def owner(directory: Path) -> OwnerPasswords:
    value = _read(directory / OWNER, ("cluster_admin", "migrator"))
    return OwnerPasswords(value["cluster_admin"], value["migrator"])


def runtime(directory: Path) -> str:
    return _read(directory / RUNTIME, ("runtime",))["runtime"]
