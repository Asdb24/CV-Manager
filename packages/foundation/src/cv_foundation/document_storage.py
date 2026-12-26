"""Protected storage for document bytes addressed by database-owned UUIDs."""

from __future__ import annotations

import hashlib
import os
import re
import secrets
import sys
from collections.abc import Callable, Iterable, Iterator
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Protocol
from uuid import UUID

from cv_foundation.document_storage_fs import Directory, StorageError, StorageFS, storage_errors
from cv_foundation.windows_privacy import win32_path

__all__ = ["FileProbe", "FileStorage", "LocalFileStorage", "ServerFileStorage", "StorageError"]

_READ_BLOCK_BYTES = 128 * 1024
_ROOT_MARKER = ".root-binding"
_ROOT_MARKER_PART = f"{_ROOT_MARKER}.part"
_ROOT_MARKER_PREFIX = b"cv-document-root-v1\n"
_ROOT_MARKER_SIZE = len(_ROOT_MARKER_PREFIX) + 64


class FileProbe(StrEnum):
    MISSING = "missing"
    VALID = "valid"


class FileStorage(Protocol):
    """An adapter for keys that have already passed the owning transaction's checks."""

    def root_binding(self) -> str: ...
    def extraction_root_proof(self) -> bytes: ...

    def stage(
        self,
        key: UUID,
        chunks: Iterable[bytes],
        expected_size: int,
        expected_sha256: str,
        *,
        cancelled: Callable[[], bool] | None = None,
    ) -> None: ...

    def verify_replay(
        self,
        chunks: Iterable[bytes],
        expected_size: int,
        expected_sha256: str,
        *,
        cancelled: Callable[[], bool] | None = None,
    ) -> None: ...

    def publish(self, key: UUID, size: int, digest: str) -> None: ...
    def read_verified(self, key: UUID, size: int, digest: str) -> bytes: ...
    def probe_stage(self, key: UUID, size: int, digest: str) -> FileProbe: ...
    def probe_final(self, key: UUID, size: int, digest: str) -> FileProbe: ...
    def cleanup_stage(self, key: UUID) -> bool: ...
    def cleanup_object(self, key: UUID) -> bool: ...
    def assert_absent(self, key: UUID) -> None: ...


@dataclass(frozen=True)
class _Directories:
    namespace: Directory
    stage: Directory
    objects: Directory
    root_identity: tuple[int, int]

    @property
    def identities(self) -> tuple[tuple[int, int], ...]:
        return (
            self.root_identity,
            self.namespace.identity,
            self.stage.identity,
            self.objects.identity,
        )


