"""The pinned local AI files: runtime and both models, checked by size and SHA-256.

Checking never starts the runtime or loads a model. For readiness, hashes are remembered per
file by its identity (device, file id, size, modification and change/creation time in ns), so
readiness re-reads a multi-gigabyte model only after it changes, on a background thread, never
on a request thread (LocalAIReadiness). That identity cannot see every rewrite (on Windows a file
rewritten in place with its modification time put back keeps all of it), so a remembered digest
never lets a file run: `verify_launch` rehashes the runtime and the model right before each
model process starts.
"""

from __future__ import annotations

import hashlib
import os
import threading
from collections.abc import Callable, Collection, Mapping
from enum import StrEnum
from pathlib import Path, PurePosixPath
from typing import Annotated, Literal

from cv_foundation.contracts import Capability
from cv_foundation.settings import ClosedModel, Settings
from pydantic import AfterValidator, Field, ValidationError, model_validator

from cv_worker.local_ai.devices import Backend, ProbeAnswer

ModelKey = Literal["ai1", "ai2"]
Sha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
# ggml loads every backend library it finds by this pattern next to the server (and in the
# working directory, which the supervisor sets to the server's folder). One that the manifest
# does not pin would run unchecked, so it makes the runtime invalid.
BACKEND_LIBRARY_GLOB = "ggml*.dll"


def relative_path(value: str) -> str:
    parts = PurePosixPath(value).parts
    if (
        not value
        or "\\" in value
        or ":" in value
        or value.startswith("/")
        or any(part in {".", ".."} for part in parts)
        or "/".join(parts) != value
    ):
        raise ValueError("LOCAL_AI_ASSET_PATH_INVALID")
    return value


RelativePath = Annotated[str, AfterValidator(relative_path)]


class AssetRole(StrEnum):
    RUNTIME = "runtime"
    AI1 = "ai1"
    AI2 = "ai2"


class Asset(ClosedModel):
    role: AssetRole
    # Relative to runtime_root for the runtime, to model_root for the models.
    path: RelativePath
    bytes: int = Field(gt=0, strict=True)
    sha256: Sha256


class ModelSource(ClosedModel):
    repo: str = Field(min_length=1)
    revision: str = Field(pattern=r"^[0-9a-f]{40}$")
    file: RelativePath
    license: str = Field(min_length=1)


class LocalAIManifest(ClosedModel):
    version: Literal["local-ai-v2"]
    runtime_tag: str = Field(min_length=1)
    # The runtime asset that is started; the other runtime assets are the libraries it loads.
    server: RelativePath
    assets: list[Asset] = Field(min_length=3)
    models: dict[ModelKey, ModelSource]
    # qualification.prompt_digests of the qualified configuration.
    prompts: dict[ModelKey, Sha256]
    quote_normalization: Literal["NFC+ws-collapse"]
    # The build the runtime assets are (docs/design/GPU_DEVICE.md). A GPU manifest also holds
    # d1's measured answer to qualification.device_probe, and whether `local_ai.device` "auto"
    # may pick it: only once its results on the development CVs were accepted against the CPU.
    backend: Backend = "cpu"
    probe: ProbeAnswer | None = None
    auto_select: bool = False

    @model_validator(mode="after")
    def consistent(self) -> LocalAIManifest:
        # Windows paths are case-insensitive: two spellings would be one file.
        keys = [(asset.role == AssetRole.RUNTIME, asset.path.lower()) for asset in self.assets]
        if len(set(keys)) != len(keys):
            raise ValueError("LOCAL_AI_ASSET_DUPLICATE")
        runtime = [a.path for a in self.assets if a.role == AssetRole.RUNTIME]
        if self.server not in runtime:
            raise ValueError("LOCAL_AI_SERVER_NOT_RUNTIME_ASSET")
        if set(self.models) != {"ai1", "ai2"}:
            raise ValueError("LOCAL_AI_MODEL_SOURCE_REQUIRED")
        if set(self.prompts) != {"ai1", "ai2"}:
            raise ValueError("LOCAL_AI_PROMPT_DIGEST_REQUIRED")
        for key, source in self.models.items():
            files = [a.path for a in self.assets if a.role == AssetRole(key)]
            if files != [source.file]:
                raise ValueError("LOCAL_AI_MODEL_ASSET_MISMATCH")
        if (self.backend == "cpu") != (self.probe is None) or (
            self.backend == "cpu" and self.auto_select
        ):
            raise ValueError("LOCAL_AI_BACKEND_PROBE_MISMATCH")
        return self

    def model(self, key: ModelKey) -> Asset:
        return next(a for a in self.assets if a.role == AssetRole(key))


