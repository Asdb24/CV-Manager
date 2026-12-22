"""Process ownership and memory sampling for scripts/batch100.py (Windows only).

    OwnedJob       a job object with KILL_ON_JOB_CLOSE: every process the driver starts is put
                   in it, so nothing it started (PostgreSQL, the API, llama-server) outlives it,
                   even when the driver itself is killed.
    MemorySampler  every 500 ms: the owned processes (job members plus every descendant of the
                   given roots), their working set, private working set, peak working set and
                   private bytes, per role (postgres, api, llama-server, other) and in total.
    VramSampler    every 1 s: `nvidia-smi --query-gpu=memory.used` when nvidia-smi exists.

A working set also holds shareable pages: PostgreSQL's shared_buffers section and the
postgres.exe and DLL images are in every backend's working set, and llama-server's mapped model
file is in its working set but not in its private bytes. So a plain sum of working sets counts
shared pages once per process (too high), and private bytes leave the mapped model out (too
low). The deduplicated figure adds each process's private working set and, per role, the
largest shareable part of one process (each role's shared pages counted once).

The classification and the peak bookkeeping are plain functions and classes, so the tests drive
them with fake snapshots; only `snapshot`, `memory_of`, `private_working_sets` and OwnedJob
call Windows.
"""

from __future__ import annotations

import ctypes
import shutil
import struct
import subprocess
import threading
import time
from collections.abc import Callable, Iterable
from ctypes import wintypes
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ROLES = ("postgres", "api", "llama-server", "other")
SAMPLE_INTERVAL_S = 0.5
VRAM_INTERVAL_S = 1.0
# One series point every this many seconds; peaks use every sample.
SERIES_STEP_S = 5.0
# Per-process records kept; PostgreSQL backends come and go, the first ones are enough.
PROCESS_RECORDS = 400

_TH32CS_SNAPPROCESS = 0x2
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
_PROCESS_VM_READ = 0x0010
_PROCESS_SET_QUOTA = 0x0100
_PROCESS_TERMINATE = 0x0001
_JOB_KILL_ON_CLOSE = 0x2000
_JOB_EXTENDED_LIMITS = 9
_JOB_PROCESS_LIST = 3
_ERROR_MORE_DATA = 234
# NtQuerySystemInformation(SystemProcessInformation): offsets in SYSTEM_PROCESS_INFORMATION on
# 64-bit Windows (Vista and later): next entry, WorkingSetPrivateSize, UniqueProcessId.
_SYSTEM_PROCESS_INFORMATION = 5
_STATUS_INFO_LENGTH_MISMATCH = 0xC0000004
_SPI_NEXT = 0
_SPI_PRIVATE_WORKING_SET = 8
_SPI_PID = 80


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


# --------------------------------------------------------------------------- pure logic


@dataclass(frozen=True)
class ProcessRow:
    """One entry of a process snapshot."""

    pid: int
    parent_pid: int
    image: str


@dataclass(frozen=True)
class ProcessMemory:
    working_set: int
    peak_working_set: int
    private: int
    # The resident pages no other process can share; None when it could not be read.
    private_working_set: int | None = None

    def split(self) -> tuple[int, int]:
        """(private, shareable) parts of the working set. Unknown private working set: all of it
        counts as private, which errs high, never low."""
        if self.private_working_set is None:
            return self.working_set, 0
        private = min(self.private_working_set, self.working_set)
        return private, self.working_set - private


def role_of(image: str) -> str:
    """The role of an owned process, from its image name."""
    name = image.lower().rsplit("\\", 1)[-1]
    if name == "postgres.exe":
        return "postgres"
    if name == "llama-server.exe":
        return "llama-server"
    if name in {"python.exe", "pythonw.exe"}:
        return "api"
    return "other"


