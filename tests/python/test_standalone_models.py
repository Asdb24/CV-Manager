"""The model pack of the installed copy: status, import from a folder, download from the hub.

Two small synthetic "models" replace the real 2.7 GB files; a loopback HTTP server plays the
hub, with ranges, a broken transfer, a refusal and a redirect elsewhere.
"""

from __future__ import annotations

import errno
import hashlib
import http.server
import json
import os
import shutil
import sys
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from cv_api.ai_assessments import LOG_FOLDER
from cv_api.standalone import cli, models
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_worker.local_ai.devices import DEVICE_FILE, DeviceInUse, write_device_in_use

from scripts.standalone_payload import write_app

FILES = {"ai1": ("alpha-model.gguf", b"A" * 300_000), "ai2": ("beta model.gguf", b"B" * 200_000)}


@pytest.fixture
def layout(tmp_path: Path) -> Layout:
    payload = write_app(tmp_path / "payload")
    manifest = payload / "app" / "contracts" / "model-manifest.json"
    raw = json.loads(manifest.read_text(encoding="utf-8"))
    raw["assets"] = [a for a in raw["assets"] if a["role"] == "runtime"] + [
        {
            "role": role,
            "path": name,
            "bytes": len(body),
            "sha256": hashlib.sha256(body).hexdigest(),
        }
        for role, (name, body) in FILES.items()
    ]
    for role, (name, _) in FILES.items():
        raw["models"][role].update(file=name, repo=f"synthetic/{role}", revision="r" * 40)
    manifest.write_text(json.dumps(raw), encoding="utf-8")
    result = Layout.of(payload, tmp_path / "dữ liệu")
    result.ensure()
    return result


class Hub:
    """What the fake hub does with the next requests."""

    def __init__(self) -> None:
        self.break_first: set[str] = set()
        self.refuse = False
        self.redirect_to: str | None = None
        self.corrupt = False
        self.ranges: list[str] = []


