import json
from pathlib import Path
from typing import Any

import pytest
from cv_foundation.settings import Component, Profile, Settings, load_settings
from pydantic import ValidationError


@pytest.fixture
def raw(tmp_path: Path) -> dict[str, Any]:
    source: dict[str, Any] = json.loads(Path("infra/config/test.json").read_bytes())
    source["dependencies"].update(
        document_root=str(tmp_path),
        database_secret_env="CV_PHASE13_TEST_DATABASE",  # noqa: S106 - reference name only
        document_storage={
            "staging_capacity_bytes": source["resources"]["max_pdf_bytes"],
            "free_reserve_bytes": 0,
            "intent_ttl_seconds": 60,
            "cleanup_batch_size": 2,
            "scanner_required": True,
        },
    )
    return source


@pytest.mark.parametrize("profile", ["standalone", "server"])
def test_document_storage_policy_validates_release_profile(
    raw: dict[str, Any], profile: str, tmp_path: Path
) -> None:
    raw["profile"] = profile
    if profile == "standalone":
        manifest = tmp_path / "release.json"
        manifest.write_text(
            json.dumps(
                {
                    "manifest_version": "synthetic-phase13",
                    "release_kind": "portable",
                    "owner": "native-release",
                }
            ),
            encoding="utf-8",
        )
        raw["release_manifest"] = str(manifest)
    else:
        raw.update(realm="server", execution_mode="connected")
        network = raw["network"]
        network.update(
            api_origin="https://phase13-api.example.invalid",
            approved_server_origin="https://phase13-api.example.invalid",
            web_origin="https://phase13-web.example.invalid",
        )
        network["cors_origins"] = [
            network["desktop_origin"],
            network["native_desktop_origin"],
            network["web_origin"],
        ]
    config = tmp_path / "profile.json"
    config.write_text(json.dumps(raw), encoding="utf-8")
    settings = load_settings(config, Profile(profile), Component.API)
    assert settings.dependencies.document_storage is not None
    assert settings.dependencies.document_storage.scanner_required is True


@pytest.mark.parametrize(
    ("field", "value"),
    [("document_root", None), ("document_root", "relative"), ("database_secret_env", None)],
)
def test_enabled_storage_requires_root_and_database(
    raw: dict[str, Any], field: str, value: str | None
) -> None:
    raw["dependencies"][field] = value
    with pytest.raises(ValidationError, match="DOCUMENT_STORAGE_"):
        Settings.model_validate(raw)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("scanner_required", "false"),
        ("scanner_required", None),
        ("intent_ttl_seconds", 0),
        ("intent_ttl_seconds", True),
        ("staging_capacity_bytes", 1),
        ("free_reserve_bytes", -1),
        ("cleanup_batch_size", 0),
        ("cleanup_batch_size", 1001),
    ],
)
def test_enabled_storage_rejects_invalid_policy(
    raw: dict[str, Any], field: str, value: object
) -> None:
    raw["dependencies"]["document_storage"][field] = value
    with pytest.raises(ValidationError):
        Settings.model_validate(raw)