class VerificationState(StrEnum):
    READY = "ready"
    DISABLED = "disabled"
    RUNTIME_MISSING = "runtime_missing"
    MODEL_MISSING = "model_missing"
    MODEL_CORRUPT = "model_corrupt"
    # The code's prompt configuration is not the one the manifest pins (not qualified).
    PROMPT_MISMATCH = "prompt_mismatch"
    # The first full verification has not finished yet.
    CHECKING = "checking"


CODES = {
    VerificationState.READY: "LOCAL_AI_READY",
    VerificationState.DISABLED: "AI_DISABLED",
    VerificationState.RUNTIME_MISSING: "LOCAL_AI_RUNTIME_MISSING",
    VerificationState.MODEL_MISSING: "LOCAL_AI_MODEL_MISSING",
    VerificationState.MODEL_CORRUPT: "LOCAL_AI_MODEL_CORRUPT",
    VerificationState.PROMPT_MISMATCH: "LOCAL_AI_PROMPT_MISMATCH",
    VerificationState.CHECKING: "LOCAL_AI_CHECKING",
}


class Verification(ClosedModel):
    state: VerificationState
    # The first asset that failed, relative to its root. For logs, never for readiness output.
    asset: str | None = None

    @property
    def code(self) -> str:
        return CODES[self.state]

    def capability(self) -> Capability:
        return Capability(
            state="ready" if self.state == VerificationState.READY else "unavailable",
            required_dependencies=["local_ai_runtime", "local_ai_models"],
            code=self.code,
            owner_phase="M2",
        )


FileIdentity = tuple[int, int, int, int, int]


def _identity(stat: os.stat_result) -> FileIdentity:
    # st_ctime_ns is the change time on POSIX and the creation time on Windows; a file replaced
    # by another (copy, rename) gets a new file id either way.
    return (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)


# Read model files in chunks so cancellation stops promptly without waiting for a full digest.
HASH_CHUNK_BYTES = 4 * 1024 * 1024


class HashCancelled(Exception):
    """Hashing was cancelled before the file was read in full."""


class HashCache:
    """SHA-256 per file, reused while the file keeps its identity (`_identity`)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[Path, tuple[FileIdentity, str]] = {}
        self.hashed = 0

    def sha256(
        self,
        path: Path,
        *,
        rehash: bool = False,
        cancelled: Callable[[], bool] | None = None,
    ) -> str | None:
        """The file's digest, or None when the file changed while it was read. `rehash` reads
        the file even when its identity is unchanged, and remembers what it read. Raises
        `HashCancelled` if `cancelled` becomes true before or while reading."""
        if cancelled is not None and cancelled():
            raise HashCancelled
        # One lock: concurrent readiness calls wait for a running hash instead of repeating it.
        with self._lock:
            if cancelled is not None and cancelled():
                raise HashCancelled
            before = _identity(path.stat())
            entry = self._entries.get(path)
            if not rehash and entry is not None and entry[0] == before:
                return entry[1]
            hasher = hashlib.sha256()
            with path.open("rb") as stream:
                while True:
                    if cancelled is not None and cancelled():
                        raise HashCancelled
                    chunk = stream.read(HASH_CHUNK_BYTES)
                    if not chunk:
                        break
                    hasher.update(chunk)
            if cancelled is not None and cancelled():
                raise HashCancelled
            digest = hasher.hexdigest()
            self.hashed += 1
            if _identity(path.stat()) != before:
                self._entries.pop(path, None)
                return None
            self._entries[path] = (before, digest)
            return digest


DEFAULT_CACHE = HashCache()


def locate(root: Path, asset: Asset) -> Path | None:
    """The asset's file under root, or None when it is absent or escapes the root."""
    base = root.resolve()
    path = (base / asset.path).resolve()
    if not path.is_relative_to(base) or not path.is_file():
        return None
    return path


