from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from cv_foundation.auth_contracts import AuthenticationPolicy

from scripts import dev_auth_policy


class FakeConnection:
    def __init__(self, stored: Any) -> None:
        self.stored = stored
        self.updates: list[Any] = []

    def execute(self, statement: str, params: tuple[Any, ...] = ()) -> Any:
        if statement.startswith("SELECT"):
            row = None if self.stored is None else (self.stored,)
            return type("Rows", (), {"fetchone": lambda _: row})()
        self.updates.append(params[0].obj)
        self.stored = params[0].obj
        return None


def test_development_policy_keeps_test_rules_but_longer_sessions() -> None:
    development = json.loads(
        Path("infra/config/authentication-development.json").read_text(encoding="utf-8")
    )
    test = json.loads(Path("infra/config/authentication-test.json").read_text(encoding="utf-8"))
    AuthenticationPolicy.model_validate(development)
    assert development["session_ttl_seconds"] == 86400
    changed = {key for key in test if test[key] != development[key]}
    assert changed == {"version", "session_ttl_seconds", "session_limit"}
    # The test profile stays on the short policy its suites expect.
    settings = json.loads(Path("infra/config/test.json").read_text(encoding="utf-8"))
    assert settings["dependencies"]["authentication_policy_file"].endswith(
        "authentication-test.json"
    )


def test_configured_policy_is_the_development_file() -> None:
    policy, origin = dev_auth_policy.configured_policy()
    assert policy["session_ttl_seconds"] == 86400
    assert origin.startswith("http://127.0.0.1")


def test_align_replaces_only_a_different_policy() -> None:
    wanted = {"version": "new", "session_ttl_seconds": 86400}
    same = FakeConnection(dict(wanted))
    assert dev_auth_policy.align(same, wanted) == (wanted, False)  # type: ignore[arg-type]
    assert same.updates == []
    old = {"version": "old", "session_ttl_seconds": 3600}
    stale = FakeConnection(old)
    assert dev_auth_policy.align(stale, wanted) == (old, True)  # type: ignore[arg-type]
    assert stale.updates == [wanted]


def test_align_refuses_a_workspace_not_installed_yet() -> None:
    with pytest.raises(SystemExit, match="DEV_AUTH_POLICY_NOT_INSTALLED"):
        dev_auth_policy.align(FakeConnection(None), {"version": "x"})  # type: ignore[arg-type]