def owned_pids(
    rows: Iterable[ProcessRow], roots: Iterable[int], members: Iterable[int]
) -> set[int]:
    """The job's members plus every live descendant of a live root.

    A root that is not in the snapshot (it exited) contributes nothing, so a reused parent id
    of a dead root cannot pull in an unrelated process through it."""
    table = list(rows)
    alive = {row.pid for row in table}
    children: dict[int, list[int]] = {}
    for row in table:
        if row.pid != row.parent_pid:
            children.setdefault(row.parent_pid, []).append(row.pid)
    found = {pid for pid in members if pid in alive}
    visited: set[int] = set()
    pending = [pid for pid in roots if pid in alive]
    while pending:
        pid = pending.pop()
        if pid in visited:
            continue
        visited.add(pid)
        found.add(pid)
        pending.extend(children.get(pid, []))
    return found


@dataclass
class ProcessRecord:
    pid: int
    image: str
    role: str
    first_seen_s: float
    last_seen_s: float
    max_working_set: int = 0
    peak_working_set: int = 0
    max_private: int = 0

    def as_json(self) -> dict[str, Any]:
        return {
            "pid": self.pid,
            "image": self.image,
            "role": self.role,
            "first_seen_s": round(self.first_seen_s, 1),
            "last_seen_s": round(self.last_seen_s, 1),
            "max_working_set_bytes": self.max_working_set,
            "peak_working_set_bytes": self.peak_working_set,
            "max_private_bytes": self.max_private,
        }


@dataclass
class Peak:
    value: int = 0
    at: str | None = None
    at_s: float | None = None

    def offer(self, value: int, at: str, at_s: float) -> None:
        if value > self.value:
            self.value, self.at, self.at_s = value, at, at_s

    def as_json(self) -> dict[str, Any]:
        at_s = None if self.at_s is None else round(self.at_s, 1)
        return {"bytes": self.value, "at": self.at, "at_s": at_s}


def _roles() -> dict[str, Peak]:
    return {role: Peak() for role in ROLES}


