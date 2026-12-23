"""The parts of the installed runtime that need no PostgreSQL."""

from __future__ import annotations

import json
import os
import socket
import subprocess
from pathlib import Path

import pytest
from cv_api.standalone import ansi, cli, cluster, ports, runtime, secrets
from cv_api.standalone.ansi import ansi_safe
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.startup import Ports, read_ports, serving, write_ports
from cv_api.standalone.tool_log import tool_environment
from cv_foundation.settings import Profile, client_projection

from scripts.standalone_payload import write_app
from scripts.windows_access import allowed, icacls, inherit_again

VIETNAMESE = "Người dùng thử"


@pytest.fixture
def layout(tmp_path: Path) -> Layout:
    result = Layout.of(write_app(tmp_path / "payload"), tmp_path / VIETNAMESE / "dữ liệu")
    result.ensure()
    return result


def test_a_payload_without_its_files_is_refused(tmp_path: Path) -> None:
    (tmp_path / "payload").mkdir()
    with pytest.raises(StandaloneError, match="^PAYLOAD_INCOMPLETE$"):
        Layout.of(tmp_path / "payload", tmp_path / "data")


def test_a_data_folder_made_before_the_runtime_is_closed_with_what_it_holds(
    tmp_path: Path,
) -> None:
    # The shell makes the data folder for its web view before the runtime first runs, and an
    # earlier version left its folders as it found them: with the list of the folder above,
    # which names more than this account.
    data = tmp_path / VIETNAMESE / "dữ liệu"
    data.mkdir(parents=True)
    inherit_again(data)
    layout = Layout.of(write_app(tmp_path / "payload"), data)
    scanned = layout.documents / "a" / "cv.pdf"
    scanned.parent.mkdir(parents=True)
    scanned.write_bytes(b"%PDF")
    table = layout.cluster / "base" / "1"
    table.parent.mkdir(parents=True)
    table.write_bytes(b"row")
    # A file copied back with its own list, and one that blocks what its folder hands down.
    copied, sealed_off = layout.documents / "a" / "copied.pdf", layout.models / "m.gguf"
    for path in [copied, sealed_off]:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")
    icacls(str(copied), "/grant", "*S-1-5-32-544:R")
    icacls(str(sealed_off), "/inheritance:r", "/grant:r", "*S-1-5-32-544:F", "*S-1-5-18:F")
    library = layout.gpu_runtime("cuda") / "ggml-cuda.dll"
    library.parent.mkdir()
    library.write_bytes(b"MZ")
    page = data / "EBWebView" / "Local State"
    page.parent.mkdir()
    page.write_text("{}", encoding="utf-8")
    opened = [data, layout.documents, scanned, layout.cluster, table, copied, sealed_off, library]
    assert all(len(allowed(path)) > 1 for path in opened)
    shell = allowed(page)

    layout.ensure()

    made = [layout.secrets, layout.logs, layout.temporary, layout.api_configuration.parent]
    layout.state.write_text("{}", encoding="utf-8")
    for path in [*opened, *made, layout.state]:
        assert len(allowed(path)) == 1, path
    # The web view's folder keeps its lists: WebView2 adds entries of its own in there.
    assert allowed(page) == shell

    # A second start finds nothing to change and nothing in its way.
    layout.ensure()
    assert scanned.read_bytes() == b"%PDF" and table.read_bytes() == b"row"


def test_secrets_are_sealed_and_made_once(layout: Layout) -> None:
    secrets.establish(layout.secrets, cluster_exists=False)
    owner, runtime_password = secrets.owner(layout.secrets), secrets.runtime(layout.secrets)
    assert len({owner.cluster_admin, owner.migrator, runtime_password}) == 3
    for name in (secrets.OWNER, secrets.RUNTIME):
        sealed = (layout.secrets / name).read_bytes()
        for password in (owner.cluster_admin, owner.migrator, runtime_password):
            assert password.encode() not in sealed
    secrets.establish(layout.secrets, cluster_exists=True)
    assert secrets.owner(layout.secrets) == owner
    assert owner.migrator not in repr(owner)


def test_an_interrupted_first_run_is_redone_but_a_cluster_never_gets_new_passwords(
    layout: Layout,
) -> None:
    secrets.establish(layout.secrets, cluster_exists=False)
    first = secrets.owner(layout.secrets)
    (layout.secrets / secrets.RUNTIME).unlink()
    with pytest.raises(StandaloneError, match="^SECRETS_MISSING$"):
        secrets.establish(layout.secrets, cluster_exists=True)
    secrets.establish(layout.secrets, cluster_exists=False)
    assert secrets.owner(layout.secrets) != first


def test_a_secret_that_is_not_ours_is_unreadable(layout: Layout) -> None:
    (layout.secrets / secrets.OWNER).write_bytes(b"not sealed by this user")
    with pytest.raises(StandaloneError, match="^SECRETS_UNREADABLE$"):
        secrets.owner(layout.secrets)
    (layout.secrets / secrets.RUNTIME).write_bytes(secrets.seal(json.dumps({"x": "y"}).encode()))
    with pytest.raises(StandaloneError, match="^SECRETS_UNREADABLE$"):
        secrets.runtime(layout.secrets)


