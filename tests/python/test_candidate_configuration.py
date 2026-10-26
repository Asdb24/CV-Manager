"""Required candidate limits and public response separation at the real API factory."""

import json
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from cv_api.app import create_app
from cv_foundation.contracts import JobProjection
from cv_foundation.settings import Component, Profile, Settings, load_settings
from fastapi.testclient import TestClient
from pydantic import ValidationError

from scripts.export_schema import partition

ROOT = Path(__file__).resolve().parents[2]
LIMITS = (
    "candidate_name_characters",
    "candidate_email_characters",
    "candidate_phone_characters",
    "candidate_source_characters",
    "candidate_reason_characters",
    "candidate_page_size",
    "candidate_max_page_size",
    "candidate_search_characters",
    "candidate_duplicate_limit",
)


def raw() -> dict[str, Any]:
    value: dict[str, Any] = json.loads((ROOT / "infra/config/test.json").read_bytes())
    return value


@pytest.mark.parametrize("profile", [Profile.TEST, Profile.DEVELOPMENT])
def test_candidate_limits_admit_explicit_component_profiles(profile: Profile) -> None:
    settings = load_settings(ROOT / f"infra/config/{profile.value}.json", profile, Component.API)
    assert all(type(getattr(settings.resources, name)) is int for name in LIMITS)
    # The factory really composes the newly required candidate routes.
    operations = create_app(settings).openapi()["paths"]
    assert operations["/staff/v1/candidates"]["post"]["operationId"] == "createCandidate"


def test_a_second_valid_limit_combination_is_not_replaced_with_defaults() -> None:
    value = raw()
    value["resources"].update(
        candidate_page_size=7,
        candidate_max_page_size=17,
        candidate_duplicate_limit=3,
        candidate_source_characters=777,
    )
    settings = Settings.model_validate(value)
    assert settings.resources.candidate_page_size == 7
    assert settings.resources.candidate_max_page_size == 17
    assert settings.resources.candidate_duplicate_limit == 3
    assert settings.resources.candidate_source_characters == 777


@pytest.mark.parametrize("field", LIMITS)
def test_missing_candidate_limit_fails_before_api_action(field: str) -> None:
    value = raw()
    del value["resources"][field]
    with pytest.raises(ValidationError):
        Settings.model_validate(value)


@pytest.mark.parametrize("bad", [None, True, False, 0, -1, 1.5, "20", ""])
def test_raw_candidate_limit_types_are_not_coerced(bad: object) -> None:
    value = raw()
    value["resources"]["candidate_page_size"] = bad
    with pytest.raises(ValidationError):
        Settings.model_validate(value)


@pytest.mark.parametrize(
    "change",
    [
        {"candidate_page_size": 21, "candidate_max_page_size": 20},
        {"candidate_duplicate_limit": 21, "candidate_max_page_size": 20},
        {"candidate_max_page_size": 1001},
        {"candidate_duplicate_limit": 101},
        {"candidate_email_characters": 321},
    ],
)
def test_incompatible_or_unbounded_limits_are_rejected(change: dict[str, int]) -> None:
    value = raw()
    value["resources"].update(change)
    with pytest.raises(ValidationError):
        Settings.model_validate(value)


def test_public_contract_excludes_private_candidate_schemas_and_job_fields() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    document = partition(create_app(settings).openapi(), {"public"})
    assert all(path.startswith("/public/") for path in document["paths"])
    assert not any(name.startswith("Candidate") for name in document["components"]["schemas"])
    assert set(JobProjection.model_fields) == {
        "publication_id",
        "agency_display_name",
        "company_display_name",
        "title",
        "location",
        "work_arrangement",
        "employment_type",
        "description",
        "application_instructions",
        "application_open",
        "expires_at",
    }
    # Request contact/consent remains a permitted input, never a public job field.
    assert "PublicSubmissionContract" in document["components"]["schemas"]


def test_anonymous_jobs_and_candidate_denial_disclose_no_person_projection() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    with TestClient(create_app(settings)) as client:
        response = client.get("/public/jobs")
        assert response.status_code == 503  # Public browsing is still later-owned.
        assert set(response.json()) == {"code", "message"}
        assert response.headers["cache-control"] == "no-store"
        denied = client.get("/staff/v1/candidates", params={"purpose_id": str(uuid4())})
        assert denied.status_code == 401
        assert set(denied.json()) == {"code", "message"}
        assert denied.headers["cache-control"] == "no-store"