@dataclass
class MemoryStats:
    """Peaks of the owned tree, each the largest value seen in one sample (module docstring):

    - `roles`/`total`: the plain sum of working sets (shared pages counted per process).
    - `dedup_roles`/`total_dedup`: private working sets plus, per role, the largest shareable
      part of one of its processes.
    - `private_roles`/`total_private`: private bytes (commit; leaves mapped files out).

    `lifetime_peaks` is the largest single process's own PeakWorkingSetSize per role, which
    also catches a spike between samples; for a role of several processes it is a lower bound
    of the role. `lifetime_peak_sums` adds those per-process peaks instead: an upper bound,
    since they need not coincide (and it counts shared pages per process)."""

    roles: dict[str, Peak] = field(default_factory=_roles)
    dedup_roles: dict[str, Peak] = field(default_factory=_roles)
    private_roles: dict[str, Peak] = field(default_factory=_roles)
    total: Peak = field(default_factory=Peak)
    total_dedup: Peak = field(default_factory=Peak)
    total_private: Peak = field(default_factory=Peak)
    processes: dict[int, ProcessRecord] = field(default_factory=dict)
    dropped_records: int = 0
    samples: int = 0
    # Readings without a private working set (counted whole as private in the dedup sums).
    unknown_private_working_set: int = 0
    max_llama_alive: int = 0
    series: list[list[float | int]] = field(default_factory=list)
    _next_series_s: float = 0.0

    def add(
        self,
        at_s: float,
        at: str,
        rows: dict[int, ProcessRow],
        memory: dict[int, ProcessMemory],
    ) -> None:
        sums = dict.fromkeys(ROLES, 0)
        private = dict.fromkeys(ROLES, 0)
        private_ws = dict.fromkeys(ROLES, 0)
        shared_max = dict.fromkeys(ROLES, 0)
        llama = 0
        for pid, reading in memory.items():
            row = rows.get(pid)
            image = row.image if row else "?"
            role = role_of(image)
            sums[role] += reading.working_set
            private[role] += reading.private
            own, shareable = reading.split()
            private_ws[role] += own
            shared_max[role] = max(shared_max[role], shareable)
            self.unknown_private_working_set += reading.private_working_set is None
            llama += role == "llama-server"
            record = self.processes.get(pid)
            if record is None or record.image != image:
                if len(self.processes) >= PROCESS_RECORDS and pid not in self.processes:
                    self.dropped_records += 1
                    record = None
                else:
                    record = ProcessRecord(pid, image, role, at_s, at_s)
                    self.processes[pid] = record
            if record is not None:
                record.last_seen_s = at_s
                record.max_working_set = max(record.max_working_set, reading.working_set)
                record.peak_working_set = max(record.peak_working_set, reading.peak_working_set)
                record.max_private = max(record.max_private, reading.private)
        dedup = {role: private_ws[role] + shared_max[role] for role in ROLES}
        for role in ROLES:
            self.roles[role].offer(sums[role], at, at_s)
            self.dedup_roles[role].offer(dedup[role], at, at_s)
            self.private_roles[role].offer(private[role], at, at_s)
        self.total.offer(sum(sums.values()), at, at_s)
        self.total_dedup.offer(sum(dedup.values()), at, at_s)
        self.total_private.offer(sum(private.values()), at, at_s)
        self.max_llama_alive = max(self.max_llama_alive, llama)
        self.samples += 1
        if at_s >= self._next_series_s:
            self.series.append(
                [
                    round(at_s, 1),
                    sum(sums.values()),
                    sum(dedup.values()),
                    *(dedup[role] for role in ROLES),
                ]
            )
            self._next_series_s = at_s + SERIES_STEP_S

    def lifetime_peaks(self) -> dict[str, int]:
        peaks = dict.fromkeys(ROLES, 0)
        for record in self.processes.values():
            peaks[record.role] = max(peaks[record.role], record.peak_working_set)
        return peaks

    def lifetime_peak_sums(self) -> dict[str, int]:
        sums = dict.fromkeys(ROLES, 0)
        for record in self.processes.values():
            sums[record.role] += record.peak_working_set
        return sums

    def as_json(self) -> dict[str, Any]:
        return {
            "method": (
                "Toolhelp32 snapshot of the driver's job members and the descendants of the "
                "serve and postmaster PIDs, read every "
                f"{int(SAMPLE_INTERVAL_S * 1000)} ms: GetProcessMemoryInfo per process "
                "(working set, peak working set, private bytes) and "
                "NtQuerySystemInformation(SystemProcessInformation) for each private working "
                "set. Every peak is the largest per-sample value. peak_working_set and "
                "peak_total_working_set sum working sets and so count shared pages (PostgreSQL "
                "shared_buffers, program images) once per process: too high. peak_private "
                "leaves mapped files such as llama-server's model out: too low. "
                "peak_dedup_working_set adds the private working sets and, per role, the "
                "largest shareable part of one process: the best estimate of resident RAM. "
                "largest_process_peak_working_set is the largest single process's lifetime "
                "PeakWorkingSetSize per role (a lower bound for a role of several processes); "
                "sum_of_process_peak_working_sets adds them (an upper bound)."
            ),
            "samples": self.samples,
            "peak_working_set": {role: self.roles[role].as_json() for role in ROLES},
            "peak_dedup_working_set": {role: self.dedup_roles[role].as_json() for role in ROLES},
            "peak_private": {role: self.private_roles[role].as_json() for role in ROLES},
            "peak_total_working_set": self.total.as_json(),
            "peak_total_dedup_working_set": self.total_dedup.as_json(),
            "peak_total_private": self.total_private.as_json(),
            "largest_process_peak_working_set": self.lifetime_peaks(),
            "sum_of_process_peak_working_sets": self.lifetime_peak_sums(),
            "unknown_private_working_set_readings": self.unknown_private_working_set,
            "max_llama_servers_alive": self.max_llama_alive,
            "series_columns": ["t_s", "total", "total_dedup", *(f"{r}_dedup" for r in ROLES)],
            "series": self.series,
            "processes": [record.as_json() for record in self.processes.values()],
            "dropped_process_records": self.dropped_records,
        }


