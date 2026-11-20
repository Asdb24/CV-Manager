"""The pinned local AI files: runtime and both models, checked by size and SHA-256.

Checking never starts the runtime or loads a model. Hashes are remembered per file by
(path, size, mtime), so readiness re-reads a multi-gigabyte model only after it changes, and
readiness hashes on a background thread, never on a request thread (LocalAIReadiness).
"""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Mapping
from enum import StrEnum
from pathlib import Path, PurePosixPath
from typing import Annotated, Literal

from cv_foundation.contracts import Capability
from cv_foundation.settings import ClosedModel, Settings
from pydantic import AfterValidator, Field, ValidationError, model_validator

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


class HashCache:
    """SHA-256 per file, reused while the file keeps its size and modification time."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[Path, tuple[int, int, str]] = {}
        self.hashed = 0

    def sha256(self, path: Path) -> str | None:
        """The file's digest, or None when the file changed while it was read."""
        # One lock: concurrent readiness calls wait for a running hash instead of repeating it.
        with self._lock:
            before = path.stat()
            entry = self._entries.get(path)
            if entry is not None and entry[:2] == (before.st_size, before.st_mtime_ns):
                return entry[2]
            with path.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            self.hashed += 1
            after = path.stat()
            if (after.st_size, after.st_mtime_ns) != (before.st_size, before.st_mtime_ns):
                self._entries.pop(path, None)
                return None
            self._entries[path] = (before.st_size, before.st_mtime_ns, digest)
            return digest


DEFAULT_CACHE = HashCache()


def locate(root: Path, asset: Asset) -> Path | None:
    """The asset's file under root, or None when it is absent or escapes the root."""
    base = root.resolve()
    path = (base / asset.path).resolve()
    if not path.is_relative_to(base) or not path.is_file():
        return None
    return path


def _matches(path: Path, asset: Asset, cache: HashCache, *, hashes: bool) -> bool:
    try:
        return path.stat().st_size == asset.bytes and (
            not hashes or cache.sha256(path) == asset.sha256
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
) -> Verification:
    """Check every pinned file. Cheap failures (absent, wrong size, an unpinned backend
    library) are found before hashing; `hashes=False` stops there."""
    for asset in manifest.assets:
        if asset.role != AssetRole.RUNTIME:
            continue
        path = locate(runtime_root, asset)
        if path is None or not _matches(path, asset, cache, hashes=hashes):
            # A runtime that differs from the pinned build is not the runtime we qualified.
            return Verification(state=VerificationState.RUNTIME_MISSING, asset=asset.path)
    extra = _unpinned_backend(manifest, runtime_root)
    if extra is not None:
        return Verification(state=VerificationState.RUNTIME_MISSING, asset=extra)
    models = [a for a in manifest.assets if a.role != AssetRole.RUNTIME]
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
        if not _matches(path, asset, cache, hashes=True):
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
) -> Verification:
    """`prompts` is qualification.prompt_digests of the running code; a configuration the
    manifest does not pin is refused before any file is read."""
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
    )


class LocalAIReadiness:
    """`check` for readiness without blocking a request thread on hashing.

    Each call runs the cheap checks inline. Hashing runs on one background thread; until its
    first result the state is CHECKING, afterwards the last full result is reported. A cheap
    failure (a file removed or resized) is reported at once."""

    def __init__(
        self,
        settings: Settings,
        manifest: LocalAIManifest | None,
        prompts: Mapping[ModelKey, str],
        *,
        cache: HashCache = DEFAULT_CACHE,
    ) -> None:
        self._settings = settings
        self._manifest = manifest
        self._prompts = dict(prompts)
        self._cache = cache
        self._lock = threading.Lock()
        self._worker: threading.Thread | None = None
        self._hashed: Verification | None = None

    def _check(self, *, hashes: bool) -> Verification:
        return check(
            self._settings, self._manifest, prompts=self._prompts, cache=self._cache, hashes=hashes
        )

    def _hash(self) -> None:
        result = self._check(hashes=True)
        with self._lock:
            self._hashed = result

    def current(self) -> Verification:
        quick = self._check(hashes=False)
        if quick.state != VerificationState.READY:
            return quick
        with self._lock:
            if self._worker is None or not self._worker.is_alive():
                self._worker = threading.Thread(
                    target=self._hash, name="local-ai-verify", daemon=True
                )
                self._worker.start()
            hashed = self._hashed
        return hashed if hashed is not None else Verification(state=VerificationState.CHECKING)
