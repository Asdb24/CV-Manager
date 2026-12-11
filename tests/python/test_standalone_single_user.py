"""The restricted-token launcher of recover-secrets, without PostgreSQL and unelevated.

On an elevated administrator's token the default access list names Administrators and SYSTEM
only. Once Administrators is disabled, a program started with that list cannot open its own
objects and dies before it writes anything (0xC0000142): what the elevated GitHub runner showed
with an empty postgres-single.log. Here the list of an elevated token is put on the restricted
token by hand, so the case runs on any account."""

from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes
from pathlib import Path
from typing import Any

import pytest
from cv_api.standalone import recovery

CHILD = "import sys; data = sys.stdin.buffer.read(); sys.stderr.buffer.write(data); sys.exit(7)"
STATUS_DLL_INIT_FAILED = 0xC0000142


def _sid(advapi: Any, text: str) -> ctypes.c_void_p:
    value = ctypes.c_void_p()
    advapi.ConvertStringSidToSidW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_void_p)]
    assert advapi.ConvertStringSidToSidW(text, ctypes.byref(value))
    return value


def _elevated_default(advapi: Any, token: int) -> None:
    """The default access list of an elevated administrator's token."""
    length = 8 + 2 * (8 + 16) + 16
    acl = ctypes.create_string_buffer(length)
    assert advapi.InitializeAcl(acl, length, 2)
    for who in ("S-1-5-32-544", "S-1-5-18"):
        assert advapi.AddAccessAllowedAceEx(acl, 2, 0, 0x10000000, _sid(advapi, who))
    default = ctypes.c_void_p(ctypes.addressof(acl))
    assert advapi.SetTokenInformation(token, 6, ctypes.byref(default), ctypes.sizeof(default))


def _user(advapi: Any, kernel: Any, token: int) -> str:
    user = recovery._first_pointer(recovery._token_information(advapi, token, 1))
    text = wintypes.LPWSTR()
    assert advapi.ConvertSidToStringSidW(user, ctypes.byref(text))
    try:
        return str(text.value)
    finally:
        kernel.LocalFree(ctypes.cast(text, ctypes.c_void_p))


def test_the_restricted_program_gets_stdin_its_log_and_its_exit_code(tmp_path: Path) -> None:
    log = tmp_path / "child.log"
    assert recovery.run_restricted([sys.executable, "-c", CHILD], b"SELECT 1;\n", log, 60) == 7
    assert log.read_bytes() == b"SELECT 1;\n"


def test_the_restricted_token_lets_the_user_open_what_the_program_creates() -> None:
    advapi, kernel = recovery.libraries()
    token = recovery.restricted_token()
    try:
        assert _user(advapi, kernel, token) in recovery.default_dacl_sids(advapi, kernel, token)
    finally:
        kernel.CloseHandle(token)


@pytest.mark.parametrize("fixed", [False, True])
def test_an_elevated_default_access_list_is_completed_before_the_start(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fixed: bool
) -> None:
    add_user = recovery._add_user_to_default_dacl

    def elevated(advapi: Any, token: int) -> None:
        _elevated_default(advapi, token)
        if fixed:
            add_user(advapi, token)

    monkeypatch.setattr(recovery, "_add_user_to_default_dacl", elevated)
    log = tmp_path / "child.log"
    code = recovery.run_restricted([sys.executable, "-c", CHILD], b"SELECT 1;\n", log, 60)
    if fixed:
        assert (code, log.read_bytes()) == (7, b"SELECT 1;\n")
    else:
        # Without the user in the list: dead before a word, as on the elevated runner.
        assert (code & 0xFFFFFFFF, log.read_bytes()) == (STATUS_DLL_INIT_FAILED, b"")


def test_a_failed_windows_call_names_its_step() -> None:
    error = recovery.LaunchError("CreateProcessAsUserW", 1314)
    assert (error.step, error.code, error.winerror) == ("CreateProcessAsUserW", 1314, 1314)
