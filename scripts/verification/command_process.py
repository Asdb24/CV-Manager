"""Owned process trees, including descendants whose direct parent has already exited."""

from __future__ import annotations

import ctypes
import os
import signal
import subprocess
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any

from .core import EvidenceError, fail, no_links, sha
from .processes import process_identity


class BasicLimits(ctypes.Structure):
    _fields_ = [
        ("per_process", ctypes.c_int64),
        ("per_job", ctypes.c_int64),
        ("flags", wintypes.DWORD),
        ("minimum", ctypes.c_size_t),
        ("maximum", ctypes.c_size_t),
        ("active_limit", wintypes.DWORD),
        ("affinity", ctypes.c_size_t),
        ("priority", wintypes.DWORD),
        ("scheduling", wintypes.DWORD),
    ]


class ExtendedLimits(ctypes.Structure):
    _fields_ = [
        ("basic", BasicLimits),
        ("io", ctypes.c_uint64 * 6),
        ("process_memory", ctypes.c_size_t),
        ("job_memory", ctypes.c_size_t),
        ("peak_process", ctypes.c_size_t),
        ("peak_job", ctypes.c_size_t),
    ]


class Accounting(ctypes.Structure):
    _fields_ = [
        ("user", ctypes.c_int64),
        ("kernel", ctypes.c_int64),
        ("period_user", ctypes.c_int64),
        ("period_kernel", ctypes.c_int64),
        ("faults", wintypes.DWORD),
        ("total", wintypes.DWORD),
        ("active", wintypes.DWORD),
        ("terminated", wintypes.DWORD),
    ]


class ThreadEntry(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD),
        ("usage", wintypes.DWORD),
        ("thread_id", wintypes.DWORD),
        ("owner_pid", wintypes.DWORD),
        ("base_priority", wintypes.LONG),
        ("delta_priority", wintypes.LONG),
        ("flags", wintypes.DWORD),
    ]


class ProcessEntry(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD),
        ("usage", wintypes.DWORD),
        ("pid", wintypes.DWORD),
        ("heap", ctypes.c_size_t),
        ("module", wintypes.DWORD),
        ("threads", wintypes.DWORD),
        ("parent_pid", wintypes.DWORD),
        ("priority", wintypes.LONG),
        ("flags", wintypes.DWORD),
        ("image", wintypes.WCHAR * 260),
    ]