@pytest.fixture
def hub() -> Iterator[tuple[str, Hub]]:
    behaviour = Hub()
    bodies = {name: body for name, body in FILES.values()}

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args: Any) -> None:
            pass

        def do_GET(self) -> None:  # noqa: N802 - the server's method name
            name = self.path.rsplit("/", 1)[-1].replace("%20", " ")
            if behaviour.refuse:
                self.send_error(403)
                return
            if behaviour.redirect_to:
                self.send_response(302)
                self.send_header("Location", behaviour.redirect_to)
                self.end_headers()
                return
            body = bodies[name] if not behaviour.corrupt else b"X" * len(bodies[name])
            start = 0
            wanted = self.headers.get("Range")
            if wanted:
                behaviour.ranges.append(wanted)
                start = int(wanted.removeprefix("bytes=").split("-")[0])
            part = body[start:]
            self.send_response(206 if start else 200)
            self.send_header("Content-Length", str(len(part)))
            self.end_headers()
            if name in behaviour.break_first:
                behaviour.break_first.discard(name)
                self.wfile.write(part[: len(part) // 2])
                self.wfile.flush()
                self.connection.close()
                return
            self.wfile.write(part)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}", behaviour
    finally:
        server.shutdown()


def states(layout: Layout) -> dict[str, str]:
    return {item["role"]: item["state"] for item in models.state(layout)["models"]}


def test_nothing_is_there_at_first(layout: Layout) -> None:
    result = models.state(layout)
    assert {item["state"] for item in result["models"]} == {"missing"}
    assert {item["license"] for item in result["models"]} == {"Apache-2.0", "lfm1.0"}
    assert result["device"] is None


def test_models_status_reports_last_device_or_null(layout: Layout) -> None:
    device_file = layout.ai_inputs / LOG_FOLDER / DEVICE_FILE
    assert models.state(layout)["device"] is None

    device_file.parent.mkdir(parents=True, exist_ok=True)
    device_file.write_text("{broken", encoding="utf-8")
    assert models.state(layout)["device"] is None

    # A GPU entry without a card name is invalid and treated as absent.
    device_file.write_text('{"backend":"vulkan","name":null}\n', encoding="utf-8")
    assert models.state(layout)["device"] is None

    write_device_in_use(
        device_file,
        DeviceInUse(backend="vulkan", name="NVIDIA GeForce RTX 4060 Laptop GPU"),
    )
    assert models.state(layout)["device"] == {
        "backend": "vulkan",
        "name": "NVIDIA GeForce RTX 4060 Laptop GPU",
    }

    write_device_in_use(device_file, DeviceInUse(backend="cpu", name=None))
    assert models.state(layout)["device"] == {"backend": "cpu", "name": None}


def test_wrong_size_model_files_are_reported_damaged(layout: Layout) -> None:
    first = layout.models / FILES["ai1"][0]
    second = layout.models / FILES["ai2"][0]
    first.write_bytes(FILES["ai1"][1][:-1])
    second.write_bytes(FILES["ai2"][1] + b"extra")
    assert states(layout) == {"ai1": "damaged", "ai2": "damaged"}
    verified = {item["role"]: item["state"] for item in models.state(layout, verify=True)["models"]}
    assert verified == {"ai1": "damaged", "ai2": "damaged"}
    # A 0-byte file on disk is still damaged; removing it makes it missing again.
    first.write_bytes(b"")
    second.unlink()
    assert states(layout) == {"ai1": "damaged", "ai2": "missing"}
    verified_again = {
        item["role"]: item["state"] for item in models.state(layout, verify=True)["models"]
    }
    assert verified_again == {"ai1": "damaged", "ai2": "missing"}


def test_state_reports_modified_ns_and_updates_when_file_is_replaced(layout: Layout) -> None:
    initial = {item["role"]: item["modified_ns"] for item in models.state(layout)["models"]}
    assert initial == {"ai1": None, "ai2": None}

    first = layout.models / FILES["ai1"][0]
    first.write_bytes(FILES["ai1"][1])
    os.utime(first, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
    after_write = {item["role"]: item["modified_ns"] for item in models.state(layout)["models"]}
    assert isinstance(after_write["ai1"], str)
    assert after_write["ai1"] == str(first.stat().st_mtime_ns)
    assert after_write["ai2"] is None

    first.write_bytes(FILES["ai1"][1])
    os.utime(first, ns=(1_700_000_005_000_000_000, 1_700_000_005_000_000_000))
    after_replace = {item["role"]: item["modified_ns"] for item in models.state(layout)["models"]}
    assert after_replace["ai1"] == str(first.stat().st_mtime_ns)
    assert after_replace["ai1"] != after_write["ai1"]


def test_import_from_a_folder_checks_size_and_digest(layout: Layout, tmp_path: Path) -> None:
    usb = tmp_path / "USB" / "Gói mô hình"
    usb.mkdir(parents=True)
    for name, body in FILES.values():
        (usb / name).write_bytes(body)
    models.import_from(layout, usb)
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}
    assert {item["state"] for item in models.state(layout, verify=True)["models"]} == {"ready"}
    assert not list(layout.models.glob("*.import"))


def test_a_wrong_or_missing_source_is_refused_before_copying(
    layout: Layout, tmp_path: Path
) -> None:
    usb = tmp_path / "USB"
    usb.mkdir()
    with pytest.raises(StandaloneError, match="^MODEL_SOURCE_NOT_FOUND$"):
        models.import_from(layout, usb)
    for name, body in FILES.values():
        (usb / name).write_bytes(body[:-1])
    with pytest.raises(StandaloneError, match="^MODEL_SOURCE_WRONG_SIZE$"):
        models.import_from(layout, usb)
    # Right size, wrong bytes: caught by the digest, and nothing is left behind.
    for name, body in FILES.values():
        (usb / name).write_bytes(b"Z" * len(body))
    with pytest.raises(StandaloneError, match="^MODEL_DIGEST_MISMATCH$"):
        models.import_from(layout, usb)
    assert sorted(p.name for p in layout.models.iterdir()) == []


def test_download_resumes_after_a_broken_transfer(layout: Layout, hub: tuple[str, Hub]) -> None:
    url, behaviour = hub
    name = FILES["ai1"][0]
    behaviour.break_first.add(name)
    with pytest.raises(StandaloneError, match="^MODEL_DOWNLOAD_FAILED$"):
        models.download(layout, url)
    partial = layout.models / (name + ".part")
    assert 0 < partial.stat().st_size < len(FILES["ai1"][1])
    assert models.state(layout)["models"][0]["partial_bytes"] == partial.stat().st_size
    models.download(layout, url)
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}
    assert behaviour.ranges == [f"bytes={len(FILES['ai1'][1]) // 2}-"]
    assert (layout.models / name).read_bytes() == FILES["ai1"][1]


def usb_with_every_model(tmp_path: Path) -> Path:
    usb = tmp_path / "USB"
    usb.mkdir()
    for name, body in FILES.values():
        (usb / name).write_bytes(body)
    return usb


