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
import json
import msvcrt
import os
import re
import secrets
import subprocess
from ctypes import wintypes
from datetime import UTC, datetime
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


TOKEN_USER, TOKEN_DEFAULT_DACL = 1, 6
ACL_REVISION, ACL_SIZE_INFORMATION = 2, 2
OBJECT_INHERIT_ACE, GENERIC_ALL = 0x1, 0x10000000


class LaunchError(OSError):
    """A Windows call made to start the restricted program failed: which one, and its code."""

    def __init__(self, step: str, winerror: int) -> None:
        super().__init__(None, f"{step} failed", None, winerror)
        self.step = step
        self.code = winerror


def _check(result: Any, step: str = "windows") -> None:
    if not result:
        raise LaunchError(step, ctypes.get_last_error())


class _AclSize(ctypes.Structure):
    _fields_ = [
        ("AceCount", wintypes.DWORD),
        ("AclBytesInUse", wintypes.DWORD),
        ("AclBytesFree", wintypes.DWORD),
    ]


class _AceHeader(ctypes.Structure):
    _fields_ = [
        ("AceType", ctypes.c_ubyte),
        ("AceFlags", ctypes.c_ubyte),
        ("AceSize", wintypes.WORD),
    ]


def _token_information(advapi: Any, token: int, kind: int) -> ctypes.Array[ctypes.c_char]:
    needed = wintypes.DWORD()
    advapi.GetTokenInformation(token, kind, None, 0, ctypes.byref(needed))
    buffer = ctypes.create_string_buffer(max(needed.value, 1))
    _check(
        advapi.GetTokenInformation(token, kind, buffer, needed.value, ctypes.byref(needed)),
        "GetTokenInformation",
    )
    return buffer


def _first_pointer(buffer: ctypes.Array[ctypes.c_char]) -> int:
    """TOKEN_USER and TOKEN_DEFAULT_DACL both start with the pointer this needs."""
    return int(ctypes.cast(buffer, ctypes.POINTER(ctypes.c_void_p)).contents.value or 0)


def _declare(advapi: Any) -> None:
    advapi.GetTokenInformation.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
    ]
    advapi.SetTokenInformation.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    advapi.GetAclInformation.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_int,
    ]
    advapi.GetAce.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)]
    advapi.AddAce.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    advapi.InitializeAcl.argtypes = [ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD]
    advapi.AddAccessAllowedAceEx.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
    ]
    advapi.GetLengthSid.argtypes = [ctypes.c_void_p]
    advapi.GetLengthSid.restype = wintypes.DWORD
    advapi.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.LPWSTR)]


def default_dacl_sids(advapi: Any, kernel: Any, token: int) -> list[str]:
    """Who the token's default access list names (string SIDs), for the recovery log and the
    tests."""
    dacl_info = _token_information(advapi, token, TOKEN_DEFAULT_DACL)
    dacl = _first_pointer(dacl_info)
    if not dacl:
        return []
    size = _AclSize()
    _check(
        advapi.GetAclInformation(
            dacl, ctypes.byref(size), ctypes.sizeof(size), ACL_SIZE_INFORMATION
        ),
        "GetAclInformation",
    )
    found = []
    for index in range(size.AceCount):
        ace = ctypes.c_void_p()
        _check(advapi.GetAce(dacl, index, ctypes.byref(ace)), "GetAce")
        # ACCESS_ALLOWED_ACE and ACCESS_DENIED_ACE: header, mask, then the SID.
        text = wintypes.LPWSTR()
        if advapi.ConvertSidToStringSidW((ace.value or 0) + 8, ctypes.byref(text)):
            found.append(str(text.value))
            kernel.LocalFree(ctypes.cast(text, ctypes.c_void_p))
    return found


def _add_user_to_default_dacl(advapi: Any, token: int) -> None:
    """As PostgreSQL's AddUserToTokenDacl, which pg_ctl and initdb call before starting a
    program with a restricted token. An administrator's token gives its default access list
    to Administrators and SYSTEM only, so once Administrators is disabled the program cannot
    open the objects it creates itself (its process, its events, its shared memory) and stops
    before it writes a word. The user is added to that list."""
    old_info = _token_information(advapi, token, TOKEN_DEFAULT_DACL)
    old = _first_pointer(old_info)
    user_info = _token_information(advapi, token, TOKEN_USER)
    user = _first_pointer(user_info)
    size = _AclSize(0, 8, 0)
    if old:
        _check(
            advapi.GetAclInformation(
                old, ctypes.byref(size), ctypes.sizeof(size), ACL_SIZE_INFORMATION
            ),
            "GetAclInformation",
        )
    length = size.AclBytesInUse + 8 + advapi.GetLengthSid(user)
    length += -length % 4
    acl = ctypes.create_string_buffer(length)
    _check(advapi.InitializeAcl(acl, length, ACL_REVISION), "InitializeAcl")
    for index in range(size.AceCount if old else 0):
        ace = ctypes.c_void_p()
        _check(advapi.GetAce(old, index, ctypes.byref(ace)), "GetAce")
        header = ctypes.cast(ace, ctypes.POINTER(_AceHeader)).contents
        _check(advapi.AddAce(acl, ACL_REVISION, 0xFFFFFFFF, ace, header.AceSize), "AddAce")
    _check(
        advapi.AddAccessAllowedAceEx(acl, ACL_REVISION, OBJECT_INHERIT_ACE, GENERIC_ALL, user),
        "AddAccessAllowedAceEx",
    )
    default = ctypes.c_void_p(ctypes.addressof(acl))
    _check(
        advapi.SetTokenInformation(
            token, TOKEN_DEFAULT_DACL, ctypes.byref(default), ctypes.sizeof(default)
        ),
        "SetTokenInformation",
    )


