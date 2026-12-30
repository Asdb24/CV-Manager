"""Starts one pinned llama-server at a time, watches its memory and always stops it.

A model process lives only inside `Supervisor.model(role)`. Before it starts, the preflight
(`pinned_preflight` in production) rehashes the runtime and the model against the manifest, and
free physical memory must cover the model file plus the configured headroom. While it runs, a
sampler reads its peak working set every 250 ms and kills it above the configured ceiling. On
leaving the block, normally or by an exception, the process is terminated, given 5 s, then
killed; the lock that keeps a second model from starting is released only after the process has
exited.

The child gets an allowlisted environment and runs in the runtime's own folder, so neither a
secret of the API nor a library outside the manifest reaches it. A model is trusted only once
the process listening on its port is the child itself.

A batch (`Supervisor.batch`) runs on one backend and never moves: the CPU build, or a GPU build
on a device it admitted (docs/design/GPU_DEVICE.md). With `local_ai.device` "auto", the first
GPU backend whose device passes the probe. Card failures and hangs are tracked per
`(backend, device name)` by `DeviceRecord`: an ordinary failure leaves that card out for
`gpu_retry_ms`, and a timeout or unusable batch uses a two-strike rule (out for `gpu_retry_ms`
on the first strike, out until the app starts again on the second). When a GPU cannot start,
its failure or strike is recorded and raised so `SupervisedEvaluator` redoes the batch's failed
CVs on `batch(cpu=True)` with fresh budgets, and the next batch picks another card through
`_choose`. Once a GPU times out in a batch, no more models start on it in that batch.
`batch(cpu=True)` runs on the CPU without touching the remembered GPU choice, updating
`device.json` only when `replaces=True` (no GPU result stands). A model started outside a batch
(the rubric assistant) runs on the CPU, as its digest pins.
"""

from __future__ import annotations

import ctypes
import http.client
import json
import logging
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Literal, Protocol

from cv_foundation.settings import ClosedModel, LocalAISettings
from pydantic import Field, model_validator

from cv_worker.local_ai.device_record import DeviceRecord
from cv_worker.local_ai.devices import (
    DEVICE_FILE,
    GPU_LAYERS,
    GPU_ORDER,
    SYSTEMONE_PATH,
    Backend,
    Device,
    DeviceInUse,
    GpuKind,
    ProbeAnswer,
    Provenance,
    parse_devices,
    probe_matches,
    write_device_in_use,
)
from cv_worker.local_ai.manifest import (
    DEFAULT_CACHE,
    AssetRole,
    HashCache,
    HashCancelled,
    LocalAIManifest,
    VerificationState,
    verify_launch,
)
from cv_worker.local_ai.manifest import locate as locate_asset

logger = logging.getLogger(__name__)

LOOPBACK = "127.0.0.1"
SAMPLE_INTERVAL_S = 0.25
HEALTH_INTERVAL_S = 0.1
TERMINATE_GRACE_S = 5.0
API_KEY_BYTES = 32
INTERRUPTED = "AI_INTERRUPTED"
LOG_FILE_FLAG = "--log-file"
MIB = 1024 * 1024
LIST_DEVICES_TIMEOUT_S = 30.0
# Total budget for all three probe answers once the server has come up.
PROBE_ANSWERS_S = 60.0
# The card is not there, is another card, or has too little free VRAM.
DEVICE_UNAVAILABLE = "AI_DEVICE_UNAVAILABLE"
# The machine has too little free RAM, which says nothing about the card: the CPU needs as much.
MEMORY_UNAVAILABLE = "AI_MEMORY_UNAVAILABLE"
# Hang or timeout codes that count as a strike on an auto-chosen GPU.
TIMEOUTS = frozenset({"AI_START_TIMEOUT", "AI_TIMEOUT"})
# A GPU failure that, in auto mode, leaves the card out for gpu_retry_ms (or retired on the
# second timeout).
DEVICE_FAILURES = frozenset(
    {
        "AI_CRASHED",
        "AI_START_TIMEOUT",
        "AI_MEMORY_LIMIT",
        "AI_RUNTIME_MISSING",
        DEVICE_UNAVAILABLE,
    }
)
# Failure codes on an auto-chosen GPU that SupervisedEvaluator redoes once on the CPU.
GPU_REDO = DEVICE_FAILURES | TIMEOUTS | {"AI_OUTPUT_INVALID"}
# Variables llama-server, ggml (extra backend libraries) or the Hugging Face client inside it
# would read as options, code to load or credentials. The child gets its options from argv only;
# popen_launcher drops these whatever environment it is given.
SCRUBBED_PREFIXES = ("LLAMA_", "HF_", "GGML_")
# The only variables the supervisor passes on: what Windows needs to start a process. PATH is
# set to the runtime's folder, so no library is looked up anywhere else.
CHILD_ENV_NAMES = ("SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP")
PATH_NAME = "PATH"


class ModelRole(StrEnum):
    AI1 = "ai1"
    AI2 = "ai2"