def parse_vram(text: str) -> tuple[int, int] | None:
    """`used, total` in MiB of the first GPU from nvidia-smi's csv,noheader,nounits output."""
    for line in text.splitlines():
        parts = [part.strip() for part in line.split(",")]
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            return int(parts[0]), int(parts[1])
    return None


@dataclass
class VramStats:
    baseline_mib: int | None = None
    total_mib: int | None = None
    peak_mib: int = 0
    peak_at: str | None = None
    peak_at_s: float | None = None
    samples: int = 0
    failures: int = 0
    series: list[list[float | int]] = field(default_factory=list)
    _next_series_s: float = 0.0

    def add(self, at_s: float, at: str, used: int, total: int) -> None:
        self.samples += 1
        self.total_mib = total
        if used > self.peak_mib:
            self.peak_mib, self.peak_at, self.peak_at_s = used, at, at_s
        if at_s >= self._next_series_s:
            self.series.append([round(at_s, 1), used])
            self._next_series_s = at_s + SERIES_STEP_S

    def as_json(self, measured: bool) -> dict[str, Any]:
        if not measured:
            return {"measured": False, "reason": "nvidia-smi not found"}
        above = (
            None
            if self.baseline_mib is None or not self.samples
            else self.peak_mib - self.baseline_mib
        )
        return {
            "measured": True,
            "method": "nvidia-smi --query-gpu=memory.used,memory.total every 1 s (first GPU)",
            "baseline_mib": self.baseline_mib,
            "total_mib": self.total_mib,
            "peak_mib": self.peak_mib if self.samples else None,
            "peak_above_baseline_mib": above,
            "peak_at": self.peak_at,
            "peak_at_s": None if self.peak_at_s is None else round(self.peak_at_s, 1),
            "samples": self.samples,
            "failures": self.failures,
            "series_columns": ["t_s", "used_mib"],
            "series": self.series,
        }


# --------------------------------------------------------------------------- Windows calls


class _ProcessEntry(ctypes.Structure):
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


class _MemoryCounters(ctypes.Structure):
    """PROCESS_MEMORY_COUNTERS_EX."""

    _fields_ = [
        ("cb", wintypes.DWORD),
        ("page_faults", wintypes.DWORD),
        ("peak_working_set", ctypes.c_size_t),
        ("working_set", ctypes.c_size_t),
        ("quota_peak_paged", ctypes.c_size_t),
        ("quota_paged", ctypes.c_size_t),
        ("quota_peak_nonpaged", ctypes.c_size_t),
        ("quota_nonpaged", ctypes.c_size_t),
        ("pagefile", ctypes.c_size_t),
        ("peak_pagefile", ctypes.c_size_t),
        ("private", ctypes.c_size_t),
    ]


class _BasicLimits(ctypes.Structure):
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


class _ExtendedLimits(ctypes.Structure):
    _fields_ = [
        ("basic", _BasicLimits),
        ("io", ctypes.c_uint64 * 6),
        ("process_memory", ctypes.c_size_t),
        ("job_memory", ctypes.c_size_t),
        ("peak_process", ctypes.c_size_t),
        ("peak_job", ctypes.c_size_t),
    ]


class _MemoryStatus(ctypes.Structure):
    _fields_ = [
        ("length", wintypes.DWORD),
        ("load", wintypes.DWORD),
        ("total_phys", ctypes.c_uint64),
        ("avail_phys", ctypes.c_uint64),
        ("total_page", ctypes.c_uint64),
        ("avail_page", ctypes.c_uint64),
        ("total_virtual", ctypes.c_uint64),
        ("avail_virtual", ctypes.c_uint64),
        ("avail_extended", ctypes.c_uint64),
    ]


_kernel_dll: Any = None


