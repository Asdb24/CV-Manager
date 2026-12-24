"""What `prepare`, `backup` and `restore` share: the locks of the data folder, the ports of the
last run, starting this installation's database server, and bringing a database to what this
version expects before anything reads it.
"""

from __future__ import annotations

import json
import msvcrt
import os
from collections.abc import Iterator
from contextlib import AbstractContextManager, ExitStack, contextmanager
from dataclasses import asdict, dataclass

from cv_foundation.document_storage import LocalFileStorage
from cv_foundation.settings import Settings

from cv_api.standalone import cluster, installation, ports, runtime, secrets, upgrade
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.secrets import OwnerPasswords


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
    try:
        pending.write_text(json.dumps(asdict(value)) + "\n", encoding="utf-8")
        os.replace(pending, layout.state)
    except OSError:
        # Failing to persist the port preference only loses the preference for next time.
        try:
            pending.unlink(missing_ok=True)
        except OSError:
            pass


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


def backing_up(layout: Layout) -> AbstractContextManager[None]:
    """Held by `backup` and `restore`: one of them at a time."""
    return exclusive(layout, layout.backup_lock.name, "BACKUP_BUSY")


def _backup_running(layout: Layout) -> bool:
    try:
        with backing_up(layout):
            return False
    except StandaloneError as error:
        return error.code == "BACKUP_BUSY"


@contextmanager
def owning_to_run(layout: Layout) -> Iterator[None]:
    """`owning`, for `run`. A backup made while the application was closed, or a restore,
    holds run.lock for minutes; the application opened meanwhile says that, not that it is
    already open in another window."""
    with ExitStack() as stack:
        try:
            stack.enter_context(owning(layout))
        except StandaloneError as error:
            if error.code == "ALREADY_RUNNING" and _backup_running(layout):
                raise StandaloneError("BACKUP_IN_PROGRESS") from None
            raise
        yield


def cluster_up(layout: Layout) -> tuple[int, OwnerPasswords]:
    """Make the cluster on a first run, start it when it is stopped, and return its port and
    the owner's passwords. Nothing inside the cluster is read or changed yet."""
    cluster.discard_leftovers(layout)
    exists = cluster.initialized(layout)
    secrets.establish(layout.secrets, cluster_exists=exists)
    owner = secrets.owner(layout.secrets)
    if not exists:
        cluster.initialize(layout, owner.cluster_admin)
    cluster.require_supported(layout)
    port = cluster.running_port(layout)
    if port is None:
        port = ports.choose(read_ports(layout).postgres)
        cluster.start(layout, port)
    return port, owner


@dataclass(frozen=True)
class Opened:
    schema: str
    settings: Settings
    store: LocalFileStorage
    api_port: int


def open_database(
    layout: Layout, port: int, owner: OwnerPasswords, *, copy_before_upgrade: bool
) -> Opened:
    """Roles, the three logins, the schema of this version, the API configuration and the
    document store, in that order. `copy_before_upgrade` writes the archive an upgrade needs
    first; a restore does not ask for it, its backup being the copy of the older data."""
    runtime_password = secrets.runtime(layout.secrets)
    cluster.ensure_roles(
        port,
        owner.cluster_admin,
        {"cv_migrator": owner.migrator, "cv_runtime": runtime_password},
    )
    cluster.verify_logins(port, {"cv_migrator": owner.migrator, "cv_runtime": runtime_password})
    if copy_before_upgrade:
        # An existing database about to get a newer schema is copied first; without the copy
        # the upgrade does not start.
        upgrade.before_migration(layout, port, owner)
    schema = installation.migrate(layout, port, owner.migrator)
    api = ports.choose(read_ports(layout).api, frozenset({port}))
    settings = runtime.write(layout, api)
    store = runtime.check_documents(settings)
    return Opened(schema, settings, store, api)