def test_a_source_that_stops_being_readable_is_told_and_leaves_no_copy(
    layout: Layout,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    if sys.platform != "win32":
        pytest.skip("byte-range locks that stop a read are a Windows notion")
    import msvcrt

    usb = usb_with_every_model(tmp_path)
    monkeypatch.setattr(models, "CHUNK", 64 * 1024)
    # Another program holds bytes in the middle of the file: the read of the second block
    # fails as it does when a stick is pulled out or a sector is bad.
    with (usb / FILES["ai1"][0]).open("r+b", buffering=0) as held:
        held.seek(100_000)
        msvcrt.locking(held.fileno(), msvcrt.LK_NBLCK, 1000)
        payload = layout.contracts.parent.parent
        paths = ["--payload", str(payload), "--data", str(layout.data)]
        code = cli.main(["models-import", *paths, "--from", str(usb)])
    assert (code, capsys.readouterr().err.strip()) == (cli.REFUSED, "MODEL_SOURCE_UNREADABLE")
    assert list(layout.models.iterdir()) == []


class AlmostFull:
    """A file on a drive that has room for one block more."""

    def __init__(self, stream: Any, error: OSError) -> None:
        self.stream, self.error, self.room = stream, error, 1

    def __enter__(self) -> AlmostFull:
        return self

    def __exit__(self, *_: object) -> None:
        self.stream.close()

    def write(self, block: bytes) -> int:
        if not self.room:
            raise self.error
        self.room -= 1
        return int(self.stream.write(block))


@pytest.mark.parametrize(
    ("error", "code"),
    [
        # What a write through Python's file objects gives: errno alone, no winerror.
        (OSError(errno.ENOSPC, "No space left on device"), "MODEL_DISK_FULL"),
        (OSError(None, "disk full", None, 112), "MODEL_DISK_FULL"),
        (OSError(errno.EIO, "I/O error"), "MODEL_WRITE_FAILED"),
    ],
)
def test_a_failing_data_drive_is_not_told_as_a_lost_connection(
    layout: Layout,
    tmp_path: Path,
    hub: tuple[str, Hub],
    monkeypatch: pytest.MonkeyPatch,
    error: OSError,
    code: str,
) -> None:
    usb = usb_with_every_model(tmp_path)
    monkeypatch.setattr(models, "CHUNK", 64 * 1024)
    opened = Path.open

    def on_a_full_drive(path: Path, mode: str = "r", *args: Any, **options: Any) -> Any:
        stream = opened(path, mode, *args, **options)
        return AlmostFull(stream, error) if mode in {"wb", "ab"} else stream

    with monkeypatch.context() as full:
        full.setattr(Path, "open", on_a_full_drive)
        with pytest.raises(StandaloneError, match=f"^{code}$"):
            models.download(layout, hub[0])
        # What was received stays, for the next download to go on from.
        partial = layout.models / (FILES["ai1"][0] + ".part")
        assert partial.stat().st_size == models.CHUNK
        with pytest.raises(StandaloneError, match=f"^{code}$"):
            models.import_from(layout, usb)
        assert [path.name for path in layout.models.iterdir()] == [partial.name]
    models.download(layout, hub[0])
    assert hub[1].ranges == [f"bytes={models.CHUNK}-"]
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}


def test_download_refusals(layout: Layout, hub: tuple[str, Hub]) -> None:
    url, behaviour = hub
    behaviour.corrupt = True
    with pytest.raises(StandaloneError, match="^MODEL_DIGEST_MISMATCH$"):
        models.download(layout, url)
    assert not (layout.models / FILES["ai1"][0]).exists()
    behaviour.corrupt = False
    behaviour.refuse = True
    with pytest.raises(StandaloneError, match="^MODEL_NOT_AVAILABLE$"):
        models.download(layout, url)
    behaviour.refuse = False
    # A redirect anywhere but Hugging Face's own hosts is not followed.
    behaviour.redirect_to = "https://example.invalid/model.gguf"
    with pytest.raises(StandaloneError, match="^MODEL_REDIRECT_REFUSED$"):
        models.download(layout, url)
    assert states(layout) == {"ai1": "missing", "ai2": "missing"}


def test_a_file_damaged_in_place_is_replaced(
    layout: Layout, tmp_path: Path, hub: tuple[str, Hub], capsys: pytest.CaptureFixture[str]
) -> None:
    # Same size, other bytes: the size-only status says ready, so an import or a download must
    # check the digest before skipping a file, or a damaged model could never be repaired.
    for name, body in FILES.values():
        (layout.models / name).write_bytes(b"Z" * len(body))
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}
    usb = tmp_path / "USB"
    usb.mkdir()
    for name, body in FILES.values():
        (usb / name).write_bytes(body)
    capsys.readouterr()
    models.import_from(layout, usb)
    verified = models.state(layout, verify=True)["models"]
    assert [item["state"] for item in verified] == ["ready", "ready"]
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert {line["file"] for line in lines if line.get("stage") == "verify"} == {
        name for name, _ in FILES.values()
    }
    # A whole file is skipped; a damaged one is downloaded again.
    url, behaviour = hub
    damaged, body = FILES["ai2"]
    (layout.models / damaged).write_bytes(b"Z" * len(body))
    models.download(layout, url)
    assert (layout.models / damaged).read_bytes() == body
    assert [item["state"] for item in models.state(layout, verify=True)["models"]] == [
        "ready",
        "ready",
    ]