def _kernel() -> Any:
    """kernel32 with the argument and result types this module uses (64-bit handles)."""
    global _kernel_dll
    if _kernel_dll is None:
        dll = ctypes.WinDLL("kernel32", use_last_error=True)
        handle = ctypes.c_void_p
        dll.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
        dll.CreateToolhelp32Snapshot.restype = handle
        dll.Process32FirstW.argtypes = [handle, ctypes.POINTER(_ProcessEntry)]
        dll.Process32NextW.argtypes = [handle, ctypes.POINTER(_ProcessEntry)]
        dll.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        dll.OpenProcess.restype = handle
        dll.CloseHandle.argtypes = [handle]
        dll.K32GetProcessMemoryInfo.argtypes = [
            handle,
            ctypes.POINTER(_MemoryCounters),
            wintypes.DWORD,
        ]
        dll.CreateJobObjectW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p]
        dll.CreateJobObjectW.restype = handle
        dll.SetInformationJobObject.argtypes = [
            handle,
            ctypes.c_int,
            ctypes.c_void_p,
            wintypes.DWORD,
        ]
        dll.AssignProcessToJobObject.argtypes = [handle, handle]
        dll.QueryInformationJobObject.argtypes = [
            handle,
            ctypes.c_int,
            ctypes.c_void_p,
            wintypes.DWORD,
            ctypes.POINTER(wintypes.DWORD),
        ]
        dll.TerminateJobObject.argtypes = [handle, wintypes.UINT]
        dll.GlobalMemoryStatusEx.argtypes = [ctypes.POINTER(_MemoryStatus)]
        _kernel_dll = dll
    return _kernel_dll


def snapshot() -> dict[int, ProcessRow]:
    """Every process on the machine, from one Toolhelp32 snapshot."""
    kernel = _kernel()
    handle = kernel.CreateToolhelp32Snapshot(_TH32CS_SNAPPROCESS, 0)
    if not handle or handle == ctypes.c_void_p(-1).value:
        raise OSError("BATCH100_SNAPSHOT_UNAVAILABLE")
    rows: dict[int, ProcessRow] = {}
    try:
        entry = _ProcessEntry()
        entry.size = ctypes.sizeof(entry)
        found = kernel.Process32FirstW(handle, ctypes.byref(entry))
        while found:
            rows[int(entry.pid)] = ProcessRow(int(entry.pid), int(entry.parent_pid), entry.image)
            found = kernel.Process32NextW(handle, ctypes.byref(entry))
    finally:
        kernel.CloseHandle(handle)
    return rows


def memory_of(pid: int) -> ProcessMemory | None:
    """Working set, lifetime peak working set and private bytes; None when the process is gone
    or cannot be opened."""
    kernel = _kernel()
    handle = kernel.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION | _PROCESS_VM_READ, False, pid)
    if not handle:
        handle = kernel.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return None
    try:
        counters = _MemoryCounters()
        counters.cb = ctypes.sizeof(counters)
        if not kernel.K32GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
            return None
        return ProcessMemory(
            int(counters.working_set), int(counters.peak_working_set), int(counters.private)
        )
    finally:
        kernel.CloseHandle(handle)


def parse_process_information(raw: bytes) -> dict[int, int]:
    """PID -> private working set from a SystemProcessInformation buffer (64-bit layout)."""
    found: dict[int, int] = {}
    offset = 0
    while offset + _SPI_PID + 8 <= len(raw):
        (step,) = struct.unpack_from("<I", raw, offset + _SPI_NEXT)
        (private,) = struct.unpack_from("<q", raw, offset + _SPI_PRIVATE_WORKING_SET)
        (pid,) = struct.unpack_from("<Q", raw, offset + _SPI_PID)
        found[int(pid)] = max(0, int(private))
        if step == 0:
            break
        offset += step
    return found


_ntdll_dll: Any = None


def private_working_sets() -> dict[int, int]:
    """Every process's private working set, from one NtQuerySystemInformation call; empty on a
    32-bit interpreter (other layout) or when the call fails."""
    global _ntdll_dll
    if ctypes.sizeof(ctypes.c_void_p) != 8:
        return {}
    if _ntdll_dll is None:
        dll = ctypes.WinDLL("ntdll")
        dll.NtQuerySystemInformation.argtypes = [
            wintypes.ULONG,
            ctypes.c_void_p,
            wintypes.ULONG,
            ctypes.POINTER(wintypes.ULONG),
        ]
        dll.NtQuerySystemInformation.restype = ctypes.c_long
        _ntdll_dll = dll
    size = 1 << 20
    for _ in range(8):
        data = ctypes.create_string_buffer(size)
        needed = wintypes.ULONG()
        status = _ntdll_dll.NtQuerySystemInformation(
            _SYSTEM_PROCESS_INFORMATION, data, size, ctypes.byref(needed)
        )
        if status == 0:
            return parse_process_information(data.raw)
        if status & 0xFFFFFFFF != _STATUS_INFO_LENGTH_MISMATCH:
            return {}
        size = max(size * 2, int(needed.value) + 65536)
    return {}


