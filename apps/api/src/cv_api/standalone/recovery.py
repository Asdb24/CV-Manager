"""`recover-secrets`: new database passwords for this Windows account, the data unchanged.

The passwords are sealed with DPAPI for one Windows user (cv_api.standalone.secrets). When the
sealed files are lost, cannot be unsealed any more, or hold passwords the server refuses (a
crash between changing a password and sealing it), the cluster cannot be opened. This command
stops the cluster, sets three new SCRAM verifiers in single-user mode, where no password is
asked, and seals the new passwords. Nothing else in the cluster changes.

`postgres` refuses to run under a token in which Administrators is enabled, which is the case
in an elevated console. `pg_ctl` and `initdb` drop that group from a restricted copy of their
own token; single-user mode is started the same way here (CreateRestrictedToken, then
CreateProcessAsUserW), so it works elevated and unelevated alike.

Each ALTER ROLE commits by itself. A stop before the new passwords are sealed leaves passwords
no file knows: the next start says so (SECRETS_REJECTED or SECRETS_MISSING), and running this
command again repairs it. No password or verifier is printed or logged.
"""

from __future__ import annotations

import base64
import ctypes
import hashlib
import hmac
import msvcrt
import os
import re
import secrets
import subprocess
from ctypes import wintypes
from pathlib import Path
from typing import Any

from cv_api.standalone import cluster, ports, startup
from cv_api.standalone import secrets as sealed
from cv_api.standalone.ansi import ansi_safe
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.events import checkpoint
from cv_api.standalone.layout import Layout

ITERATIONS = 4096
SALT_BYTES = 16
ROLES = (cluster.SUPERUSER, *cluster.LOGIN_ROLES)
# What the server would log about the statements: nothing.
SINGLE_SETTINGS = (
    "log_statement=none",
    "log_min_error_statement=panic",
    "log_error_verbosity=terse",
)
# Generous: the log was already replayed by the ordinary server (recover).
SINGLE_SECONDS = 3600
VERIFIER = re.compile(r"SCRAM-SHA-256\$[0-9]+:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+")


def verifier(password: str, salt: bytes | None = None, iterations: int = ITERATIONS) -> str:
    """The SCRAM-SHA-256 verifier PostgreSQL stores for a password (RFC 5802 and 7677). The
    passwords made here are ASCII, so SASLprep leaves them unchanged."""
    salt = salt if salt is not None else os.urandom(SALT_BYTES)
    salted = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    client = hmac.new(salted, b"Client Key", hashlib.sha256).digest()
    stored = hashlib.sha256(client).digest()
    server = hmac.new(salted, b"Server Key", hashlib.sha256).digest()

    def text(value: bytes) -> str:
        return base64.b64encode(value).decode("ascii")

    return f"SCRAM-SHA-256${iterations}:{text(salt)}${text(stored)}:{text(server)}"


def statement(role: str, value: str) -> bytes:
    """One line for single-user mode, which ends a statement at a newline. A role that does
    not exist yet is left alone: `prepare` makes it, with the password sealed here."""
    if re.fullmatch("[a-z_]+", role) is None or VERIFIER.fullmatch(value) is None:
        raise StandaloneError("SECRETS_RECOVERY_FAILED")
    # Both were checked against fixed patterns above: no quote, no dollar quote.
    return (
        f"DO $do$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='{role}') THEN "  # noqa: S608
        f"EXECUTE format('ALTER ROLE %I PASSWORD %L','{role}','{value}'); END IF; END $do$;\n"
    ).encode("ascii")


# Starting a program with Administrators disabled, as PostgreSQL's own restricted_token.c.


class _SidAndAttributes(ctypes.Structure):
    _fields_ = [("Sid", ctypes.c_void_p), ("Attributes", wintypes.DWORD)]


class _StartupInfo(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("dwX", wintypes.DWORD),
        ("dwY", wintypes.DWORD),
        ("dwXSize", wintypes.DWORD),
        ("dwYSize", wintypes.DWORD),
        ("dwXCountChars", wintypes.DWORD),
        ("dwYCountChars", wintypes.DWORD),
        ("dwFillAttribute", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.c_void_p),
        ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE),
        ("hStdError", wintypes.HANDLE),
    ]