def test_leftovers_of_a_stopped_import_are_reclaimed_before_the_room_check(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A cancelled import leaves its .import copy; on a drive with just enough room the retry
    # must not count it as taken space, or every retry fails with MODEL_DISK_FULL.
    usb = tmp_path / "USB"
    usb.mkdir()
    for name, body in FILES.values():
        (usb / name).write_bytes(body)
        (layout.models / (name + ".import")).write_bytes(body[:1000])
    stale_part = layout.models / (FILES["ai1"][0] + ".part")
    stale_part.write_bytes(FILES["ai1"][1][:500])
    checked = models._room
    seen: list[list[str]] = []

    def room(target: Layout, needed: int) -> None:
        seen.append(sorted(p.name for p in target.models.glob("*.import")))
        checked(target, needed)

    monkeypatch.setattr(models, "_room", room)
    models.import_from(layout, usb)
    assert seen == [[]]
    # The unfinished download of a file now imported is gone too.
    assert not stale_part.exists()
    assert sorted(p.name for p in layout.models.iterdir()) == sorted(
        name for name, _ in FILES.values()
    )
    # A download also reclaims what a stopped import left; with every file whole it has
    # nothing to fetch and asks for no room.
    stale = layout.models / (FILES["ai2"][0] + ".import")
    stale.write_bytes(b"x")
    seen.clear()
    models.download(layout, "http://127.0.0.1:9")
    assert seen == []
    assert not stale.exists()


def test_an_unfinished_download_gives_its_room_to_an_import(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A drive with room for the two models and the margin, part of it held by a stopped
    # download: the import frees that part itself, so it must not answer MODEL_DISK_FULL.
    usb = tmp_path / "USB"
    usb.mkdir()
    for name, body in FILES.values():
        (usb / name).write_bytes(body)
    partial = layout.models / (FILES["ai1"][0] + ".part")
    partial.write_bytes(FILES["ai1"][1][:100_000])
    total = sum(len(body) for _, body in FILES.values())
    capacity = total + models.FREE_MARGIN + 50_000
    real = shutil.disk_usage(tmp_path)

    def usage(folder: Path) -> Any:
        used = sum(p.stat().st_size for p in Path(folder).iterdir())
        return real._replace(free=capacity - used)

    monkeypatch.setattr(shutil, "disk_usage", usage)
    models.import_from(layout, usb)
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}
    assert not partial.exists()
    # Too small even without the unfinished download: refused, and the download is kept.
    for name, _ in FILES.values():
        (layout.models / name).unlink()
    partial.write_bytes(FILES["ai1"][1][:100_000])
    capacity = total + models.FREE_MARGIN - 1
    with pytest.raises(StandaloneError, match="^MODEL_DISK_FULL$"):
        models.import_from(layout, usb)
    assert partial.exists()


def test_a_pack_on_a_substituted_drive_is_accepted_and_a_junction_refused(
    layout: Layout, tmp_path: Path
) -> None:
    if sys.platform != "win32":
        pytest.skip("drive letters and junctions are Windows notions")
    import _winapi
    import ctypes

    pack = tmp_path / "share" / models.PACK_FOLDER
    pack.mkdir(parents=True)
    for name, body in FILES.values():
        (pack / name).write_bytes(body)
    # Through a junction the files are refused: the pack must be the folder it seems to be.
    link = tmp_path / "link"
    _winapi.CreateJunction(str(pack), str(link))
    with pytest.raises(StandaloneError, match="^MODEL_SOURCE_NOT_FOUND$"):
        models.import_from(layout, link)
    # A substituted drive (as a mapped network drive) resolves to another spelling of the
    # same plain folder, and is accepted.
    letter = next((c for c in "QRSTUVW" if not Path(f"{c}:/").exists()), None)
    if letter is None:
        pytest.skip("no free drive letter")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    assert kernel.DefineDosDeviceW(0, f"{letter}:", str(pack.parent))  # what subst does
    try:
        drive = Path(f"{letter}:/")
        assert models.find_packs(layout, [drive]) == {"packs": [str(drive / models.PACK_FOLDER)]}
        models.import_from(layout, drive / models.PACK_FOLDER)
    finally:
        kernel.DefineDosDeviceW(2, f"{letter}:", None)  # DDD_REMOVE_DEFINITION
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}