def available_memory_bytes() -> int | None:
    status = _MemoryStatus()
    status.length = ctypes.sizeof(status)
    if not _kernel().GlobalMemoryStatusEx(ctypes.byref(status)):
        return None
    return int(status.avail_phys)


def total_memory_bytes() -> int | None:
    status = _MemoryStatus()
    status.length = ctypes.sizeof(status)
    if not _kernel().GlobalMemoryStatusEx(ctypes.byref(status)):
        return None
    return int(status.total_phys)


class OwnedJob:
    """A job object closed (and so emptied) when this process exits, however it exits."""

    def __init__(self) -> None:
        kernel = _kernel()
        self.handle: int | None = kernel.CreateJobObjectW(None, None)
        if not self.handle:
            raise OSError("BATCH100_JOB_UNAVAILABLE")
        limits = _ExtendedLimits()
        limits.basic.flags = _JOB_KILL_ON_CLOSE
        if not kernel.SetInformationJobObject(
            self.handle, _JOB_EXTENDED_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)
        ):
            kernel.CloseHandle(self.handle)
            self.handle = None
            raise OSError("BATCH100_JOB_UNAVAILABLE")

    def assign(self, pid: int) -> bool:
        """Put a just-started child in the job. False when it could not be (it already exited,
        or the system refuses); the caller still stops it by PID."""
        if not self.handle:
            return False
        kernel = _kernel()
        process = kernel.OpenProcess(_PROCESS_SET_QUOTA | _PROCESS_TERMINATE, False, pid)
        if not process:
            return False
        try:
            return bool(kernel.AssignProcessToJobObject(self.handle, process))
        finally:
            kernel.CloseHandle(process)

    def members(self) -> list[int]:
        if not self.handle:
            return []
        kernel = _kernel()
        capacity = 64
        while True:
            size = 8 + capacity * ctypes.sizeof(ctypes.c_size_t)
            data = ctypes.create_string_buffer(size)
            returned = wintypes.DWORD()
            if kernel.QueryInformationJobObject(
                self.handle, _JOB_PROCESS_LIST, data, size, ctypes.byref(returned)
            ):
                break
            if ctypes.get_last_error() != _ERROR_MORE_DATA or capacity > 65536:
                return []
            capacity *= 4
        count = wintypes.DWORD.from_buffer(data, 4).value
        pids = (ctypes.c_size_t * count).from_buffer(data, 8)
        return [int(pid) for pid in pids]

    def terminate(self) -> None:
        if self.handle:
            _kernel().TerminateJobObject(self.handle, 1)

    def close(self) -> None:
        """Closing the last handle kills whatever is still in the job."""
        if self.handle:
            _kernel().CloseHandle(self.handle)
            self.handle = None


# --------------------------------------------------------------------------- samplers


def postmaster_pid(cluster: Path) -> int | None:
    """Line 1 of the cluster's postmaster.pid, while the server runs."""
    try:
        return int((cluster / "postmaster.pid").read_text(encoding="utf-8").splitlines()[0])
    except (OSError, ValueError, IndexError):
        return None