class OwnedTree:
    """A Windows job cannot lose children when a parent exits; close kills the job."""

    def __init__(self) -> None:
        self.job: Any = None
        self.kernel: Any = None
        self.pid: int | None = None
        self.bound = False
        if os.name == "nt":
            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
            kernel.CreateJobObjectW.restype = wintypes.HANDLE
            kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            kernel.OpenProcess.restype = wintypes.HANDLE
            kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
            kernel.SetInformationJobObject.argtypes = [
                wintypes.HANDLE,
                ctypes.c_int,
                ctypes.c_void_p,
                wintypes.DWORD,
            ]
            kernel.QueryInformationJobObject.argtypes = [
                wintypes.HANDLE,
                ctypes.c_int,
                ctypes.c_void_p,
                wintypes.DWORD,
                ctypes.c_void_p,
            ]
            kernel.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
            kernel.CloseHandle.argtypes = [wintypes.HANDLE]
            kernel.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
            kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
            kernel.Thread32First.argtypes = [wintypes.HANDLE, ctypes.POINTER(ThreadEntry)]
            kernel.Thread32Next.argtypes = [wintypes.HANDLE, ctypes.POINTER(ThreadEntry)]
            kernel.OpenThread.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            kernel.OpenThread.restype = wintypes.HANDLE
            kernel.ResumeThread.argtypes = [wintypes.HANDLE]
            kernel.ResumeThread.restype = wintypes.DWORD
            kernel.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]
            kernel.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]
            kernel.IsProcessInJob.argtypes = [
                wintypes.HANDLE,
                wintypes.HANDLE,
                ctypes.POINTER(wintypes.BOOL),
            ]
            kernel.QueryFullProcessImageNameW.argtypes = [
                wintypes.HANDLE,
                wintypes.DWORD,
                wintypes.LPWSTR,
                ctypes.POINTER(wintypes.DWORD),
            ]
            kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
            kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
            kernel.WaitForSingleObject.restype = wintypes.DWORD
            kernel.GetProcessTimes.argtypes = [
                wintypes.HANDLE,
                *[ctypes.POINTER(wintypes.FILETIME)] * 4,
            ]
            kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
            self.kernel = kernel
            self.job = kernel.CreateJobObjectW(None, None)
            fail("PROCESS_TREE_OWNERSHIP_UNAVAILABLE", bool(self.job))
            limits = ExtendedLimits()
            limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; no breakaway.
            if not kernel.SetInformationJobObject(
                self.job, 9, ctypes.byref(limits), ctypes.sizeof(limits)
            ):
                self.close()
                raise EvidenceError("PROCESS_TREE_OWNERSHIP_UNAVAILABLE")

    def bind(self, process: subprocess.Popen[bytes]) -> None:
        self.pid = process.pid
        if self.job:
            # The trusted host is blocked on stdin and cannot launch the command yet.
            handle = self.kernel.OpenProcess(0x0100 | 0x0001, False, process.pid)
            fail("PROCESS_TREE_OWNERSHIP_UNAVAILABLE", bool(handle))
            try:
                fail(
                    "PROCESS_TREE_OWNERSHIP_UNAVAILABLE",
                    bool(self.kernel.AssignProcessToJobObject(self.job, handle)),
                )
            finally:
                self.kernel.CloseHandle(handle)
        self.bound = True
        if self.job:
            # CREATE_SUSPENDED also closes the venv redirector race: no launcher can
            # create an unassigned real interpreter before the job is attached.
            snapshot = self.kernel.CreateToolhelp32Snapshot(0x4, 0)  # TH32CS_SNAPTHREAD
            fail(
                "COMMAND_RESUME_UNAVAILABLE",
                bool(snapshot) and snapshot != ctypes.c_void_p(-1).value,
            )
            thread = None
            try:
                entry = ThreadEntry()
                entry.size = ctypes.sizeof(entry)
                found = self.kernel.Thread32First(snapshot, ctypes.byref(entry))
                while found:
                    if entry.owner_pid == self.pid:
                        thread = self.kernel.OpenThread(0x2, False, entry.thread_id)
                        break
                    found = self.kernel.Thread32Next(snapshot, ctypes.byref(entry))
                fail("COMMAND_RESUME_UNAVAILABLE", bool(thread))
                fail("COMMAND_RESUME_UNAVAILABLE", self.kernel.ResumeThread(thread) == 1)
            finally:
                if thread:
                    self.kernel.CloseHandle(thread)
                self.kernel.CloseHandle(snapshot)

    def active(self) -> bool:
        if not self.bound:
            return False
        if self.job:
            value = Accounting()
            fail(
                "PROCESS_TREE_STATE_UNAVAILABLE",
                bool(
                    self.kernel.QueryInformationJobObject(
                        self.job, 1, ctypes.byref(value), ctypes.sizeof(value), None
                    )
                ),
            )
            return bool(value.active > 0)
        # The Linux fallback observes the dedicated session's process group, including
        # reparented children; zombies have exited and cannot produce output.
        for path in Path("/proc").glob("[0-9]*/stat"):
            try:
                raw = path.read_text()
            except (FileNotFoundError, ProcessLookupError):
                continue
            fields = raw[raw.rindex(")") + 2 :].split()
            if fields[0] != "Z" and int(fields[2]) == self.pid:
                return True
        return False

    def members(self) -> list[dict[str, Any]]:
        """Observe actual job membership; a filename never establishes ownership.

        Short-lived processes can exit between the kernel list and identity lookup.
        Such a row explicitly has an unavailable identity, never an invented one.
        The job's active count, rather than this diagnostic sample, governs completion.
        """
        if not self.bound:
            return []
        if not self.job:
            rows = []
            for path in Path("/proc").glob("[0-9]*/stat"):
                try:
                    raw = path.read_text()
                except (FileNotFoundError, ProcessLookupError):
                    continue
                fields = raw[raw.rindex(")") + 2 :].split()
                if fields[0] != "Z" and int(fields[2]) == self.pid:
                    pid = int(path.parent.name)
                    rows.append(
                        {
                            "pid": pid,
                            "identity": process_identity(pid),
                            "parent_pid": int(fields[1]),
                            "image": raw[raw.index("(") + 1 : raw.rindex(")")],
                            "membership": "owned-process-group",
                        }
                    )
            return rows
        capacity = 16
        while True:
            size = 8 + capacity * ctypes.sizeof(ctypes.c_size_t)
            data = ctypes.create_string_buffer(size)
            returned = wintypes.DWORD()
            valid = self.kernel.QueryInformationJobObject(
                self.job, 3, data, size, ctypes.byref(returned)
            )
            if valid:
                break
            fail("PROCESS_TREE_STATE_UNAVAILABLE", ctypes.get_last_error() == 234)
            assigned = wintypes.DWORD.from_buffer(data, 0).value
            capacity = max(capacity * 2, assigned)
        count = wintypes.DWORD.from_buffer(data, 4).value
        fail("PROCESS_TREE_STATE_UNAVAILABLE", count <= capacity)
        pids = (ctypes.c_size_t * count).from_buffer(data, 8)
        snapshot = self.kernel.CreateToolhelp32Snapshot(0x2, 0)
        fail(
            "PROCESS_TREE_STATE_UNAVAILABLE",
            bool(snapshot) and snapshot != ctypes.c_void_p(-1).value,
        )
        details = {}
        try:
            entry = ProcessEntry()
            entry.size = ctypes.sizeof(entry)
            found = self.kernel.Process32FirstW(snapshot, ctypes.byref(entry))
            while found:
                details[int(entry.pid)] = {
                    "parent_pid": int(entry.parent_pid),
                    "image": entry.image,
                }
                found = self.kernel.Process32NextW(snapshot, ctypes.byref(entry))
        finally:
            self.kernel.CloseHandle(snapshot)
        rows = []
        for pid in pids:
            identity = process_identity(pid)
            row = {
                "pid": pid,
                "identity": identity,
                **details.get(pid, {}),
                "membership": "kernel-owned-job-list",
            }
            handle = self.kernel.OpenProcess(0x1000, False, pid)
            if handle:
                try:
                    length = wintypes.DWORD(32768)
                    image_path = ctypes.create_unicode_buffer(length.value)
                    image_available = self.kernel.QueryFullProcessImageNameW(
                        handle, 0, image_path, ctypes.byref(length)
                    )
                    row["image_path"] = image_path.value if image_available else None
                    if not image_available:
                        # An exiting process can retain a query handle but no image.
                        # Missing metadata never authorizes auxiliary cleanup.
                        row["image_query_error"] = ctypes.get_last_error()
                    member = wintypes.BOOL()
                    queried = self.kernel.IsProcessInJob(handle, self.job, ctypes.byref(member))
                    row["in_owned_job"] = bool(member.value) if queried else None
                    if not queried or not member.value:
                        # A member can exit after the kernel list was sampled.
                        current = process_identity(pid)
                        fail(
                            "PROCESS_TREE_MEMBERSHIP_MISMATCH",
                            current is None or not current["running"],
                        )
                finally:
                    self.kernel.CloseHandle(handle)
            else:
                row["in_owned_job"] = None
            rows.append(row)
        return rows

    def stop(self, process: subprocess.Popen[bytes], grace: float) -> None:
        if not self.bound and process.poll() is None:
            process.kill()
        elif self.job:
            fail("PROCESS_TREE_STOP_FAILED", bool(self.kernel.TerminateJobObject(self.job, 1)))
        elif self.bound:
            try:
                os.killpg(process.pid, signal.SIGKILL)  # type: ignore[attr-defined]
            except ProcessLookupError:
                pass
        process.wait(timeout=grace + 5)
        deadline = time.monotonic() + grace
        while self.active():
            fail("PROCESS_TREE_STOP_FAILED", time.monotonic() < deadline)
            time.sleep(0.01)

    def stop_expected_auxiliary(
        self, identity: dict[str, Any], image: Path, digest: str, grace: float
    ) -> dict[str, Any]:
        """Terminate one admitted auxiliary through its creation-bound handle, never by name."""
        fail("AUXILIARY_WINDOWS_JOB_REQUIRED", bool(self.job))
        no_links(image)
        fail("AUXILIARY_IMAGE_CHANGED", sha(image.read_bytes()) == digest)
        handle = self.kernel.OpenProcess(0x1000 | 0x1 | 0x100000, False, identity["pid"])
        fail("AUXILIARY_HANDLE_UNAVAILABLE", bool(handle))
        try:
            values = [wintypes.FILETIME() for _ in range(4)]
            fail(
                "AUXILIARY_IDENTITY_UNAVAILABLE",
                bool(self.kernel.GetProcessTimes(handle, *[ctypes.byref(v) for v in values])),
            )
            created = str((int(values[0].dwHighDateTime) << 32) | int(values[0].dwLowDateTime))
            fail("AUXILIARY_CREATION_MISMATCH", created == identity["created"])
            member = wintypes.BOOL()
            fail(
                "AUXILIARY_NOT_OWNED",
                bool(self.kernel.IsProcessInJob(handle, self.job, ctypes.byref(member)))
                and bool(member.value),
            )
            length = wintypes.DWORD(32768)
            actual_image = ctypes.create_unicode_buffer(length.value)
            fail(
                "AUXILIARY_IMAGE_UNAVAILABLE",
                bool(
                    self.kernel.QueryFullProcessImageNameW(
                        handle, 0, actual_image, ctypes.byref(length)
                    )
                ),
            )
            fail("AUXILIARY_IMAGE_MISMATCH", Path(actual_image.value).resolve() == image.resolve())
            code = wintypes.DWORD()
            fail(
                "AUXILIARY_STATE_UNAVAILABLE",
                bool(self.kernel.GetExitCodeProcess(handle, ctypes.byref(code))),
            )
            fail("AUXILIARY_ALREADY_EXITED", code.value == 259)
            # Exit1 is retained as explicit expected-auxiliary termination, never fabricated0.
            fail("AUXILIARY_STOP_FAILED", bool(self.kernel.TerminateProcess(handle, 1)))
            fail(
                "AUXILIARY_STOP_INCOMPLETE",
                self.kernel.WaitForSingleObject(handle, int(grace * 1000)) == 0,
            )
            fail(
                "AUXILIARY_STATE_UNAVAILABLE",
                bool(self.kernel.GetExitCodeProcess(handle, ctypes.byref(code))),
            )
            fail("AUXILIARY_STOP_INCOMPLETE", code.value != 259)
            return {
                "identity": identity,
                "image_path": str(image),
                "image_sha256": digest,
                "in_owned_job": True,
                "handle_creation_matched": True,
                "actual_auxiliary_exit_code": code.value,
                "action": "terminate-one-admitted-owned-auxiliary",
            }
        finally:
            self.kernel.CloseHandle(handle)

    def close(self) -> None:
        if self.job:
            self.kernel.CloseHandle(self.job)
            self.job = None