def test_a_model_file_in_use_is_reported(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    usb = tmp_path / "USB"
    usb.mkdir()
    for name, body in FILES.values():
        (usb / name).write_bytes(body)

    def refuse(*_: Any) -> None:
        raise PermissionError("in use")

    monkeypatch.setattr(os, "replace", refuse)
    with pytest.raises(StandaloneError, match="^MODEL_FILE_IN_USE$"):
        models.import_from(layout, usb)


def test_a_pack_on_a_drive_is_found(layout: Layout, tmp_path: Path) -> None:
    drive = tmp_path / "usb-root"
    pack = drive / models.PACK_FOLDER
    pack.mkdir(parents=True)
    for name, body in FILES.values():
        (pack / name).write_bytes(body)
    elsewhere = tmp_path / "other-root"
    (elsewhere / models.PACK_FOLDER).mkdir(parents=True)
    found = models.find_packs(layout, [drive, elsewhere, tmp_path / "no-such-drive"])
    assert found == {"packs": [str(pack)]}


def test_the_commands_answer_in_json(
    layout: Layout, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    from cv_api.standalone import cli

    common = ["--payload", str(layout.payload), "--data", str(layout.data)]
    assert cli.main(["models-status", *common]) == 0
    status = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert [item["state"] for item in status["models"]] == ["missing", "missing"]
    assert cli.main(["models-import", *common, "--from", str(tmp_path / "nowhere")]) == 3
    assert capsys.readouterr().err.strip() == "MODEL_SOURCE_NOT_FOUND"


def test_scan_finds_deep_renamed_files_across_drives_and_skips_home_on_drive_pass(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    home = tmp_path / "home"
    home.mkdir()
    drive_a = tmp_path / "drive-a"
    drive_b = tmp_path / "drive-b"
    first = drive_a / "ollama" / "blobs" / "sha256-renamed-alpha"
    second = drive_b / "lmstudio" / "cache" / "completely-different.bin"
    first.parent.mkdir(parents=True)
    second.parent.mkdir(parents=True)
    first.write_bytes(FILES["ai1"][1])
    second.write_bytes(FILES["ai2"][1])

    result = models.scan(layout, roots=[drive_a, drive_b], home=home)
    assert result["found"] == [
        {"role": "ai1", "path": str(first)},
        {"role": "ai2", "path": str(second)},
    ]
    assert result["folders"] > 0

    # A home folder inside one of the scanned drives is walked in step 2 and skipped in step 3.
    nested_home = drive_a / "user-home"
    (nested_home / "downloads").mkdir(parents=True)
    seen: list[str] = []
    real_scandir = os.scandir

    def recording_scandir(path: Any = ".") -> Any:
        seen.append(os.path.normcase(os.path.normpath(os.path.abspath(path))))
        return real_scandir(path)

    monkeypatch.setattr(os, "scandir", recording_scandir)
    first.unlink()
    second.unlink()
    empty = models.scan(layout, roots=[drive_a], home=nested_home)
    assert empty["found"] == []
    home_key = os.path.normcase(os.path.normpath(os.path.abspath(nested_home)))
    assert seen.count(home_key) == 1

    # Step 1 finds a CV-Manager-models pack at a drive root without walking folders.
    pack = drive_b / models.PACK_FOLDER
    pack.mkdir(parents=True)
    for name, body in FILES.values():
        (pack / name).write_bytes(body)
    packed = models.scan(layout, roots=[drive_b], home=home)
    assert packed == {
        "found": [
            {"role": "ai1", "path": str(pack / FILES["ai1"][0])},
            {"role": "ai2", "path": str(pack / FILES["ai2"][0])},
        ],
        "folders": 0,
    }


def test_scan_ignores_matching_names_with_wrong_size(layout: Layout, tmp_path: Path) -> None:
    home = tmp_path / "home"
    home.mkdir()
    drive = tmp_path / "drive"
    downloads = drive / "downloads"
    downloads.mkdir(parents=True)
    (downloads / FILES["ai1"][0]).write_bytes(FILES["ai1"][1][:-1])
    (downloads / FILES["ai2"][0]).write_bytes(FILES["ai2"][1] + b"x")

    result = models.scan(layout, roots=[drive], home=home)
    assert result["found"] == []
    assert result["folders"] >= 2


def test_scan_passes_over_unfinished_downloads(layout: Layout, tmp_path: Path) -> None:
    # Some tools reserve the full size before the content is there.
    home = tmp_path / "home"
    blobs = home / ".ollama" / "models" / "blobs"
    blobs.mkdir(parents=True)
    size = len(FILES["ai1"][1])
    (blobs / "sha256-0a-partial").write_bytes(bytes(size))
    (blobs / "model.gguf.CRDOWNLOAD").write_bytes(bytes(size))
    (blobs / "aria.gguf").write_bytes(bytes(size))
    (blobs / "aria.gguf.aria2").write_bytes(b"control")
    drive = tmp_path / "drive"
    drive.mkdir()
    good = drive / "good.gguf"
    good.write_bytes(FILES["ai1"][1])

    result = models.scan(layout, roots=[drive], home=home)
    assert result["found"] == [{"role": "ai1", "path": str(good)}]


def test_scan_skips_app_data_and_root_system_folders_but_not_nested_windows(
    layout: Layout, tmp_path: Path
) -> None:
    home = tmp_path / "home"
    home.mkdir()
    drive = tmp_path / "drive"
    nested_layout = Layout.of(layout.payload, drive / "app-data")
    nested_layout.ensure()

    # Inside layout.data and inside system folders directly under a drive root: all skipped
    # regardless of letter case.
    (nested_layout.data / "backups").mkdir(parents=True, exist_ok=True)
    (nested_layout.data / "backups" / "from-data.bin").write_bytes(FILES["ai1"][1])
    (drive / "WINDOWS").mkdir(parents=True)
    (drive / "WINDOWS" / "from-root-windows.bin").write_bytes(FILES["ai1"][1])
    (drive / "$recycle.bin").mkdir(parents=True)
    (drive / "$recycle.bin" / "from-recycle.bin").write_bytes(FILES["ai2"][1])
    (drive / "System Volume Information").mkdir(parents=True)
    (drive / "System Volume Information" / "from-svi.bin").write_bytes(FILES["ai2"][1])

    assert models.scan(nested_layout, roots=[drive], home=home)["found"] == []

    # A folder named "Windows" nested deeper inside a drive is NOT skipped.
    nested = drive / "archive" / "Windows" / "kept-model.bin"
    nested.parent.mkdir(parents=True)
    nested.write_bytes(FILES["ai2"][1])
    assert models.scan(nested_layout, roots=[drive], home=home)["found"] == [
        {"role": "ai2", "path": str(nested)}
    ]


def test_scan_skips_junctions(layout: Layout, tmp_path: Path) -> None:
    if sys.platform != "win32":
        pytest.skip("junctions are a Windows notion")
    import _winapi

    home = tmp_path / "home"
    home.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    hidden = outside / "via-junction.bin"
    hidden.write_bytes(FILES["ai1"][1])
    drive = tmp_path / "drive"
    drive.mkdir()
    _winapi.CreateJunction(str(outside), str(drive / "link"))

    assert models.scan(layout, roots=[drive], home=home)["found"] == []
    # Without the junction, scanning `outside` directly finds the exact same file.
    assert models.scan(layout, roots=[outside], home=home)["found"] == [
        {"role": "ai1", "path": str(hidden)}
    ]


def test_scan_skips_cloud_only_files(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert not models._cloud_only(SimpleNamespace())
    assert not models._cloud_only(SimpleNamespace(st_file_attributes=0))
    assert not models._cloud_only(SimpleNamespace(st_file_attributes=0x20))
    for flag in (0x1000, 0x40000, 0x400000, 0x20 | 0x400000):
        assert models._cloud_only(SimpleNamespace(st_file_attributes=flag))

    home = tmp_path / "home"
    home.mkdir()
    drive = tmp_path / "drive"
    cloud = drive / "OneDrive" / "cloud-only.bin"
    local = drive / "local" / "on-disk.bin"
    cloud.parent.mkdir(parents=True)
    local.parent.mkdir(parents=True)
    cloud.write_bytes(FILES["ai1"][1])
    local.write_bytes(FILES["ai2"][1])

    def fake_cloud_only(info: object) -> bool:
        size = getattr(info, "st_size", 0)
        return isinstance(size, int) and size == len(FILES["ai1"][1])

    monkeypatch.setattr(models, "_cloud_only", fake_cloud_only)
    result = models.scan(layout, roots=[drive], home=home)
    assert result["found"] == [{"role": "ai2", "path": str(local)}]


def test_scan_continues_past_unreadable_folder(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    home = tmp_path / "home"
    home.mkdir()
    drive = tmp_path / "drive"
    locked = drive / "locked"
    readable = drive / "readable"
    locked.mkdir(parents=True)
    readable.mkdir(parents=True)
    target = readable / "found-elsewhere.bin"
    target.write_bytes(FILES["ai1"][1])

    real_scandir = os.scandir
    denied: list[Path] = []

    def scandir_with_denial(path: Any = ".") -> Any:
        if Path(path) == locked:
            denied.append(Path(path))
            raise PermissionError("access denied")
        return real_scandir(path)

    monkeypatch.setattr(os, "scandir", scandir_with_denial)
    result = models.scan(layout, roots=[drive], home=home)
    assert denied == [locked]
    assert result["found"] == [{"role": "ai1", "path": str(target)}]


def test_scan_skips_installed_models_and_walks_nothing_when_all_ready(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    home = tmp_path / "home"
    home.mkdir()
    drive = tmp_path / "drive"
    drive.mkdir()
    (drive / "copy-ai1.bin").write_bytes(FILES["ai1"][1])
    second = drive / "copy-ai2.bin"
    second.write_bytes(FILES["ai2"][1])

    # Only ai1 is installed: scan looks for ai2 only.
    (layout.models / FILES["ai1"][0]).write_bytes(FILES["ai1"][1])
    result = models.scan(layout, roots=[drive], home=home)
    assert result["found"] == [{"role": "ai2", "path": str(second)}]

    # Both installed: scan returns immediately without touching os.scandir.
    (layout.models / FILES["ai2"][0]).write_bytes(FILES["ai2"][1])

    def fail_scandir(*_: Any, **__: Any) -> Any:
        raise AssertionError("scan must not walk any folder when all models are ready")

    monkeypatch.setattr(os, "scandir", fail_scandir)
    assert models.scan(layout, roots=[drive], home=home) == {"found": [], "folders": 0}


def test_scan_skips_damaged_models_and_walks_nothing_when_none_missing(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    home = tmp_path / "home"
    home.mkdir()
    drive = tmp_path / "drive"
    drive.mkdir()
    (drive / "copy-ai1.bin").write_bytes(FILES["ai1"][1])
    second = drive / "copy-ai2.bin"
    second.write_bytes(FILES["ai2"][1])

    # ai1 is damaged (wrong size), ai2 is missing: scan looks only for ai2.
    (layout.models / FILES["ai1"][0]).write_bytes(FILES["ai1"][1][:-1])
    result = models.scan(layout, roots=[drive], home=home)
    assert result["found"] == [{"role": "ai2", "path": str(second)}]

    # ai1 is still damaged while ai2 is ready: no missing model left, so nothing is walked.
    (layout.models / FILES["ai2"][0]).write_bytes(FILES["ai2"][1])

    def fail_scandir(*_: Any, **__: Any) -> Any:
        raise AssertionError("scan must not walk any folder when no model is missing")

    monkeypatch.setattr(os, "scandir", fail_scandir)
    assert models.scan(layout, roots=[drive], home=home) == {"found": [], "folders": 0}


def test_scan_progress_reports_only_drive_name(
    layout: Layout,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    home = tmp_path / "secret-user-home"
    (home / "private-documents").mkdir(parents=True)
    drive = tmp_path / "secret-drive"
    for index in range(3):
        (drive / f"secret-sub-{index}" / "deep-folder").mkdir(parents=True)

    # Exact binary fractions: 1 report at start of home, 1 at start of drive, 2 throttled mid-drive.
    ticks = iter([10.0, 10.125, 10.25, 10.375, 10.5, 11.0, 11.125, 11.25, 11.375, 11.5, 11.625])

    def advancing_clock() -> float:
        return next(ticks, 20.0)

    monkeypatch.setattr(time, "monotonic", advancing_clock)
    capsys.readouterr()
    models.scan(layout, roots=[drive], home=home)
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]

    expected_place = Path(os.path.abspath(drive)).anchor
    assert len(lines) == 4
    for line in lines:
        assert set(line) == {"event", "place", "folders", "found"}
        assert line["event"] == "progress"
        assert line["place"] == expected_place
        assert "secret" not in line["place"]
        assert "private" not in line["place"]
        assert str(tmp_path) not in line["place"]
        assert isinstance(line["folders"], int)
        assert isinstance(line["found"], int)


def test_import_files_partial_renamed_invalid_and_corrupt(layout: Layout, tmp_path: Path) -> None:
    src = tmp_path / "sources"
    src.mkdir()
    one = src / "completely-renamed-one.bin"
    two = src / "completely-renamed-two.bin"
    one.write_bytes(FILES["ai1"][1])
    two.write_bytes(FILES["ai2"][1])

    with pytest.raises(StandaloneError, match="^MODEL_SOURCE_NOT_FOUND$"):
        models.import_files(layout, {})
    with pytest.raises(StandaloneError, match="^MODEL_SOURCE_NOT_FOUND$"):
        models.import_files(layout, {"unknown": one})

    # One model only: the other remains missing, target gets the manifest filename.
    models.import_files(layout, {"ai1": one})
    assert states(layout) == {"ai1": "ready", "ai2": "missing"}
    assert (layout.models / FILES["ai1"][0]).read_bytes() == FILES["ai1"][1]
    assert one.read_bytes() == FILES["ai1"][1]

    # Source equal to the destination file itself is refused without overwriting it.
    target_one = layout.models / FILES["ai1"][0]
    with pytest.raises(StandaloneError, match="^MODEL_SOURCE_NOT_FOUND$"):
        models.import_files(layout, {"ai1": target_one})
    assert target_one.read_bytes() == FILES["ai1"][1]

    # Right size, wrong bytes: refused with MODEL_DIGEST_MISMATCH and original file stays intact.
    bad_bytes = b"Z" * len(FILES["ai2"][1])
    bad_two = src / "bad-ai2.bin"
    bad_two.write_bytes(bad_bytes)
    with pytest.raises(StandaloneError, match="^MODEL_DIGEST_MISMATCH$"):
        models.import_files(layout, {"ai2": bad_two})
    assert states(layout) == {"ai1": "ready", "ai2": "missing"}
    assert not list(layout.models.glob("*.import"))
    assert bad_two.read_bytes() == bad_bytes

    # Both models with arbitrary source filenames.
    target_one.unlink()
    models.import_files(layout, {"ai1": one, "ai2": two})
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}
    assert [item["state"] for item in models.state(layout, verify=True)["models"]] == [
        "ready",
        "ready",
    ]
    assert one.read_bytes() == FILES["ai1"][1]
    assert two.read_bytes() == FILES["ai2"][1]


def test_a_wrong_file_does_not_keep_the_other_model_out(layout: Layout, tmp_path: Path) -> None:
    bad = tmp_path / "bad.bin"
    bad.write_bytes(b"Z" * len(FILES["ai1"][1]))
    good = tmp_path / "good.bin"
    good.write_bytes(FILES["ai2"][1])
    with pytest.raises(StandaloneError, match="^MODEL_DIGEST_MISMATCH$"):
        models.import_files(layout, {"ai1": bad, "ai2": good})
    assert states(layout) == {"ai1": "missing", "ai2": "ready"}
    assert not list(layout.models.glob("*.import"))


def test_cli_models_import_files_and_scan(
    layout: Layout,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    from cv_api.standalone import cli

    assert "models-find" not in cli.COMMANDS
    common = ["--payload", str(layout.payload), "--data", str(layout.data)]

    folder = tmp_path / "dir=with=equals"
    folder.mkdir()
    src = folder / "model=v1.gguf"
    src.write_bytes(FILES["ai1"][1])

    assert cli.main(["models-import-files", *common, "--file", f"ai1={src}"]) == 0
    imported = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert {item["role"]: item["state"] for item in imported["models"]} == {
        "ai1": "ready",
        "ai2": "missing",
    }

    for bad_args in [
        [],
        ["--file", "ai1"],
        ["--file", f"={src}"],
        ["--file", "ai1="],
        ["--file", f"ai1={src}", "--file", f"ai1={src}"],
    ]:
        assert cli.main(["models-import-files", *common, *bad_args]) == 3
        assert capsys.readouterr().err.strip() == "MODEL_SOURCE_NOT_FOUND"

    # Never touch real drives when exercising the models-scan CLI entry point.
    def fake_scan(_layout: Layout) -> dict[str, Any]:
        return {"found": [{"role": "ai2", "path": str(src)}], "folders": 3}

    monkeypatch.setattr(models, "scan", fake_scan)
    assert cli.main(["models-scan", *common]) == 0
    scanned = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert scanned == {"found": [{"role": "ai2", "path": str(src)}], "folders": 3}


def test_locked_partial_cleanup_does_not_abort_importing_the_second_model(
    layout: Layout, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    usb = usb_with_every_model(tmp_path)
    locked_part = layout.models / (FILES["ai1"][0] + ".part")
    locked_part.write_bytes(FILES["ai1"][1][:1024])
    real_unlink = Path.unlink

    def refuse_part(path: Path, *args: Any, **kwargs: Any) -> None:
        if path == locked_part:
            raise PermissionError("held by antivirus")
        real_unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", refuse_part)
    models.import_from(layout, usb)
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}


def test_locked_or_vanished_model_during_digest_is_reported_cleanly(
    layout: Layout,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    first_name, first_body = FILES["ai1"]
    target = layout.models / first_name
    target.write_bytes(first_body)
    first_model = models.manifest(layout)[0]

    def locked_digest(*_: Any, **__: Any) -> str:
        raise PermissionError("locked")

    with monkeypatch.context() as patch:
        patch.setattr(models, "digest", locked_digest)
        with pytest.raises(StandaloneError, match="^MODEL_FILE_IN_USE$"):
            models.state(layout, verify=True)
        with pytest.raises(StandaloneError, match="^MODEL_FILE_IN_USE$"):
            models.intact(layout, first_model)
        pending = layout.models / (first_name + ".import")
        pending.write_bytes(first_body)
        with pytest.raises(StandaloneError, match="^MODEL_FILE_IN_USE$"):
            models._finish(first_model, pending, target)
        pending.unlink()
        common = ["--payload", str(layout.payload), "--data", str(layout.data)]
        assert cli.main(["models-status", "--verify", *common]) == cli.REFUSED
        assert capsys.readouterr().err.strip() == "MODEL_FILE_IN_USE"

    def vanished_digest(*_: Any, **__: Any) -> str:
        raise FileNotFoundError("removed mid-check")

    with monkeypatch.context() as patch:
        patch.setattr(models, "digest", vanished_digest)
        verified = {
            item["role"]: (item["state"], item["modified_ns"])
            for item in models.state(layout, verify=True)["models"]
        }
        assert verified["ai1"] == ("missing", None)
        assert models.intact(layout, first_model) is False


def test_locked_stale_import_does_not_block_download_or_mask_import_errors(
    layout: Layout,
    tmp_path: Path,
    hub: tuple[str, Hub],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    locked_import = layout.models / (FILES["ai1"][0] + ".import")
    locked_import.write_bytes(b"stale")
    real_unlink = Path.unlink

    def refuse_import(path: Path, *args: Any, **kwargs: Any) -> None:
        if path == locked_import:
            raise PermissionError("held by antivirus")
        real_unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", refuse_import)

    # Download ignores the locked .import leftover and completes both models.
    models.download(layout, hub[0])
    assert states(layout) == {"ai1": "ready", "ai2": "ready"}

    # During import_from, a locked .import cleanup must not mask MODEL_DISK_FULL from _store.
    for name, _ in FILES.values():
        (layout.models / name).unlink()
    usb = usb_with_every_model(tmp_path)

    def fail_disk_full(*_: Any, **__: Any) -> int:
        raise StandaloneError("MODEL_DISK_FULL")

    with monkeypatch.context() as patch:
        patch.setattr(models, "_store", fail_disk_full)
        with pytest.raises(StandaloneError, match="^MODEL_DISK_FULL$"):
            models.import_from(layout, usb)

    # If opening the locked .import file for writing fails with PermissionError,
    # _store maps it to MODEL_FILE_IN_USE rather than MODEL_WRITE_FAILED.
    real_open = Path.open

    def refuse_open(path: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        if path == locked_import and mode in {"wb", "ab"}:
            raise PermissionError("held by antivirus")
        return real_open(path, mode, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "open", refuse_open)
        with pytest.raises(StandaloneError, match="^MODEL_FILE_IN_USE$"):
            models.import_from(layout, usb)