class MemorySampler(threading.Thread):
    """Samples the owned tree until `stop()`; never raises into the driver."""

    def __init__(
        self,
        start_monotonic: float,
        job: OwnedJob | None,
        roots: Callable[[], list[int]],
        interval_s: float = SAMPLE_INTERVAL_S,
        baseline_available: int | None = None,
    ) -> None:
        super().__init__(name="batch100-memory", daemon=True)
        self.start_monotonic = start_monotonic
        self.job = job
        self.roots = roots
        self.interval_s = interval_s
        # Free physical RAM before anything of the app started.
        self.baseline_available = baseline_available
        self.stats = MemoryStats()
        self.min_available: Peak = Peak(value=-1)
        self.errors = 0
        self.lock = threading.Lock()
        self._stop_event = threading.Event()

    def stop(self) -> None:
        self._stop_event.set()

    def sample_once(self) -> None:
        rows = snapshot()
        members = self.job.members() if self.job else []
        pids = owned_pids(rows.values(), self.roots(), members)
        privates = private_working_sets()
        readings = {
            pid: replace(reading, private_working_set=privates.get(pid))
            for pid in pids
            if (reading := memory_of(pid)) is not None
        }
        at_s = time.monotonic() - self.start_monotonic
        at = now_iso()
        available = available_memory_bytes()
        with self.lock:
            self.stats.add(at_s, at, rows, readings)
            if available is not None and (
                self.min_available.value < 0 or available < self.min_available.value
            ):
                self.min_available = Peak(available, at, at_s)

    def run(self) -> None:
        while not self._stop_event.is_set():
            try:
                self.sample_once()
            except Exception:  # noqa: BLE001 - a lost sample must not stop the run
                self.errors += 1
            self._stop_event.wait(self.interval_s)

    def as_json(self) -> dict[str, Any]:
        with self.lock:
            value = self.stats.as_json()
            value["sample_errors"] = self.errors
            least = None if self.min_available.value < 0 else self.min_available.value
            value["min_available_memory"] = None if least is None else self.min_available.as_json()
            value["baseline_available_memory_bytes"] = self.baseline_available
            # System-wide: also moves with anything else the machine does meanwhile.
            value["available_memory_drop_bytes"] = (
                None
                if least is None or self.baseline_available is None
                else self.baseline_available - least
            )
            return value


def nvidia_smi() -> str | None:
    return shutil.which("nvidia-smi")


def read_vram(tool: str) -> tuple[int, int] | None:
    try:
        result = subprocess.run(  # noqa: S603 - the system's nvidia-smi, fixed arguments
            [tool, "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return parse_vram(result.stdout) if result.returncode == 0 else None


def gpu_name(tool: str | None) -> str | None:
    if tool is None:
        return None
    try:
        result = subprocess.run(  # noqa: S603 - the system's nvidia-smi, fixed arguments
            [tool, "--query-gpu=name,driver_version", "--format=csv,noheader"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    line = result.stdout.strip().splitlines()
    return line[0].strip() if result.returncode == 0 and line else None


def vram_baseline(tool: str, samples: int = 5, wait_s: float = 1.0) -> int | None:
    """The median used VRAM over a few seconds before anything of the app starts."""
    values = []
    for index in range(samples):
        reading = read_vram(tool)
        if reading is not None:
            values.append(reading[0])
        if index + 1 < samples:
            time.sleep(wait_s)
    if not values:
        return None
    return sorted(values)[len(values) // 2]


class VramSampler(threading.Thread):
    def __init__(self, tool: str, start_monotonic: float, baseline_mib: int | None) -> None:
        super().__init__(name="batch100-vram", daemon=True)
        self.tool = tool
        self.start_monotonic = start_monotonic
        self.stats = VramStats(baseline_mib=baseline_mib)
        self.lock = threading.Lock()
        self._stop_event = threading.Event()

    def stop(self) -> None:
        self._stop_event.set()

    def run(self) -> None:
        while not self._stop_event.is_set():
            reading = read_vram(self.tool)
            with self.lock:
                if reading is None:
                    self.stats.failures += 1
                else:
                    at_s = time.monotonic() - self.start_monotonic
                    self.stats.add(at_s, now_iso(), *reading)
            self._stop_event.wait(VRAM_INTERVAL_S)

    def as_json(self) -> dict[str, Any]:
        with self.lock:
            return self.stats.as_json(True)
