"""The model pack of the installed copy: status, import from a folder, download from the hub.

Two small synthetic "models" replace the real 2.7 GB files; a loopback HTTP server plays the
hub, with ranges, a broken transfer, a refusal and a redirect elsewhere.
"""

from __future__ import annotations

import hashlib
import http.server
import json
import os
import shutil
import sys
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from cv_api.standalone import models
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout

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
