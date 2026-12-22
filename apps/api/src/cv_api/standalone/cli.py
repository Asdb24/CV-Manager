"""The commands the desktop shell runs, one process each.

    python -m cv_api.standalone prepare --payload P --data D
    python -m cv_api.standalone serve   --payload P --data D
    python -m cv_api.standalone proof   --payload P --data D
    python -m cv_api.standalone stop    --payload P --data D

    python -m cv_api.standalone backup          --to FOLDER          (also while the app runs)
    python -m cv_api.standalone backup-inspect  --from FOLDER [--verify] [--pre-upgrade]
    python -m cv_api.standalone restore         --from BACKUP | --pre-upgrade | --pending
                                                [--request] [--accept-unsynced-journal]
    python -m cv_api.standalone recover-secrets

A command that succeeds prints one line of JSON and exits 0; `backup` and `restore` print
progress lines before it. One that cannot finish prints a stable code on stderr and exits 3;
the shell shows a message for that code. Nothing printed contains a password. `serve` runs
until its owner writes STOP to its stdin or closes it.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cv_foundation import safe_logging
from cv_foundation.database import PersistenceError
from cv_foundation.server import serve as run_server
from cv_foundation.settings import Component, Profile, Settings, client_projection, load_settings

from cv_api.authentication import AuthenticationError
from cv_api.documents import DocumentStorageUnavailable
from cv_api.standalone import (
    cluster,
    events,
    installation,
    journal,
    restore,
    runtime,
    secrets,
    startup,
    upgrade,
)
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.startup import Ports, serving, write_ports

REFUSED, FAILED = 3, 4


def prepare(layout: Layout) -> dict[str, Any]:
    layout.ensure()
    with serving(layout):
        return prepare_locked(layout)


def prepare_locked(layout: Layout) -> dict[str, Any]:
    """Everything `prepare` does once no API of this installation runs, so that stored
    configuration may be brought up to date."""
    # A restore that stopped half-way is finished or undone before anything else reads the
    # data: a damaged cluster it replaced is put back before the cluster starts, and an
    # unconfirmed swap is undone before `ensure_roles` could make an empty database.
    recovered = restore.recover_files(layout)
    port, owner = startup.cluster_up(layout)
    recovered = restore.recover_database(layout, port, owner) or recovered
    opened = startup.open_database(layout, port, owner, copy_before_upgrade=True)
    if recovered == "confirmed":
        restore.finish(layout, port, owner, opened.store)
    # Before the API opens: what the journal holds and this database lacks (it was
    # restored, or lost its last rows) is erased, withdrawn or revoked here again.
    fence = journal.reconcile(layout, port, owner.cluster_admin, full=True)
    journal.remove_files(layout, opened.store, fence.removed)
    state = installation.configure(layout, port, owner, opened.settings)
    upgrade.retire(layout, port, owner)
    write_ports(layout, Ports(port, opened.api_port))
    result: dict[str, Any] = {
        "state": state,
        "schema": opened.schema,
        "api_origin": opened.settings.network.api_origin,
        "client": client_projection(opened.settings).model_dump(mode="json"),
        "warnings": [journal.REPAIRED] if fence.repaired else [],
    }
    if recovered is not None:
        result["restore"] = "completed" if recovered == "confirmed" else "rolled_back"
    return result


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

    # Before the app is built: a warning or a crashed thread while it starts goes to api.log
    # without its message too.
    safe_logging.install()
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


def models_import_files(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import models

    raw = OPTIONS.get("model_files")
    if not isinstance(raw, list) or not raw:
        raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
    files: dict[str, Path] = {}
    for entry in raw:
        if not isinstance(entry, str) or "=" not in entry:
            raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
        role, path_text = entry.split("=", 1)
        if not role or not path_text or role in files:
            raise StandaloneError("MODEL_SOURCE_NOT_FOUND")
        files[role] = Path(path_text)
    return models.import_files(layout, files)


def models_download(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import models

    mirror = OPTIONS.get("mirror")
    return models.download(layout, mirror if isinstance(mirror, str) else models.HUB)


def models_scan(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import models

    return models.scan(layout)


def backup_create(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import backup

    destination = OPTIONS.get("destination")
    return backup.create(
        layout,
        destination if isinstance(destination, Path) else None,
        damage=bool(OPTIONS.get("damage_after_write")),
    )


def backup_inspect(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import backup

    folder = OPTIONS.get("source_folder")
    return backup.inspect(
        layout,
        folder if isinstance(folder, Path) else None,
        check=bool(OPTIONS.get("verify")),
        pre_upgrade=bool(OPTIONS.get("pre_upgrade")),
    )


def restore_command(layout: Layout) -> dict[str, Any]:
    folder = OPTIONS.get("source_folder")
    source = folder if isinstance(folder, Path) else None
    pre_upgrade = bool(OPTIONS.get("pre_upgrade"))
    accept = bool(OPTIONS.get("accept_unsynced_journal"))
    if OPTIONS.get("request"):
        return restore.request(layout, source, pre_upgrade=pre_upgrade, accept_unsynced=accept)
    return restore.run(
        layout,
        source,
        pre_upgrade=pre_upgrade,
        accept_unsynced=accept,
        pending=bool(OPTIONS.get("pending")),
    )


def recover_secrets(layout: Layout) -> dict[str, Any]:
    from cv_api.standalone import recovery

    return recovery.recover(layout)


OPTIONS: dict[str, object] = {}

COMMANDS: dict[str, Callable[[Layout], dict[str, Any] | None]] = {
    "prepare": prepare,
    "serve": serve,
    "proof": proof,
    "stop": stop,
    "run": run,
    "models-status": models_status,
    "models-import": models_import,
    "models-import-files": models_import_files,
    "models-download": models_download,
    "models-scan": models_scan,
    "backup": backup_create,
    "backup-inspect": backup_inspect,
    "restore": restore_command,
    "recover-secrets": recover_secrets,
}


def main(arguments: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="cv_api.standalone")
    parser.add_argument("command", choices=sorted(COMMANDS))
    parser.add_argument("--payload", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--postgres-bin", type=Path)
    parser.add_argument("--from", dest="source_folder", type=Path)
    parser.add_argument("--file", dest="model_files", action="append")
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("--to", dest="destination", type=Path)
    parser.add_argument("--pre-upgrade", action="store_true")
    parser.add_argument("--request", action="store_true")
    parser.add_argument("--pending", action="store_true")
    parser.add_argument("--accept-unsynced-journal", action="store_true")
    # Where a backup, a restore or recover-secrets stops at once, as a power cut would stop
    # it, and a backup whose dump is damaged after it was written (tests only).
    parser.add_argument("--fail-at", help=argparse.SUPPRESS)
    parser.add_argument("--damage-after-write", action="store_true", help=argparse.SUPPRESS)
    # A local test mirror of the model hub (tests only; the shell never passes it).
    parser.add_argument("--mirror", help=argparse.SUPPRESS)
    # How often `run` makes its periodic passes (tests only; the shell never passes it).
    parser.add_argument("--retire-seconds", type=float, help=argparse.SUPPRESS)
    args = parser.parse_args(arguments)
    OPTIONS.update(
        source_folder=args.source_folder,
        model_files=args.model_files,
        verify=args.verify,
        mirror=args.mirror,
        retire_seconds=args.retire_seconds,
        destination=args.destination,
        pre_upgrade=args.pre_upgrade,
        request=args.request,
        pending=args.pending,
        accept_unsynced_journal=args.accept_unsynced_journal,
        damage_after_write=args.damage_after_write,
    )
    events.FAIL_AT = args.fail_at
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    try:
        layout = Layout.of(args.payload, args.data, args.postgres_bin)
        result = COMMANDS[args.command](layout)
    except StandaloneError as error:
        print(error.code, file=sys.stderr, flush=True)
        return REFUSED
    except Exception as error:  # noqa: BLE001 - the shell needs one code; the cause to the log
        # Types, codes and code locations only: a psycopg error's text holds its DETAIL line
        # (key values) and an OSError's its file name, so neither message is written.
        try:
            log = args.data.resolve() / "logs" / "standalone-error.log"
            log.parent.mkdir(parents=True, exist_ok=True)
            at = datetime.now(UTC).isoformat(timespec="seconds")
            log.write_text(
                f"{at} {args.command}\n{safe_logging.describe(error)}\n", encoding="utf-8"
            )
        except OSError:
            pass
        print("INTERNAL_ERROR", file=sys.stderr, flush=True)
        return FAILED
    if result is not None:
        print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0