class _ProcessInformation(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


class _SidAuthority(ctypes.Structure):
    _fields_ = [("Value", ctypes.c_ubyte * 6)]


TOKEN_ALL_ACCESS = 0xF01FF
STARTF_USESTDHANDLES = 0x100
CREATE_SUSPENDED = 0x4
CREATE_NO_WINDOW = 0x08000000
HANDLE_FLAG_INHERIT = 0x1
WAIT_OBJECT_0 = 0
BUILTIN_DOMAIN, ADMINISTRATORS, POWER_USERS = 32, 544, 547


def _check(result: Any) -> None:
    if not result:
        raise ctypes.WinError(ctypes.get_last_error())


def _restricted_token(advapi: Any, kernel: Any) -> int:
    original = wintypes.HANDLE()
    _check(
        advapi.OpenProcessToken(
            kernel.GetCurrentProcess(), TOKEN_ALL_ACCESS, ctypes.byref(original)
        )
    )
    authority = _SidAuthority((ctypes.c_ubyte * 6)(0, 0, 0, 0, 0, 5))
    groups = (_SidAndAttributes * 2)()
    sids = []
    try:
        for index, rid in enumerate((ADMINISTRATORS, POWER_USERS)):
            sid = ctypes.c_void_p()
            _check(
                advapi.AllocateAndInitializeSid(
                    ctypes.byref(authority),
                    2,
                    BUILTIN_DOMAIN,
                    rid,
                    0,
                    0,
                    0,
                    0,
                    0,
                    0,
                    ctypes.byref(sid),
                )
            )
            sids.append(sid)
            groups[index].Sid = sid
        restricted = wintypes.HANDLE()
        _check(
            advapi.CreateRestrictedToken(
                original,
                0,
                2,
                ctypes.cast(groups, ctypes.c_void_p),
                0,
                None,
                0,
                None,
                ctypes.byref(restricted),
            )
        )
        return int(restricted.value or 0)
    finally:
        for sid in sids:
            advapi.FreeSid(sid)
        kernel.CloseHandle(original)


def run_restricted(command: list[str], data: bytes, error_log: Path, seconds: float) -> int:
    """Run `command` with Administrators and Power Users disabled in its token, `data` on its
    stdin, its stdout discarded and its stderr in `error_log`. Returns the exit code."""
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    advapi.OpenProcessToken.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    advapi.AllocateAndInitializeSid.argtypes = [
        ctypes.POINTER(_SidAuthority),
        ctypes.c_ubyte,
        *([wintypes.DWORD] * 8),
        ctypes.POINTER(ctypes.c_void_p),
    ]
    advapi.FreeSid.argtypes = [ctypes.c_void_p]
    advapi.CreateRestrictedToken.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    advapi.CreateProcessAsUserW.argtypes = [
        wintypes.HANDLE,
        wintypes.LPCWSTR,
        wintypes.LPWSTR,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.BOOL,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.LPCWSTR,
        ctypes.POINTER(_StartupInfo),
        ctypes.POINTER(_ProcessInformation),
    ]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CreatePipe.argtypes = [
        ctypes.POINTER(wintypes.HANDLE),
        ctypes.POINTER(wintypes.HANDLE),
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    kernel.SetHandleInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD]
    kernel.ResumeThread.argtypes = [wintypes.HANDLE]
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]

    token = _restricted_token(advapi, kernel)
    read_end, write_end = wintypes.HANDLE(), wintypes.HANDLE()
    _check(kernel.CreatePipe(ctypes.byref(read_end), ctypes.byref(write_end), None, 0))
    information = _ProcessInformation()
    with error_log.open("wb") as log, open(os.devnull, "wb") as nothing:  # noqa: PTH123
        inherited = []
        try:
            handles = []
            for handle in (
                int(read_end.value or 0),
                msvcrt.get_osfhandle(nothing.fileno()),
                msvcrt.get_osfhandle(log.fileno()),
            ):
                _check(
                    kernel.SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)
                )
                inherited.append(handle)
                handles.append(handle)
            startup_info = _StartupInfo()
            startup_info.cb = ctypes.sizeof(_StartupInfo)
            startup_info.dwFlags = STARTF_USESTDHANDLES
            startup_info.hStdInput, startup_info.hStdOutput, startup_info.hStdError = handles
            line = ctypes.create_unicode_buffer(subprocess.list2cmdline(command))
            _check(
                advapi.CreateProcessAsUserW(
                    token,
                    None,
                    line,
                    None,
                    None,
                    True,
                    CREATE_SUSPENDED | CREATE_NO_WINDOW,
                    None,
                    None,
                    ctypes.byref(startup_info),
                    ctypes.byref(information),
                )
            )
        finally:
            for handle in inherited:
                kernel.SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0)
            kernel.CloseHandle(read_end)
            kernel.CloseHandle(token)
        try:
            kernel.ResumeThread(information.hThread)
            stdin = msvcrt.open_osfhandle(int(write_end.value or 0), 0)
            write_end = wintypes.HANDLE()
            try:
                os.write(stdin, data)
            except OSError:
                pass  # it stopped early; its exit code and log say why
            finally:
                os.close(stdin)
            if (
                kernel.WaitForSingleObject(information.hProcess, int(seconds * 1000))
                != WAIT_OBJECT_0
            ):
                kernel.TerminateProcess(information.hProcess, 1)
                kernel.WaitForSingleObject(information.hProcess, 10000)
                return -1
            code = wintypes.DWORD()
            _check(kernel.GetExitCodeProcess(information.hProcess, ctypes.byref(code)))
            return int(code.value)
        finally:
            if write_end.value:
                kernel.CloseHandle(write_end)
            kernel.CloseHandle(information.hThread)
            kernel.CloseHandle(information.hProcess)


