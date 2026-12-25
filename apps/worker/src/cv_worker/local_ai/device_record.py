"""Remembers which GPU devices failed or hung, and when they may be tried again.

Pure state with an injected monotonic clock, no subprocesses. Keys are `(backend, device_name)`
so one misbehaving card (for example an integrated GPU listed beside a discrete Vulkan card)
never blocks another card of the same backend, and a shifting device id (Vulkan0 <-> Vulkan1
when a laptop switches power) never points at the wrong card. `(backend, None)` stands for the
whole backend when listing its devices failed or timed out, or when no device of it was listed.

Two rules, matching the supervisor's auto mode:
- an ordinary failure (crash, missing VRAM, failed probe) leaves the key out for `retry_s`;
- a timeout or an unusable batch counts a strike: the first strike leaves the key out for
  `retry_s`, the second (`STRIKE_LIMIT`) leaves it out until this process ends.
"""

from __future__ import annotations

import time
from collections.abc import Callable

from cv_worker.local_ai.devices import GpuKind

DeviceKey = tuple[GpuKind, str | None]
STRIKE_LIMIT = 2


class DeviceRecord:
    """Cooldowns and strikes for GPU backends and individual cards."""

    def __init__(self, retry_s: float, clock: Callable[[], float] = time.monotonic) -> None:
        self._retry_s = retry_s
        self._clock = clock
        self._cooldown: dict[DeviceKey, float] = {}
        self._strikes: dict[DeviceKey, int] = {}
        self._retired: set[DeviceKey] = set()

    def _prune(self, now: float) -> None:
        self._cooldown = {key: at for key, at in self._cooldown.items() if now - at < self._retry_s}

    def is_out(self, backend: GpuKind, device_name: str | None = None) -> bool:
        """True while `(backend, device_name)` (or the whole `backend`) must not be tried."""
        now = self._clock()
        self._prune(now)
        whole: DeviceKey = (backend, None)
        if whole in self._retired or whole in self._cooldown:
            return True
        if device_name is None:
            return False
        key: DeviceKey = (backend, device_name)
        return key in self._retired or key in self._cooldown

    def is_retired(self, backend: GpuKind, device_name: str | None = None) -> bool:
        """True when the key has reached `STRIKE_LIMIT` and stays out until app restart."""
        if (backend, None) in self._retired:
            return True
        return device_name is not None and (backend, device_name) in self._retired

    def strikes(self, backend: GpuKind, device_name: str | None = None) -> int:
        return self._strikes.get((backend, device_name), 0)

    def note_failure(self, backend: GpuKind, device_name: str | None = None) -> None:
        """Record a non-hang failure: out for `retry_s`."""
        key: DeviceKey = (backend, device_name)
        if key in self._retired:
            return
        self._cooldown[key] = self._clock()

    def note_strike(self, backend: GpuKind, device_name: str | None = None) -> bool:
        """Record a hang/timeout or unusable batch. First strike: out for `retry_s`. Second:
        out until this process ends. Returns True when the key is now retired."""
        key: DeviceKey = (backend, device_name)
        count = self._strikes.get(key, 0) + 1
        self._strikes[key] = count
        if count >= STRIKE_LIMIT:
            self._retired.add(key)
            self._cooldown.pop(key, None)
            return True
        self._cooldown[key] = self._clock()
        return False
