"""Bring the database of this installation to what the installed application expects.

Run by `prepare` while no API is running: migrate, configure the workspace once, keep the
stored copies of the authentication policy and the candidate limits equal to the files of the
installed version, and say whether the first administrator exists yet. `proof` issues the
one-time authority for creating that administrator.
"""

from __future__ import annotations

import secrets
from typing import Any, Literal

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from alembic.util import CommandError
from cv_foundation.auth_contracts import AuthenticationPolicy
from cv_foundation.candidate_contracts import candidate_constraints
from cv_foundation.settings import Settings
from psycopg.types.json import Jsonb
from sqlalchemy import URL, create_engine, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.pool import NullPool

from cv_api.authentication import token_digest
from cv_api.standalone import cluster
from cv_api.standalone.errors import StandaloneError
from cv_api.standalone.layout import Layout
from cv_api.standalone.secrets import OwnerPasswords

State = Literal["new", "initialized"]


def alembic_config(layout: Layout) -> Config:
    config = Config(str(layout.alembic))
    # alembic.ini puts its working directory on sys.path; here that is the read-only payload,
    # never whatever folder the shell happened to start in. Both options are set from the layout,
    # because the values go through ConfigParser, where a % in the folder's name must be doubled.
    for option, folder in (
        ("prepend_sys_path", layout.app),
        ("script_location", layout.alembic.parent / "migrations"),
    ):
        config.set_main_option(option, str(folder).replace("%", "%%"))
    return config


def migrate(layout: Layout, port: int, password: str) -> str:
    """Upgrade to this version's schema and return its revision. A database written by a
    newer version is left untouched and refused."""
    config = alembic_config(layout)
    heads = ScriptDirectory.from_config(config).get_heads()
    if len(heads) != 1:
        raise StandaloneError("PAYLOAD_INCOMPLETE")
    engine = create_engine(
        URL.create(
            "postgresql+psycopg",
            username="cv_migrator",
            password=password,
            host="127.0.0.1",
            port=port,
            database=cluster.DATABASE,
        ),
        poolclass=NullPool,
        hide_parameters=True,
    )
    try:
        with engine.begin() as connection:
            known = {
                revision.revision
                for revision in ScriptDirectory.from_config(config).walk_revisions()
            }
            if connection.execute(text("SELECT to_regclass('alembic_version')")).scalar():
                current = connection.execute(
                    text("SELECT version_num FROM alembic_version")
                ).scalar()
                if current is not None and current not in known:
                    raise StandaloneError("DATABASE_NEWER_THAN_APPLICATION")
            config.attributes.update(connection=connection, direction="upgrade")
            command.upgrade(config, heads[0])
    except (SQLAlchemyError, CommandError, RuntimeError):
        raise StandaloneError("DATABASE_MIGRATION_FAILED") from None
    finally:
        engine.dispose()
    return heads[0]


def _policy(layout: Layout) -> dict[str, Any]:
    try:
        policy = AuthenticationPolicy.model_validate_json(
            layout.authentication_policy.read_text(encoding="utf-8")
        )
    except (OSError, ValueError):
        raise StandaloneError("PAYLOAD_INCOMPLETE") from None
    if policy.owner != "workspace-admin":
        raise StandaloneError("PAYLOAD_INCOMPLETE")
    return policy.model_dump(mode="json")


def _issue(port: int, password: str, settings: Settings, policy: dict[str, Any]) -> tuple[str, str]:
    """Record a fresh startup proof; allowed for as long as no administrator exists."""
    startup = secrets.token_urlsafe(32)
    with cluster.connect(port, "cv_migrator", password) as connection:
        row = connection.execute(
            "SELECT cv.auth_configure(%s,%s,%s,%s,%s)",
            (
                settings.realm,
                settings.realm_key,
                Jsonb(policy),
                token_digest(startup),
                # Kept from the first call on; later values are ignored by the function.
                secrets.token_urlsafe(32),
            ),
        ).fetchone()
    if row is None:
        raise StandaloneError("INSTALLATION_CONFIGURATION_FAILED")
    return str(row[0]), startup


def configure(layout: Layout, port: int, owner: OwnerPasswords, settings: Settings) -> State:
    policy = _policy(layout)
    limits = candidate_constraints(settings.resources).model_dump()
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
        row = connection.execute(
            "SELECT state,realm,realm_key,policy,instance_id::text "
            "FROM cv.auth_installation WHERE singleton"
        ).fetchone()
        if row is None or row[0] not in {"new", "initialized"}:
            raise StandaloneError("INSTALLATION_STATE_INVALID")
        state: State = "new" if row[0] == "new" else "initialized"
        if row[1] is not None and (row[1], row[2]) != (settings.realm, settings.realm_key):
            # The workspace belongs to another realm; nothing here may rename it.
            raise StandaloneError("INSTALLATION_REALM_MISMATCH")
        if row[1] is not None and row[3] != policy:
            # The installed version brings its own policy file, and the API refuses every
            # sign-in while the stored copy differs from it. No API runs during `prepare`.
            connection.execute(
                "UPDATE cv.auth_installation SET policy=%s WHERE singleton", (Jsonb(policy),)
            )
        instance = str(row[4])
        revision = connection.execute(
            "SELECT coalesce(max(revision),0) FROM cv.candidate_limit_revision "
            "WHERE instance_id=%s",
            (instance,),
        ).fetchone()
    if row[1] is None:
        # A new installation: the realm is recorded with a proof nobody keeps; `proof`
        # replaces it when the first administrator is about to be created.
        _issue(port, owner.migrator, settings, policy)
    with cluster.connect(port, "cv_migrator", owner.migrator) as connection:
        # Returns the current revision unchanged when the definition is already stored.
        connection.execute(
            "SELECT cv.candidate_configure_limits(%s,%s,%s)",
            (instance, revision[0] if revision else 0, Jsonb(limits)),
        )
    return state


def proof(layout: Layout, port: int, owner: OwnerPasswords, settings: Settings) -> str:
    with cluster.connect(port, cluster.SUPERUSER, owner.cluster_admin) as connection:
        row = connection.execute(
            "SELECT state FROM cv.auth_installation WHERE singleton"
        ).fetchone()
    if row is None or row[0] != "new":
        raise StandaloneError("INSTALLATION_INITIALIZED")
    return _issue(port, owner.migrator, settings, _policy(layout))[1]