class _ProtectedFileStorage:
    _profile: str

    def __init__(
        self,
        root: Path,
        realm_key: str,
        *,
        max_bytes: int,
        staging_capacity_bytes: int,
        free_reserve_bytes: int,
    ) -> None:
        if (
            not isinstance(root, Path)
            or not root.is_absolute()
            or len(root.parts) < 2
            or any(part == ".." or "\0" in part for part in root.parts)
            or type(realm_key) is not str
            or not realm_key
            or type(max_bytes) is not int
            or type(staging_capacity_bytes) is not int
            or type(free_reserve_bytes) is not int
            or not 0 < max_bytes <= staging_capacity_bytes <= sys.maxsize
            or free_reserve_bytes < 0
        ):
            raise StorageError("STORAGE_CONFIGURATION_INVALID")
        if sys.platform == "win32" and (
            re.fullmatch(r"[A-Za-z]:\\", root.anchor) is None
            or any(os.path.isreserved(part) for part in root.parts[1:])
        ):
            raise StorageError("STORAGE_CONFIGURATION_INVALID")
        try:
            realm_bytes = realm_key.encode("utf-8")
        except UnicodeError:
            raise StorageError("STORAGE_CONFIGURATION_INVALID") from None
        self._root = root
        self._namespace = self._namespace_of(realm_bytes)
        self._max_bytes = max_bytes
        self._capacity = staging_capacity_bytes
        self._reserve = free_reserve_bytes
        with storage_errors():
            self._fs = StorageFS(root)
            try:
                with self._open_directories(initialize=True) as dirs:
                    self._binding = self._verified_binding(dirs, initialize=True)
                    self._fs.sync_directory(dirs.namespace)
                    self._identities = dirs.identities
            except FileNotFoundError:
                raise StorageError("STORAGE_CONFIGURATION_INVALID") from None

    @classmethod
    def _namespace_of(cls, realm: bytes) -> str:
        return f"{cls._profile}-{hashlib.sha256(realm).hexdigest()}"

    @classmethod
    def made_at(cls, root: Path, realm_key: str) -> bool:
        """Whether the store of this realm was made under `root`. Opening one makes it."""
        namespace = cls._namespace_of(realm_key.encode("utf-8"))
        marker = root / namespace / _ROOT_MARKER
        if sys.platform == "win32":
            return os.path.isfile(win32_path(marker))
        return marker.is_file()

    @contextmanager
    def _open_directories(self, *, initialize: bool = False) -> Iterator[_Directories]:
        with ExitStack() as stack:
            directory: Directory | None = None
            parts = self._root.parts
            for index, part in enumerate(parts):
                directory = stack.enter_context(
                    self._fs.directory(
                        directory,
                        part,
                        private=False if index == len(parts) - 1 else None,
                    )
                )
            if directory is None:
                raise StorageError("STORAGE_CONFIGURATION_INVALID")
            root = directory

            def child(parent: Directory, name: str) -> Directory:
                result = stack.enter_context(self._fs.directory(parent, name, private=True))
                if result.identity[0] != root.identity[0]:
                    raise StorageError("STORAGE_INTEGRITY_FAILED")
                return result

            if initialize:
                self._fs.mkdir(root, self._namespace, protect=True)
            try:
                namespace = child(root, self._namespace)
                if initialize:
                    unmarked = self._read_marker(namespace) is None
                    stack.enter_context(self._fs.lock(namespace, initialize=unmarked))
                    if self._read_marker(namespace) is None:
                        missing = []
                        for name in ("staging", "objects"):
                            try:
                                directory = child(namespace, name)
                            except FileNotFoundError:
                                missing.append(name)
                            else:
                                if not self._fs.is_empty(directory):
                                    raise StorageError("STORAGE_INTEGRITY_FAILED")
                        for name in missing:
                            self._fs.mkdir(namespace, name)
                stage = child(namespace, "staging")
                objects = child(namespace, "objects")
            except FileNotFoundError:
                raise StorageError("STORAGE_INTEGRITY_FAILED") from None
            dirs = _Directories(namespace, stage, objects, root.identity)
            if not initialize and dirs.identities != self._identities:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            yield dirs

    @contextmanager
    def _operation(self, *, mutate: bool = False) -> Iterator[_Directories]:
        with storage_errors(), ExitStack() as stack:
            try:
                dirs = stack.enter_context(self._open_directories())
                if mutate:
                    stack.enter_context(self._fs.lock(dirs.namespace))
            except FileNotFoundError:
                raise StorageError("STORAGE_INTEGRITY_FAILED") from None
            if self._verified_binding(dirs) != self._binding:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            yield dirs

    def _create_marker(self, namespace: Directory) -> None:
        marker = _ROOT_MARKER_PREFIX + secrets.token_hex(32).encode("ascii")
        with self._fs.file(namespace, _ROOT_MARKER_PART, create=True, mutable=True) as fd:
            if os.write(fd, marker) != len(marker):
                raise StorageError("STORAGE_IO_FAILED")
            self._fs.sync_file(fd)
            os.lseek(fd, 0, os.SEEK_SET)
            if os.read(fd, _ROOT_MARKER_SIZE + 1) != marker:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            self._fs.move(fd, namespace, _ROOT_MARKER_PART, namespace, _ROOT_MARKER)
            self._fs.sync_file(fd)

    def _read_marker(self, namespace: Directory) -> bytes | None:
        with self._entry(namespace, _ROOT_MARKER) as fd:
            if fd is None:
                return None
            if os.fstat(fd).st_size != _ROOT_MARKER_SIZE:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            marker = os.read(fd, _ROOT_MARKER_SIZE + 1)
        if (
            not marker.startswith(_ROOT_MARKER_PREFIX)
            or re.fullmatch(rb"[0-9a-f]{64}", marker[len(_ROOT_MARKER_PREFIX) :]) is None
        ):
            raise StorageError("STORAGE_INTEGRITY_FAILED")
        return marker

    def _root_material(self, dirs: _Directories, *, initialize: bool = False) -> bytes:
        marker = self._read_marker(dirs.namespace)
        if (
            marker is None
            and initialize
            and self._fs.is_empty(dirs.stage)
            and self._fs.is_empty(dirs.objects)
        ):
            # The namespace lock is held and no document entries exist. Only the
            # fixed marker temporary file can be left by interrupted initialization.
            self._cleanup(dirs.namespace, (_ROOT_MARKER_PART,))
            try:
                self._create_marker(dirs.namespace)
            except FileExistsError:
                raise StorageError("STORAGE_INTEGRITY_FAILED") from None
            marker = self._read_marker(dirs.namespace)
        if marker is None:
            raise StorageError("STORAGE_INTEGRITY_FAILED")
        path = os.path.normcase(os.path.normpath(self._root))
        identities: tuple[tuple[int, ...], ...] = dirs.identities
        if sys.platform == "linux":
            # Linux device numbers can change across mounts and boots. They still
            # participate in the live descriptor checks above.
            path = "/" + path.lstrip("/")
            identities = tuple((inode,) for _, inode in dirs.identities)
        return b"\0".join((marker, os.fsencode(path), repr(identities).encode("ascii")))

    def _verified_binding(self, dirs: _Directories, *, initialize: bool = False) -> str:
        return hashlib.sha256(self._root_material(dirs, initialize=initialize)).hexdigest()

    @property
    def free_reserve_bytes(self) -> int:
        """The free space this store leaves on its volume after every write."""
        return self._reserve

    def root_binding(self) -> str:
        """Return the verified namespace identity for comparison with its database binding."""
        with self._operation():
            return self._binding

    def extraction_root_proof(self) -> bytes:
        """Present private root material only to the extraction verifier enrollment."""
        with self._operation() as dirs:
            return self._root_material(dirs)

    @staticmethod
    def _key(key: UUID) -> str:
        if type(key) is not UUID:
            raise StorageError("STORAGE_KEY_INVALID")
        return key.hex

    def _expected(self, size: int, digest: str) -> None:
        if type(size) is not int or size <= 0:
            raise StorageError("STORAGE_SIZE_INVALID")
        if size > self._max_bytes:
            raise StorageError("STORAGE_LIMIT_EXCEEDED")
        if type(digest) is not str or re.fullmatch("[0-9a-f]{64}", digest) is None:
            raise StorageError("STORAGE_DIGEST_INVALID")

    @staticmethod
    def _verify(fd: int, size: int, digest: str, *, collect: bool = False) -> bytes:
        if os.fstat(fd).st_size != size:
            raise StorageError("STORAGE_INTEGRITY_FAILED")
        hasher = hashlib.sha256()
        result = bytearray() if collect else None
        remaining = size
        while remaining:
            chunk = os.read(fd, min(remaining, _READ_BLOCK_BYTES))
            if not chunk:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            hasher.update(chunk)
            if result is not None:
                result.extend(chunk)
            remaining -= len(chunk)
        if os.read(fd, 1) or hasher.hexdigest() != digest:
            raise StorageError("STORAGE_INTEGRITY_FAILED")
        return bytes(result) if result is not None else b""

    @contextmanager
    def _entry(
        self, directory: Directory, name: str, *, mutable: bool = False
    ) -> Iterator[int | None]:
        with ExitStack() as stack:
            try:
                fd = stack.enter_context(self._fs.file(directory, name, mutable=mutable))
            except FileNotFoundError:
                fd = None
            yield fd

    def _assert_absent(self, directory: Directory, name: str) -> None:
        with self._entry(directory, name) as fd:
            if fd is not None:
                raise StorageError("STORAGE_CONFLICT")

    def _check_space(self, directory: Directory, remaining: int) -> None:
        if self._fs.free_bytes(directory) < remaining + self._reserve:
            raise StorageError("STORAGE_SPACE_INSUFFICIENT")

    @staticmethod
    def _check_cancelled(cancelled: Callable[[], bool] | None) -> None:
        if cancelled is None:
            return
        try:
            stopped = cancelled()
        except Exception:
            raise StorageError("STORAGE_INPUT_FAILED") from None
        if stopped:
            raise StorageError("STORAGE_CANCELLED")

    @staticmethod
    def _chunks(chunks: Iterable[bytes]) -> Iterator[bytes]:
        try:
            source = iter(chunks)
        except Exception:
            raise StorageError("STORAGE_INPUT_FAILED") from None
        while True:
            try:
                chunk = next(source)
            except StopIteration:
                return
            except Exception:
                raise StorageError("STORAGE_INPUT_FAILED") from None
            if type(chunk) is not bytes:
                raise StorageError("STORAGE_INPUT_FAILED")
            yield chunk

    def _consume(
        self,
        chunks: Iterable[bytes],
        expected_size: int,
        digest: str,
        cancelled: Callable[[], bool] | None,
        *,
        destination: tuple[int, Directory] | None = None,
    ) -> None:
        self._check_cancelled(cancelled)
        remaining = expected_size
        hasher = hashlib.sha256()
        for chunk in self._chunks(chunks):
            self._check_cancelled(cancelled)
            if len(chunk) > remaining:
                raise StorageError("STORAGE_INTEGRITY_FAILED")
            if not chunk:
                continue
            if destination is not None:
                fd, directory = destination
                self._check_space(directory, remaining)
                pending = memoryview(chunk)
                while pending:
                    self._check_cancelled(cancelled)
                    written = os.write(fd, pending[:_READ_BLOCK_BYTES])
                    if written <= 0:
                        raise StorageError("STORAGE_IO_FAILED")
                    pending = pending[written:]
            hasher.update(chunk)
            remaining -= len(chunk)
        self._check_cancelled(cancelled)
        if remaining or hasher.hexdigest() != digest:
            raise StorageError("STORAGE_INTEGRITY_FAILED")

    def verify_replay(
        self,
        chunks: Iterable[bytes],
        expected_size: int,
        expected_sha256: str,
        *,
        cancelled: Callable[[], bool] | None = None,
    ) -> None:
        """Validate retry bytes against the intent without accessing disk."""
        self._expected(expected_size, expected_sha256)
        self._consume(chunks, expected_size, expected_sha256, cancelled)

    def stage(
        self,
        key: UUID,
        chunks: Iterable[bytes],
        expected_size: int,
        expected_sha256: str,
        *,
        cancelled: Callable[[], bool] | None = None,
    ) -> None:
        name = self._key(key)
        self._expected(expected_size, expected_sha256)
        self._check_cancelled(cancelled)
        partial = f"{name}.part"
        with self._operation(mutate=True) as dirs:
            directory = dirs.stage
            self._assert_absent(dirs.objects, name)
            self._assert_absent(directory, name)
            used = self._fs.staging_bytes(directory, self._capacity)
            if expected_size > self._capacity - used:
                raise StorageError("STORAGE_CAPACITY_EXCEEDED")
            self._check_space(directory, expected_size)
            created = False
            try:
                with self._fs.file(directory, partial, create=True, mutable=True) as fd:
                    created = True
                    renamed = False
                    try:
                        self._consume(
                            chunks,
                            expected_size,
                            expected_sha256,
                            cancelled,
                            destination=(fd, directory),
                        )
                        self._fs.sync_file(fd)
                        self._check_space(directory, 0)
                        self._check_cancelled(cancelled)
                        self._fs.move(fd, directory, partial, directory, name)
                        renamed = True
                        self._fs.sync_file(fd)
                    finally:
                        if not renamed:
                            self._fs.unlink(fd, directory, partial)
            except FileExistsError:
                raise StorageError("STORAGE_CONFLICT") from None
            finally:
                if created:
                    self._fs.sync_directory(directory)

    def publish(self, key: UUID, size: int, digest: str) -> None:
        name = self._key(key)
        self._expected(size, digest)
        with self._operation(mutate=True) as dirs:
            with self._entry(dirs.objects, name, mutable=True) as existing:
                if existing is not None:
                    self._verify(existing, size, digest)
                    self._fs.sync_file(existing)
                else:
                    self._publish_stage(dirs, name, size, digest)
            self._fs.sync_directory(dirs.objects)
            self._fs.sync_directory(dirs.stage)

    def _publish_stage(self, dirs: _Directories, name: str, size: int, digest: str) -> None:
        with self._entry(dirs.stage, name, mutable=True) as fd:
            if fd is None:
                raise StorageError("STORAGE_MISSING")
            self._verify(fd, size, digest)
            self._fs.sync_file(fd)
            try:
                self._fs.move(fd, dirs.stage, name, dirs.objects, name)
            except FileExistsError:
                raise StorageError("STORAGE_CONFLICT") from None
            self._fs.sync_file(fd)

    def read_verified(self, key: UUID, size: int, digest: str) -> bytes:
        name = self._key(key)
        self._expected(size, digest)
        with self._operation() as dirs, self._entry(dirs.objects, name) as fd:
            if fd is None:
                raise StorageError("STORAGE_MISSING")
            return self._verify(fd, size, digest, collect=True)

    def _probe(self, key: UUID, size: int, digest: str, *, staged: bool) -> FileProbe:
        name = self._key(key)
        self._expected(size, digest)
        with self._operation() as dirs:
            directory = dirs.stage if staged else dirs.objects
            with self._entry(directory, name) as fd:
                if fd is None:
                    return FileProbe.MISSING
                self._verify(fd, size, digest)
                return FileProbe.VALID

    def probe_stage(self, key: UUID, size: int, digest: str) -> FileProbe:
        return self._probe(key, size, digest, staged=True)

    def probe_final(self, key: UUID, size: int, digest: str) -> FileProbe:
        return self._probe(key, size, digest, staged=False)

    def _cleanup(self, directory: Directory, names: tuple[str, ...]) -> bool:
        removed = False
        for name in names:
            with self._entry(directory, name, mutable=True) as fd:
                if fd is not None:
                    self._fs.unlink(fd, directory, name)
                    removed = True
        # Retry must also flush an already absent entry after an uncertain cleanup.
        self._fs.sync_directory(directory)
        return removed

    def cleanup_stage(self, key: UUID) -> bool:
        """Remove only entries for the supplied database-owned key."""
        name = self._key(key)
        with self._operation(mutate=True) as dirs:
            return self._cleanup(dirs.stage, (f"{name}.part", name))

    def cleanup_object(self, key: UUID) -> bool:
        """Remove only the object for the supplied database-owned key."""
        name = self._key(key)
        with self._operation(mutate=True) as dirs:
            return self._cleanup(dirs.objects, (name,))

    @staticmethod
    def _parse_keys(names: Iterable[str]) -> frozenset[UUID]:
        found: set[UUID] = set()
        for name in names:
            match = re.fullmatch(r"([0-9a-f]{32})(?:\.part)?", name)
            if match is not None:
                found.add(UUID(hex=match[1]))
        return frozenset(found)

    def keys(self) -> frozenset[UUID]:
        """Every key with an entry here, staged, partial or published, read under the
        namespace lock. Names that are not a key are skipped: they are not this store's."""
        with self._operation(mutate=True) as dirs:
            names = [*self._fs.names(dirs.stage), *self._fs.names(dirs.objects)]
        return self._parse_keys(names)

    def staged_keys(self) -> frozenset[UUID]:
        """Every key with an entry in staging, complete or partial, read under the
        namespace lock. Names that are not a key are skipped: they are not this store's."""
        with self._operation(mutate=True) as dirs:
            names = self._fs.names(dirs.stage)
        return self._parse_keys(names)

    def assert_absent(self, key: UUID) -> None:
        """Verify exact-key absence after cleanup under the owning DB lock."""
        name = self._key(key)
        with self._operation(mutate=True) as dirs:
            self._assert_absent(dirs.stage, f"{name}.part")
            self._assert_absent(dirs.stage, name)
            self._assert_absent(dirs.objects, name)
            self._fs.sync_directory(dirs.stage)
            self._fs.sync_directory(dirs.objects)


class LocalFileStorage(_ProtectedFileStorage):
    """Standalone Windows storage. Requires a configured local NTFS directory."""

    _profile = "standalone"

    def __init__(
        self,
        root: Path,
        realm_key: str,
        *,
        max_bytes: int,
        staging_capacity_bytes: int,
        free_reserve_bytes: int,
    ) -> None:
        if sys.platform != "win32":
            raise StorageError("STORAGE_FILESYSTEM_UNSUPPORTED")
        super().__init__(
            root,
            realm_key,
            max_bytes=max_bytes,
            staging_capacity_bytes=staging_capacity_bytes,
            free_reserve_bytes=free_reserve_bytes,
        )


class ServerFileStorage(_ProtectedFileStorage):
    """Connected server storage on Linux or a local Windows NTFS fixture."""

    _profile = "server"
