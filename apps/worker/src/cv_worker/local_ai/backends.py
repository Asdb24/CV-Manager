"""The GPU backends a configuration names, ready for the supervisor (docs/design/GPU_DEVICE.md).

A backend is left out, with a log line, when its manifest cannot be read, is not of that
backend, does not pin the digests of this configuration on that backend (it was measured with
other settings), its files are not where the manifest says, or, for `device` "auto", its
manifest does not allow it yet. Its files are rehashed before every start (pinned_preflight),
as the CPU build's are.
"""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

from cv_foundation.settings import Settings

from cv_worker.local_ai.devices import GPU_ORDER, Provenance
from cv_worker.local_ai.manifest import LocalAIManifest, load_manifest
from cv_worker.local_ai.qualification import device_probe, prompt_digests
from cv_worker.local_ai.supervisor import (
    GpuBackend,
    LocalAIError,
    LocalAIPaths,
    pinned_preflight,
)

logger = logging.getLogger(__name__)


def manifest_provenance(manifest: LocalAIManifest, manifest_file: Path) -> Provenance:
    """What a proposal made on `manifest`'s build records: its runtime tag and the SHA-256 of
    the manifest file (ai_assessments.manifest_digest for the CPU build)."""
    return Provenance(
        runtime_tag=manifest.runtime_tag,
        manifest_digest=hashlib.sha256(manifest_file.read_bytes()).hexdigest(),
        backend=manifest.backend,
        device=None,
    )


def gpu_backends(settings: Settings, log_root: Path) -> list[GpuBackend]:
    """The GPU backends `local_ai.device` may run on, strongest first: none for "cpu", the one
    named for "cuda" or "vulkan", every one its manifest allows for "auto"."""
    device = settings.local_ai.device
    if device == "cpu":
        return []
    model_root = Path(settings.dependencies.model_root)
    found: list[GpuBackend] = []
    for kind in GPU_ORDER:
        dependency = settings.dependencies.gpu_backends.get(kind)
        if dependency is None or device not in ("auto", kind):
            continue
        manifest_file = Path(dependency.model_manifest)
        runtime_root = Path(dependency.runtime_root)
        try:
            manifest = load_manifest(manifest_file)
        except ValueError:
            logger.warning("AI_BACKEND_SKIPPED backend=%s code=LOCAL_AI_MANIFEST_INVALID", kind)
            continue
        if manifest.backend != kind or manifest.probe is None:
            logger.warning("AI_BACKEND_SKIPPED backend=%s code=LOCAL_AI_BACKEND_MISMATCH", kind)
            continue
        if manifest.prompts != prompt_digests(settings.local_ai, kind):
            logger.warning("AI_BACKEND_SKIPPED backend=%s code=LOCAL_AI_PROMPT_MISMATCH", kind)
            continue
        if device == "auto" and not manifest.auto_select:
            continue
        try:
            paths = LocalAIPaths.resolve(manifest, runtime_root, model_root, log_root)
        except LocalAIError as error:
            logger.warning("AI_BACKEND_SKIPPED backend=%s code=%s", kind, error.code)
            continue
        found.append(
            GpuBackend(
                kind=kind,
                paths=paths,
                probe_request=device_probe(),
                probe=manifest.probe,
                provenance=manifest_provenance(manifest, manifest_file),
                preflight=pinned_preflight(manifest, runtime_root, model_root),
            )
        )
    return found
