"""The devices a model may run on, and what admits a GPU (docs/design/GPU_DEVICE.md).

A backend is a build of the pinned llama.cpp release: the CPU build, or a CUDA or Vulkan build
with its own manifest. A GPU build lists its devices (`llama-server --list-devices`); a device
is admitted once d1 answers a fixed probe on it as it did when the backend was measured, the
same way twice in a row, and faster than the CPU. A CUDA build without a usable device silently
runs on the CPU, so the probe's time decides that; among the devices of one build, which also
lists an integrated GPU, the fastest wins.
"""

from __future__ import annotations

import logging
import os
import re
import threading
from collections.abc import Mapping
from decimal import Decimal
from pathlib import Path
from typing import Literal

from cv_foundation.settings import ClosedModel
from pydantic import Field, model_validator

logger = logging.getLogger(__name__)

Backend = Literal["cpu", "cuda", "vulkan"]
GpuKind = Literal["cuda", "vulkan"]
# The order `auto` tries them in, strongest first; the CPU comes after every GPU.
GPU_ORDER: tuple[GpuKind, ...] = ("cuda", "vulkan")
# Each GPU backend offloads every layer; the device itself is named per machine with -dev.
GPU_LAYERS = "99"
# d1's decision endpoint, which also answers the device probe.
SYSTEMONE_PATH = "/v1/systemone"
# Written beside the model logs so the settings screen can say what the last CV batch ran on.
DEVICE_FILE = "device.json"

_DEVICE_LINE = re.compile(
    r"^\s*(?P<id>[A-Za-z]+[0-9]+): (?P<name>.+) "
    r"\((?P<total>[0-9]+) MiB, (?P<free>[0-9]+) MiB free\)\s*$"
)


class Device(ClosedModel):
    id: str = Field(pattern=r"^[A-Za-z]+[0-9]+$")
    name: str
    total_mib: int = Field(ge=0)
    free_mib: int = Field(ge=0)


def parse_devices(listing: str) -> list[Device]:
    """The devices of `llama-server --list-devices` output, in its order."""
    found = (_DEVICE_LINE.match(line) for line in listing.splitlines())
    return [
        Device(id=m["id"], name=m["name"], total_mib=int(m["total"]), free_mib=int(m["free"]))
        for m in found
        if m is not None
    ]


class ProbeAnswer(ClosedModel):
    """d1's answer to the backend's probe request (qualification.device_probe), as measured
    when the backend's manifest was written."""

    question: str = Field(min_length=1)
    choice: str = Field(min_length=1)
    probabilities: dict[str, float] = Field(min_length=1)


def probe_matches(
    expected: ProbeAnswer, body: Mapping[str, object], tolerance: Decimal | float
) -> bool:
    """True when `body` (a /v1/systemone answer) chose the same label and every probability is
    within `tolerance` of the expected one. Compared as the shortest decimals of the floats, so
    0.745 is exactly 0.005 from 0.75."""
    if not isinstance(tolerance, Decimal):
        tolerance = Decimal(repr(tolerance))
    answers = body.get("answers")
    answer = answers.get(expected.question) if isinstance(answers, Mapping) else None
    if not isinstance(answer, Mapping) or answer.get("choice") != expected.choice:
        return False
    probabilities = answer.get("probabilities")
    if not isinstance(probabilities, Mapping) or set(probabilities) != set(expected.probabilities):
        return False
    for label, value in expected.probabilities.items():
        got = probabilities[label]
        if isinstance(got, bool) or not isinstance(got, int | float):
            return False
        if abs(Decimal(repr(float(got))) - Decimal(repr(value))) > tolerance:
            return False
    return True


class Provenance(ClosedModel):
    """What a proposal was produced on: stored with it (runtime_tag, manifest_digest)."""

    runtime_tag: str = Field(pattern=r"^[A-Za-z0-9._-]{1,64}$")
    manifest_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    backend: Backend
    device: str | None


class DeviceInUse(ClosedModel):
    """What the last CV batch ran on, for the settings screen."""

    backend: Backend
    name: str | None = None

    @model_validator(mode="after")
    def name_for_gpu(self) -> DeviceInUse:
        if self.backend == "cpu" and self.name is not None:
            raise ValueError("DEVICE_NAME_FOR_CPU")
        if self.backend != "cpu" and not (self.name and self.name.strip()):
            raise ValueError("DEVICE_NAME_REQUIRED")
        return self


def write_device_in_use(path: Path, used: DeviceInUse) -> None:
    """Write `used` atomically; an OSError is logged and never stops the AI."""
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(used.model_dump_json() + "\n", encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        logger.warning("AI_DEVICE_FILE_UNWRITABLE")
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def read_device_in_use(path: Path) -> DeviceInUse | None:
    """Read the last recorded device; None when missing, unreadable or invalid."""
    try:
        return DeviceInUse.model_validate_json(path.read_bytes())
    except (OSError, ValueError):
        return None