# The command.


def _logins_accepted(layout: Layout) -> bool:
    """True when both files unseal and the server accepts all three passwords; False when a
    file is missing or unreadable or a password is refused. Starts the cluster if needed."""
    try:
        owner = sealed.owner(layout.secrets)
        runtime = sealed.runtime(layout.secrets)
    except StandaloneError:
        return False
    cluster.require_supported(layout)
    port = cluster.running_port(layout)
    if port is None:
        port = ports.choose(startup.read_ports(layout).postgres)
        cluster.start(layout, port)
    try:
        cluster.verify_logins(
            port,
            {
                cluster.SUPERUSER: owner.cluster_admin,
                "cv_migrator": owner.migrator,
                "cv_runtime": runtime,
            },
        )
    except StandaloneError as error:
        if error.code == "SECRETS_REJECTED":
            return False
        raise
    return True


def recover(layout: Layout) -> dict[str, Any]:
    layout.ensure()
    with startup.owning(layout), startup.serving(layout):
        if not cluster.initialized(layout):
            raise StandaloneError("NOT_PREPARED")
        if _logins_accepted(layout):
            raise StandaloneError("SECRETS_READABLE")
        # Started once by the ordinary server, which needs no password: a cluster stopped
        # uncleanly replays its log there and keeps the progress, where single-user mode would
        # start the replay again at every attempt. A cluster that does not start is damaged:
        # CLUSTER_START_FAILED, and the way back is a restore (--accept-unsynced-journal).
        if cluster.running_port(layout) is None:
            cluster.require_supported(layout)
            cluster.start(layout, ports.choose(startup.read_ports(layout).postgres))
        cluster.stop(layout)
        if cluster.running_port(layout) is not None:
            raise StandaloneError("CLUSTER_STOP_FAILED")
        passwords = {role: secrets.token_urlsafe(32) for role in ROLES}
        script = b"".join(statement(role, verifier(passwords[role])) for role in ROLES)
        command = [
            ansi_safe(layout.tool("postgres")),
            "--single",
            "-D",
            ansi_safe(layout.cluster),
            *(item for setting in SINGLE_SETTINGS for item in ("-c", setting)),
            "postgres",
        ]
        log = layout.logs / "postgres-single.log"
        try:
            code = run_restricted(command, script, log, SINGLE_SECONDS)
        except OSError:
            raise StandaloneError("SECRETS_RECOVERY_FAILED") from None
        text = log.read_text(encoding="utf-8", errors="replace")
        if code != 0 or "ERROR:" in text or "FATAL:" in text or cluster.running_port(layout):
            raise StandaloneError("SECRETS_RECOVERY_FAILED")
        checkpoint("sealed")
        try:
            sealed.replace(
                layout.secrets,
                sealed.OwnerPasswords(passwords[cluster.SUPERUSER], passwords["cv_migrator"]),
                passwords["cv_runtime"],
            )
        except OSError:
            raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
    return {"recovered": True}
