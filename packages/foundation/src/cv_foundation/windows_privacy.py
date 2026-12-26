"""Keep directories and files for the current Windows account alone, via native access lists."""

import ctypes
import ntpath
import os
import sys
from ctypes import wintypes
from pathlib import Path
from typing import Any

# Win32 invariants: TOKEN_QUERY, TokenUser, the SDDL revision, SE_FILE_OBJECT, the DACL and
# protected-DACL selectors, AclSizeInformation and the allow entry type.
_TOKEN_QUERY = 0x0008
_TOKEN_USER = 1
_SDDL_REVISION = 1
_FILE_OBJECT = 1
_DACL = 0x00000004
_PROTECTED_DACL = 0x80000000
_ACL_SIZE_INFORMATION = 2
_ACCESS_ALLOWED = 0
# An entry starts with its type, flags and size, then the rights; the account follows.
_ENTRY_ACCOUNT_OFFSET = 8
_PROGRESS_NEVER = 1
_ERROR_FILE_NOT_FOUND = 2
_ERROR_PATH_NOT_FOUND = 3
_NOT_FOUND = frozenset({_ERROR_FILE_NOT_FOUND, _ERROR_PATH_NOT_FOUND})


def win32_path(path: Path | str) -> str:
    """Return the Win32 extended-length path (`\\\\?\\...` or `\\\\?\\UNC\\...`)."""
    raw = os.fspath(path)
    if raw.startswith(("\\\\?\\", "\\\\.\\")):
        return raw
    full = os.path.abspath(raw) if sys.platform == "win32" else ntpath.normpath(raw)
    if full.startswith(("\\\\?\\", "\\\\.\\")):
        return full
    if full.startswith("\\\\"):
        return "\\\\?\\UNC\\" + full[2:]
    return "\\\\?\\" + full


class SidAndAttributes(ctypes.Structure):
    _fields_ = [("sid", ctypes.c_void_p), ("attributes", wintypes.DWORD)]


class _AclSize(ctypes.Structure):
    _fields_ = [("entries", wintypes.DWORD), ("used", wintypes.DWORD), ("free", wintypes.DWORD)]


def _libraries() -> tuple[Any, Any]:
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    advapi.OpenProcessToken.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.HANDLE),
    ]
    advapi.GetTokenInformation.argtypes = [
        wintypes.HANDLE,
        ctypes.c_uint,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
    ]
    advapi.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_wchar_p)]
    advapi.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_void_p,
    ]
    advapi.SetFileSecurityW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_void_p]
    advapi.GetSecurityDescriptorDacl.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.BOOL),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(wintypes.BOOL),
    ]
    advapi.TreeResetNamedSecurityInfoW.restype = wintypes.DWORD
    advapi.TreeResetNamedSecurityInfoW.argtypes = [
        wintypes.LPCWSTR,
        ctypes.c_uint,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.BOOL,
        ctypes.c_void_p,
        ctypes.c_uint,
        ctypes.c_void_p,
    ]
    advapi.GetNamedSecurityInfoW.restype = wintypes.DWORD
    advapi.GetNamedSecurityInfoW.argtypes = [
        wintypes.LPCWSTR,
        ctypes.c_uint,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    advapi.GetAclInformation.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_uint,
    ]
    advapi.GetAce.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)]
    advapi.EqualSid.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    return advapi, kernel


def _account(advapi: Any, kernel: Any) -> ctypes.Array[ctypes.c_char]:
    """The account this process runs as; the SID lives in the returned buffer."""
    token = wintypes.HANDLE()
    if not advapi.OpenProcessToken(kernel.GetCurrentProcess(), _TOKEN_QUERY, ctypes.byref(token)):
        raise OSError("WINDOWS_TOKEN_UNAVAILABLE")
    try:
        length = wintypes.DWORD()
        advapi.GetTokenInformation(token, _TOKEN_USER, None, 0, ctypes.byref(length))
        buffer = ctypes.create_string_buffer(length.value)
        if not advapi.GetTokenInformation(token, _TOKEN_USER, buffer, length, ctypes.byref(length)):
            raise OSError("WINDOWS_IDENTITY_UNAVAILABLE")
        return buffer
    finally:
        kernel.CloseHandle(token)


def _sid(account: ctypes.Array[ctypes.c_char]) -> int | None:
    sid: int | None = ctypes.cast(account, ctypes.POINTER(SidAndAttributes)).contents.sid
    return sid


