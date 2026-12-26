"""What the API refuses before the database sees it, and what it must let through."""

from __future__ import annotations

import json
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from cv_api.app import create_app
from cv_api.applications import ApplicationError, Applications
from cv_api.assessments import AssessmentError, Assessments
from cv_api.auth_boundary import COMPANY_SELECTION_BODY_IDS, LISTED_ID_BYTES
from cv_api.like import like_pattern
from cv_api.pdf_extraction import FactReviewWrite
from cv_api.pdf_routes import PdfReservation
from cv_api.rubric_assist import RubricAssist, RubricAssistRefusal
from cv_foundation.application_contracts import ApplicationMove
from cv_foundation.assessment_contracts import (
    EVIDENCE_PER_CRITERION_MAX,
    AssessmentWrite,
    RatingInput,
)
from cv_foundation.auth_contracts import (
    BootstrapCreate,
    PolicyActivate,
    PolicyRevoke,
    StaffPasswordReset,
    StaffUpdate,
)
from cv_foundation.candidate_contracts import CandidateCreate
from cv_foundation.company_contracts import CompanyDeletePreviewRequest
from cv_foundation.database import SCHEMA_REVISION
from cv_foundation.erasure_contracts import CandidateErase
from cv_foundation.position_contracts import JDCreate
from cv_foundation.report_contracts import ReportRowsQuery
from cv_foundation.rubric_assist_contracts import REQUIREMENT_CEILING, RubricDraftRequest
from cv_foundation.rubric_contracts import (
    EXACT_DECIMAL_CHARACTERS,
    EXACT_TOTAL_CHARACTERS,
    RubricWrite,
    SourceWrite,
)
from cv_foundation.scoring import score
from cv_foundation.settings import ClosedModel, Component, Profile, load_settings
from cv_foundation.support_contracts import (
    ANNOUNCEMENT_BODY_CHARACTERS,
    ANNOUNCEMENT_TITLE_CHARACTERS,
    MESSAGE_CHARACTERS,
    AnnouncementCreate,
    SupportMessageCreate,
)
from fastapi.testclient import TestClient
from pydantic import ValidationError
from test_candidate_contracts import valid as candidate
from test_candidate_policy import declaration
from test_screening_contracts import criterion, rubric

SETTINGS = load_settings(
    Path(__file__).resolve().parents[2] / "infra/config/test.json", Profile.TEST, Component.API
)
RUBRICS = f"/staff/v1/companies/{uuid4()}/positions/{uuid4()}/rubric-definitions"
JD_VERSIONS = f"/staff/v1/companies/{uuid4()}/positions/{uuid4()}/jd-versions"
JOB_SOURCES = f"/staff/v1/companies/{uuid4()}/positions/{uuid4()}/job-source-versions"
ASSESSMENTS = f"/staff/v1/applications/{uuid4()}/assessments"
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


