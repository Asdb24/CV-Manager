"""Run the document-storage adapter against real, synthetic filesystem fixtures."""

from __future__ import annotations

import hashlib
import os
import shutil
import stat
import subprocess
import sys
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from cv_foundation.document_storage import (
    FileProbe,
    LocalFileStorage,
    ServerFileStorage,
    StorageError,
)
from cv_foundation.document_storage_fs import Directory, StorageFS, _RenameInfo
from cv_foundation.windows_privacy import private, protect_directory, protect_file, win32_path

_PAYLOAD = b"synthetic-private-document"
_DIGEST = hashlib.sha256(_PAYLOAD).hexdigest()
_SIZE = len(_PAYLOAD)
_LIMITS = {"max_bytes": 64, "staging_capacity_bytes": 64, "free_reserve_bytes": 0}
_REALM = "fixture \u0111\u1ed9c l\u1eadp"
_PROFILES: list[type[ServerFileStorage] | type[LocalFileStorage]] = [ServerFileStorage]
if sys.platform == "win32":
    _PROFILES.append(LocalFileStorage)


def _fs(*args: str) -> None:
    result = subprocess.run(args, capture_output=True, text=True, timeout=10)  # noqa: S603
    assert result.returncode == 0, (result.stdout, result.stderr)


class Fixture:
    def __init__(self, root: Path, cls: type[ServerFileStorage] | type[LocalFileStorage]) -> None:
        self.root = root
        self.cls = cls
        self.store = cls(root, _REALM, **_LIMITS)
        self.namespace = next(root.iterdir())
        self.stage = self.namespace / "staging"
        self.objects = self.namespace / "objects"

    def stage_payload(self, key: UUID) -> None:
        self.store.stage(key, [_PAYLOAD[:3], b"", _PAYLOAD[3:]], _SIZE, _DIGEST)


@pytest.fixture(params=_PROFILES)
def disk(tmp_path: Path, request: pytest.FixtureRequest) -> Fixture:
    return Fixture(tmp_path, request.param)


def _check(error: pytest.ExceptionInfo[StorageError], code: str) -> None:
    assert error.value.code == code
    assert str(error.value) == code
    assert not error.value.__suppress_context__ or error.value.__cause__ is None


