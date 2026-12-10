"""The commands the desktop shell runs, one process each.

    python -m cv_api.standalone prepare --payload P --data D
    python -m cv_api.standalone serve   --payload P --data D
    python -m cv_api.standalone proof   --payload P --data D
    python -m cv_api.standalone stop    --payload P --data D

A command that succeeds prints one line of JSON and exits 0. One that cannot finish prints a
stable code on stderr and exits 3; the shell shows a message for that code. Nothing printed
contains a password. `serve` runs until its owner writes STOP to its stdin or closes it.
"""

from __future__ import annotations

import argparse
import json
import msvcrt
import os
import sys
import traceback
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from cv_foundation.database import PersistenceError
from cv_foundation.server import serve as run_server
from cv_foundation.settings import Component, Profile, Settings, client_projection, load_settings

from cv_api.authentication import AuthenticationError
from cv_api.documents import DocumentStorageUnavailable
from cv_api.standalone import cluster, installation, journal, ports, runtime, secrets, upgrade
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout

REFUSED, FAILED = 3, 4


@dataclass(frozen=True)
class Ports:
    """The ports of the last run, tried again first."""

    postgres: int | None = None
    api: int | None = None


def read_ports(layout: Layout) -> Ports:
    try:
        raw = json.loads(layout.state.read_text(encoding="utf-8"))
        return Ports(
            raw["postgres"] if isinstance(raw.get("postgres"), int) else None,
            raw["api"] if isinstance(raw.get("api"), int) else None,
        )
    except (OSError, ValueError, AttributeError):
        # A missing or damaged file only loses the preference.
        return Ports()


def write_ports(layout: Layout, value: Ports) -> None:
    pending = layout.state.with_name("state.json.new")
    pending.write_text(json.dumps(asdict(value)) + "\n", encoding="utf-8")
    os.replace(pending, layout.state)


@contextmanager
def exclusive(layout: Layout, name: str, taken: str) -> Iterator[None]:
    """A lock file in the data folder, held until the block ends or the process dies."""
    try:
        handle = (layout.data / name).open("a+b")
    except OSError:
        raise StandaloneError("DATA_DIRECTORY_UNAVAILABLE") from None
    try:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            raise StandaloneError(taken) from None
        yield
    finally:
        handle.close()


def serving(layout: Layout) -> AbstractContextManager[None]:
    """Held by the API of this installation for as long as it runs: one API per data folder."""
    return exclusive(layout, "serve.lock", "API_ALREADY_RUNNING")


def owning(layout: Layout) -> AbstractContextManager[None]:
    """Held by `run` for its whole life. Only its holder may stop this installation's
    database: a second launch that is refused must leave the first one running."""
    return exclusive(layout, "run.lock", "ALREADY_RUNNING")


def prepare(layout: Layout) -> dict[str, Any]:
    layout.ensure()
    with serving(layout):
        # No API of this installation runs, so stored configuration may be brought up to date.
        cluster.discard_leftovers(layout)
        exists = cluster.initialized(layout)
        secrets.establish(layout.secrets, cluster_exists=exists)
        owner = secrets.owner(layout.secrets)
        if not exists:
            cluster.initialize(layout, owner.cluster_admin)
        cluster.require_supported(layout)
        saved = read_ports(layout)
        port = cluster.running_port(layout)
        if port is None:
            port = ports.choose(saved.postgres)
            cluster.start(layout, port)
        cluster.ensure_roles(
            port,
            owner.cluster_admin,
            {"cv_migrator": owner.migrator, "cv_runtime": secrets.runtime(layout.secrets)},
        )
        # An existing database about to get a newer schema is copied first; without the copy
        # the upgrade does not start.
        upgrade.before_migration(layout, port, owner)
        schema = installation.migrate(layout, port, owner.migrator)
        api = ports.choose(saved.api, frozenset({port}))
        settings = runtime.write(layout, api)
        store = runtime.check_documents(settings)
        # Before the API opens: what the journal holds and this database lacks (it was
        # restored, or lost its last rows) is erased, withdrawn or revoked here again.
        fence = journal.reconcile(layout, port, owner.cluster_admin, full=True)
        journal.remove_files(layout, store, fence.removed)
        state = installation.configure(layout, port, owner, settings)
        upgrade.retire(layout, port, owner)
        write_ports(layout, Ports(port, api))
    return {
        "state": state,
        "schema": schema,
        "api_origin": settings.network.api_origin,
        "client": client_projection(settings).model_dump(mode="json"),
        "warnings": [journal.REPAIRED] if fence.repaired else [],
    }


