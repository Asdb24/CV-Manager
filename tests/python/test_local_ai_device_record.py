"""Pure state tests for DeviceRecord: per-(backend, card name) cooldowns and two-strike bans."""

from __future__ import annotations

from cv_worker.local_ai.device_record import STRIKE_LIMIT, DeviceRecord


def test_ordinary_failure_cools_down_only_the_failed_card_and_expires() -> None:
    now = 100.0
    record = DeviceRecord(600.0, clock=lambda: now)

    record.note_failure("vulkan", "AMD Radeon 780M")
    assert record.is_out("vulkan", "AMD Radeon 780M")
    assert not record.is_retired("vulkan", "AMD Radeon 780M")
    # Other cards on the same backend and the backend listing itself stay usable.
    assert not record.is_out("vulkan", "NVIDIA GeForce RTX 4060")
    assert not record.is_out("vulkan", None)
    assert not record.is_out("cuda", "AMD Radeon 780M")

    now += 599.9
    assert record.is_out("vulkan", "AMD Radeon 780M")
    now += 0.2
    assert not record.is_out("vulkan", "AMD Radeon 780M")

    # Repeated non-hang failures never retire a card permanently.
    for _ in range(5):
        record.note_failure("vulkan", "AMD Radeon 780M")
        now += 601.0
    assert not record.is_out("vulkan", "AMD Radeon 780M")
    assert not record.is_retired("vulkan", "AMD Radeon 780M")


def test_two_strikes_cool_down_once_then_retire_until_restart() -> None:
    now = 10.0
    record = DeviceRecord(600.0, clock=lambda: now)

    assert STRIKE_LIMIT == 2
    assert record.note_strike("vulkan", "Intel UHD") is False
    assert record.strikes("vulkan", "Intel UHD") == 1
    assert record.is_out("vulkan", "Intel UHD")
    assert not record.is_retired("vulkan", "Intel UHD")
    assert not record.is_out("vulkan", "NVIDIA RTX 4060")

    now += 601.0
    assert not record.is_out("vulkan", "Intel UHD")

    assert record.note_strike("vulkan", "Intel UHD") is True
    assert record.strikes("vulkan", "Intel UHD") == 2
    assert record.is_out("vulkan", "Intel UHD")
    assert record.is_retired("vulkan", "Intel UHD")

    # Even after a long time or a subsequent ordinary failure, the retired card stays out.
    now += 100_000.0
    record.note_failure("vulkan", "Intel UHD")
    assert record.is_out("vulkan", "Intel UHD")
    assert record.is_retired("vulkan", "Intel UHD")
    assert not record.is_out("vulkan", "NVIDIA RTX 4060")


def test_whole_backend_entry_blocks_every_card_of_that_backend_only() -> None:
    now = 0.0
    record = DeviceRecord(0.0, clock=lambda: now)

    # With retry_s=0 a single strike expires immediately; the second retires the whole backend.
    assert record.note_strike("vulkan", None) is False
    assert not record.is_out("vulkan", None)
    assert record.note_strike("vulkan", None) is True
    assert record.is_out("vulkan", None)
    assert record.is_out("vulkan", "NVIDIA RTX 4060")
    assert record.is_retired("vulkan", "NVIDIA RTX 4060")
    assert not record.is_out("cuda", None)
    assert not record.is_out("cuda", "NVIDIA RTX 4060")