def _restricted_token(advapi: Any, kernel: Any) -> int:
    original = wintypes.HANDLE()
    _check(
        advapi.OpenProcessToken(
            kernel.GetCurrentProcess(), TOKEN_ALL_ACCESS, ctypes.byref(original)
        ),
        "OpenProcessToken",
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
                ),
                "AllocateAndInitializeSid",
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
            ),
            "CreateRestrictedToken",
        )
        token = int(restricted.value or 0)
        try:
            _add_user_to_default_dacl(advapi, token)
        except BaseException:
            kernel.CloseHandle(token)
            raise
        return token
    finally:
        for sid in sids:
            advapi.FreeSid(sid)
        kernel.CloseHandle(original)


def libraries() -> tuple[Any, Any]:
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    _declare(advapi)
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
    return advapi, kernel


def restricted_token() -> int:
    """A restricted copy of this process's token, as `run_restricted` starts programs with.
    The caller closes it."""
    advapi, kernel = libraries()
    return _restricted_token(advapi, kernel)


def run_restricted(command: list[str], data: bytes, error_log: Path, seconds: float) -> int:
    """Run `command` with Administrators and Power Users disabled in its token, `data` on its
    stdin, its stdout discarded and its stderr in `error_log`. Returns the exit code; a Windows
    call that fails raises LaunchError naming the step."""
    advapi, kernel = libraries()
    token = _restricted_token(advapi, kernel)
    read_end, write_end = wintypes.HANDLE(), wintypes.HANDLE()
    information = _ProcessInformation()
    try:
        _check(
            kernel.CreatePipe(ctypes.byref(read_end), ctypes.byref(write_end), None, 0),
            "CreatePipe",
        )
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
                        kernel.SetHandleInformation(
                            handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT
                        ),
                        "SetHandleInformation",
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
                    ),
                    "CreateProcessAsUserW",
                )
            finally:
                for handle in inherited:
                    kernel.SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0)
            kernel.CloseHandle(read_end)
            read_end = wintypes.HANDLE()
            kernel.CloseHandle(token)
            token = 0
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
            _check(
                kernel.GetExitCodeProcess(information.hProcess, ctypes.byref(code)),
                "GetExitCodeProcess",
            )
            return int(code.value)
    finally:
        if read_end.value:
            kernel.CloseHandle(read_end)
        if write_end.value:
            kernel.CloseHandle(write_end)
        if token:
            kernel.CloseHandle(token)
        if information.hThread:
            kernel.CloseHandle(information.hThread)
        if information.hProcess:
            kernel.CloseHandle(information.hProcess)


# The command.


def _note(layout: Layout, **fields: object) -> None:
    """One line in logs/recover-secrets.log: the step that failed and Windows' or the
    program's code, with whether this account is an elevated administrator. Never a password or
    a verifier."""
    elevated = bool(ctypes.windll.shell32.IsUserAnAdmin())
    line = json.dumps({"at": datetime.now(UTC).isoformat(), "elevated": elevated, **fields})
    try:
        with (layout.logs / "recover-secrets.log").open("a", encoding="utf-8") as stream:
            stream.write(line + "\n")
    except OSError:
        pass


def _start_if_stopped(layout: Layout) -> tuple[int, bool]:
    """Ensure the cluster is running and return `(port, started)`.

    Started once by the ordinary server, which needs no password: a cluster stopped uncleanly
    replays its log there and keeps the progress, where single-user mode would start the
    replay again at every attempt. A cluster that does not start is damaged:
    CLUSTER_START_FAILED, and the way back is a restore (--accept-unsynced-journal)."""
    cluster.require_supported(layout)
    port = cluster.running_port(layout)
    if port is not None:
        return port, False
    port = ports.choose(startup.read_ports(layout).postgres)
    cluster.start_patiently(layout, port)
    return port, True


def _logins_accepted(layout: Layout, port: int) -> bool:
    """True when both files unseal and the server accepts all three passwords; False when a
    file is missing or unreadable or a password is refused."""
    try:
        owner = sealed.owner(layout.secrets)
        runtime = sealed.runtime(layout.secrets)
    except StandaloneError:
        return False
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
        port, started = _start_if_stopped(layout)
        try:
            if _logins_accepted(layout, port):
                raise StandaloneError("SECRETS_READABLE")
        except BaseException:
            if started:
                try:
                    cluster.stop(layout)
                except StandaloneError:
                    pass
            raise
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
        except LaunchError as error:
            _note(layout, step=error.step, winerror=error.code)
            raise StandaloneError("SECRETS_RECOVERY_FAILED") from None
        except OSError as error:
            _note(layout, step="launch", winerror=getattr(error, "winerror", None))
            raise StandaloneError("SECRETS_RECOVERY_FAILED") from None
        text = log.read_text(encoding="utf-8", errors="replace")
        if code != 0 or "ERROR:" in text or "FATAL:" in text or cluster.running_port(layout):
            _note(layout, step="single-user", exit_code=f"{code & 0xFFFFFFFF:#010x}")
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