def _descriptor(advapi: Any, kernel: Any, *, inherit: bool) -> ctypes.c_void_p:
    """A protected security descriptor naming this Windows account and no other."""
    account = _account(advapi, kernel)
    sid_text = ctypes.c_wchar_p()
    descriptor = ctypes.c_void_p()
    try:
        if (
            not advapi.ConvertSidToStringSidW(_sid(account), ctypes.byref(sid_text))
            or not sid_text.value
        ):
            raise OSError("WINDOWS_IDENTITY_UNAVAILABLE")
        flags = "OICI" if inherit else ""
        sddl = f"D:P(A;{flags};FA;;;{sid_text.value})"
        if not advapi.ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl, _SDDL_REVISION, ctypes.byref(descriptor), None
        ):
            raise OSError("WINDOWS_SECURITY_DESCRIPTOR_INVALID")
        return descriptor
    except BaseException:
        if descriptor:
            kernel.LocalFree(descriptor)
        raise
    finally:
        if sid_text:
            kernel.LocalFree(ctypes.cast(sid_text, ctypes.c_void_p))


def protect_file(path: Path) -> None:
    """Give the file an access list that names this Windows account and no other, and that
    nothing above it adds to."""
    advapi, kernel = _libraries()
    descriptor = _descriptor(advapi, kernel, inherit=False)
    try:
        if not advapi.SetFileSecurityW(win32_path(path), _DACL | _PROTECTED_DACL, descriptor):
            if ctypes.get_last_error() in _NOT_FOUND:
                raise FileNotFoundError("OWNED_TEMPORARY_STORAGE_PROTECTION_FAILED")
            raise OSError("OWNED_TEMPORARY_STORAGE_PROTECTION_FAILED")
    finally:
        kernel.LocalFree(descriptor)


def protect_directory(directory: Path, *, contents: bool = False) -> None:
    """Give the directory an access list that names this Windows account and no other, and
    that nothing above it adds to. What is made inside afterwards inherits it. With `contents`,
    what is already inside gets it too: entries of their own and a blocked inheritance go."""
    advapi, kernel = _libraries()
    descriptor = _descriptor(advapi, kernel, inherit=True)
    target = win32_path(directory)
    try:
        if contents:
            present, defaulted, entries = wintypes.BOOL(), wintypes.BOOL(), ctypes.c_void_p()
            # An object inside that this account may not change keeps its list and the reset
            # goes on: an error would stop every start, and the next one would not retry, the
            # folder itself being private by then.
            if (
                not advapi.GetSecurityDescriptorDacl(
                    descriptor,
                    ctypes.byref(present),
                    ctypes.byref(entries),
                    ctypes.byref(defaulted),
                )
                or not entries
            ):
                raise OSError("OWNED_TEMPORARY_STORAGE_PROTECTION_FAILED")
            status = advapi.TreeResetNamedSecurityInfoW(
                target,
                _FILE_OBJECT,
                _DACL | _PROTECTED_DACL,
                None,
                None,
                entries,
                None,
                False,  # Entries of their own do not stay.
                None,
                _PROGRESS_NEVER,
                None,
            )
            if status in _NOT_FOUND:
                raise FileNotFoundError("OWNED_TEMPORARY_STORAGE_PROTECTION_FAILED")
            if status:
                raise OSError("OWNED_TEMPORARY_STORAGE_PROTECTION_FAILED")
        elif not advapi.SetFileSecurityW(target, _DACL | _PROTECTED_DACL, descriptor):
            if ctypes.get_last_error() in _NOT_FOUND:
                raise FileNotFoundError("OWNED_TEMPORARY_STORAGE_PROTECTION_FAILED")
            raise OSError("OWNED_TEMPORARY_STORAGE_PROTECTION_FAILED")
    finally:
        kernel.LocalFree(descriptor)


def private(directory: Path) -> bool:
    """Whether the access list names this Windows account and no other, inherited or not."""
    advapi, kernel = _libraries()
    account = _account(advapi, kernel)
    entries, descriptor = ctypes.c_void_p(), ctypes.c_void_p()
    status = advapi.GetNamedSecurityInfoW(
        win32_path(directory),
        _FILE_OBJECT,
        _DACL,
        None,
        None,
        ctypes.byref(entries),
        None,
        ctypes.byref(descriptor),
    )
    if status in _NOT_FOUND:
        raise FileNotFoundError("WINDOWS_ACCESS_LIST_UNREADABLE")
    if status:
        raise OSError("WINDOWS_ACCESS_LIST_UNREADABLE")
    try:
        size = _AclSize()
        # No list at all lets everyone in; an empty one lets nobody in, this account included.
        if not entries or not advapi.GetAclInformation(
            entries, ctypes.byref(size), ctypes.sizeof(size), _ACL_SIZE_INFORMATION
        ):
            return False
        for index in range(size.entries):
            entry = ctypes.c_void_p()
            if (
                not advapi.GetAce(entries, index, ctypes.byref(entry))
                or not entry.value
                or ctypes.cast(entry, ctypes.POINTER(ctypes.c_ubyte)).contents.value
                != _ACCESS_ALLOWED
                or not advapi.EqualSid(entry.value + _ENTRY_ACCOUNT_OFFSET, _sid(account))
            ):
                return False
        return bool(size.entries)
    finally:
        kernel.LocalFree(descriptor)
