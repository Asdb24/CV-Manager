"""Central company UI configuration fails closed; no defaults for new policy."""

import json
from pathlib import Path

import pytest
from cv_foundation.settings import Settings, client_projection
from pydantic import ValidationError


@pytest.mark.parametrize(
    "field,value",
    [
        ("session_recheck_ms", 0),
        ("session_recheck_ms", 120001),
        ("session_recheck_ms", True),
        ("session_recheck_ms", "1000"),
        ("policy_version", " "),
        ("policy_version", ""),
        ("owner_role", "anyone"),
    ],
)
def test_ui_policy_invalid_and_missing(field: str, value: object) -> None:
    raw = json.loads(Path("infra/config/test.json").read_text(encoding="utf-8"))
    raw["company_ui"][field] = value
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)
    del raw["company_ui"][field]
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)


def test_two_ui_policies_project_exactly_without_credentials() -> None:
    raw = json.loads(Path("infra/config/test.json").read_text(encoding="utf-8"))
    for cadence, page_size in [(1000, 2), (2000, 1)]:
        raw["company_ui"]["session_recheck_ms"] = cadence
        raw["resources"]["company_page_size"] = page_size
        settings = Settings.model_validate(raw)
        client = client_projection(settings)
        assert client.company_ui.session_recheck_ms == cadence
        assert "database_secret_env" not in client.model_dump_json()
        assert settings.resources.company_page_size == page_size