def test_the_largest_jd_source_and_assessment_the_settings_allow_are_read() -> None:
    r = SETTINGS.resources
    clef = "\N{MUSICAL SYMBOL G CLEF}"
    jd_body = {
        "expected_revision": 1,
        "content": clef * r.jd_content_characters,
        "source": clef * r.jd_source_characters,
        "status": "draft",
        "reference_date": None,
        "previous_jd_id": None,
    }
    JDCreate.model_validate(jd_body)

    source_text = clef * r.rubric_text_characters
    source_body = {
        "expected_revision": 1,
        "previous_id": None,
        "title": source_text,
        "content": source_text,
        "provenance": source_text,
        "license": source_text,
        "status": "draft",
    }
    SourceWrite.model_validate(source_body)

    def assessment_payload(character: str) -> dict[str, Any]:
        note = character * r.application_reason_characters
        return {
            "expected_revision": 1,
            "ai_proposal_id": str(uuid4()),
            "reason": note,
            "ratings": [
                {
                    "criterion_key": f"c_{index:02d}",
                    "level": 5,
                    "evidence_confirmed": True,
                    "evidence": [str(uuid4()) for _ in range(EVIDENCE_PER_CRITERION_MAX)],
                    "override_reason": note,
                }
                for index in range(r.rubric_criteria_limit)
            ],
        }

    assessment_utf8 = assessment_payload(clef)
    assessment_ascii = assessment_payload("a")
    AssessmentWrite.model_validate(assessment_utf8)
    AssessmentWrite.model_validate(assessment_ascii)

    jd_data = json.dumps(jd_body, ensure_ascii=False).encode("utf-8")
    source_data = json.dumps(source_body, ensure_ascii=False).encode("utf-8")
    assessment_utf8_data = json.dumps(assessment_utf8, ensure_ascii=False).encode("utf-8")
    assessment_ascii_data = json.dumps(assessment_ascii, ensure_ascii=False).encode("utf-8")
    for payload in (jd_data, source_data, assessment_utf8_data, assessment_ascii_data):
        assert len(payload) > 32_768

    headers = {
        "Authorization": "Bearer " + "t" * 43,
        "Idempotency-Key": str(uuid4()),
        "Content-Type": "application/json",
    }
    with TestClient(create_app(SETTINGS)) as client:
        for path, payload in (
            (JD_VERSIONS, jd_data),
            (JOB_SOURCES, source_data),
            (ASSESSMENTS, assessment_utf8_data),
        ):
            # No database here: past the body-size check, session auth returns 401.
            assert client.post(path, headers=headers, content=payload).status_code == 401
            # Exceeding the route's own bound still returns 413 REQUEST_LIMIT.
            too_big = client.post(path, headers=headers, content=payload + b" " * len(payload))
            assert too_big.status_code == 413 and too_big.json()["code"] == "REQUEST_LIMIT"
            # Unrelated routes and sub-paths keep the 32 KiB limit.
            general = client.post("/staff/v1/companies", headers=headers, content=payload)
            assert general.status_code == 413 and general.json()["code"] == "REQUEST_LIMIT"
            nested = client.post(path + "/extra", headers=headers, content=payload)
            assert nested.status_code == 413 and nested.json()["code"] == "REQUEST_LIMIT"

        ascii_ok = client.post(ASSESSMENTS, headers=headers, content=assessment_ascii_data)
        assert ascii_ok.status_code == 401
        general_ascii = client.post(
            "/staff/v1/companies", headers=headers, content=assessment_ascii_data
        )
        assert general_ascii.status_code == 413 and general_ascii.json()["code"] == "REQUEST_LIMIT"


def _nfd(text: str) -> str:
    return unicodedata.normalize("NFD", text)


