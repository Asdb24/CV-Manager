"""Native filesystem operations for the protected document store."""

from __future__ import annotations

import ctypes
import errno
import os
import re
import stat
import sys
from collections.abc import Callable, Iterator
from contextlib import ExitStack, contextmanager
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import Path

from cv_foundation.windows_privacy import protect_directory, win32_path


class StorageError(RuntimeError):
    """A storage failure safe to return across the service boundary."""

    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


@contextmanager
def storage_errors() -> Iterator[None]:
    try:
        yield
    except OSError as exc:
        winerror = getattr(exc, "winerror", None)
        if exc.errno in {errno.ENOSPC, errno.EDQUOT} or winerror in {39, 112}:
            code = "STORAGE_SPACE_INSUFFICIENT"
        elif winerror in {32, 33, 303} or exc.errno == errno.EBUSY:
            code = "STORAGE_BUSY"
        elif exc.errno in {errno.EACCES, errno.EPERM, errno.EROFS}:
            code = "STORAGE_ACCESS_DENIED"
        elif exc.errno in {errno.ELOOP, errno.ENOTDIR, errno.EISDIR, errno.EXDEV}:
            code = "STORAGE_INTEGRITY_FAILED"
        else:
            code = "STORAGE_IO_FAILED"
        raise StorageError(code) from None


@dataclass(frozen=True)
class Directory:
    path: Path
    handle: int
    identity: tuple[int, int]


def _posix_identity(info: os.stat_result) -> tuple[int, int]:
    return info.st_dev, info.st_ino