def test_the_last_port_is_kept_while_it_is_free() -> None:
    port = ports.choose(None)
    assert ports.LOWEST <= port <= ports.HIGHEST and ports.choose(port) == port
    assert ports.choose(port, frozenset({port})) != port
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as taken:
        taken.bind(("127.0.0.1", port))
        assert ports.choose(port) != port
    # A port outside the range is never trusted, even when free.
    assert ports.choose(80) != 80


def test_the_port_preference_survives_and_a_damaged_file_only_loses_it(layout: Layout) -> None:
    assert read_ports(layout) == Ports()
    write_ports(layout, Ports(21001, 21002))
    assert read_ports(layout) == Ports(21001, 21002)
    layout.state.write_text("{", encoding="utf-8")
    assert read_ports(layout) == Ports()


def test_postgresql_gets_an_ascii_path_for_a_vietnamese_folder(layout: Layout) -> None:
    safe = ansi_safe(layout.data / "pg.new")
    assert safe.isascii() and safe.endswith("pg.new")
    assert Path(safe).parent.samefile(layout.data)
    assert ansi_safe(Path("C:/Windows/System32")) == str(Path("C:/Windows/System32"))


def test_a_volume_without_short_names_takes_what_the_code_page_holds(
    layout: Layout, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ansi, "_short", lambda path: path)
    # Code pages 1252 and 1258 both hold this letter, and neither holds the other name.
    held = layout.data.parent.parent / "Bé"
    held.mkdir()
    assert ansi_safe(held / "pg") == str(held / "pg")
    with pytest.raises(StandaloneError, match="^PATH_NOT_SUPPORTED_BY_POSTGRESQL$"):
        ansi_safe(layout.data)


def test_the_pid_file_of_such_a_folder_is_read(
    layout: Layout, monkeypatch: pytest.MonkeyPatch
) -> None:
    layout.cluster.mkdir()
    lines = "4242\nC:/Bé/pg\n1790000000\n21125\n\n127.0.0.1\n"
    (layout.cluster / "postmaster.pid").write_bytes(lines.encode("mbcs"))
    running = subprocess.CompletedProcess[bytes]([], cluster.RUNNING)
    monkeypatch.setattr(Layout, "tool", lambda self, name: self.payload / name)
    monkeypatch.setattr(subprocess, "run", lambda *_, **__: running)
    assert cluster.running_port(layout) == 21125


def test_the_run_configuration_is_absolute_valid_and_holds_no_secret(layout: Layout) -> None:
    settings = runtime.write(layout, 21127)
    assert settings.profile is Profile.STANDALONE and settings.realm == "local"
    assert settings.network.api_origin == "http://127.0.0.1:21127"
    assert settings.network.api_binding.port == 21127
    written = json.loads(layout.api_configuration.read_text(encoding="utf-8"))
    dependencies = written["dependencies"]
    for key in [
        "document_root",
        "temporary_root",
        "authentication_policy_file",
        "model_manifest",
        "model_root",
        "runtime_root",
    ]:
        assert Path(dependencies[key]).is_absolute(), key
    for backend in dependencies["gpu_backends"].values():
        assert Path(backend["runtime_root"]).is_absolute()
        assert Path(backend["model_manifest"]).is_file()
    assert Path(written["rubric_assistant"]["manifest"]).is_file()
    assert Path(dependencies["document_root"]) == layout.documents
    # Mutable data never points into the payload, and the payload's files never into the data.
    assert layout.payload not in Path(dependencies["model_root"]).parents
    assert layout.data not in Path(dependencies["model_manifest"]).parents
    assert "password" not in layout.api_configuration.read_text(encoding="utf-8")
    client = client_projection(settings)
    assert client.release_kind == "installed" and client.api_origin == settings.network.api_origin
    secret = json.loads(runtime.database_secret(settings, 21432, "p"))
    assert (secret["user"], secret["host"], secret["port"]) == ("cv_runtime", "127.0.0.1", 21432)


def test_the_postgresql_settings_of_the_windows_account_reach_no_command(
    layout: Layout, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # Set for another PostgreSQL on this computer; libpq would apply them to this one.
    account = {
        "PGSSLMODE": "require",
        "PGSERVICE": "mydb",
        "PGOPTIONS": "-c search_path=other",
        "PGCLIENTENCODING": "WIN1258",
        "PGPASSWORD": "of the other server",
    }
    for name, value in account.items():
        monkeypatch.setenv(name, value)

    def stop(_: Layout) -> dict[str, object]:
        return {
            "own": [name for name in os.environ if name.startswith("PG")],
            "list": [name for name in tool_environment() if name.startswith("PG")],
            "dump": {k: v for k, v in tool_environment("s").items() if k.startswith("PG")},
        }

    monkeypatch.setitem(cli.COMMANDS, "stop", stop)
    payload = str(layout.contracts.parent.parent)
    assert cli.main(["stop", "--payload", payload, "--data", str(layout.data)]) == 0
    assert json.loads(capsys.readouterr().out) == {
        "own": [],
        "list": [],
        "dump": {"PGPASSWORD": "s", "PGREQUIREAUTH": "scram-sha-256", "PGCONNECT_TIMEOUT": "10"},
    }


def test_one_api_per_data_folder(layout: Layout) -> None:
    with serving(layout):
        with pytest.raises(StandaloneError, match="^API_ALREADY_RUNNING$"):
            with serving(layout):
                pass
    with serving(layout):
        pass
