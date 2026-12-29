"""Explicit synthetic development/test operator action; never run at API startup."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
from cv_foundation.candidate_contracts import candidate_constraints
from cv_foundation.database import SCHEMA_REVISION, PersistenceError, configured_database
from cv_foundation.settings import (
    Component,
    DatabaseTestSettings,
    Profile,
    Settings,
    load_settings,
)
from psycopg.types.json import Jsonb
from pydantic import ValidationError


class ConfigurationError(RuntimeError):
    """Only a fixed safe code crosses the operator command boundary."""


def configure(
    configuration: DatabaseTestSettings,
    settings: Settings,
    instance_id: UUID,
    expected_revision: int,
) -> dict[str, Any]:
    """Commit one immutable configuration revision to an explicitly matched target.

    This command installs neither a schema nor staff/business records. The
    operator must supply the existing central API database secret environment.
    Recipient/server installation belongs to later runtime owners.
    """
    if settings.profile not in {Profile.DEVELOPMENT, Profile.TEST} or expected_revision < 0:
        raise ConfigurationError("CANDIDATE_LIMITS_OPERATOR_INPUT_INVALID")
    database = configured_database(settings)
    if database is None:
        raise ConfigurationError("CANDIDATE_LIMITS_TARGET_REQUIRED")
    target = database.settings
    if target.user != "cv_runtime" or (target.host, target.port, target.database) != (
        configuration.host,
        configuration.port,
        configuration.database,
    ):
        raise ConfigurationError("CANDIDATE_LIMITS_TARGET_MISMATCH")
    definition = candidate_constraints(settings.resources).model_dump()
    credentials = json.loads(Path(configuration.credential_file).read_text(encoding="utf-8"))
    password = credentials.get("cv_migrator") if isinstance(credentials, dict) else None
    if not isinstance(password, str) or not password:
        raise ConfigurationError("CANDIDATE_LIMITS_OPERATOR_CREDENTIAL_REQUIRED")

    def connect() -> psycopg.Connection[Any]:
        return psycopg.connect(
            host=configuration.host,
            port=configuration.port,
            dbname=configuration.database,
            user="cv_migrator",
            password=password,
            connect_timeout=configuration.connect_timeout_seconds,
            options=f"-c statement_timeout={configuration.statement_timeout_ms} "
            f"-c lock_timeout={configuration.lock_timeout_ms} -c timezone=UTC",
        )

    def verify_target(connection: psycopg.Connection[Any]) -> None:
        if connection.execute("SELECT current_database(),session_user").fetchone() != (
            configuration.database,
            "cv_migrator",
        ):
            raise ConfigurationError("CANDIDATE_LIMITS_TARGET_MISMATCH")
        connection.execute("SET LOCAL ROLE cv_guard")
        if connection.execute("SELECT cv.database_ready()").fetchone() != (SCHEMA_REVISION,):
            raise ConfigurationError("DATABASE_MIGRATIONS_REQUIRED")
        row = connection.execute(
            "SELECT cv.auth_descriptor(%s,%s)", (settings.realm_key, settings.realm)
        ).fetchone()
        if (
            row is None
            or not isinstance(row[0], dict)
            or row[0].get("instance_id") != str(instance_id)
        ):
            raise ConfigurationError("CANDIDATE_LIMITS_INSTANCE_MISMATCH")

    with connect() as connection:
        verify_target(connection)
        row = connection.execute(
            "SELECT cv.candidate_configure_limits(%s,%s,%s)",
            (instance_id, expected_revision, Jsonb(definition)),
        ).fetchone()
        if row is None or type(row[0]) is not int or row[0] < 1:
            raise ConfigurationError("CANDIDATE_LIMITS_INSTALLATION_UNCONFIRMED")
        revision = row[0]
    # A new connection proves committed readback. A failure here never triggers
    # restoration or an invented rollback; the operator retries the same input.
    with connect() as connection:
        verify_target(connection)
        row = connection.execute(
            "SELECT definition,configured_by FROM cv.candidate_limit_revision "
            "WHERE instance_id=%s AND revision=%s",
            (instance_id, revision),
        ).fetchone()
        if row != (definition, "cv_migrator"):
            raise ConfigurationError("CANDIDATE_LIMITS_INSTALLATION_UNCONFIRMED")
    return {
        "code": "CANDIDATE_LIMITS_CONFIGURED",
        "revision": revision,
        "definition_sha256": hashlib.sha256(
            json.dumps(definition, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest(),
        "committed_readback": True,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-config", type=Path, required=True)
    parser.add_argument("--app-config", type=Path, required=True)
    parser.add_argument("--profile", choices=["development", "test"], required=True)
    parser.add_argument("--instance-id", type=UUID, required=True)
    parser.add_argument("--expected-revision", type=int, required=True)
    args = parser.parse_args()
    try:
        configuration = DatabaseTestSettings.model_validate_json(
            args.database_config.read_text(encoding="utf-8")
        )
        settings = load_settings(args.app_config, Profile(args.profile), Component.API)
        result = configure(configuration, settings, args.instance_id, args.expected_revision)
    except ConfigurationError as error:
        print(json.dumps({"code": str(error), "committed_readback": False}))
        return 1
    except (OSError, ValueError, ValidationError, PersistenceError, psycopg.Error):
        print(
            json.dumps(
                {"code": "CANDIDATE_LIMITS_INSTALLATION_UNCONFIRMED", "committed_readback": False}
            )
        )
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