MESSAGES_VI = {
    "AI_RUNTIME_MISSING": "Thiếu chương trình chạy mô hình AI.",
    "AI_MODEL_MISSING": "Thiếu tệp mô hình AI.",
    "AI_MODEL_CORRUPT": "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra.",
    MEMORY_UNAVAILABLE: "Máy không còn đủ RAM trống để nạp mô hình AI.",
    "AI_MEMORY_LIMIT": "Mô hình AI dùng vượt mức RAM cho phép nên đã bị dừng.",
    "AI_START_TIMEOUT": "Mô hình AI không khởi động kịp thời gian cho phép.",
    "AI_TIMEOUT": "Mô hình AI không trả lời kịp thời gian cho phép.",
    "AI_OUTPUT_INVALID": "Mô hình AI trả về kết quả không hợp lệ.",
    "AI_CRASHED": "Tiến trình mô hình AI dừng bất thường.",
    "AI_INTERRUPTED": "Lượt chạy AI bị ngắt trước khi xong.",
    "AI_INPUT_TOO_LONG": "CV và mô tả công việc quá dài để mô hình AI đọc hết; hãy chấm tay.",
    # Set by the API before or after a model runs.
    "AI_CV_TEXT_MISSING": "CV chưa có chữ trích xuất được; chạy trích xuất PDF hoặc chấm tay.",
    "AI_CV_TEXT_INVALID": "Không kiểm chứng được phần chữ đã trích xuất của CV; hãy chấm tay.",
    "AI_INPUT_INVALID": "Bộ tiêu chí hoặc dữ liệu đầu vào không dùng được cho AI.",
    "AI_JOB_WITHDRAWN": (
        "Hồ sơ, vị trí hoặc công ty đã được lưu trữ, CV đã được gỡ hoặc đồng ý xử lý dữ liệu "
        "không còn hiệu lực nên AI dừng lại."
    ),
    "AI_RUNNER_FAILED": "Lượt chạy AI gặp lỗi không mong đợi; hãy thử lại hoặc chấm tay.",
    DEVICE_UNAVAILABLE: (
        "Không dùng được GPU đã chọn cho AI; hãy kiểm tra GPU hoặc chọn chạy bằng CPU."
    ),
    # The rubric assistant (rubric_draft).
    "AI_TASK_BUSY": "Bạn đang có một yêu cầu AI chưa xong; chờ yêu cầu đó xong rồi gửi tiếp.",
    "RUBRIC_DRAFT_INPUT_TOO_LONG": (
        "Mô tả công việc, các yêu cầu và bản nháp trước quá dài để mô hình AI đọc hết; "
        "rút gọn yêu cầu hoặc bắt đầu cuộc trao đổi mới."
    ),
    # The public GitHub summary (github_summary) and criterion matches (github_matches).
    "GITHUB_SUMMARY_INPUT_TOO_LONG": "Nội dung GitHub quá dài để AI tóm tắt.",
    "GITHUB_MATCHES_INPUT_TOO_LONG": (
        "Nội dung GitHub hoặc tiêu chí quá dài để AI tìm phần liên quan."
    ),
}
INPUT_TOO_LONG = "AI_INPUT_TOO_LONG"
# The error type the pinned server gives a prompt longer than its context.
CONTEXT_EXCEEDED = "exceed_context_size_error"


class LocalAIError(Exception):
    """A local AI failure with a stable code; `message_vi` is safe to show to staff."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)

    @property
    def message_vi(self) -> str:
        return MESSAGES_VI.get(self.code, "AI chưa khả dụng.")


class Launcher(Protocol):
    """Starts the runtime from an argument list, never through a shell."""

    def __call__(self, argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]: ...


class StopSignal:
    """The request, from another thread, to end a supervisor's work for good. It reaches what
    runs before a model does: hashing asks `asked` between two blocks, and a process listing
    the devices is killed (`ends`)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._asked = False
        self._process: subprocess.Popen[bytes] | None = None

    def asked(self) -> bool:
        with self._lock:
            return self._asked

    def check(self) -> None:
        """Raise AI_INTERRUPTED once a stop was asked for."""
        if self.asked():
            raise LocalAIError(INTERRUPTED)

    def ask(self) -> None:
        with self._lock:
            self._asked = True
            if self._process is not None:
                self._process.kill()

    @contextmanager
    def ends(self, process: subprocess.Popen[bytes]) -> Iterator[None]:
        """A stop asked for before or during the block kills `process`."""
        with self._lock:
            self._process = process
            if self._asked:
                process.kill()
        try:
            yield
        finally:
            with self._lock:
                self._process = None


# Checks the pinned files right before `role`'s process starts; raises LocalAIError if not.
Preflight = Callable[[ModelRole, StopSignal], None]
LAUNCH_CODES = {
    # A runtime that differs from the pinned build is not the runtime we qualified.
    VerificationState.RUNTIME_MISSING: "AI_RUNTIME_MISSING",
    VerificationState.MODEL_MISSING: "AI_MODEL_MISSING",
    VerificationState.MODEL_CORRUPT: "AI_MODEL_CORRUPT",
}


def pinned_preflight(
    manifest: LocalAIManifest,
    runtime_root: Path,
    model_root: Path,
    *,
    cache: HashCache = DEFAULT_CACHE,
) -> Preflight:
    """`manifest.verify_launch` before every start: a digest readiness remembers is never
    enough to run a file, since a file can change without changing what readiness compares."""

    def preflight(role: ModelRole, stop: StopSignal) -> None:
        try:
            result = verify_launch(
                manifest, runtime_root, model_root, role.value, cache=cache, cancelled=stop.asked
            )
        except HashCancelled:
            raise LocalAIError(INTERRUPTED) from None
        if result.state != VerificationState.READY:
            raise LocalAIError(LAUNCH_CODES[result.state])

    return preflight


def scrubbed_environment(source: Mapping[str, str]) -> dict[str, str]:
    # Windows variable names are case-insensitive.
    return {k: v for k, v in source.items() if not k.upper().startswith(SCRUBBED_PREFIXES)}


def child_environment(source: Mapping[str, str], runtime_dir: Path) -> dict[str, str]:
    """The allowlisted variables of `source`, with PATH reduced to the runtime's folder."""
    kept = {k: v for k, v in source.items() if k.upper() in CHILD_ENV_NAMES}
    return {**kept, PATH_NAME: str(runtime_dir)}


def console_log(argv: list[str]) -> Path | None:
    """The file for the child's console output, next to the log named by --log-file."""
    if LOG_FILE_FLAG not in argv[:-1]:
        return None
    return Path(argv[argv.index(LOG_FILE_FLAG) + 1]).with_suffix(".console.log")


def popen_launcher(argv: list[str], env: dict[str, str]) -> subprocess.Popen[bytes]:
    """The server writes its own log through --log-file. Whatever it prints to the console, such
    as an argument error before logging starts, goes to a file beside that log, never to a pipe
    that could fill and block it. It runs in its own folder: ggml looks for backend libraries in
    the working directory too, and only the runtime's folder is checked against the manifest."""
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    console = console_log(argv)
    with open(console if console is not None else os.devnull, "wb") as output:
        return subprocess.Popen(  # noqa: S603 - manifest-pinned runtime, argv list, no shell
            argv,
            env=scrubbed_environment(env),
            cwd=Path(argv[0]).parent,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.STDOUT,
            shell=False,
            creationflags=flags,
        )


class ModelFile(ClosedModel):
    path: Path
    bytes: int = Field(gt=0, strict=True)


