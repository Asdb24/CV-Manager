"""Read-only process identity checks, including creation identity against PID reuse."""

from __future__ import annotations

import ctypes
import json
import os
import re
import subprocess
import time
from collections.abc import Callable
from ctypes import wintypes
from pathlib import Path
from typing import Any

from .core import EvidenceError, executable, fail


class WindowsProcessUnavailable(EvidenceError):
    def __init__(self, winerror: int) -> None:
        super().__init__("WRITER_PROCESS_STATE_UNAVAILABLE")
        self.winerror = winerror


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
            error = ctypes.get_last_error()
            if error == 87:  # ERROR_INVALID_PARAMETER: no such PID
                return None
            raise WindowsProcessUnavailable(error)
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


def cim_proves_pid_reuse(identity: dict[str, Any], timeout: float) -> bool:
    """Read local Windows birth time only; uncertainty never proves writer exit.

    Win32_Process documents PID reuse and CreationDate. CIM fractional seconds
    can be provider-limited, so compare whole seconds with a conservative extra
    second on either side, rather than treating lost subsecond precision as reuse.
    """
    pid, created = identity.get("pid"), identity.get("created")
    if type(pid) is not int or pid <= 0 or not isinstance(created, str):
        return False
    if not re.fullmatch(r"[0-9]{1,20}", created) or timeout <= 0:
        return False
    # Only a validated integer enters this fixed, read-only, local WMI query.
    script = (
        "$ErrorActionPreference='Stop';"
        f"$writerTarget=@(Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}');"
        "if($writerTarget.Count -ne 1 -or $null -eq $writerTarget[0].CreationDate){exit 2};"
        "@{pid=[int]$writerTarget[0].ProcessId;"
        "created=$writerTarget[0].CreationDate.ToUniversalTime().ToFileTimeUtc().ToString()}"
        "|ConvertTo-Json -Compress"
    )
    try:
        result = subprocess.run(  # noqa: S603 - fixed local query, integer-only PID
            [executable("pwsh"), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            text=True,
            encoding="utf-8-sig",
            timeout=timeout,
            check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if result.returncode != 0:
            return False
        observed = json.loads(result.stdout)
        if (
            not isinstance(observed, dict)
            or set(observed) != {"pid", "created"}
            or type(observed["pid"]) is not int
            or observed["pid"] != pid
            or not isinstance(observed["created"], str)
            or not re.fullmatch(r"[0-9]{1,20}", observed["created"])
        ):
            return False
        ticks_per_second = 10_000_000  # Windows FILETIME encoding, not a timeout.
        return (
            abs(int(observed["created"]) // ticks_per_second - int(created) // ticks_per_second) > 1
        )
    except (EvidenceError, OSError, ValueError, subprocess.TimeoutExpired):
        return False


def wait_for_writer_exit(
    identity: dict[str, Any],
    deadline: float,
    poll_seconds: float,
    *,
    observe: Callable[[dict[str, Any]], bool] | None = None,
) -> None:
    """Require an actual exit observation within the configured grace period."""
    inspect = observe or writer_is_running
    while True:
        try:
            running = inspect(identity)
        except EvidenceError as error:
            if str(error) != "WRITER_PROCESS_STATE_UNAVAILABLE" or time.monotonic() >= deadline:
                raise
            if (
                isinstance(error, WindowsProcessUnavailable)
                and error.winerror == 5
                and cim_proves_pid_reuse(identity, deadline - time.monotonic())
            ):
                return
        else:
            if not running:
                return
            fail("WRITERS_STILL_ACTIVE", time.monotonic() < deadline)
        time.sleep(poll_seconds)