class StorageFS:
    renameat2: Callable[[int, bytes, int, bytes, int], int]

    def __init__(self, root: Path) -> None:
        self.root = root
        if sys.platform == "win32":
            self.windows = WindowsFS(root)
        else:
            self.windows = None
            if sys.platform != "linux":
                raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
            libc = ctypes.CDLL(None, use_errno=True)
            try:
                renameat2 = libc.renameat2
            except AttributeError:
                raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED") from None
            renameat2.argtypes = [
                ctypes.c_int,
                ctypes.c_char_p,
                ctypes.c_int,
                ctypes.c_char_p,
                ctypes.c_uint,
            ]
            renameat2.restype = ctypes.c_int
            self.renameat2 = renameat2

    @contextmanager
    def directory(
        self, parent: Directory | None, name: str, *, private: bool | None = None
    ) -> Iterator[Directory]:
        path = Path(name) if parent is None else parent.path / name
        if self.windows:
            with self.windows.directory(path, private) as directory:
                yield directory
            return
        if sys.platform != "linux":
            raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
        parent_fd = None if parent is None else parent.handle
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent_fd)
        try:
            info = os.fstat(fd)
            if private is not None:
                forbidden = 0o077 if private else 0o022
                if info.st_uid != os.geteuid() or info.st_mode & forbidden:
                    raise StorageError("STORAGE_ACCESS_DENIED")
            yield Directory(path, fd, _posix_identity(info))
        finally:
            os.close(fd)

    def mkdir(self, parent: Directory, name: str, *, protect: bool = False) -> None:
        try:
            if self.windows:
                os.mkdir(win32_path(parent.path / name))
            else:
                os.mkdir(name, 0o700, dir_fd=parent.handle)
        except FileExistsError:
            return
        if self.windows and protect:
            # The configured parent denies untrusted writes, including inherited writes.
            # This applies the existing Windows token-only DACL to the empty namespace.
            protect_directory(parent.path / name)
        self.sync_directory(parent)

    @contextmanager
    def file(
        self, directory: Directory, name: str, *, create: bool = False, mutable: bool = False
    ) -> Iterator[int]:
        if self.windows:
            with self.windows.file(directory.path / name, create, mutable) as fd:
                yield fd
            return
        if sys.platform != "linux":
            raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
        flags = os.O_NOFOLLOW | os.O_NONBLOCK
        flags |= os.O_RDWR | os.O_CREAT | os.O_EXCL if create else os.O_RDONLY
        fd = os.open(name, flags, 0o600, dir_fd=directory.handle)
        try:
            self._posix_check_file(fd, directory)
            yield fd
        finally:
            os.close(fd)

    @staticmethod
    def _posix_check_file(fd: int, directory: Directory) -> os.stat_result:
        if sys.platform != "linux":
            raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise StorageError("STORAGE_INTEGRITY_FAILED")
        if info.st_dev != directory.identity[0]:
            raise StorageError("STORAGE_INTEGRITY_FAILED")
        if info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise StorageError("STORAGE_ACCESS_DENIED")
        return info

    def _check_named_file(self, fd: int, directory: Directory, name: str) -> None:
        opened = self._posix_check_file(fd, directory)
        try:
            named = os.stat(name, dir_fd=directory.handle, follow_symlinks=False)
        except FileNotFoundError:
            raise StorageError("STORAGE_INTEGRITY_FAILED") from None
        if _posix_identity(opened) != _posix_identity(named):
            raise StorageError("STORAGE_INTEGRITY_FAILED")

    def move(
        self, fd: int, source: Directory, name: str, target: Directory, target_name: str
    ) -> None:
        if self.windows:
            self.windows.move(fd, target.path / target_name)
            return
        self._check_named_file(fd, source, name)
        rename_noreplace = 1
        if self.renameat2(
            source.handle,
            os.fsencode(name),
            target.handle,
            os.fsencode(target_name),
            rename_noreplace,
        ):
            error = ctypes.get_errno()
            if error in {errno.ENOSYS, errno.EINVAL, errno.EOPNOTSUPP}:
                raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
            raise OSError(error, os.strerror(error))

    def unlink(self, fd: int, directory: Directory, name: str) -> None:
        if self.windows:
            self.windows.unlink(fd)
        else:
            self._check_named_file(fd, directory, name)
            os.unlink(name, dir_fd=directory.handle)

    def sync_directory(self, directory: Directory) -> None:
        if self.windows:
            self.windows.sync_directory(directory)
        else:
            os.fsync(directory.handle)

    def sync_file(self, fd: int) -> None:
        if self.windows:
            self.windows.flush(fd)
        else:
            os.fsync(fd)

    def free_bytes(self, directory: Directory) -> int:
        if self.windows:
            return self.windows.free_bytes(directory.path)
        if sys.platform != "linux":
            raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
        info = os.fstatvfs(directory.handle)
        return info.f_bavail * info.f_frsize

    def _scandir_target(self, directory: Directory) -> str | int:
        return win32_path(directory.path) if self.windows else directory.handle

    def is_empty(self, directory: Directory) -> bool:
        with os.scandir(self._scandir_target(directory)) as entries:
            return next(entries, None) is None

    def names(self, directory: Directory) -> list[str]:
        with os.scandir(self._scandir_target(directory)) as entries:
            return [entry.name for entry in entries]

    def staging_bytes(self, directory: Directory, capacity: int) -> int:
        total = 0
        # Count current and interrupted staging entries by metadata only. Unknown
        # names are excluded here and still consume the volume's measured free space.
        with os.scandir(self._scandir_target(directory)) as entries:
            for entry in entries:
                if re.fullmatch(r"[0-9a-f]{32}(?:\.part)?", entry.name) is None:
                    continue
                try:
                    info = entry.stat(follow_symlinks=False)
                except FileNotFoundError:
                    continue
                total += info.st_size
                if total >= capacity:
                    break
        return total

    @contextmanager
    def lock(self, directory: Directory, *, initialize: bool = False) -> Iterator[None]:
        with ExitStack() as stack:
            created = False
            if initialize:
                try:
                    fd = stack.enter_context(self.file(directory, ".lock", create=True))
                    created = True
                except FileExistsError:
                    fd = stack.enter_context(self.file(directory, ".lock", mutable=True))
            else:
                fd = stack.enter_context(self.file(directory, ".lock", mutable=True))
            if sys.platform == "win32":
                import msvcrt

                try:
                    msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                except PermissionError:
                    raise StorageError("STORAGE_BUSY") from None
            else:
                import fcntl

                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    raise StorageError("STORAGE_BUSY") from None
            if created:
                self.sync_file(fd)
                self.sync_directory(directory)
            # Closing the OS descriptor releases this lock, including after process death.
            yield


