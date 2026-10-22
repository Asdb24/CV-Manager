"""Read-only process identity checks, including creation identity against PID reuse."""

from __future__ import annotations

import ctypes
import os
from ctypes import wintypes
from pathlib import Path
from typing import Any

from .core import EvidenceError


def process_identity(pid: int) -> dict[str, Any] | None:
    if os.name == "nt":
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        kernel.GetProcessTimes.argtypes = [
            wintypes.HANDLE,
            *[ctypes.POINTER(wintypes.FILETIME)] * 4,
        ]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            if ctypes.get_last_error() == 87:  # ERROR_INVALID_PARAMETER: no such PID
                return None
            raise EvidenceError("WRITER_PROCESS_STATE_UNAVAILABLE")
        try:
            code = wintypes.DWORD()
            values = [wintypes.FILETIME() for _ in range(4)]
            if not kernel.GetExitCodeProcess(
                handle, ctypes.byref(code)
            ) or not kernel.GetProcessTimes(handle, *[ctypes.byref(value) for value in values]):
                raise EvidenceError("WRITER_PROCESS_STATE_UNAVAILABLE")
            created = (int(values[0].dwHighDateTime) << 32) | int(values[0].dwLowDateTime)
            return {"pid": pid, "created": str(created), "running": code.value == 259}
        finally:
            kernel.CloseHandle(handle)
    path = Path(f"/proc/{pid}/stat")
    try:
        raw = path.read_text()
    except FileNotFoundError:
        return None
    fields = raw[raw.rindex(")") + 2 :].split()
    return {"pid": pid, "created": fields[19], "running": fields[0] != "Z"}


def writer_is_running(identity: dict[str, Any]) -> bool:
    current = process_identity(identity["pid"])
    return bool(current and current["created"] == identity["created"] and current["running"])