def settings_of(layout: Layout) -> Settings:
    try:
        return load_settings(layout.api_configuration, Profile.STANDALONE, Component.API)
    except (OSError, ValueError):
        raise StandaloneError("NOT_PREPARED") from None


def _postgres_port(layout: Layout) -> int:
    port = cluster.running_port(layout) if cluster.initialized(layout) else None
    if port is None:
        raise StandaloneError("NOT_PREPARED")
    return port


def serve(layout: Layout) -> dict[str, Any]:
    from cv_api.app import create_app

    settings = settings_of(layout)
    with serving(layout):
        os.environ[runtime.DATABASE_SECRET_ENV] = runtime.database_secret(
            settings, _postgres_port(layout), secrets.runtime(layout.secrets)
        )
        try:
            app = create_app(settings)
        except DocumentStorageUnavailable as error:
            raise StandaloneError(str(error)) from None
        except (PersistenceError, AuthenticationError) as error:
            raise StandaloneError(str(error)) from None
        except ValueError:
            # A manifest or policy file of the payload that cannot be read as what it must be.
            raise StandaloneError("PAYLOAD_INCOMPLETE") from None
        port = settings.network.api_binding.port

        def bound() -> None:
            # The shell trusts the API origin only after this line, from this process: a
            # program that took the port first cannot print it.
            print(json.dumps({"bound": port}), flush=True)

        try:
            run_server(app, settings, Component.API, owned_stdio=True, bound=bound)
        except OSError:
            raise StandaloneError("OWNED_PORT_UNAVAILABLE") from None
    return {"stopped": True}


def proof(layout: Layout) -> dict[str, Any]:
    settings = settings_of(layout)
    owner = secrets.owner(layout.secrets)
    return {"startup": installation.proof(layout, _postgres_port(layout), owner, settings)}


def stop(layout: Layout) -> dict[str, Any]:
    return {"stopped": cluster.stop(layout)}


def run(layout: Layout) -> None:
    from cv_api.standalone.supervisor import run as supervise

    supervise(layout)


def models_status(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import models

    return models.state(layout, verify=bool(OPTIONS.get("verify")))


def models_import(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import models

    folder = OPTIONS.get("source_folder")
    if not isinstance(folder, Path):
        raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
    return models.import_from(layout, folder)


def models_download(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import models

    mirror = OPTIONS.get("mirror")
    return models.download(layout, mirror if isinstance(mirror, str) else models.HUB)


def models_find(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import models

    return models.find_packs(layout)


OPTIONS: dict[str, object] = {}

COMMANDS: dict[str, Callable[[Layout], dict[str, Any] | None]] = {
    "prepare": prepare,
    "serve": serve,
    "proof": proof,
    "stop": stop,
    "run": run,
    "models-status": models_status,
    "models-import": models_import,
    "models-download": models_download,
    "models-find": models_find,
}


def main(arguments: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="cv_api.standalone")
    parser.add_argument("command", choices=sorted(COMMANDS))
    parser.add_argument("--payload", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--postgres-bin", type=Path)
    parser.add_argument("--from", dest="source_folder", type=Path)
    parser.add_argument("--verify", action="store_true")
    # A local test mirror of the model hub (tests only; the shell never passes it).
    parser.add_argument("--mirror", help=argparse.SUPPRESS)
    # How often `run` makes its periodic passes (tests only; the shell never passes it).
    parser.add_argument("--retire-seconds", type=float, help=argparse.SUPPRESS)
    args = parser.parse_args(arguments)
    OPTIONS.update(
        source_folder=args.source_folder,
        verify=args.verify,
        mirror=args.mirror,
        retire_seconds=args.retire_seconds,
    )
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    try:
        layout = Layout.of(args.payload, args.data, args.postgres_bin)
        result = COMMANDS[args.command](layout)
    except StandaloneError as error:
        print(error.code, file=sys.stderr, flush=True)
        return REFUSED
    except Exception:  # noqa: BLE001 - the shell needs one code; the cause goes to the log
        try:
            log = args.data.resolve() / "logs" / "standalone-error.log"
            log.parent.mkdir(parents=True, exist_ok=True)
            log.write_text(traceback.format_exc(), encoding="utf-8")
        except OSError:
            pass
        print("INTERNAL_ERROR", file=sys.stderr, flush=True)
        return FAILED
    if result is not None:
        print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0