class LocalAIPaths(ClosedModel):
    server: Path
    models: dict[ModelRole, ModelFile]
    # One log per role, overwritten by the next start of that role.
    log_root: Path

    @model_validator(mode="after")
    def both_models(self) -> LocalAIPaths:
        if set(self.models) != set(ModelRole):
            raise ValueError("LOCAL_AI_MODEL_SOURCE_REQUIRED")
        return self

    @classmethod
    def resolve(
        cls, manifest: LocalAIManifest, runtime_root: Path, model_root: Path, log_root: Path
    ) -> LocalAIPaths:
        """Absolute paths of the pinned files. Hashes are checked by `pinned_preflight`."""
        server = next(
            a for a in manifest.assets if a.role == AssetRole.RUNTIME and a.path == manifest.server
        )
        server_path = locate_asset(runtime_root, server)
        if server_path is None:
            raise LocalAIError("AI_RUNTIME_MISSING")
        models: dict[ModelRole, ModelFile] = {}
        for role in ModelRole:
            asset = manifest.model(role.value)
            path = locate_asset(model_root, asset)
            if path is None:
                raise LocalAIError("AI_MODEL_MISSING")
            models[role] = ModelFile(path=path, bytes=asset.bytes)
        return cls(server=server_path, models=models, log_root=log_root)


class RunReport(ClosedModel):
    """Diagnostics of the last model process: how long it took to load and its peak memory."""

    role: ModelRole
    load_ms: int | None
    peak_working_set_bytes: int | None
    code: str | None
    backend: Backend = "cpu"
    device: str | None = None


class _Run:
    """State shared by the caller, the sampler thread and `Supervisor.stop`."""

    def __init__(self, process: subprocess.Popen[bytes]) -> None:
        self.process = process
        self.failure: str | None = None
        self.peak: int | None = None
        self.closed = False
        # A request found the process gone (AI_CRASHED) or timed out (AI_TIMEOUT) although the
        # caller may have caught it (pipeline._turn does, to start the next CVs again): the
        # supervisor still hears of it.
        self.crashed = False
        self.timed_out = False
        # One reading of the memory probe, set while the sampler watches the process.
        self.sample: Callable[[], None] = _no_sample
        self._lock = threading.Lock()

    def fail(self, code: str) -> None:
        """Record why the process is being killed; the first reason wins."""
        with self._lock:
            if self.failure is None:
                self.failure = code
        self.process.kill()


def _no_sample() -> None:
    return None


class ModelClient:
    """JSON over loopback HTTP to one running model, authenticated by its per-start key."""

    def __init__(self, base_url: str, api_key: str, run: _Run) -> None:
        self._base_url = base_url
        self._api_key = api_key
        self._run = run
        # Never route loopback calls through a proxy taken from the environment or registry.
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def _check(self) -> None:
        if self._run.closed:
            raise RuntimeError("LOCAL_AI_CLIENT_CLOSED")
        if self._run.failure is not None:
            raise LocalAIError(self._run.failure)

    def _send(
        self, method: str, path: str, body: bytes | None, timeout_s: float, *, key: bool = True
    ) -> bytes:
        request = urllib.request.Request(  # noqa: S310 - loopback origin chosen by the supervisor
            self._base_url + path, data=body, method=method
        )
        if key:
            request.add_header("Authorization", "Bearer " + self._api_key)
        if body is not None:
            request.add_header("Content-Type", "application/json")
        with self._opener.open(request, timeout=timeout_s) as response:
            data: bytes = response.read()
            return data

    def health(self, timeout_s: float) -> bool:
        """True once the model is loaded; False while it loads or does not listen yet. /health is
        public on the server, and the key is not sent before the listener is known to be ours."""
        try:
            self._send("GET", "/health", None, timeout_s, key=False)
        except (OSError, http.client.HTTPException):
            return False
        return True

    def settle(self) -> None:
        """Read the process's peak working set now and raise its failure, if any. The pipeline
        calls it after every turn (all AI 1 requests of one CV, or all AI 2 requests of one
        CV): the peak never goes down, so a ceiling passed while that turn ran voids that CV,
        not the next one, which the 250 ms sampler alone could blame. A breach in a turn's
        first request is caught before the next one only if the sampler saw it (post checks)."""
        self._check()
        self._run.sample()
        self._check()

    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]:
        self._check()
        payload = json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
        try:
            raw = self._send("POST", path, payload, timeout_s)
        except urllib.error.HTTPError as error:
            refused = INPUT_TOO_LONG if _error_type(error) == CONTEXT_EXCEEDED else None
            raise LocalAIError(self._run.failure or refused or "AI_OUTPUT_INVALID") from None
        except urllib.error.URLError as error:
            timed_out = isinstance(error.reason, TimeoutError)
            code = self._run.failure or ("AI_TIMEOUT" if timed_out else "AI_CRASHED")
            self._run.crashed |= code == "AI_CRASHED"
            self._run.timed_out |= code == "AI_TIMEOUT"
            raise LocalAIError(code) from None
        except TimeoutError:
            code = self._run.failure or "AI_TIMEOUT"
            self._run.timed_out |= code == "AI_TIMEOUT"
            raise LocalAIError(code) from None
        except (OSError, http.client.HTTPException):
            code = self._run.failure or "AI_CRASHED"
            self._run.crashed |= code == "AI_CRASHED"
            raise LocalAIError(code) from None
        try:
            value = json.loads(raw)
        except (UnicodeDecodeError, ValueError):
            raise LocalAIError("AI_OUTPUT_INVALID") from None
        if not isinstance(value, dict):
            raise LocalAIError("AI_OUTPUT_INVALID")
        return value


def _error_type(error: urllib.error.HTTPError) -> object:
    """`error.type` of the server's JSON error body, if it has one."""
    try:
        value = json.loads(error.read())
    except (OSError, http.client.HTTPException, UnicodeDecodeError, ValueError):
        return None
    detail = value.get("error") if isinstance(value, dict) else None
    return detail.get("type") if isinstance(detail, dict) else None


# Native memory counters. Windows is the product platform; Linux is a readable fallback; any
# other platform reports nothing, so admission fails closed with AI_MEMORY_UNAVAILABLE.