def _matches(
    path: Path,
    asset: Asset,
    cache: HashCache,
    *,
    hashes: bool,
    rehash: bool = False,
    cancelled: Callable[[], bool] | None = None,
) -> bool:
    try:
        return path.stat().st_size == asset.bytes and (
            not hashes or cache.sha256(path, rehash=rehash, cancelled=cancelled) == asset.sha256
        )
    except OSError:
        return False


def _unpinned_backend(manifest: LocalAIManifest, runtime_root: Path) -> str | None:
    """A backend library beside the server that the manifest does not pin, if there is one."""
    base = runtime_root.resolve()
    server = (base / manifest.server).resolve()
    pinned = {a.path.lower() for a in manifest.assets if a.role == AssetRole.RUNTIME}
    try:
        found = sorted(server.parent.glob(BACKEND_LIBRARY_GLOB, case_sensitive=False))
    except OSError:
        return None
    for path in found:
        relative = path.relative_to(base).as_posix()
        if relative.lower() not in pinned:
            return relative
    return None


def verify(
    manifest: LocalAIManifest,
    runtime_root: Path,
    model_root: Path,
    *,
    cache: HashCache = DEFAULT_CACHE,
    hashes: bool = True,
    keys: Collection[ModelKey] = ("ai1", "ai2"),
) -> Verification:
    """Check every pinned runtime file and the models of `keys`. Cheap failures (absent, wrong
    size, an unpinned backend library) are found before hashing; `hashes=False` stops there."""
    return _verify(manifest, runtime_root, model_root, cache=cache, hashes=hashes, keys=keys)


def verify_launch(
    manifest: LocalAIManifest,
    runtime_root: Path,
    model_root: Path,
    key: ModelKey,
    *,
    cache: HashCache = DEFAULT_CACHE,
    cancelled: Callable[[], bool] | None = None,
) -> Verification:
    """Check what starting `key` runs, the runtime and that model, reading every file again
    whatever the cache holds. The digests read are remembered, so readiness sees a change too."""
    return _verify(
        manifest,
        runtime_root,
        model_root,
        cache=cache,
        hashes=True,
        rehash=True,
        keys={key},
        cancelled=cancelled,
    )


def _verify(
    manifest: LocalAIManifest,
    runtime_root: Path,
    model_root: Path,
    *,
    cache: HashCache,
    hashes: bool,
    rehash: bool = False,
    keys: Collection[ModelKey] = ("ai1", "ai2"),
    cancelled: Callable[[], bool] | None = None,
) -> Verification:
    for asset in manifest.assets:
        if asset.role != AssetRole.RUNTIME:
            continue
        if cancelled is not None and cancelled():
            raise HashCancelled
        path = locate(runtime_root, asset)
        if path is None or not _matches(
            path, asset, cache, hashes=hashes, rehash=rehash, cancelled=cancelled
        ):
            # A runtime that differs from the pinned build is not the runtime we qualified.
            return Verification(state=VerificationState.RUNTIME_MISSING, asset=asset.path)
    extra = _unpinned_backend(manifest, runtime_root)
    if extra is not None:
        return Verification(state=VerificationState.RUNTIME_MISSING, asset=extra)
    models = [a for a in manifest.assets if a.role != AssetRole.RUNTIME and a.role.value in keys]
    found: list[tuple[Asset, Path]] = []
    for asset in models:
        path = locate(model_root, asset)
        if path is None:
            return Verification(state=VerificationState.MODEL_MISSING, asset=asset.path)
        found.append((asset, path))
    for asset, path in found:
        try:
            size = path.stat().st_size
        except OSError:
            return Verification(state=VerificationState.MODEL_MISSING, asset=asset.path)
        if size != asset.bytes:
            return Verification(state=VerificationState.MODEL_CORRUPT, asset=asset.path)
    if not hashes:
        return Verification(state=VerificationState.READY)
    for asset, path in found:
        if cancelled is not None and cancelled():
            raise HashCancelled
        if not _matches(path, asset, cache, hashes=True, rehash=rehash, cancelled=cancelled):
            return Verification(state=VerificationState.MODEL_CORRUPT, asset=asset.path)
    return Verification(state=VerificationState.READY)