def test_nfd_vietnamese_text_is_counted_after_nfc_normalization() -> None:
    # 1. Support messages and announcements: NFC length check + OpenAPI bounds preserved.
    title_nfc = "ệ" * ANNOUNCEMENT_TITLE_CHARACTERS
    body_nfc = "ệ" * ANNOUNCEMENT_BODY_CHARACTERS
    announcement = AnnouncementCreate(title=_nfd(title_nfc), body=_nfd(body_nfc))
    assert (announcement.title, announcement.body) == (title_nfc, body_nfc)
    with pytest.raises(ValidationError):
        AnnouncementCreate(title=_nfd("ệ" * (ANNOUNCEMENT_TITLE_CHARACTERS + 1)), body="ok")
    with pytest.raises(ValidationError):
        AnnouncementCreate(title="ok", body=_nfd("ệ" * (ANNOUNCEMENT_BODY_CHARACTERS + 1)))

    message_nfc = "ệ" * MESSAGE_CHARACTERS
    support_msg = SupportMessageCreate(body=_nfd(message_nfc))
    assert support_msg.body == message_nfc
    with pytest.raises(ValidationError):
        SupportMessageCreate(body=_nfd("ệ" * (MESSAGE_CHARACTERS + 1)))

    ann_props = AnnouncementCreate.model_json_schema()["properties"]
    assert ann_props["title"]["minLength"] == 1
    assert ann_props["title"]["maxLength"] == ANNOUNCEMENT_TITLE_CHARACTERS
    assert ann_props["body"]["minLength"] == 1
    assert ann_props["body"]["maxLength"] == ANNOUNCEMENT_BODY_CHARACTERS
    msg_props = SupportMessageCreate.model_json_schema()["properties"]
    assert msg_props["body"]["minLength"] == 1
    assert msg_props["body"]["maxLength"] == MESSAGE_CHARACTERS

    # 2. PDF upload reservation file_name: NFC before max_length=255 + OpenAPI bounds preserved.
    pdf_name_nfc = "ệ" * 250 + ".pdf"
    reservation = PdfReservation(
        file_name=_nfd("ệ" * 250) + ".pdf",
        byte_count=10,
        content_digest="a" * 64,
    )
    assert reservation.file_name == pdf_name_nfc
    with pytest.raises(ValidationError):
        PdfReservation(
            file_name=_nfd("ệ" * 252) + ".pdf",
            byte_count=10,
            content_digest="a" * 64,
        )
    pdf_props = PdfReservation.model_json_schema()["properties"]
    assert pdf_props["file_name"]["minLength"] == 1
    assert pdf_props["file_name"]["maxLength"] == 255

    # 2b. A corrected CV fact and its note.
    fact = FactReviewWrite(
        expected_revision=0,
        decision="corrected",
        value=_nfd("ệ" * 2000),
        note=_nfd("ệ" * 10_000),
    )
    assert (fact.value, fact.note) == ("ệ" * 2000, "ệ" * 10_000)
    with pytest.raises(ValidationError):
        FactReviewWrite(expected_revision=0, decision="corrected", value=_nfd("ệ" * 2001))

    # 3. Assessment reasons normalized to NFC at the contract boundary before length checks.
    reason_cap = SETTINGS.resources.application_reason_characters
    reason_nfc = "ệ" * reason_cap
    assessment = AssessmentWrite(
        expected_revision=1,
        ratings=[
            RatingInput(
                criterion_key="experience",
                level=4,
                evidence_confirmed=True,
                override_reason=_nfd(reason_nfc),
            )
        ],
        reason=_nfd(reason_nfc),
    )
    assert assessment.reason == reason_nfc
    assert assessment.ratings[0].override_reason == reason_nfc
    stub_auth: Any = SimpleNamespace()
    assessments_svc = Assessments(stub_auth, SETTINGS.resources)
    assert assessments_svc.authored(assessment.reason, "reason") == reason_nfc
    assert assessments_svc.authored(assessment.ratings[0].override_reason, "ratings") == reason_nfc
    too_long_assessment = AssessmentWrite(
        expected_revision=1,
        ratings=[RatingInput(criterion_key="experience", level=None)],
        reason=_nfd("ệ" * (reason_cap + 1)),
    )
    with pytest.raises(AssessmentError) as assess_err:
        assessments_svc.authored(too_long_assessment.reason, "reason")
    assert assess_err.value.status == 422
    assert assess_err.value.record["code"] == "ASSESSMENT_INPUT_INVALID"

    # 4. Application stage move passes NFC-normalized reason to SQL and keeps blank/control checks.
    captured_reasons: list[str | None] = []
    app_id = uuid4()

    class _MoveTx:
        def execute(self, statement: str, parameters: tuple[Any, ...] = ()) -> Any:
            if "database_ready" in statement:
                return SimpleNamespace(fetchone=lambda: (SCHEMA_REVISION,))
            reason_arg: str | None = parameters[3]
            captured_reasons.append(reason_arg)
            return SimpleNamespace(
                fetchone=lambda: (
                    {
                        "application": {
                            "id": str(app_id),
                            "scope_id": str(uuid4()),
                            "candidate_id": str(uuid4()),
                            "company_id": str(uuid4()),
                            "company_name": "Công ty mẫu",
                            "position_id": str(uuid4()),
                            "position_title": "Vị trí mẫu",
                            "jd_id": None,
                            "jd_version": None,
                            "rubric_definition_id": None,
                            "rubric_version": None,
                            "stage": "evaluating",
                            "stage_label": "Đang đánh giá",
                            "revision": 2,
                            "score": None,
                        },
                        "event": {
                            "id": str(uuid4()),
                            "from_stage": "received",
                            "to_stage": "evaluating",
                            "expected_revision": 1,
                            "revision": 2,
                            "actor_id": str(uuid4()),
                            "actor_login_name": "synthetic-recruiter",
                            "reason": reason_arg,
                            "created_at": "2026-12-25T10:00:00Z",
                        },
                        "replayed": False,
                    },
                )
            )

    @contextmanager
    def move_staff(_proof: str) -> Iterator[Any]:
        yield _MoveTx()

    move_auth: Any = SimpleNamespace(staff=move_staff)
    applications_svc = Applications(move_auth, SETTINGS.resources)
    move = ApplicationMove(expected_revision=1, target_stage="evaluating", reason=_nfd(reason_nfc))
    moved = applications_svc._move("tok", uuid4(), app_id, move)
    assert captured_reasons == [reason_nfc]
    assert moved.event.reason == reason_nfc

    for bad_reason in (_nfd("ệ" * (reason_cap + 1)), "abc\x07", "\n"):
        with pytest.raises(ApplicationError) as app_err:
            applications_svc._move(
                "tok",
                uuid4(),
                app_id,
                ApplicationMove(expected_revision=1, target_stage="evaluating", reason=bad_reason),
            )
        assert app_err.value.status == 422
        assert app_err.value.record.code == "APPLICATION_INPUT_INVALID"

    # Whitespace-only remains "" (not None) so SQL keeps STAGE_REASON_REQUIRED semantics.
    blank_move = ApplicationMove(expected_revision=1, target_stage="evaluating", reason="   ")
    assert blank_move.reason == ""

    # 5. Rubric assistant requirement: NFC before ceiling and service limit + OpenAPI preserved.
    max_req = SETTINGS.rubric_assistant.max_requirement_chars
    req_nfc = "ệ" * max_req
    jd_id = uuid4()
    draft_req = RubricDraftRequest(jd_id=jd_id, requirement=_nfd(req_nfc), source_ids=[])
    assert draft_req.requirement == req_nfc
    max_draft = RubricDraftRequest(
        jd_id=jd_id, requirement=_nfd("ệ" * REQUIREMENT_CEILING), source_ids=[]
    )
    assert len(max_draft.requirement) == REQUIREMENT_CEILING
    with pytest.raises(ValidationError):
        RubricDraftRequest(
            jd_id=jd_id, requirement=_nfd("ệ" * (REQUIREMENT_CEILING + 1)), source_ids=[]
        )
    req_props = RubricDraftRequest.model_json_schema()["properties"]
    assert req_props["requirement"]["minLength"] == 1
    assert req_props["requirement"]["maxLength"] == REQUIREMENT_CEILING

    owner_id = uuid4()
    tenant_id = uuid4()
    expected_draft_id = uuid4()

    class _AssistTx:
        def execute(self, statement: str, _parameters: tuple[Any, ...] = ()) -> Any:
            if "staff_require_v2" in statement:
                return SimpleNamespace(fetchone=lambda: ({"user_id": str(owner_id)},))
            if "cv.company" in statement:
                return SimpleNamespace(fetchone=lambda: (None,))
            if "cv.jd_version" in statement:
                return SimpleNamespace(fetchone=lambda: ("Nội dung JD mẫu.",))
            if "cv.job_source_version" in statement:
                return SimpleNamespace(fetchall=list)
            return SimpleNamespace(fetchone=lambda: None)

    @contextmanager
    def assist_transaction(_proof: str) -> Iterator[tuple[Any, UUID]]:
        yield _AssistTx(), tenant_id

    stub_positions: Any = SimpleNamespace(
        transaction=assist_transaction,
        parent=lambda _tx, _t, _c: None,
        record=lambda _tx, _t, _c, _p: SimpleNamespace(title="Kỹ sư phần mềm", archived_at=None),
    )
    stub_readiness: Any = SimpleNamespace(reason=lambda _runner: None)
    stub_runner: Any = SimpleNamespace(submit_task=lambda _task: expected_draft_id)
    assist_svc = RubricAssist(stub_positions, SETTINGS, stub_readiness, stub_runner)
    accepted = assist_svc.create("tok", uuid4(), uuid4(), draft_req)
    assert accepted.draft_id == expected_draft_id

    for bad_req in (_nfd("ệ" * (max_req + 1)), "   "):
        with pytest.raises(RubricAssistRefusal) as assist_err:
            assist_svc.create(
                "tok",
                uuid4(),
                uuid4(),
                RubricDraftRequest(jd_id=jd_id, requirement=bad_req, source_ids=[]),
            )
        assert assist_err.value.status == 422
        assert assist_err.value.code == "RUBRIC_DRAFT_REQUIREMENT_INVALID"