if sys.platform == "win32":
    from ctypes import wintypes

    class _MemoryStatus(ctypes.Structure):
        _fields_ = [
            ("length", wintypes.DWORD),
            ("memory_load", wintypes.DWORD),
            ("total_phys", ctypes.c_uint64),
            ("avail_phys", ctypes.c_uint64),
            ("total_page_file", ctypes.c_uint64),
            ("avail_page_file", ctypes.c_uint64),
            ("total_virtual", ctypes.c_uint64),
            ("avail_virtual", ctypes.c_uint64),
            ("avail_extended_virtual", ctypes.c_uint64),
        ]

    class _MemoryCounters(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("page_fault_count", wintypes.DWORD),
            ("peak_working_set", ctypes.c_size_t),
            ("working_set", ctypes.c_size_t),
            ("peak_paged", ctypes.c_size_t),
            ("paged", ctypes.c_size_t),
            ("peak_nonpaged", ctypes.c_size_t),
            ("nonpaged", ctypes.c_size_t),
            ("pagefile", ctypes.c_size_t),
            ("peak_pagefile", ctypes.c_size_t),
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

    _kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    _kernel.GlobalMemoryStatusEx.argtypes = [ctypes.POINTER(_MemoryStatus)]
    _kernel.GlobalMemoryStatusEx.restype = wintypes.BOOL
    _kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _kernel.OpenProcess.restype = wintypes.HANDLE
    _kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    _kernel.CreateJobObjectW.restype = wintypes.HANDLE
    _kernel.SetInformationJobObject.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    _kernel.SetInformationJobObject.restype = wintypes.BOOL
    _kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _kernel.AssignProcessToJobObject.restype = wintypes.BOOL
    _psapi = ctypes.WinDLL("psapi", use_last_error=True)
    _psapi.GetProcessMemoryInfo.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(_MemoryCounters),
        wintypes.DWORD,
    ]
    _psapi.GetProcessMemoryInfo.restype = wintypes.BOOL

    class _TcpRow(ctypes.Structure):
        """MIB_TCPROW_OWNER_PID; the port is in network byte order in the low 16 bits."""

        _fields_ = [
            ("state", wintypes.DWORD),
            ("local_addr", wintypes.DWORD),
            ("local_port", wintypes.DWORD),
            ("remote_addr", wintypes.DWORD),
            ("remote_port", wintypes.DWORD),
            ("owning_pid", wintypes.DWORD),
        ]

    _iphlpapi = ctypes.WinDLL("iphlpapi", use_last_error=True)
    _iphlpapi.GetExtendedTcpTable.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.DWORD),
        wintypes.BOOL,
        wintypes.ULONG,
        ctypes.c_int,
        wintypes.ULONG,
    ]
    _iphlpapi.GetExtendedTcpTable.restype = wintypes.DWORD

    # PROCESS_TERMINATE | PROCESS_SET_QUOTA (job) | QUERY_LIMITED_INFORMATION | VM_READ (PSAPI)
    _PROCESS_ACCESS = 0x0001 | 0x0100 | 0x1000 | 0x0010
    _KILL_ON_JOB_CLOSE = 0x2000
    _EXTENDED_LIMIT_CLASS = 9
    _AF_INET = 2
    _TCP_TABLE_OWNER_PID_LISTENER = 3
    _ERROR_INSUFFICIENT_BUFFER = 122
    _TABLE_ATTEMPTS = 4

    def listener_owned_by(pid: int, port: int) -> bool:
        """True when `pid` is the only process listening on the IPv4 `port`."""
        size = wintypes.DWORD(0)
        for _ in range(_TABLE_ATTEMPTS):
            buffer = ctypes.create_string_buffer(max(size.value, ctypes.sizeof(wintypes.DWORD)))
            status = _iphlpapi.GetExtendedTcpTable(
                buffer, ctypes.byref(size), False, _AF_INET, _TCP_TABLE_OWNER_PID_LISTENER, 0
            )
            if status == 0:
                break
            if status != _ERROR_INSUFFICIENT_BUFFER:
                return False
        else:
            return False
        count = wintypes.DWORD.from_buffer(buffer).value
        rows = (_TcpRow * count).from_buffer(buffer, ctypes.sizeof(wintypes.DWORD))
        wanted = socket.htons(port)
        owners = {int(row.owning_pid) for row in rows if row.local_port & 0xFFFF == wanted}
        return owners == {pid}

    def available_memory_bytes() -> int | None:
        status = _MemoryStatus()
        status.length = ctypes.sizeof(status)
        if not _kernel.GlobalMemoryStatusEx(ctypes.byref(status)):
            return None
        return int(status.avail_phys)

    class _Job:
        """Every child joins one job that is killed when this process exits, even by a crash."""

        def __init__(self) -> None:
            self.handle = _kernel.CreateJobObjectW(None, None)
            limits = _ExtendedLimits()
            limits.basic.flags = _KILL_ON_JOB_CLOSE
            if not self.handle or not _kernel.SetInformationJobObject(
                self.handle, _EXTENDED_LIMIT_CLASS, ctypes.byref(limits), ctypes.sizeof(limits)
            ):
                raise OSError("LOCAL_AI_JOB_UNAVAILABLE")

    class _ChildProbe:
        def __init__(self, pid: int, job: _Job | None) -> None:
            self._handle = _kernel.OpenProcess(_PROCESS_ACCESS, False, pid)
            if not self._handle:
                raise OSError("LOCAL_AI_PROCESS_UNAVAILABLE")
            if job is not None and not _kernel.AssignProcessToJobObject(job.handle, self._handle):
                self.close()
                raise OSError("LOCAL_AI_PROCESS_UNAVAILABLE")

        def peak_bytes(self) -> int | None:
            """The process's lifetime peak working set, so spikes between samples count."""
            if not self._handle:
                return None
            counters = _MemoryCounters()
            counters.cb = ctypes.sizeof(counters)
            if not _psapi.GetProcessMemoryInfo(self._handle, ctypes.byref(counters), counters.cb):
                return None
            return int(counters.peak_working_set)

        def close(self) -> None:
            if self._handle:
                _kernel.CloseHandle(self._handle)
                self._handle = None

    def _new_job() -> _Job | None:
        return _Job()

else:

    def _proc_kib(path: str, field: str) -> int | None:
        try:
            with open(path, encoding="ascii") as stream:
                for line in stream:
                    name, _, value = line.partition(":")
                    if name == field:
                        return int(value.split()[0]) * 1024
        except (OSError, ValueError, IndexError):
            return None
        return None

    def available_memory_bytes() -> int | None:
        return _proc_kib("/proc/meminfo", "MemAvailable")

    _LISTEN = "0A"

    def listener_owned_by(pid: int, port: int) -> bool:
        """True when every IPv4 socket listening on `port` is one of `pid`'s descriptors."""
        try:
            with open("/proc/net/tcp", encoding="ascii") as stream:
                rows = [line.split() for line in stream.readlines()[1:]]
            listening = {
                f"socket:[{row[9]}]"
                for row in rows
                if row[3] == _LISTEN and int(row[1].rsplit(":", 1)[1], 16) == port
            }
            descriptors = f"/proc/{pid}/fd"
            owned = {os.readlink(f"{descriptors}/{fd}") for fd in os.listdir(descriptors)}
        except (OSError, ValueError, IndexError):
            return False
        return bool(listening) and listening <= owned

    class _Job:
        pass

    class _ChildProbe:
        def __init__(self, pid: int, job: _Job | None) -> None:
            self._status = f"/proc/{pid}/status"

        def peak_bytes(self) -> int | None:
            return _proc_kib(self._status, "VmHWM")

        def close(self) -> None:
            pass

    def _new_job() -> _Job | None:
        return None


