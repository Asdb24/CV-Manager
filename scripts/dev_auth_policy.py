"""Align the development workspace's stored authentication policy with its config file.

    uv run python -m scripts.dev_auth_policy

A workspace records its authentication policy when it is installed, and the API refuses
to start (AUTH_POLICY_MISMATCH) while the configured policy file differs from that copy.
infra/config/development.json points at authentication-development.json (24-hour
sessions, up to 10 per account); a development workspace installed with the older test
policy keeps the old copy until this script replaces it. It only touches the development
database named in infra/config/development-stack.json, as the cluster administrator,
and needs the API stopped. Sessions already open keep their end time. Prints no secrets.
"""

from __future__ import annotations

import json
import sys
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from scripts.demo_paths import ROOT
from scripts.demo_snapshot import (
    ADMIN,
    CONNECT_TIMEOUT_SECONDS,
    api_running,
    cluster,
    stack_settings,
)

CONFIG = ROOT / "infra/config/development.json"


def configured_policy() -> tuple[dict[str, Any], str]:
    """The development policy file, validated, and the API origin to check it is stopped."""
    from cv_foundation.auth_contracts import AuthenticationPolicy
    from cv_foundation.settings import Settings

    settings = Settings.model_validate_json(CONFIG.read_bytes())
    if settings.profile.value != "development":
        raise SystemExit("DEV_AUTH_POLICY_PROFILE: development.json is not the development profile")
    path = ROOT / settings.dependencies.authentication_policy_file
    policy = AuthenticationPolicy.model_validate_json(path.read_text(encoding="utf-8"))
    return policy.model_dump(mode="json"), settings.network.api_origin


def align(connection: psycopg.Connection[Any], wanted: dict[str, Any]) -> tuple[Any, bool]:
    """Replace the stored policy when it differs; returns the old one and whether it changed."""
    row = connection.execute(
        "SELECT policy FROM cv.auth_installation WHERE singleton AND state = 'initialized'"
    ).fetchone()
    if row is None:
        raise SystemExit(
            "DEV_AUTH_POLICY_NOT_INSTALLED: start scripts.dev_stack once; a new installation "
            "takes the development policy by itself"
        )
    if row[0] == wanted:
        return row[0], False
    connection.execute(
        "UPDATE cv.auth_installation SET policy = %s WHERE singleton AND state = 'initialized'",
        (Jsonb(wanted),),
    )
    return row[0], True


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    wanted, origin = configured_policy()
    if api_running(origin):
        raise SystemExit("DEV_AUTH_POLICY_API_RUNNING: stop scripts.dev_stack first")
    port, database, password = stack_settings()
    with (
        cluster(port),
        psycopg.connect(
            host="127.0.0.1",
            port=port,
            dbname=database,
            user=ADMIN,
            password=password,
            connect_timeout=CONNECT_TIMEOUT_SECONDS,
        ) as connection,
    ):
        old, changed = align(connection, wanted)
    before = old.get("session_ttl_seconds") if isinstance(old, dict) else None
    print(
        json.dumps(
            {
                "database": database,
                "changed": changed,
                "session_ttl_seconds": {"before": before, "after": wanted["session_ttl_seconds"]},
                "session_limit": wanted["session_limit"],
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
