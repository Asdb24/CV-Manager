"""What the API refuses before the database sees it, and what it must let through."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from cv_api.app import create_app
from cv_api.auth_boundary import COMPANY_SELECTION_BODY_IDS, LISTED_ID_BYTES
from cv_api.like import like_pattern
from cv_foundation.auth_contracts import (
    BootstrapCreate,
    PolicyActivate,
    PolicyRevoke,
    StaffPasswordReset,
    StaffUpdate,
)
from cv_foundation.candidate_contracts import CandidateCreate
from cv_foundation.company_contracts import CompanyDeletePreviewRequest
from cv_foundation.erasure_contracts import CandidateErase
from cv_foundation.report_contracts import ReportRowsQuery
from cv_foundation.rubric_contracts import (
    EXACT_DECIMAL_CHARACTERS,
    EXACT_TOTAL_CHARACTERS,
    RubricWrite,
)
from cv_foundation.scoring import score
from cv_foundation.settings import ClosedModel, Component, Profile, load_settings
from fastapi.testclient import TestClient
from pydantic import ValidationError
from test_candidate_contracts import valid as candidate
from test_candidate_policy import declaration
from test_screening_contracts import criterion, rubric

SETTINGS = load_settings(
    Path(__file__).resolve().parents[2] / "infra/config/test.json", Profile.TEST, Component.API
)
RUBRICS = f"/staff/v1/companies/{uuid4()}/positions/{uuid4()}/rubric-definitions"
# Aware instants whose UTC form is before year 1 or after year 9999.
OFF_THE_CALENDAR = ("9999-12-31T23:59:59-14:00", "0001-01-01T00:00:00+14:00")


def test_a_staff_revision_is_a_postgresql_integer() -> None:
    update = {"role": "recruiter", "active": True}
    reset = {"password": "x" * 20}
    for revision in (0, 2**31, 10**30):
        with pytest.raises(ValidationError, match="expected_revision"):
            StaffUpdate.model_validate({**update, "expected_revision": revision})
        with pytest.raises(ValidationError, match="expected_revision"):
            StaffPasswordReset.model_validate({**reset, "expected_revision": revision})
    assert StaffUpdate.model_validate({**update, "expected_revision": 2**31 - 1})


def test_authentication_text_cannot_hold_a_nul() -> None:
    with pytest.raises(ValidationError, match="TEXT_INVALID"):
        PolicyRevoke(reason="a\x00b")
    with pytest.raises(ValidationError, match="TEXT_INVALID"):
        PolicyActivate.model_validate({**declaration("source", candidate=True), "version": "\x00"})
    with pytest.raises(ValidationError, match="TEXT_INVALID"):
        BootstrapCreate.model_validate(
            {
                "instance_id": str(uuid4()),
                "login_name": "admin",
                "password": "x" * 20,
                "agency_name": "Trung tâm\x00",
            }
        )


@pytest.mark.parametrize("instant", OFF_THE_CALENDAR)
def test_an_instant_outside_the_utc_calendar_is_refused(instant: str) -> None:
    with pytest.raises(ValidationError, match="TIMESTAMP_INVALID"):
        PolicyActivate.model_validate(
            {**declaration("source", candidate=True), "expires_at": instant}
        )
    with pytest.raises(ValidationError, match="TIMESTAMP_INVALID"):
        CandidateCreate.model_validate({**candidate(), "consent_expires_at": instant})


def test_a_policy_end_needs_a_time_zone() -> None:
    body = declaration("source", candidate=True)
    with pytest.raises(ValidationError, match="TIMESTAMP_INVALID"):
        PolicyActivate.model_validate({**body, "expires_at": "2030-01-01T00:00:00"})
    assert PolicyActivate.model_validate({**body, "expires_at": "9999-12-31T23:59:59Z"})


def test_a_report_cursor_carries_the_longest_exact_total() -> None:
    # Weights of every decimal the contract allows, which still sum to 100.
    decimals = EXACT_DECIMAL_CHARACTERS - 2
    zeros = "0." + "0" * (decimals - 1)
    weights = {f"c{n}": "9." + "9" * decimals for n in range(10)}
    weights |= {"nine": zeros + "9", "one": zeros + "1"}
    definition = rubric(*(criterion(key, weight) for key, weight in weights.items()))
    ratings = {key: 3 if key == "one" else 4 for key in weights}
    total = score(definition, ratings, dict.fromkeys(weights, True)).exact_total_text
    assert total is not None and len(total) == EXACT_TOTAL_CHARACTERS
    query = {"after_id": str(uuid4()), "after_total": total}
    assert ReportRowsQuery.model_validate(query).after_total == total
    with pytest.raises(ValidationError):
        ReportRowsQuery.model_validate({**query, "after_total": total + "9"})


def largest_rubric() -> dict[str, Any]:
    """Every field of a rubric at the limits of the settings, in characters of four bytes."""
    r = SETTINGS.resources
    text = "\N{MUSICAL SYMBOL G CLEF}" * r.rubric_text_characters
    decimal = "9" * r.rubric_decimal_characters
    duration = {
        "unit": "months",
        "lower": decimal,
        "upper": decimal,
        "lower_closed": False,
        "upper_closed": False,
    }
    item = {
        **criterion("k" * 64, decimal, {"kind": "minimum_level", "level": 5}, text),
        "description": text,
        "evidence_requirement": text,
        "levels": [{"level": n, "description": text, "duration": duration} for n in range(1, 6)],
        "source_ids": [str(uuid4()) for _ in range(r.rubric_source_limit)],
    }
    interval = {
        "lower": decimal,
        "upper": decimal,
        "lower_closed": False,
        "upper_closed": False,
        "recommendation": "xem_xet",
    }
    definition = {
        **rubric().model_dump(mode="json"),
        "title": text,
        "criteria": [item] * r.rubric_criteria_limit,
        "policy": {
            "intervals": [interval] * r.rubric_interval_limit,
            "mandatory_fail": "xem_xet",
            "mandatory_unknown": "pending",
            "weighted_unknown": "pending",
            "missing_policy": "pending",
            "precedence": "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
        },
        "declared_engine": {
            "profile_reference": text,
            "rating_contract": "ordinal-1-5-unknown-v1",
            "execution_state": "unqualified",
        },
    }
    return {
        "expected_revision": 1,
        "previous_id": None,
        "status": "draft",
        "definition": definition,
        "reviewed_warnings": [],
    }


def test_the_largest_rubric_the_settings_allow_is_read() -> None:
    body = largest_rubric()
    RubricWrite.model_validate(body)
    headers = {
        "Authorization": "Bearer " + "t" * 43,
        "Idempotency-Key": str(uuid4()),
        "Content-Type": "application/json",
    }
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    with TestClient(create_app(SETTINGS)) as client:

        def status(path: str, content: bytes) -> int:
            return client.post(path, headers=headers, content=content).status_code

        # No database here: past the size check, the session is refused.
        assert status(RUBRICS, data) == 401
        # Still bounded, and only this route reads more than an ordinary request.
        assert status(RUBRICS, data + b" " * len(data)) == 413
        assert status("/staff/v1/companies", data) == 413
        assert status(RUBRICS + "/approve", data) == 413


@pytest.mark.parametrize(
    ("path", "contract", "field", "rest"),
    [
        ("/staff/v1/companies/delete-preview", CompanyDeletePreviewRequest, "company_ids", {}),
        (
            f"/staff/v1/candidates/{uuid4()}/erasure",
            CandidateErase,
            "only_in_companies",
            {"expected_revision": 1},
        ),
    ],
)
def test_a_company_selection_reads_100k_ids_without_lifting_the_general_limit(
    path: str, contract: type[ClosedModel], field: str, rest: dict[str, int]
) -> None:
    sample = str(uuid4())
    # The contract has no upper cap on the selection, and rejects an empty one.
    parsed = contract.model_validate({**rest, field: [sample] * 10_001})
    assert len(getattr(parsed, field)) == 10_001
    with pytest.raises(ValidationError):
        contract.model_validate({**rest, field: []})

    data = json.dumps({**rest, field: [sample] * COMPANY_SELECTION_BODY_IDS}).encode("utf-8")
    headers = {
        "Authorization": "Bearer " + "t" * 43,
        "Content-Type": "application/json",
    }
    oversized = b" " * (COMPANY_SELECTION_BODY_IDS * LISTED_ID_BYTES + 100_000)
    with TestClient(create_app(SETTINGS)) as client:
        # 100,000 ids pass the body-size guard and reach session auth (401 without DB).
        assert client.post(path, headers=headers, content=data).status_code == 401
        # A malformed body above the route's guard still returns 413 REQUEST_LIMIT.
        too_big = client.post(path, headers=headers, content=oversized)
        assert too_big.status_code == 413 and too_big.json()["code"] == "REQUEST_LIMIT"
        # General routes keep their smaller body limit.
        general = client.post("/staff/v1/companies", headers=headers, content=b" " * 40_000)
        assert general.status_code == 413 and general.json()["code"] == "REQUEST_LIMIT"


@pytest.mark.parametrize(
    ("text", "pattern"),
    [("kho", "%kho%"), ("100%", "%100\\%%"), ("a_b", "%a\\_b%"), ("c\\d", "%c\\\\d%")],
)
def test_a_search_text_matches_itself(text: str, pattern: str) -> None:
    assert like_pattern(text) == pattern