def server_options(
    settings: LocalAISettings, role: ModelRole, backend: Backend = "cpu"
) -> list[str]:
    """The llama-server options of a role, without the files, port, log and key of one start.
    They decide how the model computes (threads, flash attention, cache), so the qualification
    digest covers them (qualification.prompt_digests).

    Flags verified against `llama-server --help` of the pinned build. --no-repack keeps Q4
    weights from being expanded in RAM. -t threads generate, -tb threads read the prompt.
    --cache-ram 0 keeps no prompt in RAM beyond the one slot (-np 1). AI 1 keeps that slot's
    prompt cache: CVs of one position share everything before the CV message, and the server
    checkpoints its state where that last user message starts, so the next CV reads only its
    own text (pipeline.evaluate_batch). AI 2 stays cold (--no-cache-prompt), as qualified.

    A GPU backend offloads every layer (-ngl 99); everything else is the CPU's. Which device
    (-dev) is named per machine by `Supervisor.argv`, outside the digest."""
    context = {
        ModelRole.AI1: settings.ai1_context_tokens,
        ModelRole.AI2: settings.ai2_context_tokens,
    }[role]
    cache = [] if role == ModelRole.AI1 else ["--no-cache-prompt"]
    return [
        "-c",
        str(context),
        "-t",
        str(settings.threads),
        "-tb",
        str(settings.threads_batch),
        "-fa",
        settings.flash_attention,
        "-np",
        "1",
        "-ngl",
        "0" if backend == "cpu" else GPU_LAYERS,
        "--no-repack",
        "--no-warmup",
        "--no-webui",
        "--offline",
        "--cache-ram",
        "0",
        *cache,
        "--jinja",
        "--log-colors",
        "off",
    ]


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind((LOOPBACK, 0))
        port: int = probe.getsockname()[1]
        return port