def test_root_binding_reopens_same_namespace(disk: Fixture) -> None:
    binding = disk.store.root_binding()
    assert len(binding) == 64 and all(char in "0123456789abcdef" for char in binding)
    source = """
import sys
from pathlib import Path
from cv_foundation.document_storage import LocalFileStorage, ServerFileStorage
profile, root, realm = sys.argv[1:]
cls = LocalFileStorage if profile == "LocalFileStorage" else ServerFileStorage
store = cls(Path(root), realm, max_bytes=64, staging_capacity_bytes=64, free_reserve_bytes=0)
print(store.root_binding())
"""
    root = disk.root
    if sys.platform == "win32":
        root = root.with_name(root.name.upper())
    result = subprocess.run(  # noqa: S603
        [sys.executable, "-c", source, disk.cls.__name__, str(root), _REALM],
        capture_output=True,
        text=True,
        timeout=10,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == binding
    assert disk.cls(disk.root, "different realm", **_LIMITS).root_binding() != binding


def test_root_binding_can_initialize_an_empty_unmarked_namespace(disk: Fixture) -> None:
    original = disk.store.root_binding()
    marker = disk.namespace / ".root-binding"
    marker.unlink()
    with pytest.raises(StorageError) as caught:
        disk.store.root_binding()
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert not marker.exists()
    reopened = disk.cls(disk.root, _REALM, **_LIMITS)
    assert reopened.root_binding() != original
    assert marker.is_file()


def test_root_binding_differs_on_wrong_root_with_copied_marker(disk: Fixture) -> None:
    key = uuid4()
    disk.stage_payload(key)
    disk.store.publish(key, _SIZE, _DIGEST)
    original = disk.store.root_binding()
    alternative = disk.root / "other"
    alternative.mkdir(mode=0o700)
    replacement = Fixture(alternative, disk.cls)
    replacement.store.assert_absent(key)
    assert replacement.store.root_binding() != original
    marker = (disk.namespace / ".root-binding").read_bytes()
    (replacement.namespace / ".root-binding").write_bytes(marker)
    reopened = disk.cls(alternative, _REALM, **_LIMITS)
    assert reopened.root_binding() != original
    assert disk.store.read_verified(key, _SIZE, _DIGEST) == _PAYLOAD


def test_root_binding_differs_after_same_path_recreation(disk: Fixture) -> None:
    original = disk.store.root_binding()
    marker = (disk.namespace / ".root-binding").read_bytes()
    old_root = disk.root.with_name(f"{disk.root.name}-retained")
    disk.root.rename(old_root)
    disk.root.mkdir(mode=0o700)
    replacement = Fixture(disk.root, disk.cls)
    assert replacement.store.root_binding() != original
    (replacement.namespace / ".root-binding").write_bytes(marker)
    assert disk.cls(disk.root, _REALM, **_LIMITS).root_binding() != original
    with pytest.raises(StorageError) as caught:
        disk.store.root_binding()
    _check(caught, "STORAGE_INTEGRITY_FAILED")


@pytest.mark.parametrize("name", ["staging", "objects"])
def test_root_binding_pins_document_directories(disk: Fixture, name: str) -> None:
    original = disk.store.root_binding()
    directory = disk.namespace / name
    directory.rename(directory.with_name(f"{name}-retained"))
    directory.mkdir(mode=0o700)
    with pytest.raises(StorageError) as caught:
        disk.store.root_binding()
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    with pytest.raises(StorageError) as caught:
        disk.store.assert_absent(uuid4())
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert disk.cls(disk.root, _REALM, **_LIMITS).root_binding() != original


@pytest.mark.parametrize("damage", ["missing", "invalid-format", "extra-byte", "hard-link"])
def test_root_binding_marker_damage_fails_closed(disk: Fixture, damage: str) -> None:
    key = uuid4()
    disk.stage_payload(key)
    disk.store.publish(key, _SIZE, _DIGEST)
    marker = disk.namespace / ".root-binding"
    initial = marker.read_bytes()
    if damage == "missing":
        marker.rename(disk.namespace / ".root-binding.part")
    elif damage == "invalid-format":
        marker.write_bytes(initial[:-1] + b"!")
    elif damage == "extra-byte":
        marker.write_bytes(initial + b"x")
    else:
        os.link(marker, disk.namespace / "marker-link")

    for operation in (
        disk.store.root_binding,
        lambda: disk.store.cleanup_object(key),
        lambda: disk.store.assert_absent(key),
        lambda: disk.cls(disk.root, _REALM, **_LIMITS),
    ):
        with pytest.raises(StorageError) as caught:
            operation()
        _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert (disk.objects / key.hex).read_bytes() == _PAYLOAD
    if damage == "missing":
        assert not marker.exists()
        assert (disk.namespace / ".root-binding.part").read_bytes() == initial


@pytest.mark.parametrize("location", ["complete-stage", "partial-stage", "final-object"])
def test_root_binding_rejects_unmarked_populated_namespace(disk: Fixture, location: str) -> None:
    key = uuid4()
    if location == "partial-stage":
        retained = disk.stage / f"{key.hex}.part"
        retained.write_bytes(_PAYLOAD)
    else:
        disk.stage_payload(key)
        retained = disk.stage / key.hex
        if location == "final-object":
            disk.store.publish(key, _SIZE, _DIGEST)
            retained = disk.objects / key.hex
    marker = disk.namespace / ".root-binding"
    marker.unlink()
    with pytest.raises(StorageError) as caught:
        disk.cls(disk.root, _REALM, **_LIMITS)
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert not marker.exists()
    assert not (disk.namespace / ".root-binding.part").exists()
    assert retained.read_bytes() == _PAYLOAD


def test_root_binding_recovers_after_process_exits_mid_marker_write(disk: Fixture) -> None:
    root = disk.root / "bootstrap"
    root.mkdir(mode=0o700)
    source = """
import os
import sys
from pathlib import Path
from cv_foundation.document_storage import LocalFileStorage, ServerFileStorage
profile, root, realm = sys.argv[1:]
cls = LocalFileStorage if profile == "LocalFileStorage" else ServerFileStorage
original_write = os.write
def interrupted(fd, data):
    original_write(fd, data[:7])
    os._exit(23)
os.write = interrupted
cls(Path(root), realm, max_bytes=64, staging_capacity_bytes=64, free_reserve_bytes=0)
"""
    result = subprocess.run(  # noqa: S603
        [sys.executable, "-c", source, disk.cls.__name__, str(root), _REALM],
        capture_output=True,
        text=True,
        timeout=10,
    )
    assert result.returncode == 23, result.stderr
    namespace = next(root.iterdir())
    marker = namespace / ".root-binding"
    partial = namespace / ".root-binding.part"
    assert not marker.exists()
    assert partial.stat().st_size == 7
    reopened = disk.cls(root, _REALM, **_LIMITS)
    assert marker.is_file() and not partial.exists()
    assert reopened.root_binding() == disk.cls(root, _REALM, **_LIMITS).root_binding()
    assert list((namespace / "staging").iterdir()) == []
    assert list((namespace / "objects").iterdir()) == []


def test_root_binding_refuses_foreign_hard_link_at_partial_name(disk: Fixture) -> None:
    marker = disk.namespace / ".root-binding"
    marker.unlink()
    foreign = disk.root / "foreign"
    foreign.write_bytes(_PAYLOAD)
    partial = disk.namespace / ".root-binding.part"
    os.link(foreign, partial)
    with pytest.raises(StorageError) as caught:
        disk.cls(disk.root, _REALM, **_LIMITS)
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert not marker.exists()
    assert partial.read_bytes() == foreign.read_bytes() == _PAYLOAD
    assert foreign.stat().st_nlink == 2


def test_root_binding_simultaneous_first_constructors_share_one_binding(
    disk: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = disk.root / "bootstrap"
    root.mkdir(mode=0o700)
    original_lock = StorageFS.lock
    competitor_binding = None
    entered = False

    @contextmanager
    def interleave(
        fs: StorageFS, directory: Directory, *, initialize: bool = False
    ) -> Iterator[None]:
        nonlocal competitor_binding, entered
        if initialize and not entered:
            entered = True
            # The first opener created the namespace. A second can take the lock
            # and complete provisioning before the first tries to acquire it.
            competitor_binding = disk.cls(root, _REALM, **_LIMITS).root_binding()
        with original_lock(fs, directory, initialize=initialize):
            if initialize:
                with pytest.raises(StorageError) as caught:
                    disk.cls(root, _REALM, **_LIMITS)
                _check(caught, "STORAGE_BUSY")
            yield

    monkeypatch.setattr(StorageFS, "lock", interleave)
    first = disk.cls(root, _REALM, **_LIMITS)
    assert competitor_binding is not None
    assert first.root_binding() == competitor_binding
    assert disk.cls(root, _REALM, **_LIMITS).root_binding() == competitor_binding
    namespace = next(root.iterdir())
    assert list((namespace / "staging").iterdir()) == []
    assert list((namespace / "objects").iterdir()) == []


def test_staging_publication_and_exact_absence(disk: Fixture) -> None:
    key = uuid4()
    other = uuid4()
    disk.store.assert_absent(key)
    assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.MISSING
    assert disk.store.probe_final(key, _SIZE, _DIGEST) == FileProbe.MISSING
    disk.stage_payload(key)
    disk.stage_payload(other)
    assert {item.name for item in disk.stage.iterdir()} == {key.hex, other.hex}
    with pytest.raises(StorageError) as caught:
        disk.store.assert_absent(key)
    _check(caught, "STORAGE_CONFLICT")
    with pytest.raises(StorageError) as caught:
        disk.store.read_verified(key, _SIZE, _DIGEST)
    _check(caught, "STORAGE_MISSING")
    assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.VALID
    assert disk.store.probe_final(key, _SIZE, _DIGEST) == FileProbe.MISSING
    disk.store.publish(key, _SIZE, _DIGEST)
    disk.store.publish(key, _SIZE, _DIGEST)
    assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.MISSING
    assert disk.store.probe_final(key, _SIZE, _DIGEST) == FileProbe.VALID
    assert disk.store.read_verified(key, _SIZE, _DIGEST) == _PAYLOAD
    with pytest.raises(StorageError) as caught:
        disk.store.assert_absent(key)
    _check(caught, "STORAGE_CONFLICT")
    assert disk.store.cleanup_object(key)
    assert not disk.store.cleanup_object(key)
    disk.store.assert_absent(key)
    assert (disk.stage / other.hex).read_bytes() == _PAYLOAD


def test_realm_and_profile_namespaces_are_separate(disk: Fixture) -> None:
    key = uuid4()
    disk.stage_payload(key)
    disk.store.publish(key, _SIZE, _DIGEST)
    other = disk.cls(disk.root, "../other/\u00e1", **_LIMITS)
    assert other.probe_final(key, _SIZE, _DIGEST) == FileProbe.MISSING
    other.assert_absent(key)
    if sys.platform == "win32":
        other_profile = ServerFileStorage if disk.cls is LocalFileStorage else LocalFileStorage
        other_profile(disk.root, _REALM, **_LIMITS).assert_absent(key)
    assert disk.store.read_verified(key, _SIZE, _DIGEST) == _PAYLOAD
    assert all(len(directory.name.split("-")[-1]) == 64 for directory in disk.root.iterdir())


def test_duplicate_stage_never_overwrites(disk: Fixture) -> None:
    key = uuid4()
    disk.stage_payload(key)
    with pytest.raises(StorageError) as caught:
        disk.store.stage(key, [b"x"], 1, hashlib.sha256(b"x").hexdigest())
    _check(caught, "STORAGE_CONFLICT")
    disk.store.publish(key, _SIZE, _DIGEST)
    with pytest.raises(StorageError) as caught:
        disk.stage_payload(key)
    _check(caught, "STORAGE_CONFLICT")
    assert (disk.objects / key.hex).read_bytes() == _PAYLOAD
    assert not (disk.stage / key.hex).exists()


def test_atomic_move_refuses_destination_created_after_probe(
    disk: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    key = uuid4()
    disk.stage_payload(key)
    destination = disk.objects / key.hex
    move = disk.store._fs.move

    def compete(fd: int, source: Directory, name: str, target: Directory, target_name: str) -> None:
        with destination.open("xb") as file:
            file.write(b"competing data")
        move(fd, source, name, target, target_name)

    monkeypatch.setattr(disk.store._fs, "move", compete)
    with pytest.raises(StorageError) as caught:
        disk.store.publish(key, _SIZE, _DIGEST)
    _check(caught, "STORAGE_CONFLICT")
    assert destination.read_bytes() == b"competing data"
    assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.VALID


@pytest.mark.parametrize(
    ("size", "digest", "code"),
    [
        (False, _DIGEST, "STORAGE_SIZE_INVALID"),
        (0, _DIGEST, "STORAGE_SIZE_INVALID"),
        (65, _DIGEST, "STORAGE_LIMIT_EXCEEDED"),
        (_SIZE, "f" * 63, "STORAGE_DIGEST_INVALID"),
        (_SIZE, _DIGEST.upper(), "STORAGE_DIGEST_INVALID"),
    ],
)
def test_invalid_metadata(disk: Fixture, size: int, digest: str, code: str) -> None:
    with pytest.raises(StorageError) as caught:
        disk.store.stage(uuid4(), [_PAYLOAD], size, digest)
    _check(caught, code)
    with pytest.raises(StorageError) as caught:
        disk.store.probe_final(uuid4(), size, digest)
    _check(caught, code)
    assert list(disk.stage.iterdir()) == []


@pytest.mark.parametrize(
    "key",
    [
        "..",
        "../escape",
        "C:\\private\\file",
        None,
        pytest.param("12345678123442348123456789abcdef", id="uuid-as-string"),
    ],
)
def test_caller_paths_are_rejected(disk: Fixture, key: Any) -> None:
    operations = (disk.store.cleanup_stage, disk.store.cleanup_object, disk.store.assert_absent)
    for operation in operations:
        with pytest.raises(StorageError) as caught:
            operation(key)
        _check(caught, "STORAGE_KEY_INVALID")
    assert list(disk.stage.iterdir()) == []
    assert list(disk.objects.iterdir()) == []


def test_invalid_roots_are_rejected_without_creation(tmp_path: Path) -> None:
    bad = [Path("relative"), tmp_path / "missing", tmp_path / ".." / tmp_path.name]
    leaf = tmp_path / "plain"
    leaf.write_bytes(b"unchanged")
    for root in (*bad, leaf):
        with pytest.raises(StorageError) as caught:
            ServerFileStorage(root, _REALM, **_LIMITS)
        assert str(caught.value) in {"STORAGE_CONFIGURATION_INVALID", "STORAGE_INTEGRITY_FAILED"}
    assert leaf.read_bytes() == b"unchanged"
    assert list(tmp_path.iterdir()) == [leaf]


def _directory_link(link: Path, target: Path) -> None:
    if sys.platform == "win32":
        _fs("cmd.exe", "/d", "/c", "mklink", "/J", str(link), str(target))
        assert link.is_junction()
    else:
        link.symlink_to(target, target_is_directory=True)
        assert link.is_symlink()


def test_root_ancestor_and_object_reparse_do_not_escape(tmp_path: Path, disk: Fixture) -> None:
    outside = tmp_path / "foreign"
    outside.mkdir(mode=0o700)
    (outside / "subdir").mkdir()
    marker = outside / "marker"
    marker.write_bytes(_PAYLOAD)
    link = tmp_path / "linked"
    _directory_link(link, outside)
    try:
        with pytest.raises(StorageError) as caught:
            disk.cls(link / "subdir", _REALM, **_LIMITS)
        _check(caught, "STORAGE_INTEGRITY_FAILED")
        key = uuid4()
        foreign_name = disk.objects / key.hex
        _directory_link(foreign_name, outside)
        try:
            for action in (
                lambda: disk.store.read_verified(key, _SIZE, _DIGEST),
                lambda: disk.store.publish(key, _SIZE, _DIGEST),
                lambda: disk.store.cleanup_object(key),
                lambda: disk.store.assert_absent(key),
            ):
                with pytest.raises(StorageError) as caught:
                    action()
                _check(caught, "STORAGE_INTEGRITY_FAILED")
            assert marker.read_bytes() == _PAYLOAD
        finally:
            foreign_name.rmdir() if sys.platform == "win32" else foreign_name.unlink()
    finally:
        link.rmdir() if sys.platform == "win32" else link.unlink()


def test_replaced_directory_identity_is_rejected(disk: Fixture) -> None:
    key = uuid4()
    disk.stage_payload(key)
    previous = disk.stage.with_name("previous")
    disk.stage.rename(previous)
    disk.stage.mkdir(mode=0o700)
    (disk.stage / key.hex).write_bytes(b"replacement")
    with pytest.raises(StorageError) as caught:
        disk.store.cleanup_stage(key)
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert (previous / key.hex).read_bytes() == _PAYLOAD
    assert (disk.stage / key.hex).read_bytes() == b"replacement"


def test_live_directory_swap_cannot_redirect_active_writer(disk: Fixture) -> None:
    key = uuid4()
    moved = disk.stage.with_name("moved")

    def chunks() -> Iterator[bytes]:
        yield _PAYLOAD[:4]
        if sys.platform == "win32":
            with pytest.raises(OSError):
                disk.stage.rename(moved)
        else:
            disk.stage.rename(moved)
            disk.stage.mkdir(mode=0o700)
            (disk.stage / key.hex).write_bytes(b"replacement")
        yield _PAYLOAD[4:]

    disk.store.stage(key, chunks(), _SIZE, _DIGEST)
    if sys.platform == "win32":
        assert not moved.exists()
        assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.VALID
    else:
        assert (moved / key.hex).read_bytes() == _PAYLOAD
        assert (disk.stage / key.hex).read_bytes() == b"replacement"
        with pytest.raises(StorageError) as caught:
            disk.store.publish(key, _SIZE, _DIGEST)
        _check(caught, "STORAGE_INTEGRITY_FAILED")


def test_hard_links_and_exclusive_partial_write_preserve_foreign_bytes(disk: Fixture) -> None:
    key = uuid4()
    foreign = disk.root / "foreign-data"
    foreign.write_bytes(_PAYLOAD)
    partial = disk.stage / f"{key.hex}.part"
    final = disk.objects / key.hex
    os.link(foreign, partial)
    with pytest.raises(StorageError) as caught:
        disk.stage_payload(key)
    _check(caught, "STORAGE_CONFLICT")
    with pytest.raises(StorageError) as caught:
        disk.store.cleanup_stage(key)
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    with pytest.raises(StorageError) as caught:
        disk.store.assert_absent(key)
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    partial.unlink()
    os.link(foreign, final)
    for action in (
        lambda: disk.store.probe_final(key, _SIZE, _DIGEST),
        lambda: disk.store.publish(key, _SIZE, _DIGEST),
        lambda: disk.store.cleanup_object(key),
    ):
        with pytest.raises(StorageError) as caught:
            action()
        _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert foreign.stat().st_nlink == 2
    assert final.read_bytes() == _PAYLOAD == foreign.read_bytes()


def test_private_directory_and_file_permissions(disk: Fixture) -> None:
    key = uuid4()
    disk.stage_payload(key)
    path = disk.stage / key.hex
    if sys.platform == "win32":
        grant_read = "*S-1-1-0:(R)"
        denied = uuid4()
        _fs("icacls.exe", str(disk.stage), "/deny", "*S-1-1-0:(WD)")
        try:
            with pytest.raises(StorageError) as caught:
                disk.stage_payload(denied)
            _check(caught, "STORAGE_ACCESS_DENIED")
            assert not (disk.stage / f"{denied.hex}.part").exists()
        finally:
            _fs("icacls.exe", str(disk.stage), "/remove:d", "*S-1-1-0")
        _fs("icacls.exe", str(path), "/grant", grant_read)
        try:
            with pytest.raises(StorageError) as caught:
                disk.store.publish(key, _SIZE, _DIGEST)
            _check(caught, "STORAGE_ACCESS_DENIED")
        finally:
            _fs("icacls.exe", str(path), "/remove:g", "*S-1-1-0")
        _fs("icacls.exe", str(disk.objects), "/grant", grant_read)
        try:
            with pytest.raises(StorageError) as caught:
                disk.store.publish(key, _SIZE, _DIGEST)
            _check(caught, "STORAGE_ACCESS_DENIED")
        finally:
            _fs("icacls.exe", str(disk.objects), "/remove:g", "*S-1-1-0")
    else:
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        assert stat.S_IMODE(disk.objects.stat().st_mode) == 0o700
        path.chmod(0o644)
        try:
            with pytest.raises(StorageError) as caught:
                disk.store.publish(key, _SIZE, _DIGEST)
            _check(caught, "STORAGE_ACCESS_DENIED")
        finally:
            path.chmod(0o600)
    assert list(disk.objects.iterdir()) == []
    disk.store.publish(key, _SIZE, _DIGEST)
    assert disk.store.read_verified(key, _SIZE, _DIGEST) == _PAYLOAD


def test_writable_root_is_rejected_before_namespace_creation(tmp_path: Path) -> None:
    if sys.platform == "win32":
        _fs("icacls.exe", str(tmp_path), "/grant", "*S-1-1-0:(W)")
    else:
        tmp_path.chmod(0o777)
    try:
        with pytest.raises(StorageError) as caught:
            ServerFileStorage(tmp_path, _REALM, **_LIMITS)
        _check(caught, "STORAGE_ACCESS_DENIED")
        assert list(tmp_path.iterdir()) == []
    finally:
        if sys.platform == "win32":
            _fs("icacls.exe", str(tmp_path), "/remove:g", "*S-1-1-0")
        else:
            tmp_path.chmod(0o700)


def test_reserved_free_space_and_namespace_capacity(disk: Fixture) -> None:
    key = uuid4()
    full = disk.cls(
        disk.root, _REALM, max_bytes=64, staging_capacity_bytes=64, free_reserve_bytes=2**64
    )
    with pytest.raises(StorageError) as caught:
        full.stage(key, [_PAYLOAD], _SIZE, _DIGEST)
    _check(caught, "STORAGE_SPACE_INSUFFICIENT")
    full.assert_absent(key)
    complete = b"x" * 64
    digest = hashlib.sha256(complete).hexdigest()
    disk.store.stage(key, [complete], 64, digest)
    other = uuid4()
    with pytest.raises(StorageError) as caught:
        disk.stage_payload(other)
    _check(caught, "STORAGE_CAPACITY_EXCEEDED")
    disk.store.assert_absent(other)
    disk.store.publish(key, 64, digest)
    disk.stage_payload(other)
    assert disk.store.read_verified(key, 64, digest) == complete


@pytest.mark.parametrize(
    ("chunks", "code"),
    [
        ([b"wrong"], "STORAGE_INTEGRITY_FAILED"),
        ([_PAYLOAD + b"x"], "STORAGE_INTEGRITY_FAILED"),
        ([b"z" * _SIZE], "STORAGE_INTEGRITY_FAILED"),
        ([_PAYLOAD, "invalid"], "STORAGE_INPUT_FAILED"),
    ],
)
def test_invalid_stream_cleanup(disk: Fixture, chunks: Any, code: str) -> None:
    key = uuid4()
    foreign = disk.stage / "foreign-marker"
    foreign.write_bytes(b"unchanged")
    with pytest.raises(StorageError) as caught:
        disk.store.stage(key, chunks, _SIZE, _DIGEST)
    _check(caught, code)
    disk.store.assert_absent(key)
    assert list(disk.stage.iterdir()) == [foreign]
    assert foreign.read_bytes() == b"unchanged"


def test_cancelled_stream_is_never_visible(disk: Fixture) -> None:
    key = uuid4()
    cancelled = False

    def chunks() -> Iterator[bytes]:
        yield _PAYLOAD[:4]
        assert (disk.stage / f"{key.hex}.part").stat().st_size == 4
        assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.MISSING
        assert disk.store.probe_final(key, _SIZE, _DIGEST) == FileProbe.MISSING
        nonlocal cancelled
        cancelled = True
        yield _PAYLOAD[4:]

    with pytest.raises(StorageError) as caught:
        disk.store.stage(key, chunks(), _SIZE, _DIGEST, cancelled=lambda: cancelled)
    _check(caught, "STORAGE_CANCELLED")
    disk.store.assert_absent(key)


@pytest.mark.parametrize(
    ("chunks", "expected_code"),
    [
        pytest.param([_PAYLOAD[:3], b"", _PAYLOAD[3:]], None, id="matching"),
        pytest.param([b"x" * _SIZE], "STORAGE_INTEGRITY_FAILED", id="same-size-wrong-bytes"),
        pytest.param([_PAYLOAD[:-1]], "STORAGE_INTEGRITY_FAILED", id="truncated"),
        pytest.param([_PAYLOAD, b"x"], "STORAGE_INTEGRITY_FAILED", id="extra-byte"),
    ],
)
def test_verify_replay_preserves_stage_and_final(
    disk: Fixture, chunks: list[bytes], expected_code: str | None
) -> None:
    staged = uuid4()
    finalized = uuid4()
    disk.stage_payload(staged)
    disk.stage_payload(finalized)
    disk.store.publish(finalized, _SIZE, _DIGEST)
    stage_path = disk.stage / staged.hex
    final_path = disk.objects / finalized.hex
    stage_before = stage_path.stat()
    final_before = final_path.stat()

    if expected_code is None:
        disk.store.verify_replay(iter(chunks), _SIZE, _DIGEST)
    else:
        with pytest.raises(StorageError) as caught:
            disk.store.verify_replay(iter(chunks), _SIZE, _DIGEST)
        _check(caught, expected_code)

    assert list(disk.stage.iterdir()) == [stage_path]
    assert list(disk.objects.iterdir()) == [final_path]
    assert stage_path.read_bytes() == _PAYLOAD
    assert disk.store.read_verified(finalized, _SIZE, _DIGEST) == _PAYLOAD
    for path, before in ((stage_path, stage_before), (final_path, final_before)):
        after = path.stat()
        assert (after.st_ino, after.st_mtime_ns) == (before.st_ino, before.st_mtime_ns)


def test_verify_replay_honors_cancellation_through_exhaustion(disk: Fixture) -> None:
    staged = uuid4()
    finalized = uuid4()
    disk.stage_payload(staged)
    disk.stage_payload(finalized)
    disk.store.publish(finalized, _SIZE, _DIGEST)
    cancelled = True
    consumed = False

    def chunks() -> Iterator[bytes]:
        nonlocal cancelled, consumed
        consumed = True
        yield _PAYLOAD
        cancelled = True

    with pytest.raises(StorageError) as caught:
        disk.store.verify_replay(chunks(), _SIZE, _DIGEST, cancelled=lambda: cancelled)
    _check(caught, "STORAGE_CANCELLED")
    assert not consumed

    cancelled = False
    with pytest.raises(StorageError) as caught:
        disk.store.verify_replay(chunks(), _SIZE, _DIGEST, cancelled=lambda: cancelled)
    _check(caught, "STORAGE_CANCELLED")
    assert consumed
    assert list(disk.stage.iterdir()) == [disk.stage / staged.hex]
    assert list(disk.objects.iterdir()) == [disk.objects / finalized.hex]
    assert disk.store.probe_stage(staged, _SIZE, _DIGEST) == FileProbe.VALID
    assert disk.store.read_verified(finalized, _SIZE, _DIGEST) == _PAYLOAD


def test_corrupted_staged_and_final_bytes_fail_closed(disk: Fixture) -> None:
    key = uuid4()
    disk.stage_payload(key)
    (disk.stage / key.hex).write_bytes(b"0" * _SIZE)
    with pytest.raises(StorageError) as caught:
        disk.store.publish(key, _SIZE, _DIGEST)
    _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert disk.store.probe_final(key, _SIZE, _DIGEST) == FileProbe.MISSING
    assert disk.store.cleanup_stage(key)
    disk.stage_payload(key)
    disk.store.publish(key, _SIZE, _DIGEST)
    final = disk.objects / key.hex
    final.write_bytes(b"1" * _SIZE)
    for action in (
        lambda: disk.store.read_verified(key, _SIZE, _DIGEST),
        lambda: disk.store.probe_final(key, _SIZE, _DIGEST),
        lambda: disk.store.publish(key, _SIZE, _DIGEST),
    ):
        with pytest.raises(StorageError) as caught:
            action()
        _check(caught, "STORAGE_INTEGRITY_FAILED")
    assert final.read_bytes() == b"1" * _SIZE
    assert disk.store.cleanup_object(key)
    disk.store.assert_absent(key)


_CHILD = """\
import hashlib
import os
import sys
from pathlib import Path
from uuid import UUID
from cv_foundation.document_storage import LocalFileStorage, ServerFileStorage
profile, root, realm, key = sys.argv[1:]
cls = LocalFileStorage if profile == "LocalFileStorage" else ServerFileStorage
storage = cls(Path(root), realm, max_bytes=64, staging_capacity_bytes=64, free_reserve_bytes=0)

def stream():
    yield b"chunk"
    print("staging", flush=True)
    sys.stdin.buffer.read(1)
    os._exit(23)

storage.stage(UUID(key), stream(), 10, hashlib.sha256(b"chunkchunk").hexdigest())
"""


def test_process_death_releases_lock_and_leaves_only_owned_partial(disk: Fixture) -> None:
    key = uuid4()
    other = uuid4()
    command = [sys.executable, "-c", _CHILD, disk.cls.__name__, str(disk.root), _REALM, str(key)]
    process = subprocess.Popen(  # noqa: S603
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    readers = ThreadPoolExecutor(max_workers=1)
    try:
        assert process.stdout is not None
        assert process.stdin is not None
        ready = readers.submit(process.stdout.readline)
        assert ready.result(timeout=10).strip() == "staging"
        assert (disk.stage / f"{key.hex}.part").stat().st_size == 5
        assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.MISSING
        with pytest.raises(StorageError) as caught:
            disk.stage_payload(other)
        _check(caught, "STORAGE_BUSY")
        process.stdin.write("x")
        process.stdin.flush()
        assert process.wait(timeout=10) == 23
    finally:
        if process.poll() is None:
            process.kill()
        readers.shutdown(wait=True)
        process.communicate(timeout=10)

    assert disk.store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.MISSING
    assert disk.store.probe_final(key, _SIZE, _DIGEST) == FileProbe.MISSING
    with pytest.raises(StorageError) as caught:
        disk.store.assert_absent(key)
    _check(caught, "STORAGE_CONFLICT")
    disk.stage_payload(other)
    assert disk.store.cleanup_stage(key)
    disk.store.assert_absent(key)
    assert disk.store.probe_stage(other, _SIZE, _DIGEST) == FileProbe.VALID


def test_keys_lists_staged_and_published_entries_under_the_lock(disk: Fixture) -> None:
    assert disk.store.keys() == frozenset()
    staged, published, partial = uuid4(), uuid4(), uuid4()
    disk.stage_payload(staged)
    disk.stage_payload(published)
    disk.store.publish(published, _SIZE, _DIGEST)
    (disk.stage / f"{partial.hex}.part").write_bytes(b"cut")
    # Names that are not a key are not this store's to list.
    (disk.objects / "notes.txt").write_bytes(b"x")
    (disk.stage / ("A" * 32)).write_bytes(b"x")
    assert disk.store.keys() == frozenset({staged, published, partial})

    # Listing takes the namespace lock: a writer holding it makes the listing wait its turn.
    process = subprocess.Popen(  # noqa: S603
        [sys.executable, "-c", _CHILD, disk.cls.__name__, str(disk.root), _REALM, str(uuid4())],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    readers = ThreadPoolExecutor(max_workers=1)
    try:
        assert process.stdout is not None and process.stdin is not None
        assert readers.submit(process.stdout.readline).result(timeout=10).strip() == "staging"
        with pytest.raises(StorageError) as caught:
            disk.store.keys()
        _check(caught, "STORAGE_BUSY")
        process.stdin.write("x")
        process.stdin.flush()
        assert process.wait(timeout=10) == 23
    finally:
        if process.poll() is None:
            process.kill()
        readers.shutdown(wait=True)
        process.communicate(timeout=10)


def test_staged_keys_lists_only_staging_entries_under_the_lock(disk: Fixture) -> None:
    assert disk.store.staged_keys() == frozenset()
    staged, published, partial = uuid4(), uuid4(), uuid4()
    disk.stage_payload(staged)
    disk.stage_payload(published)
    disk.store.publish(published, _SIZE, _DIGEST)
    (disk.stage / f"{partial.hex}.part").write_bytes(b"cut")
    # Names that are not a key and entries only in objects are excluded.
    (disk.stage / "notes.txt").write_bytes(b"x")
    (disk.stage / ("A" * 32)).write_bytes(b"x")
    (disk.stage / f"{uuid4().hex}.tmp").write_bytes(b"x")
    (disk.objects / "notes.txt").write_bytes(b"x")
    assert disk.store.staged_keys() == frozenset({staged, partial})
    assert published not in disk.store.staged_keys()


def test_win32_path_formats_drive_unc_and_prefixed_paths() -> None:
    assert win32_path("C:\\Users\\demo\\data") == "\\\\?\\C:\\Users\\demo\\data"
    assert win32_path("C:\\") == "\\\\?\\C:\\"
    assert win32_path("C:/Users/demo/../data/") == "\\\\?\\C:\\Users\\data"
    assert win32_path("\\\\máy\\thư mục") == "\\\\?\\UNC\\máy\\thư mục"
    assert win32_path("\\\\máy\\thư mục\\cv\\a.pdf") == "\\\\?\\UNC\\máy\\thư mục\\cv\\a.pdf"
    assert win32_path("\\\\?\\C:\\Users\\demo") == "\\\\?\\C:\\Users\\demo"
    assert win32_path("\\\\?\\UNC\\máy\\thư mục") == "\\\\?\\UNC\\máy\\thư mục"
    assert win32_path("\\\\.\\C:\\device") == "\\\\.\\C:\\device"


@pytest.mark.parametrize("cls", _PROFILES)
def test_long_path_over_260_chars_supports_full_lifecycle(
    tmp_path: Path, cls: type[ServerFileStorage] | type[LocalFileStorage]
) -> None:
    outer = tmp_path / "long-root"
    deep_root = outer
    part = "a" * 38
    index = 0
    while len(str(deep_root)) <= 260:
        deep_root = deep_root / f"segment-{index}-{part}"
        index += 1
    if sys.platform == "win32":
        os.makedirs(win32_path(deep_root), exist_ok=True)
    else:
        deep_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        assert len(str(deep_root)) > 260
        store = cls(deep_root, _REALM, **_LIMITS)
        assert cls.made_at(deep_root, _REALM)
        binding = store.root_binding()
        assert cls(deep_root, _REALM, **_LIMITS).root_binding() == binding

        namespace = deep_root / cls._namespace_of(_REALM.encode("utf-8"))
        if sys.platform == "win32":
            assert private(namespace)
            extra_dir = deep_root / "privacy-check"
            extra_file = extra_dir / "item.bin"
            os.mkdir(win32_path(extra_dir))
            Path(win32_path(extra_file)).write_bytes(b"ok")
            protect_directory(extra_dir, contents=True)
            protect_file(extra_file)
            assert private(extra_dir)
            assert private(extra_file)

        key = uuid4()
        store.stage(key, [_PAYLOAD[:3], b"", _PAYLOAD[3:]], _SIZE, _DIGEST)
        assert store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.VALID
        assert store.staged_keys() == frozenset({key})
        assert store.keys() == frozenset({key})

        store.publish(key, _SIZE, _DIGEST)
        assert store.probe_stage(key, _SIZE, _DIGEST) == FileProbe.MISSING
        assert store.probe_final(key, _SIZE, _DIGEST) == FileProbe.VALID
        assert store.staged_keys() == frozenset()
        assert store.keys() == frozenset({key})
        assert store.read_verified(key, _SIZE, _DIGEST) == _PAYLOAD

        # Hard-link rejection still holds on long paths.
        foreign = deep_root / "foreign-long-check"
        linked_key = uuid4()
        linked_path = namespace / "objects" / linked_key.hex
        if sys.platform == "win32":
            Path(win32_path(foreign)).write_bytes(_PAYLOAD)
            os.link(win32_path(foreign), win32_path(linked_path))
        else:
            foreign.write_bytes(_PAYLOAD)
            os.link(foreign, linked_path)
        try:
            with pytest.raises(StorageError) as caught:
                store.read_verified(linked_key, _SIZE, _DIGEST)
            _check(caught, "STORAGE_INTEGRITY_FAILED")
        finally:
            if sys.platform == "win32":
                os.unlink(win32_path(linked_path))
            else:
                linked_path.unlink()

        assert store.cleanup_object(key)
        assert not store.cleanup_object(key)
        store.assert_absent(key)
        assert store.keys() == frozenset()
    finally:
        target = win32_path(outer) if sys.platform == "win32" else str(outer)
        if os.path.exists(target):
            shutil.rmtree(target)


def test_windows_fs_uses_extended_paths_for_all_win32_and_os_calls(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    if sys.platform != "win32":
        pytest.skip("Windows-only")

    mkdir_paths: list[object] = []
    scandir_paths: list[object] = []
    orig_mkdir = os.mkdir
    orig_scandir = os.scandir

    def spy_mkdir(path: Any, *args: Any, **kwargs: Any) -> None:
        mkdir_paths.append(path)
        orig_mkdir(path, *args, **kwargs)

    def spy_scandir(path: Any = None) -> Any:
        scandir_paths.append(path)
        return orig_scandir(path)

    monkeypatch.setattr(os, "mkdir", spy_mkdir)
    monkeypatch.setattr(os, "scandir", spy_scandir)

    store = LocalFileStorage(tmp_path, _REALM, **_LIMITS)
    windows = store._fs.windows
    assert windows is not None

    create_paths: list[object] = []
    free_paths: list[object] = []
    rename_paths: list[str] = []

    orig_create = windows.kernel.CreateFileW
    orig_free = windows.kernel.GetDiskFreeSpaceExW
    orig_set_info = windows.kernel.SetFileInformationByHandle

    def spy_create(name: Any, *args: Any) -> Any:
        create_paths.append(name)
        return orig_create(name, *args)

    def spy_free(name: Any, *args: Any) -> Any:
        free_paths.append(name)
        return orig_free(name, *args)

    def spy_set_info(handle: Any, info_class: int, buf: Any, size: int) -> Any:
        if info_class == 3:
            raw = bytes(buf)
            info = _RenameInfo.from_buffer_copy(raw)
            offset: int = _RenameInfo.name.offset
            rename_paths.append(raw[offset : offset + info.name_bytes].decode("utf-16-le"))
        return orig_set_info(handle, info_class, buf, size)

    monkeypatch.setattr(windows.kernel, "CreateFileW", spy_create)
    monkeypatch.setattr(windows.kernel, "GetDiskFreeSpaceExW", spy_free)
    monkeypatch.setattr(windows.kernel, "SetFileInformationByHandle", spy_set_info)

    key = uuid4()
    store.stage(key, [_PAYLOAD], _SIZE, _DIGEST)
    store.publish(key, _SIZE, _DIGEST)
    assert store.read_verified(key, _SIZE, _DIGEST) == _PAYLOAD
    assert store.keys() == frozenset({key})
    assert store.cleanup_object(key)
    store.assert_absent(key)
    monkeypatch.undo()

    for paths in (mkdir_paths, scandir_paths, create_paths, free_paths):
        assert paths
        assert all(isinstance(p, str) and p.startswith("\\\\?\\") for p in paths)
    assert len(rename_paths) >= 2
    assert all(p.startswith("\\\\?\\") for p in rename_paths)
