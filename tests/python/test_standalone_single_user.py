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
    user_info = recovery._token_information(advapi, token, 1)
    user = recovery._first_pointer(user_info)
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


def test_token_default_dacl_buffer_stays_alive_during_acl_reads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import gc
    import weakref

    advapi, kernel = recovery.libraries()
    token = recovery.restricted_token()
    original_token_info = recovery._token_information
    dacl_refs: list[weakref.ref[Any]] = []
    seen_alive: list[bool] = []

    def tracked_token_info(lib: Any, handle: int, kind: int) -> Any:
        buf = original_token_info(lib, handle, kind)
        if kind == recovery.TOKEN_DEFAULT_DACL:
            dacl_refs.append(weakref.ref(buf))
        return buf

    class AdvapiProxy:
        def __getattr__(self, name: str) -> Any:
            target = getattr(advapi, name)
            if name in {"GetAclInformation", "GetAce"}:

                def wrapped(*args: Any) -> Any:
                    gc.collect()
                    alive = dacl_refs[-1]() is not None
                    seen_alive.append(alive)
                    if not alive:
                        raise AssertionError("TOKEN_DEFAULT_DACL buffer freed before ACL read")
                    return target(*args)

                return wrapped
            return target

    monkeypatch.setattr(recovery, "_token_information", tracked_token_info)
    proxy = AdvapiProxy()
    try:
        sids = recovery.default_dacl_sids(proxy, kernel, token)
        assert sids
        assert seen_alive and all(seen_alive)
        seen_alive.clear()
        recovery._add_user_to_default_dacl(proxy, token)
        assert seen_alive and all(seen_alive)
    finally:
        kernel.CloseHandle(token)


def test_run_restricted_closes_write_end_when_launch_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    advapi, kernel = recovery.libraries()
    created_pipe: list[tuple[int, int]] = []
    closed_handles: list[int] = []

    class AdvapiFailProxy:
        def __getattr__(self, name: str) -> Any:
            if name == "CreateProcessAsUserW":

                def fail(*_args: Any) -> int:
                    ctypes.set_last_error(1314)
                    return 0

                return fail
            return getattr(advapi, name)

    class KernelTrackProxy:
        def __getattr__(self, name: str) -> Any:
            target = getattr(kernel, name)
            if name == "CreatePipe":

                def wrapped(read_ref: Any, write_ref: Any, *rest: Any) -> Any:
                    ok = target(read_ref, write_ref, *rest)
                    if ok:
                        created_pipe.append(
                            (int(read_ref._obj.value or 0), int(write_ref._obj.value or 0))
                        )
                    return ok

                return wrapped
            if name == "CloseHandle":

                def wrapped_close(handle: Any) -> Any:
                    value = handle.value if isinstance(handle, wintypes.HANDLE) else handle
                    if value:
                        closed_handles.append(int(value))
                    return target(handle)

                return wrapped_close
            return target

    monkeypatch.setattr(recovery, "libraries", lambda: (AdvapiFailProxy(), KernelTrackProxy()))
    log = tmp_path / "fail.log"
    with pytest.raises(recovery.LaunchError) as exc_info:
        recovery.run_restricted([sys.executable, "-c", CHILD], b"SELECT 1;\n", log, 60)
    assert exc_info.value.step == "CreateProcessAsUserW"
    assert len(created_pipe) == 1
    read_handle, write_handle = created_pipe[0]
    assert read_handle in closed_handles
    assert write_handle in closed_handles


def test_restricted_token_closes_handle_when_set_dacl_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    advapi, kernel = recovery.libraries()
    created_tokens: list[int] = []
    closed_handles: list[int] = []

    class AdvapiFailProxy:
        def __getattr__(self, name: str) -> Any:
            target = getattr(advapi, name)
            if name == "CreateRestrictedToken":

                def wrapped(*args: Any) -> Any:
                    ok = target(*args)
                    if ok:
                        restricted_ref = args[-1]
                        created_tokens.append(int(restricted_ref._obj.value or 0))
                    return ok

                return wrapped
            if name == "SetTokenInformation":

                def fail(*_args: Any) -> int:
                    ctypes.set_last_error(5)
                    return 0

                return fail
            return target

    class KernelTrackProxy:
        def __getattr__(self, name: str) -> Any:
            target = getattr(kernel, name)
            if name == "CloseHandle":

                def wrapped_close(handle: Any) -> Any:
                    value = handle.value if isinstance(handle, wintypes.HANDLE) else handle
                    if value:
                        closed_handles.append(int(value))
                    return target(handle)

                return wrapped_close
            return target

    monkeypatch.setattr(recovery, "libraries", lambda: (AdvapiFailProxy(), KernelTrackProxy()))
    with pytest.raises(recovery.LaunchError) as exc_info:
        recovery.restricted_token()
    assert exc_info.value.step == "SetTokenInformation"
    assert len(created_tokens) == 1
    assert created_tokens[0] != 0
    assert created_tokens[0] in closed_handles
