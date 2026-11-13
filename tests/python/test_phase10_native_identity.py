"""Regression for actual missing-path process observations during native compilation."""

from pathlib import Path

import pytest

from scripts.phase10_native import capture_extension, shell_members


def test_unavailable_process_path_does_not_crash_or_establish_shell_identity() -> None:
    unavailable = {"pid": 42, "image_path": None, "in_owned_job": True}
    unknown = {"pid": 43, "in_owned_job": True}
    unrelated = {"pid": 44, "image_path": "C:/owned/cargo.exe", "in_owned_job": True}
    assert shell_members([unavailable, unknown, unrelated]) == []
    assert unavailable["image_path"] is None


def test_only_observed_shell_path_is_selected_without_dropping_other_observations() -> None:
    unavailable: dict[str, object] = {"pid": 42, "image_path": None, "in_owned_job": True}
    shell: dict[str, object] = {
        "pid": 45,
        "image_path": "C:/owned/agency-cv-shell.exe",
        "in_owned_job": True,
    }
    members: list[dict[str, object]] = [unavailable, shell]
    assert shell_members(members) == [shell]
    assert members == [unavailable, shell]


def test_actual_tool_capture_jpeg_is_preserved_as_jpeg() -> None:
    raw = Path("tests/fixtures/native-tool-capture.jpg").read_bytes()
    assert capture_extension(raw) == ".jpg"
    assert raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9")


@pytest.mark.parametrize("raw", [b"", b"not an image", b"\xff\xd8\xfftruncated"])
def test_incomplete_image_is_not_admitted(raw: bytes) -> None:
    with pytest.raises(ValueError, match="NATIVE_CAPTURE_FORMAT_UNSUPPORTED"):
        capture_extension(raw)