class _FileInfo(ctypes.Structure):
    _fields_ = [
        ("attributes", wintypes.DWORD),
        ("created", wintypes.FILETIME),
        ("accessed", wintypes.FILETIME),
        ("modified", wintypes.FILETIME),
        ("volume", wintypes.DWORD),
        ("size_high", wintypes.DWORD),
        ("size_low", wintypes.DWORD),
        ("links", wintypes.DWORD),
        ("index_high", wintypes.DWORD),
        ("index_low", wintypes.DWORD),
    ]


class _RenameInfo(ctypes.Structure):
    _fields_ = [
        ("flags", wintypes.DWORD),
        ("root", wintypes.HANDLE),
        ("name_bytes", wintypes.DWORD),
        ("name", wintypes.WCHAR),
    ]


class _Acl(ctypes.Structure):
    _fields_ = [
        ("revision", wintypes.BYTE),
        ("reserved", wintypes.BYTE),
        ("size", wintypes.WORD),
        ("ace_count", wintypes.WORD),
        ("reserved2", wintypes.WORD),
    ]


class _Ace(ctypes.Structure):
    _fields_ = [
        ("kind", wintypes.BYTE),
        ("flags", wintypes.BYTE),
        ("size", wintypes.WORD),
        ("mask", wintypes.DWORD),
        ("sid", wintypes.DWORD),
    ]