def load_manifest(path: Path) -> LocalAIManifest:
    try:
        return LocalAIManifest.model_validate_json(path.read_bytes())
    except (OSError, ValidationError):
        raise ValueError("LOCAL_AI_MANIFEST_INVALID") from None


def configured_manifest(settings: Settings) -> LocalAIManifest | None:
    """The manifest when local AI is enabled. Raises at startup if it is unreadable."""
    if not settings.local_ai.enabled:
        return None
    return load_manifest(Path(settings.dependencies.model_manifest))


def check(
    settings: Settings,
    manifest: LocalAIManifest | None,
    *,
    prompts: Mapping[ModelKey, str],
    cache: HashCache = DEFAULT_CACHE,
    hashes: bool = True,
    keys: Collection[ModelKey] = ("ai1", "ai2"),
) -> Verification:
    """`prompts` is qualification.prompt_digests of the running code; a configuration the
    manifest does not pin is refused before any file is read. Only the models of `keys` are
    checked (the rubric assistant needs AI 1 only)."""
    if manifest is None or not settings.local_ai.enabled:
        return Verification(state=VerificationState.DISABLED)
    if dict(prompts) != manifest.prompts:
        return Verification(state=VerificationState.PROMPT_MISMATCH)
    return verify(
        manifest,
        Path(settings.dependencies.runtime_root),
        Path(settings.dependencies.model_root),
        cache=cache,
        hashes=hashes,
        keys=keys,
    )


def _identity_now(path: Path) -> FileIdentity | None:
    try:
        return _identity(path.stat())
    except OSError:
        return None


class LocalAIReadiness:
    """`check` for readiness without blocking a request thread on hashing.

    Each call runs the cheap checks inline and reports a cheap failure (a file removed or
    resized) at once. Hashing runs on one background thread. Its result counts only for the
    files it read, by their identity: until there is one for the files as they are now, the
    state is CHECKING."""

    def __init__(
        self,
        settings: Settings,
        manifest: LocalAIManifest | None,
        prompts: Mapping[ModelKey, str],
        *,
        cache: HashCache = DEFAULT_CACHE,
        keys: Collection[ModelKey] = ("ai1", "ai2"),
    ) -> None:
        self._settings = settings
        self._manifest = manifest
        self._prompts = dict(prompts)
        self._cache = cache
        self._keys = tuple(keys)
        self._lock = threading.Lock()
        self._worker: threading.Thread | None = None
        self._hashed: tuple[tuple[FileIdentity | None, ...], Verification] | None = None

    def _check(self, *, hashes: bool) -> Verification:
        return check(
            self._settings,
            self._manifest,
            prompts=self._prompts,
            cache=self._cache,
            hashes=hashes,
            keys=self._keys,
        )

    def _identities(self) -> tuple[FileIdentity | None, ...]:
        """The files a check reads, as they are on disk now."""
        if self._manifest is None:
            return ()
        roots = self._settings.dependencies
        return tuple(
            _identity_now(
                Path(roots.runtime_root if asset.role == AssetRole.RUNTIME else roots.model_root)
                / asset.path
            )
            for asset in self._manifest.assets
            if asset.role == AssetRole.RUNTIME or asset.role.value in self._keys
        )

    def _hash(self) -> None:
        before = self._identities()
        result = self._check(hashes=True)
        if self._identities() == before:
            with self._lock:
                self._hashed = (before, result)

    def current(self) -> Verification:
        quick = self._check(hashes=False)
        if quick.state != VerificationState.READY:
            return quick
        present = self._identities()
        with self._lock:
            if self._worker is None or not self._worker.is_alive():
                self._worker = threading.Thread(
                    target=self._hash, name="local-ai-verify", daemon=True
                )
                self._worker.start()
            hashed = self._hashed
        if hashed is None or hashed[0] != present:
            return Verification(state=VerificationState.CHECKING)
        return hashed[1]