def runtime_devices(server: Path, stop: StopSignal) -> list[Device]:
    """The devices a GPU build of the runtime sees (`--list-devices`, which loads no model),
    run like a model process: argv only, the allowlisted environment, in its own folder. Raises
    LocalAIError('AI_START_TIMEOUT') when listing times out and 'AI_INTERRUPTED' when a stop
    ended it; returns [] when it cannot run or says nothing readable. Call it only after the
    runtime was rehashed."""
    stop.check()
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    try:
        process = subprocess.Popen(  # noqa: S603 - manifest-pinned runtime, argv list, no shell
            [str(server), "--list-devices"],
            env=scrubbed_environment(child_environment(os.environ, server.parent)),
            cwd=server.parent,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            shell=False,
            creationflags=flags,
        )
    except OSError:
        return []
    try:
        with stop.ends(process):
            stdout, _ = process.communicate(timeout=LIST_DEVICES_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        _stop(process, 0.0)
        stop.check()
        raise LocalAIError("AI_START_TIMEOUT") from None
    except OSError:
        _stop(process, 0.0)
        stop.check()
        return []
    stop.check()
    return parse_devices(stdout.decode("utf-8", errors="replace"))


@dataclass(frozen=True)
class GpuBackend:
    """A GPU build of the runtime with its manifest: where it runs from, what it is checked
    against before each start, the probe d1 must pass on a device, and what a proposal made on
    it records."""

    kind: GpuKind
    paths: LocalAIPaths
    probe_request: Mapping[str, object]
    probe: ProbeAnswer
    provenance: Provenance
    preflight: Preflight | None = None
    list_devices: Callable[[Path, StopSignal], list[Device]] = runtime_devices


@dataclass(frozen=True)
class _Target:
    """Where a model process runs: the CPU build, or a GPU build on one device."""

    backend: Backend
    paths: LocalAIPaths
    preflight: Preflight | None
    device: Device | None = None
    gpu: GpuBackend | None = None


@dataclass
class _Batch:
    target: _Target
    # A timeout happened on this batch's GPU: start no more models on it.
    stop_gpu: bool = False
    # Whether a failure or strike has already been recorded for this batch's GPU.
    dropped: bool = False
    # Whether the first model that comes up in this batch names the backend in device.json.
    tells_device: bool = True


class Admission(ClosedModel):
    """One device tried by the probe, for logs and the qualification reports."""

    backend: Backend
    device: str
    admitted: bool
    probe_ms: int | None
    matched: bool | None
    code: str | None
    # Whether the last two answers were the same, to the last digit.
    repeated: bool | None = None


class _Local(threading.local):
    """The batch of the calling thread: the runner's batch never steers another thread's
    model (the rubric assistant runs on the CPU)."""

    def __init__(self) -> None:
        self.batch: _Batch | None = None


class Supervisor:
    def __init__(
        self,
        settings: LocalAISettings,
        paths: LocalAIPaths,
        launcher: Launcher = popen_launcher,
        *,
        preflight: Preflight | None = None,
        gpus: Sequence[GpuBackend] = (),
        provenance: Provenance | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._settings = settings
        self._paths = paths
        self._launcher = launcher
        self._preflight = preflight
        self._cpu = _Target(backend="cpu", paths=paths, preflight=preflight)
        self._gpus = sorted(gpus, key=lambda gpu: GPU_ORDER.index(gpu.kind))
        self._cpu_provenance = provenance
        # The backend later batches run on, once chosen; GPUs that failed (auto only).
        self._chosen: _Target | None = None
        # When auto settled on its choice; after gpu_retry_ms the GPUs are tried again unless
        # the choice is already the best there is (`_best`). Cooldowns and two-strike hang
        # records live in `_devices`.
        self._settled_at = 0.0
        self._best = False
        self._clock = clock
        self._devices = DeviceRecord(settings.gpu_retry_ms / 1000, clock)
        self._local = _Local()
        self._last_target: _Target | None = None
        self.admissions: list[Admission] = []
        self._lock = threading.Lock()
        self._job = _new_job()
        self._stopping = StopSignal()
        # Guards `_active` between the caller and `stop`.
        self._state = threading.Lock()
        self._active: _Run | None = None
        self._last: RunReport | None = None

    @property
    def last_run(self) -> RunReport | None:
        return self._last

    @property
    def provenance(self) -> Provenance | None:
        """Where the current batch of this thread runs, else the last batch; None on the CPU
        when no CPU provenance was given."""
        batch = self._local.batch
        target = batch.target if batch is not None else self._last_target
        if target is None or target.gpu is None:
            return self._cpu_provenance
        return target.gpu.provenance.model_copy(
            update={"device": target.device.id if target.device else None}
        )

    @property
    def may_redo(self) -> bool:
        """True inside a batch running on a GPU chosen by `auto`."""
        batch = self._local.batch
        return (
            batch is not None and batch.target.gpu is not None and self._settings.device == "auto"
        )

    def note_unusable_batch(self) -> None:
        """Record one strike for the active batch's GPU when it produced no usable proposal
        and no failure was already recorded during the batch."""
        batch = self._local.batch
        if batch is None or batch.dropped or batch.target.gpu is None:
            return
        if self._settings.device == "auto":
            self._strike(batch.target, batch)

    def _write_device(self, target: _Target) -> None:
        used = DeviceInUse(
            backend=target.backend,
            name=target.device.name if target.device is not None else None,
        )
        write_device_in_use(self._paths.log_root / DEVICE_FILE, used)

    @contextmanager
    def batch(self, *, cpu: bool = False, replaces: bool = False) -> Iterator[None]:
        """Run the models started inside on one backend (module docstring). Raises
        AI_DEVICE_UNAVAILABLE when `device` names a GPU that cannot be used, and
        AI_MEMORY_UNAVAILABLE when the machine has no RAM left to try one. With `cpu=True`,
        run on the CPU build without touching the remembered GPU choice. The first model that
        comes up writes the backend to `device.json`; a CPU redo does so only when `replaces`
        is true (no GPU result stands)."""
        if self._local.batch is not None:
            raise RuntimeError("LOCAL_AI_BATCH_NESTED")
        state = _Batch(self._cpu if cpu else self._choose(), tells_device=not cpu or replaces)
        self._local.batch = state
        try:
            yield
        finally:
            self._local.batch = None
            self._last_target = state.target

    def _choose(self) -> _Target:
        """The backend of the next batch (module docstring)."""
        device = self._settings.device
        if device == "cpu":
            return self._cpu
        now = self._clock()
        retry_s = self._settings.gpu_retry_ms / 1000
        explicit = device != "auto"
        chosen = self._chosen
        if chosen is not None:
            usable = chosen.gpu is None or (
                chosen.device is not None
                and (explicit or not self._devices.is_out(chosen.gpu.kind, chosen.device.name))
            )
            # A laptop that started without its charger picked a weaker GPU or the CPU: once
            # the retry time is over, a stronger GPU may be back.
            if usable and (self._best or now - self._settled_at < retry_s):
                return chosen
        if explicit:
            candidates = [gpu for gpu in self._gpus if gpu.kind == device]
        else:
            candidates = [gpu for gpu in self._gpus if not self._devices.is_out(gpu.kind, None)]
        for gpu in candidates:
            target, every_device = self._admit(gpu, explicit=explicit)
            if target is not None:
                self._chosen, self._settled_at = target, self._clock()
                self._best = every_device and gpu is self._gpus[0]
                return target
        if explicit:
            raise LocalAIError(DEVICE_UNAVAILABLE)
        self._chosen, self._settled_at, self._best = self._cpu, self._clock(), not self._gpus
        return self._cpu

    def _drop(self, target: _Target, batch: _Batch | None = None) -> None:
        """A GPU failed: auto leaves that card out for gpu_retry_ms; an explicit device is
        admitted again by the next batch."""
        if target.gpu is None:
            return
        if self._settings.device == "auto":
            self._devices.note_failure(
                target.gpu.kind, target.device.name if target.device is not None else None
            )
        if batch is not None:
            batch.dropped = True
        self._chosen = None

    def _strike(self, target: _Target, batch: _Batch | None = None) -> None:
        """A GPU timed out or produced nothing usable: auto applies the two-strike rule; an
        explicit device is admitted again by the next batch."""
        if target.gpu is None:
            return
        if self._settings.device == "auto":
            self._devices.note_strike(
                target.gpu.kind, target.device.name if target.device is not None else None
            )
        if batch is not None:
            batch.dropped = True
        self._chosen = None

    def _admit(self, gpu: GpuBackend, *, explicit: bool = False) -> tuple[_Target | None, bool]:
        """The fastest device of `gpu` with the VRAM for d1 that passes the probe, or None, and
        whether every non-retired device it lists passed. A Vulkan build lists an integrated GPU
        too, often first; any device that passes beats the CPU (owner, 05/12/2026), the fastest
        of them is the strongest."""
        self._stopping.check()
        try:
            if gpu.preflight is not None:
                gpu.preflight(ModelRole.AI2, self._stopping)
        except LocalAIError as error:
            # What a stop ended says nothing about the card.
            self._stopping.check()
            logger.info("AI_DEVICE_REFUSED backend=%s code=%s", gpu.kind, error.code)
            if not explicit:
                self._devices.note_failure(gpu.kind, None)
            return None, False
        need = gpu.paths.models[ModelRole.AI2].bytes + self._settings.vram_headroom_bytes
        try:
            listed = gpu.list_devices(gpu.paths.server, self._stopping)
        except LocalAIError as error:
            self._stopping.check()
            logger.info("AI_DEVICE_REFUSED backend=%s code=%s", gpu.kind, error.code)
            if not explicit:
                if error.code in TIMEOUTS:
                    self._devices.note_strike(gpu.kind, None)
                else:
                    self._devices.note_failure(gpu.kind, None)
            return None, False
        if not listed:
            if not explicit:
                self._devices.note_failure(gpu.kind, None)
            return None, False
        out: set[str] = set()
        if not explicit:
            out = {d.name for d in listed if self._devices.is_out(gpu.kind, d.name)}
        passed: list[tuple[int, _Target]] = []
        failed: set[str] = set()
        struck: set[str] = set()
        for device in listed:
            if device.name in out:
                continue
            if device.free_mib * MIB < need:
                self._admitted(gpu.kind, device, None, None, DEVICE_UNAVAILABLE)
                failed.add(device.name)
                continue
            target = _Target(gpu.kind, gpu.paths, gpu.preflight, device, gpu)
            probe_ms, failure = self._probe(target, gpu)
            if probe_ms is not None:
                passed.append((probe_ms, target))
            elif failure == "strike":
                struck.add(device.name)
            elif failure == "failure":
                failed.add(device.name)
        passed_names = {target.device.name for _, target in passed if target.device is not None}
        if not explicit:
            for name in struck - passed_names:
                self._devices.note_strike(gpu.kind, name)
            for name in failed - struck - passed_names:
                self._devices.note_failure(gpu.kind, name)
        if not passed:
            return None, False
        active = [d for d in listed if explicit or not self._devices.is_retired(gpu.kind, d.name)]
        return min(passed, key=lambda found: found[0])[1], len(passed) == len(active)

    def probe_answer(
        self, gpu: GpuBackend, device: Device
    ) -> tuple[Mapping[str, object], int, bool]:
        """d1 on `device` answers `gpu`'s probe three times: the first warms it up (a Vulkan
        build compiles its shaders then). The last answer, how many ms it took, and whether it
        is the same as the one before to the last digit: a device that answers one request two
        ways would score a CV twice differently (owner, 05/12/2026). Raises LocalAIError when
        d1 cannot start or answer there."""
        timeout_s = self._settings.request_timeout_ms / 1000
        target = _Target(gpu.kind, gpu.paths, gpu.preflight, device, gpu)
        # Hashing runs before loading inside `_run`, so no deadline is set ahead of it:
        # startup_timeout_ms bounds loading after hashing, and PROBE_ANSWERS_S bounds all three
        # answers once the model is up.
        with self._run(ModelRole.AI2, target, None) as client:
            answers_deadline = time.monotonic() + PROBE_ANSWERS_S

            def ask() -> dict[str, object]:
                left = answers_deadline - time.monotonic()
                if left <= 0:
                    raise LocalAIError("AI_TIMEOUT")
                return client.post(SYSTEMONE_PATH, dict(gpu.probe_request), min(timeout_s, left))

            ask()
            before = ask()
            started = time.monotonic()
            body = ask()
            probe_ms = round((time.monotonic() - started) * 1000)
        repeated = body.get("answers") == before.get("answers")
        return body, probe_ms, repeated

    def _probe(
        self, target: _Target, gpu: GpuBackend
    ) -> tuple[int | None, Literal["failure", "strike"] | None]:
        """The ms of the last answer to the probe when it repeats the one before exactly and
        matches the backend's answer in time, else (None, failure kind). A machine short of RAM
        raises instead: no card is at fault and none is chosen."""
        if target.device is None:
            return None, None
        settings = self._settings
        try:
            body, probe_ms, repeated = self.probe_answer(gpu, target.device)
        except LocalAIError as error:
            if error.code in (INTERRUPTED, MEMORY_UNAVAILABLE):
                raise
            self._stopping.check()
            self._admitted(gpu.kind, target.device, None, None, error.code)
            return None, "strike" if error.code in TIMEOUTS else "failure"
        matched = probe_matches(gpu.probe, body, settings.probe_tolerance)
        admitted = matched and repeated and probe_ms <= settings.probe_max_ms
        self.admissions.append(
            Admission(
                backend=gpu.kind,
                device=target.device.id,
                admitted=admitted,
                probe_ms=probe_ms,
                matched=matched,
                code=None,
                repeated=repeated,
            )
        )
        logger.info(
            "AI_DEVICE_PROBE backend=%s device=%s ms=%s matched=%s repeated=%s admitted=%s",
            gpu.kind,
            target.device.id,
            probe_ms,
            matched,
            repeated,
            admitted,
        )
        if not admitted:
            return None, "failure"
        return probe_ms, None

    def _admitted(
        self,
        backend: Backend,
        device: Device,
        probe_ms: int | None,
        matched: bool | None,
        code: str | None,
    ) -> None:
        self.admissions.append(
            Admission(
                backend=backend,
                device=device.id,
                admitted=False,
                probe_ms=probe_ms,
                matched=matched,
                code=code,
            )
        )
        logger.info("AI_DEVICE_REFUSED backend=%s device=%s code=%s", backend, device.id, code)

    def stop(self) -> None:
        """Kill the running model or device listing, if any, and start no other, e.g. on API
        shutdown. The caller of a running or later `batch` or `model` block sees AI_INTERRUPTED."""
        self._stopping.ask()
        with self._state:
            run = self._active
        if run is not None:
            run.fail(INTERRUPTED)

    def argv(
        self, role: ModelRole, port: int, api_key: str, target: _Target | None = None
    ) -> list[str]:
        """The command line of `role` on `target` (the CPU when not given)."""
        target = target or self._cpu
        device = ["-dev", target.device.id] if target.device is not None else []
        return [
            str(target.paths.server),
            "-m",
            str(target.paths.models[role].path),
            "--host",
            LOOPBACK,
            "--port",
            str(port),
            *server_options(self._settings, role, target.backend),
            *device,
            LOG_FILE_FLAG,
            str(self.log_path(role, target)),
            "--api-key",
            api_key,
        ]

    def log_path(self, role: ModelRole, target: _Target | None = None) -> Path:
        """One log per role and backend, overwritten by the next start of that role there."""
        target = target or self._cpu
        name = role.value if target.backend == "cpu" else f"{role.value}-{target.backend}"
        return target.paths.log_root / f"{name}.log"

    def current_argv(self, role: ModelRole) -> list[str]:
        """The command line `role` gets in this thread's batch, else got in the last batch,
        else on the CPU (what a report of the run states)."""
        batch = self._local.batch
        return self.argv(role, 0, "", batch.target if batch is not None else self._last_target)

    @contextmanager
    def model(self, role: ModelRole, *, deadline: float | None = None) -> Iterator[ModelClient]:
        """One model at a time (lock), RAM (and on a GPU, VRAM) checked before loading, /health
        awaited, working set sampled every 250 ms and killed above the ceiling, always killed on
        exit. Inside a batch, on the batch's backend (module docstring); else on the CPU.

        `deadline` (time.monotonic) is the caller's task deadline: loading stops there with
        AI_TIMEOUT, and a process still running then is killed without the terminate grace."""
        batch = self._local.batch
        if batch is None:
            with self._run(role, self._cpu, deadline) as client:
                yield client
            return
        target = batch.target
        if target.gpu is not None and batch.stop_gpu:
            raise LocalAIError(DEVICE_UNAVAILABLE)
        runs: list[_Run] = []
        try:
            with self._run(role, target, deadline, record=runs) as client:
                if batch.tells_device:
                    self._write_device(target)
                    batch.tells_device = False
                yield client
        except LocalAIError as error:
            self._note_run(batch, runs, error.code)
            raise
        self._note_run(batch, runs, None)

    def _note_run(self, batch: _Batch, runs: Sequence[_Run], code: str | None) -> None:
        """Record what a finished run says about the batch's GPU: a timeout is a strike and
        ends the card's part in an auto batch, a crash or failed start leaves the card out."""
        target = batch.target
        if target.gpu is None:
            return
        run = runs[-1] if runs else None
        if code in TIMEOUTS or (run is not None and run.timed_out):
            self._strike(target, batch)
            if self._settings.device == "auto":
                batch.stop_gpu = True
        elif code in DEVICE_FAILURES or (run is not None and run.crashed):
            self._drop(target, batch)

    @contextmanager
    def _run(
        self,
        role: ModelRole,
        target: _Target,
        deadline: float | None,
        *,
        record: list[_Run] | None = None,
    ) -> Iterator[ModelClient]:
        with self._lock:
            started = time.monotonic()
            load_ms: int | None = None
            run: _Run | None = None
            code: str | None = None
            try:
                self._stopping.check()
                server = target.paths.server
                model = target.paths.models[role]
                if not server.is_file():
                    raise LocalAIError("AI_RUNTIME_MISSING")
                if not model.path.is_file():
                    raise LocalAIError("AI_MODEL_MISSING")
                if target.preflight is not None:
                    target.preflight(role, self._stopping)
                    # Hashing is not loading: load_ms and the startup timeout start after it.
                    started = time.monotonic()
                available = available_memory_bytes()
                if available is None or available < (
                    model.bytes + self._settings.memory_headroom_bytes
                ):
                    raise LocalAIError(MEMORY_UNAVAILABLE)
                if target.device is not None and target.gpu is not None:
                    # Windows spills a model that does not fit into shared memory silently.
                    # Match both id and name so a card swap on battery never runs unprobed.
                    need = model.bytes + self._settings.vram_headroom_bytes
                    listed = target.gpu.list_devices(server, self._stopping)
                    free = {(d.id, d.name): d.free_mib for d in listed}
                    if free.get((target.device.id, target.device.name), 0) * MIB < need:
                        raise LocalAIError(DEVICE_UNAVAILABLE)
                # A stop asked for while the files were hashed or the devices listed starts no
                # process.
                self._stopping.check()
                # Hex, so the key never starts with "-" and reads as an option.
                port, api_key = _free_port(), secrets.token_hex(API_KEY_BYTES)
                target.paths.log_root.mkdir(parents=True, exist_ok=True)
                env = child_environment(os.environ, server.parent)
                try:
                    process = self._launcher(self.argv(role, port, api_key, target), env)
                except OSError:
                    raise LocalAIError("AI_RUNTIME_MISSING") from None
                run = _Run(process)
                if record is not None:
                    record.append(run)
                with self._state:
                    self._active = run
                if self._stopping.asked():
                    run.fail(INTERRUPTED)
                try:
                    with self._sampled(run):
                        client = ModelClient(f"http://{LOOPBACK}:{port}", api_key, run)
                        self._await_health(run, client, port, started, deadline)
                        load_ms = round((time.monotonic() - started) * 1000)
                        try:
                            yield client
                        except LocalAIError as error:
                            if run.failure is not None and run.failure != error.code:
                                raise LocalAIError(run.failure) from error
                            raise
                    # Checked after the sampler's last reading: a breach after the last answer
                    # still voids the run (R2).
                    if run.failure is not None:
                        raise LocalAIError(run.failure)
                finally:
                    run.closed = True
                    _stop(process, _grace(deadline))
                    with self._state:
                        self._active = None
            except LocalAIError as error:
                code = error.code
                raise
            finally:
                self._last = RunReport(
                    role=role,
                    load_ms=load_ms,
                    peak_working_set_bytes=run.peak if run is not None else None,
                    code=code,
                    backend=target.backend,
                    device=target.device.id if target.device is not None else None,
                )

    @contextmanager
    def _sampled(self, run: _Run) -> Iterator[None]:
        try:
            probe = _ChildProbe(run.process.pid, self._job)
        except OSError:
            # A live child whose memory cannot be read must not run unwatched.
            exited = run.process.poll() is not None
            raise LocalAIError("AI_CRASHED" if exited else MEMORY_UNAVAILABLE) from None
        limit = self._settings.peak_working_set_bytes
        done = threading.Event()
        # Read by the sampler thread and by ModelClient.settle on the caller's thread.
        reading = threading.Lock()

        def sample() -> None:
            with reading:
                peak = probe.peak_bytes()
                if peak is not None:
                    run.peak = max(peak, run.peak or 0)
            if peak is not None and peak > limit:
                run.fail("AI_MEMORY_LIMIT")

        def loop() -> None:
            while True:
                sample()
                if run.failure is not None or done.wait(SAMPLE_INTERVAL_S):
                    return

        sampler = threading.Thread(target=loop, name="local-ai-memory", daemon=True)
        run.sample = sample
        sampler.start()
        try:
            yield
        finally:
            done.set()
            sampler.join()
            sample()
            run.sample = _no_sample
            probe.close()

    def _await_health(
        self,
        run: _Run,
        client: ModelClient,
        port: int,
        started: float,
        task_deadline: float | None,
    ) -> None:
        startup = started + self._settings.startup_timeout_ms / 1000
        deadline = startup if task_deadline is None else min(startup, task_deadline)
        expired = "AI_START_TIMEOUT" if deadline == startup else "AI_TIMEOUT"
        while True:
            if run.failure is not None:
                raise LocalAIError(run.failure)
            if run.process.poll() is not None:
                raise LocalAIError(run.failure or "AI_CRASHED")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise LocalAIError(expired)
            if client.health(remaining):
                # Whatever answered must be our child: a child that lost the race for the port
                # exits, and the process that won it must never get the key or the CV.
                if run.process.poll() is None and listener_owned_by(run.process.pid, port):
                    return
                raise LocalAIError(run.failure or "AI_CRASHED")
            time.sleep(min(HEALTH_INTERVAL_S, max(deadline - time.monotonic(), 0)))


def _grace(deadline: float | None) -> float:
    """Seconds a stopping model may take to exit: none once the task deadline has passed."""
    if deadline is None:
        return TERMINATE_GRACE_S
    return max(0.0, min(TERMINATE_GRACE_S, deadline - time.monotonic()))


def _stop(process: subprocess.Popen[bytes], grace_s: float) -> None:
    if grace_s > 0:
        process.terminate()
        try:
            process.wait(grace_s)
            return
        except subprocess.TimeoutExpired:
            pass
    process.kill()
    try:
        process.wait(TERMINATE_GRACE_S)
    except subprocess.TimeoutExpired:
        logger.warning("AI_PROCESS_KILL_TIMEOUT pid=%s", process.pid)