if sys.platform == "win32":

    class WindowsFS:
        _DIRECTORY = 0x10
        _REPARSE_POINT = 0x400
        _READ_CONTROL = 0x20000
        _DELETE = 0x10000
        _GENERIC_READ = 0x80000000
        _GENERIC_WRITE = 0x40000000
        _SHARE_READ = 1
        _SHARE_WRITE = 2
        _SHARE_DELETE = 4
        _CREATE_NEW = 1
        _OPEN_EXISTING = 3
        _OPEN_REPARSE_POINT = 0x00200000
        _BACKUP_SEMANTICS = 0x02000000
        _WRITE_THROUGH = 0x80000000
        _INVALID_HANDLE = ctypes.c_void_p(-1).value
        # FILE_GENERIC_WRITE content/metadata rights, DELETE/WRITE_DAC/WRITE_OWNER,
        # GENERIC_WRITE, GENERIC_ALL, MAXIMUM_ALLOWED and ACCESS_SYSTEM_SECURITY.
        _UNTRUSTED_WRITE = 0x530D0156

        def __init__(self, root: Path) -> None:
            self.kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            self.security = ctypes.WinDLL("advapi32", use_last_error=True)
            self._bind()
            anchor = win32_path(root.anchor)
            drive_fixed = 3
            if self.kernel.GetDriveTypeW(anchor) != drive_fixed:
                raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
            file_system = ctypes.create_unicode_buffer(32)
            if not self.kernel.GetVolumeInformationW(
                anchor, None, 0, None, None, None, file_system, len(file_system)
            ):
                raise ctypes.WinError(ctypes.get_last_error())
            if file_system.value != "NTFS":
                raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
            self.user = self._current_sid()
            self.trusted_sids = {self.user, "S-1-5-18", "S-1-5-32-544"}

        def _bind(self) -> None:
            kernel = self.kernel
            security = self.security
            void = ctypes.c_void_p
            dword = wintypes.DWORD
            handle = wintypes.HANDLE
            wide = wintypes.LPCWSTR
            kernel.CreateFileW.argtypes = [wide, dword, dword, void, dword, dword, handle]
            kernel.CreateFileW.restype = handle
            kernel.GetDriveTypeW.argtypes = [wide]
            kernel.GetVolumeInformationW.argtypes = [
                wide,
                wintypes.LPWSTR,
                dword,
                void,
                void,
                void,
                wintypes.LPWSTR,
                dword,
            ]
            kernel.GetDiskFreeSpaceExW.argtypes = [wide, void, void, void]
            kernel.GetCurrentProcess.restype = handle
            kernel.CloseHandle.argtypes = [handle]
            kernel.LocalFree.argtypes = [void]
            kernel.LocalFree.restype = void
            kernel.GetFileInformationByHandle.argtypes = [handle, ctypes.POINTER(_FileInfo)]
            kernel.FlushFileBuffers.argtypes = [handle]
            kernel.SetFileInformationByHandle.argtypes = [handle, ctypes.c_int, void, dword]
            security.OpenProcessToken.argtypes = [handle, dword, ctypes.POINTER(handle)]
            security.GetTokenInformation.argtypes = [handle, ctypes.c_int, void, dword, void]
            security.ConvertSidToStringSidW.argtypes = [void, ctypes.POINTER(ctypes.c_wchar_p)]
            security.GetSecurityInfo.argtypes = [
                handle,
                ctypes.c_int,
                dword,
                void,
                void,
                void,
                void,
                void,
            ]
            security.GetSecurityInfo.restype = dword
            security.GetAce.argtypes = [void, dword, ctypes.POINTER(void)]

        def _sid_text(self, sid: int) -> str:
            text = ctypes.c_wchar_p()
            if not self.security.ConvertSidToStringSidW(sid, ctypes.byref(text)):
                raise ctypes.WinError(ctypes.get_last_error())
            try:
                value = text.value
                if value is None:
                    raise StorageError("STORAGE_ACCESS_DENIED")
                return value
            finally:
                self.kernel.LocalFree(ctypes.cast(text, ctypes.c_void_p))

        def _current_sid(self) -> str:
            token = wintypes.HANDLE()
            if not self.security.OpenProcessToken(
                self.kernel.GetCurrentProcess(), 8, ctypes.byref(token)
            ):
                raise ctypes.WinError(ctypes.get_last_error())
            try:
                length = wintypes.DWORD()
                self.security.GetTokenInformation(token, 1, None, 0, ctypes.byref(length))
                info = ctypes.create_string_buffer(length.value)
                if not self.security.GetTokenInformation(
                    token, 1, info, length, ctypes.byref(length)
                ):
                    raise ctypes.WinError(ctypes.get_last_error())
                sid = ctypes.c_void_p.from_buffer(info).value
                if sid is None:
                    raise StorageError("STORAGE_ACCESS_DENIED")
                return self._sid_text(sid)
            finally:
                self.kernel.CloseHandle(token)

        def _check_access(self, handle: int, private: bool) -> None:
            owner = ctypes.c_void_p()
            dacl = ctypes.c_void_p()
            descriptor = ctypes.c_void_p()
            # SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION.
            error = self.security.GetSecurityInfo(
                handle,
                1,
                5,
                ctypes.byref(owner),
                None,
                ctypes.byref(dacl),
                None,
                ctypes.byref(descriptor),
            )
            if error:
                raise ctypes.WinError(error)
            try:
                if (
                    not owner.value
                    or not dacl.value
                    or self._sid_text(owner.value) not in self.trusted_sids
                ):
                    raise StorageError("STORAGE_ACCESS_DENIED")
                acl = _Acl.from_address(dacl.value)
                for index in range(acl.ace_count):
                    pointer = ctypes.c_void_p()
                    if not self.security.GetAce(dacl, index, ctypes.byref(pointer)):
                        raise ctypes.WinError(ctypes.get_last_error())
                    if not pointer.value:
                        raise StorageError("STORAGE_ACCESS_DENIED")
                    ace = _Ace.from_address(pointer.value)
                    if ace.kind == 1:  # ACCESS_DENIED_ACE_TYPE
                        continue
                    if ace.kind != 0:  # Support ordinary access-allowed ACEs.
                        raise StorageError("STORAGE_ACCESS_DENIED")
                    sid = self._sid_text(pointer.value + _Ace.sid.offset)
                    if sid in self.trusted_sids or sid == "S-1-3-4":  # Verified owner's rights.
                        continue
                    if private or ace.mask & self._UNTRUSTED_WRITE:
                        raise StorageError("STORAGE_ACCESS_DENIED")
            finally:
                self.kernel.LocalFree(descriptor)

        def _open(self, path: Path, access: int, sharing: int, mode: int, flags: int) -> int:
            handle = self.kernel.CreateFileW(
                win32_path(path),
                access,
                sharing,
                None,
                mode,
                flags | self._OPEN_REPARSE_POINT,
                None,
            )
            if handle is None or handle == self._INVALID_HANDLE:
                raise ctypes.WinError(ctypes.get_last_error())
            return int(handle)

        def _info(self, handle: int, *, directory: bool) -> _FileInfo:
            info = _FileInfo()
            if not self.kernel.GetFileInformationByHandle(handle, ctypes.byref(info)):
                raise ctypes.WinError(ctypes.get_last_error())
            is_directory = bool(info.attributes & self._DIRECTORY)
            if info.attributes & self._REPARSE_POINT or is_directory != directory:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            if not directory and info.links != 1:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            return info

        @contextmanager
        def directory(self, path: Path, private: bool | None) -> Iterator[Directory]:
            # Share no delete access while any operation is using this path component.
            access = 0x80  # FILE_READ_ATTRIBUTES
            if private is not None:
                access |= self._READ_CONTROL
            handle = self._open(
                path,
                access,
                self._SHARE_READ | self._SHARE_WRITE,
                self._OPEN_EXISTING,
                self._BACKUP_SEMANTICS,
            )
            try:
                info = self._info(handle, directory=True)
                if private is not None:
                    self._check_access(handle, private)
                yield Directory(
                    path, handle, (info.volume, (info.index_high << 32) | info.index_low)
                )
            finally:
                self.kernel.CloseHandle(handle)

        @contextmanager
        def file(self, path: Path, create: bool, mutable: bool) -> Iterator[int]:
            import msvcrt

            access = self._GENERIC_READ
            sharing = self._SHARE_READ | self._SHARE_DELETE
            if mutable or create:
                access |= self._GENERIC_WRITE | self._DELETE
                sharing = self._SHARE_READ
            handle = self._open(
                path,
                access,
                sharing,
                self._CREATE_NEW if create else self._OPEN_EXISTING,
                self._BACKUP_SEMANTICS | (self._WRITE_THROUGH if mutable or create else 0),
            )
            try:
                self._info(handle, directory=False)
                self._check_access(handle, private=True)
                flags = os.O_RDWR if mutable or create else os.O_RDONLY
                fd = msvcrt.open_osfhandle(handle, flags | os.O_BINARY)
            except BaseException:
                self.kernel.CloseHandle(handle)
                raise
            try:
                yield fd
            finally:
                os.close(fd)

        def move(self, fd: int, target: Path) -> None:
            import msvcrt

            handle = msvcrt.get_osfhandle(fd)
            self._info(handle, directory=False)
            name = win32_path(target).encode("utf-16-le")
            buffer = ctypes.create_string_buffer(ctypes.sizeof(_RenameInfo) + len(name))
            info = _RenameInfo.from_buffer(buffer)
            info.name_bytes = len(name)
            ctypes.memmove(ctypes.addressof(buffer) + _RenameInfo.name.offset, name, len(name))
            # Zero-initialized ReplaceIfExists is false. Rename the verified handle itself.
            if not self.kernel.SetFileInformationByHandle(handle, 3, buffer, len(buffer)):
                raise ctypes.WinError(ctypes.get_last_error())

        def unlink(self, fd: int) -> None:
            import msvcrt

            handle = msvcrt.get_osfhandle(fd)
            self._info(handle, directory=False)
            delete = wintypes.BOOL(True)
            if not self.kernel.SetFileInformationByHandle(
                handle, 4, ctypes.byref(delete), ctypes.sizeof(delete)
            ):
                raise ctypes.WinError(ctypes.get_last_error())

        def free_bytes(self, path: Path) -> int:
            available = ctypes.c_ulonglong()
            target = win32_path(path)
            if not self.kernel.GetDiskFreeSpaceExW(target, ctypes.byref(available), None, None):
                raise ctypes.WinError(ctypes.get_last_error())
            return available.value

        def sync_directory(self, directory: Directory) -> None:
            handle = self._open(
                directory.path,
                self._GENERIC_WRITE,
                self._SHARE_READ | self._SHARE_WRITE,
                self._OPEN_EXISTING,
                self._BACKUP_SEMANTICS,
            )
            try:
                info = self._info(handle, directory=True)
                identity = (info.volume, (info.index_high << 32) | info.index_low)
                if identity != directory.identity:
                    raise StorageError("STORAGE_INTEGRITY_FAILED")
                self._flush_handle(handle)
            finally:
                self.kernel.CloseHandle(handle)

        def _flush_handle(self, handle: int) -> None:
            if not self.kernel.FlushFileBuffers(handle):
                raise ctypes.WinError(ctypes.get_last_error())

        def flush(self, fd: int) -> None:
            import msvcrt

            self._flush_handle(msvcrt.get_osfhandle(fd))
