"""Migration 0065 and the services around it: evidence of removed CVs, a PC clock set back,
reads that race an erasure or an edit, and the longest report cursor."""

from __future__ import annotations

import hashlib
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from conftest import AuthWorkspace
from cv_api import pdf_extraction
from cv_api.app import create_app
from cv_api.authentication import Authentication
from cv_foundation.database import Transaction, configured_database
from cv_foundation.rubric_contracts import EXACT_TOTAL_CHARACTERS
from cv_worker.pdf_extract import ExtractionError
from fastapi.testclient import TestClient
from httpx2 import Response
from psycopg.types.json import Jsonb
from role_business_fixture import create_candidate, headers
from test_applications import APPLICATIONS, approved_position, authority, checked, refusal
from test_fact_review import review
from test_pdf_extraction_runs import path, upload
from test_pdf_upload import base, client, pdf
from test_screening import RUNS
from test_storage_integration import Scenario, scenario

assert scenario is not None and client is not None

EXPERIENCE = [b"Experience", b"3 years Python"]
CANDIDATES = "/staff/v1/candidates"


def application(api: TestClient, case: Scenario) -> str:
    position = approved_position(case.workspace, authority(case.business.admin))
    body = {"candidate_id": case.candidate["id"], "position_id": position["position_id"]}
    created = api.post(APPLICATIONS, headers=headers(case.business.recruiter), json=body)
    return f"{APPLICATIONS}/{checked(created, 201)['application']['id']}/assessments"


def reviewed_cv(
    api: TestClient, case: Scenario, *, width: int = 300
) -> tuple[dict[str, Any], str, str]:
    """An uploaded CV with its "3 years Python" line confirmed: the document, the address of
    its extraction and the review's id."""
    document = upload(api, case, pdf(message=b") Tj 0 -20 Td (".join(EXPERIENCE), width=width))
    url = path(case, document)
    h = headers(case.business.recruiter)
    checked(api.post(url + "?revision=1", headers=h))
    facts = checked(api.get(url + "/facts?revision=1", headers=h))["facts"]
    [item] = [fact["item"] for fact in facts if fact["assertion"]["kind"] == "quantity"]
    confirmed = review(api, case, url, item, {"expected_revision": 0, "decision": "confirmed"})
    return document, url, checked(confirmed, 201)["review"]["id"]


def rate(
    api: TestClient,
    case: Scenario,
    url: str,
    level: int,
    evidence: list[str],
    *,
    expected: int = 0,
    key: str | None = None,
) -> Response:
    rating = {
        "criterion_key": "practice",
        "level": level,
        "evidence_confirmed": True,
        "evidence": evidence,
    }
    return api.post(
        url,
        headers=headers(case.business.recruiter, key),
        json={
            "expected_revision": expected,
            "reason": "SYNTHETIC second reading" if expected else None,
            "ratings": [rating],
        },
    )


@pytest.mark.parametrize("ending", ["removed", "damaged"])
def test_a_cv_staff_can_no_longer_open_is_no_evidence(
    scenario: Scenario, client: TestClient, ending: str
) -> None:
    api, case = client, scenario
    h = headers(case.business.recruiter)
    url = application(api, case)
    document, _, cited = reviewed_cv(api, case)
    checked(rate(api, case, url, 3, [cited]), 201)
    before = checked(api.get(url, headers=h))
    assert [fact["review_id"] for fact in before["facts"]] == [cited]
    assert before["reviewable_facts"] > 0

    item = f"{base(case)}/{document['document_id']}"
    if ending == "removed":
        body = {"document_revision": document["revision"]}
        checked(api.post(f"{item}/remove?revision=1", headers=h, json=body))
    else:
        with case.workspace.connect() as db:
            row = db.execute(
                "SELECT id FROM cv.file_intent WHERE storage_document_id=%s",
                (document["document_id"],),
            ).fetchone()
        assert row is not None
        case.disk_path(row[0], "objects").write_bytes(b"damaged")
        assert api.get(f"{item}/content?revision=1", headers=h).status_code >= 400

    after = checked(api.get(url, headers=h))
    assert (after["facts"], after["reviewable_facts"]) == ([], 0)
    # The stored assessment keeps the citation it was saved with.
    assert after["history"] == before["history"]
    refusal(rate(api, case, url, 3, [cited], expected=1), 409, "ASSESSMENT_EVIDENCE_INVALID")
    # Nothing is left to cite, so the staff attestation applies again.
    checked(rate(api, case, url, 2, [], expected=1), 201)


def test_a_restored_cv_asks_for_no_citation_until_it_is_read_again(
    scenario: Scenario, client: TestClient
) -> None:
    api, case = client, scenario
    h = headers(case.business.recruiter)
    url = application(api, case)
    document = upload(api, case, pdf(message=b") Tj 0 -20 Td (".join(EXPERIENCE)))
    extraction = path(case, document)
    checked(api.post(extraction + "?revision=1", headers=headers(case.business.recruiter)))
    assert checked(api.get(url, headers=h))["reviewable_facts"] > 0

    item = f"{base(case)}/{document['document_id']}"
    removed = checked(
        api.post(
            f"{item}/remove?revision=1",
            headers=headers(case.business.recruiter),
            json={"document_revision": document["revision"]},
        )
    )
    checked(
        api.post(
            f"{item}/restore?revision=1",
            headers=headers(case.business.recruiter),
            json={"document_revision": removed["revision"]},
        )
    )

    after = checked(api.get(url, headers=h))
    assert (after["reviewable_facts"], after["facts"]) == (0, [])
    refusal(api.get(extraction + "/facts?revision=1", headers=h), 409, "FACT_EXTRACTION_REQUIRED")
    checked(rate(api, case, url, 3, []), 201)

    checked(api.post(extraction + "?revision=1", headers=headers(case.business.recruiter)))
    assert checked(api.get(url, headers=h))["reviewable_facts"] > 0


def test_confirmed_facts_of_a_restored_cv_return_after_reading(
    scenario: Scenario, client: TestClient
) -> None:
    api, case = client, scenario
    h = headers(case.business.recruiter)
    url = application(api, case)
    document, extraction, cited = reviewed_cv(api, case)
    before = checked(api.get(url, headers=h))
    assert [fact["review_id"] for fact in before["facts"]] == [cited]

    item = f"{base(case)}/{document['document_id']}"
    removed = checked(
        api.post(
            f"{item}/remove?revision=1",
            headers=headers(case.business.recruiter),
            json={"document_revision": document["revision"]},
        )
    )
    checked(
        api.post(
            f"{item}/restore?revision=1",
            headers=headers(case.business.recruiter),
            json={"document_revision": removed["revision"]},
        )
    )

    after_restore = checked(api.get(url, headers=h))
    assert (after_restore["facts"], after_restore["reviewable_facts"]) == ([], 0)
    refusal(rate(api, case, url, 3, [cited]), 409, "ASSESSMENT_EVIDENCE_INVALID")

    checked(api.post(extraction + "?revision=1", headers=headers(case.business.recruiter)))
    after_read = checked(api.get(url, headers=h))
    assert [fact["review_id"] for fact in after_read["facts"]] == [cited]
    assert after_read["reviewable_facts"] > 0
    saved = checked(rate(api, case, url, 3, [cited]), 201)["assessment"]
    assert [ev["review_id"] for ev in saved["ratings"][0]["evidence"]] == [cited]


def test_facts_a_later_reading_replaced_ask_for_no_citation(
    scenario: Scenario, client: TestClient
) -> None:
    """After an upgrade a CV is read again. When the new reading holds no fact, those of the
    earlier one are listed nowhere, so nobody could review one and score by hand."""
    api, case = client, scenario
    url = application(api, case)
    document = upload(api, case, pdf(message=b") Tj 0 -20 Td (".join(EXPERIENCE)))
    h = headers(case.business.recruiter)
    checked(api.post(path(case, document) + "?revision=1", headers=h))
    assert checked(api.get(url, headers=h))["reviewable_facts"] > 0
    refusal(rate(api, case, url, 3, []), 422, "ASSESSMENT_EVIDENCE_REQUIRED")

    later = "e" * 64
    with case.workspace.connect() as db:
        db.execute(
            """INSERT INTO cv.staff_pdf_extraction
            SELECT (jsonb_populate_record(e,jsonb_build_object('definition_digest',%s::text,
             'result',jsonb_set(e.result,'{assertions}','[]')))).*
            FROM cv.staff_pdf_extraction e""",
            (later,),
        )
        db.execute(
            """INSERT INTO cv.staff_pdf_parse_attempt
            SELECT (jsonb_populate_record(r,jsonb_build_object('definition_digest',%s::text,
             'id',gen_random_uuid(),'closed_at',clock_timestamp()))).*
            FROM cv.staff_pdf_parse_attempt r""",
            (later,),
        )
    assert checked(api.get(url, headers=h))["reviewable_facts"] == 0
    checked(rate(api, case, url, 3, []), 201)


def test_rereading_with_a_new_parser_retires_old_reviews_and_keeps_saved_assessments(
    scenario: Scenario, client: TestClient
) -> None:
    """After a parser upgrade, re-reading a CV retires confirmed facts from the earlier reading so
    only the latest reading's reviews are usable, while saved assessments keep their citations."""
    api, case = client, scenario
    h = headers(case.business.recruiter)
    url = application(api, case)
    _, extraction, old_cited = reviewed_cv(api, case)
    old_status = checked(api.get(extraction + "?revision=1", headers=h))
    checked(rate(api, case, url, 3, [old_cited]), 201)
    before = checked(api.get(url, headers=h))
    assert [fact["review_id"] for fact in before["facts"]] == [old_cited]
    assert before["reviewable_facts"] > 0

    settings = case.settings()
    limits = settings.resources.model_copy(
        update={"max_text_characters": settings.resources.max_text_characters - 1}
    )
    with TestClient(
        create_app(settings.model_copy(update={"resources": limits})),
        base_url=str(case.workspace.client.base_url),
    ) as upgraded:
        refusal(
            upgraded.get(extraction + "/facts?revision=1", headers=h),
            409,
            "FACT_EXTRACTION_REQUIRED",
        )
        again = checked(
            upgraded.post(extraction + "?revision=1", headers=headers(case.business.recruiter))
        )
        assert again["state"] == "complete"
        assert again["definition_digest"] != old_status["definition_digest"]

        after_reread = checked(upgraded.get(url, headers=h))
        assert after_reread["facts"] == []
        assert after_reread["reviewable_facts"] > 0
        # The saved assessment keeps the citation it was recorded with.
        assert after_reread["history"] == before["history"]
        refusal(
            rate(upgraded, case, url, 3, [old_cited], expected=1),
            409,
            "ASSESSMENT_EVIDENCE_INVALID",
        )

        new_facts = checked(upgraded.get(extraction + "/facts?revision=1", headers=h))["facts"]
        [item] = [fact["item"] for fact in new_facts if fact["assertion"]["kind"] == "quantity"]
        confirmed = review(
            upgraded, case, extraction, item, {"expected_revision": 0, "decision": "confirmed"}
        )
        new_cited = checked(confirmed, 201)["review"]["id"]
        assert new_cited != old_cited

        after_confirm = checked(upgraded.get(url, headers=h))
        assert [fact["review_id"] for fact in after_confirm["facts"]] == [new_cited]
        saved = checked(rate(upgraded, case, url, 3, [new_cited], expected=1), 201)["assessment"]
        assert [ev["review_id"] for ev in saved["ratings"][0]["evidence"]] == [new_cited]
        final = checked(upgraded.get(url, headers=h))
        assert [entry["revision"] for entry in final["history"]] == [2, 1]
        assert final["history"][1] == before["history"][0]


def test_confirmed_fact_of_replaced_reading_becomes_unusable_when_new_reading_has_no_facts(
    scenario: Scenario, client: TestClient
) -> None:
    """When a later reading produces no reviewable facts, confirmed facts from the earlier reading
    are retired too, so staff cannot cite them and attestation applies again."""
    api, case = client, scenario
    h = headers(case.business.recruiter)
    url = application(api, case)
    _, _, old_cited = reviewed_cv(api, case)
    assert [fact["review_id"] for fact in checked(api.get(url, headers=h))["facts"]] == [old_cited]

    later = "f" * 64
    with case.workspace.connect() as db:
        db.execute(
            """INSERT INTO cv.staff_pdf_extraction
            SELECT (jsonb_populate_record(e,jsonb_build_object('definition_digest',%s::text,
             'result',jsonb_set(e.result,'{assertions}','[]')))).*
            FROM cv.staff_pdf_extraction e""",
            (later,),
        )
        db.execute(
            """INSERT INTO cv.staff_pdf_parse_attempt
            SELECT (jsonb_populate_record(r,jsonb_build_object('definition_digest',%s::text,
             'id',gen_random_uuid(),'closed_at',r.closed_at + interval '1 second'))).*
            FROM cv.staff_pdf_parse_attempt r""",
            (later,),
        )
    after = checked(api.get(url, headers=h))
    assert (after["facts"], after["reviewable_facts"]) == ([], 0)
    refusal(rate(api, case, url, 3, [old_cited]), 409, "ASSESSMENT_EVIDENCE_INVALID")
    checked(rate(api, case, url, 3, []), 201)


def test_a_line_cited_from_two_uploads_counts_once(scenario: Scenario, client: TestClient) -> None:
    api, case = client, scenario
    url = application(api, case)
    cited = [reviewed_cv(api, case, width=width)[2] for width in (300, 301, 302)]
    refused = rate(api, case, url, 4, cited)
    refusal(refused, 422, "ASSESSMENT_LEVEL_ABOVE_EVIDENCE")
    checked(rate(api, case, url, 3, cited), 201)


def test_a_repeated_save_returns_its_result_after_its_fact_changed(
    scenario: Scenario, client: TestClient
) -> None:
    api, case = client, scenario
    url = application(api, case)
    _, extraction, cited = reviewed_cv(api, case)
    key = str(uuid4())
    saved = checked(rate(api, case, url, 3, [cited], key=key), 201)
    with case.workspace.connect() as db:
        row = db.execute("SELECT item FROM cv.fact_review WHERE id=%s", (cited,)).fetchone()
    assert row is not None
    corrected = {"expected_revision": 1, "decision": "corrected", "value": "4 years", "note": "x"}
    checked(review(api, case, extraction, row[0], corrected), 201)
    again = checked(rate(api, case, url, 3, [cited], key=key), 201)
    assert again["replayed"] is True and again["assessment"] == saved["assessment"]
    # A new save still cannot cite the review that was replaced.
    stale = rate(api, case, url, 3, [cited], expected=1)
    refusal(stale, 409, "ASSESSMENT_EVIDENCE_INVALID")


def sign_in(w: AuthWorkspace, password: str | None = None) -> int:
    body = {
        "instance_id": w.instance_id,
        "login_name": "synthetic-admin",
        "password": w.password if password is None else password,
        "replace_oldest_session": True,
    }
    return w.client.post("/auth/v1/login", json=body).status_code


def test_a_sign_in_window_from_the_future_has_expired(workspace: AuthWorkspace) -> None:
    w = workspace
    w.bootstrap()
    policy = Authentication(None, w.settings).policy
    wrong = "SYNTHETIC wrong password " + uuid4().hex
    assert sign_in(w, wrong) == 401
    # The PC clock was a year ahead when the account used up its attempts, then corrected.
    with w.connect() as db:
        updated = db.execute(
            "UPDATE cv.auth_attempt SET window_started=window_started+interval '1 year',"
            "attempts=%s",
            (policy.account_attempt_limit,),
        ).rowcount
        assert updated == 1
        db.execute(
            "UPDATE cv.auth_installation SET window_started=window_started+interval '1 year',"
            "attempts=%s",
            (policy.global_attempt_limit,),
        )
    assert sign_in(w) == 200
    # The window that replaced it still closes at the limit on failed attempts.
    failed = [sign_in(w, wrong) for _ in range(policy.account_attempt_limit)]
    assert failed == [401] * policy.account_attempt_limit
    assert sign_in(w) == 401


def test_successful_sign_in_clears_account_throttle_for_mandatory_password_change(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    w.bootstrap()
    policy = Authentication(None, w.settings).policy
    admin = w.login()
    login_name = "synthetic-v21-" + uuid4().hex
    created = checked(
        w.client.post(
            "/staff/v1/users",
            headers=headers(admin),
            json={"login_name": login_name, "password": w.password, "role": "recruiter"},
        )
    )
    temporary = "SYNTHETIC temp password " + uuid4().hex
    checked(
        w.client.post(
            f"/staff/v1/users/{created['user_id']}/password",
            headers=headers(admin),
            json={"password": temporary, "expected_revision": created["revision"]},
        )
    )

    wrong = "SYNTHETIC wrong password " + uuid4().hex
    for _ in range(policy.account_attempt_limit - 1):
        refusal(
            w.client.post(
                "/auth/v1/login",
                json={
                    "instance_id": w.instance_id,
                    "login_name": login_name,
                    "password": wrong,
                },
            ),
            401,
            "AUTH_DENIED",
        )
    login_digest = hashlib.sha256(login_name.encode("utf-8")).hexdigest()
    with w.connect() as db:
        before_row = db.execute(
            "SELECT attempts FROM cv.auth_attempt WHERE login_digest=%s", (login_digest,)
        ).fetchone()
        inst_before = db.execute(
            "SELECT attempts FROM cv.auth_installation WHERE singleton"
        ).fetchone()
    assert before_row == (policy.account_attempt_limit - 1,)
    assert inst_before is not None

    # The final admitted attempt signs in with the temporary password.
    signed = checked(
        w.client.post(
            "/auth/v1/login",
            json={
                "instance_id": w.instance_id,
                "login_name": login_name,
                "password": temporary,
            },
        )
    )
    assert signed["password_change_required"] is True
    assert signed["identity"]["password_change_required"] is True

    with w.connect() as db:
        after_row = db.execute(
            "SELECT attempts FROM cv.auth_attempt WHERE login_digest=%s", (login_digest,)
        ).fetchone()
        inst_after = db.execute(
            "SELECT attempts FROM cv.auth_installation WHERE singleton"
        ).fetchone()
    # The account throttle row is cleared; the installation-wide counter stays incremented.
    assert after_row is None
    assert inst_after == (int(inst_before[0]) + 1,)

    # Mandatory password change succeeds immediately instead of hitting PASSWORD_CHANGE_THROTTLED.
    chosen = "SYNTHETIC chosen password " + uuid4().hex
    changed = checked(
        w.client.post(
            "/auth/v1/password",
            headers=headers(signed),
            json={"current_password": temporary, "new_password": chosen},
        )
    )
    assert changed["password_change_required"] is False
    checked(w.client.get("/staff/v1/access", headers=headers(signed)))


def set_clock_back_a_year(w: AuthWorkspace) -> None:
    """What the database looks like after the PC clock was a year ahead and was then corrected:
    everything recorded until now lies in the future."""
    with w.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute(
            "UPDATE cv.policy_version SET activated_at=activated_at+interval '1 year',"
            "expires_at=expires_at+interval '1 year'"
        )
        db.execute(
            "UPDATE cv.privacy_scope SET consent_expires_at=consent_expires_at+interval '1 year'"
        )


def test_a_person_recorded_under_a_wrong_clock_can_be_erased(scenario: Scenario) -> None:
    case = scenario
    api, admin = case.workspace.client, headers(case.business.admin)
    target = case.candidate["id"]
    set_clock_back_a_year(case.workspace)
    [item] = checked(api.get("/staff/v1/erasure/due", headers=admin))["items"]
    assert (item["candidate_id"], item["erasure_allowed"]) == (target, True)
    assert item["openable"] is False
    # Nothing has ended: the list says to check the clock first.
    assert (item["consent_status"], item["consent_ended_at"]) == ("policy_not_started", None)
    with case.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute(
            "UPDATE cv.policy_version SET activated_at=clock_timestamp()-interval '2 days',"
            "expires_at=clock_timestamp()-interval '1 day' WHERE id="
            "(SELECT source_policy_id FROM cv.privacy_scope WHERE candidate_id=%s)",
            (target,),
        )
    # One policy has: no clock opens the record again.
    [ended] = checked(api.get("/staff/v1/erasure/due", headers=admin))["items"]
    assert ended["consent_status"] == "policy_ended"
    checked(
        api.post(
            f"{CANDIDATES}/{target}/erasure",
            headers=headers(case.business.admin),
            json={"expected_revision": ended["revision"]},
        )
    )
    assert checked(api.get("/staff/v1/erasure/due", headers=admin))["items"] == []


def test_an_expired_person_whose_pinned_policy_ended_is_not_openable(scenario: Scenario) -> None:
    case = scenario
    api, admin = case.workspace.client, headers(case.business.admin)
    target = case.candidate["id"]
    with case.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute(
            "UPDATE cv.privacy_scope SET consent_at=clock_timestamp()-interval '2 days',"
            "consent_expires_at=clock_timestamp()-interval '1 day' WHERE candidate_id=%s",
            (target,),
        )
    [before] = checked(api.get("/staff/v1/erasure/due", headers=admin))["items"]
    assert before["candidate_id"] == target
    assert before["consent_status"] == "expired"
    assert before["consent_ended_at"] is not None
    assert before["openable"] is True
    checked(api.get(f"{CANDIDATES}/{target}", headers=admin))

    with case.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute(
            "UPDATE cv.policy_version SET activated_at=clock_timestamp()-interval '2 days',"
            "expires_at=clock_timestamp()-interval '1 day' WHERE id=%s",
            (case.business.body["consent_policy_id"],),
        )
    [after] = checked(api.get("/staff/v1/erasure/due", headers=admin))["items"]
    assert after["candidate_id"] == target
    assert after["consent_status"] == "expired"
    assert after["consent_ended_at"] is not None
    assert after["openable"] is False
    refusal(api.get(f"{CANDIDATES}/{target}", headers=admin), 403, "CANDIDATE_ACCESS_DENIED")


def test_a_cv_read_again_after_the_clock_is_set_back_is_read(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    case, api, h = scenario, client, headers(scenario.business.recruiter)
    target = application(api, case).split("/")[-2]
    position = checked(api.get(f"{APPLICATIONS}/{target}", headers=h))["position_id"]
    body = {"position_id": position, "title": "Lô thử nghiệm (hư cấu)"}
    run = checked(api.post(RUNS, headers=headers(case.business.recruiter), json=body), 201)["run"]
    items = f"{RUNS}/{run['id']}/items"
    body = {"application_id": target}
    checked(api.post(items, headers=headers(case.business.recruiter), json=body))
    document = upload(api, case, pdf(message=b") Tj 0 -20 Td (".join(EXPERIENCE)))
    reading = path(case, document) + "?revision=1"

    def timed_out(*_: Any, **__: Any) -> None:
        raise ExtractionError("EXTRACTION_TIMEOUT")

    with monkeypatch.context() as patch:
        patch.setattr(pdf_extraction, "run_pdf_extraction", timed_out)
        failed = checked(api.post(reading, headers=headers(case.business.recruiter)))
    assert failed["state"] == "failed"
    with case.workspace.connect() as db:
        db.execute("SET session_replication_role=replica")
        db.execute("UPDATE cv.staff_pdf_parse_attempt SET closed_at=closed_at+interval '1 day'")
    again = checked(api.post(reading, headers=headers(case.business.recruiter)))
    assert again["state"] == "complete"
    [row] = checked(api.get(f"{RUNS}/{run['id']}/board", headers=h))["items"]
    assert row["document"]["extraction"] == "complete"


def test_default_policies_from_the_future_are_replaced(workspace: AuthWorkspace) -> None:
    w = workspace
    w.bootstrap()
    admin = w.login()
    defaults = "/staff/v1/policies/defaults"
    first = checked(w.client.post(defaults, headers=headers(admin)))
    set_clock_back_a_year(w)
    second = checked(w.client.post(defaults, headers=headers(admin)))
    assert sorted(second["created"]) == sorted(first["created"])
    pins = {f"{kind}_policy_id": second[kind] for kind in second["created"]}
    listed = checked_list(w.client.get("/staff/v1/policies", headers=headers(admin)))
    assert {p["policy_id"] for p in listed} >= set(pins.values())
    checked(w.client.post(CANDIDATES, headers=headers(admin), json=person(pins)), 201)


def checked_list(response: Response) -> list[dict[str, Any]]:
    assert response.status_code == 200, response.text
    value: list[dict[str, Any]] = response.json()
    return value


def person(pins: dict[str, str]) -> dict[str, Any]:
    return {
        "display_name": "Ứng viên SYNTHETIC",
        "email": "synthetic-clock@example.invalid",
        "phone": None,
        "source_kind": "staff_entry",
        "source_description": "SYNTHETIC attributed source assertion",
        **pins,
        "consent_confirmed": True,
        "synthetic": True,
        "consent_expires_at": (datetime.now(UTC) + timedelta(days=5)).isoformat(),
    }


@contextmanager
def held(case: Scenario, token: str) -> Iterator[Transaction]:
    """A staff transaction the test keeps open while another request runs."""
    settings = case.workspace.settings
    with Authentication(configured_database(settings), settings).staff(token) as tx:
        yield tx


def wait_until_blocked(w: AuthWorkspace) -> None:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        with w.connect() as db:
            row = db.execute(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE usename='cv_runtime' AND wait_event_type='Lock'"
            ).fetchone()
        if row is not None and row[0] > 0:
            return
        time.sleep(0.01)
    raise AssertionError("no request waits for the open transaction")


def during(case: Scenario, token: str, change: str, parameters: tuple[Any, ...], url: str) -> Any:
    """The answer to a read of `url` that starts while `change` is not committed yet."""
    w = case.workspace
    with ThreadPoolExecutor(1) as pool:
        with held(case, token) as tx:
            tx.execute(change, parameters)
            answer = pool.submit(w.client.get, url, headers=headers(case.business.recruiter))
            wait_until_blocked(w)
        return answer.result(timeout=30)


ERASE = "SELECT cv.candidate_erase_v2(%s,%s)"
EDIT = (
    "SELECT cv.candidate_write_v2('edit',%s,1,%s,%s,cv.candidate_installed_limits()->'definition')"
)


@pytest.mark.parametrize("read", ["list", "duplicates"])
def test_a_list_leaves_out_a_person_erased_meanwhile(scenario: Scenario, read: str) -> None:
    case = scenario
    # The same contact as the scenario's candidate, so each is the other's duplicate.
    gone = create_candidate(case.workspace, case.business)
    url = CANDIDATES if read == "list" else f"{CANDIDATES}/{case.candidate['id']}/duplicates"
    answer = checked(during(case, case.admin, ERASE, (gone["id"], 1), url))
    left = [case.candidate["id"]] if read == "list" else []
    assert [item["id"] for item in answer["items"]] == left


def test_the_page_cursor_moves_past_an_erased_person(scenario: Scenario) -> None:
    case = scenario
    people = [create_candidate(case.workspace, case.business)["id"] for _ in range(2)]
    first, second, third = sorted([case.candidate["id"], *people])
    url = f"{CANDIDATES}?limit=2"
    page = checked(during(case, case.admin, ERASE, (second, 1), url))
    assert [item["id"] for item in page["items"]] == [first]
    rest = case.workspace.client.get(
        f"{url}&after={page['next_after']}", headers=headers(case.business.recruiter)
    )
    assert [item["id"] for item in checked(rest)["items"]] == [third]


@pytest.mark.parametrize("read", ["list", "detail"])
def test_a_read_shows_a_person_as_edited_meanwhile(scenario: Scenario, read: str) -> None:
    case = scenario
    target = case.candidate["id"]
    body = {**case.business.body, "display_name": "Tên đã sửa", "correction_reason": "SYNTHETIC"}
    url = CANDIDATES if read == "list" else f"{CANDIDATES}/{target}"
    parameters = (target, uuid4(), Jsonb(body))
    answer = checked(during(case, case.recruiter, EDIT, parameters, url))
    record = answer["items"][0] if read == "list" else answer
    assert (record["id"], record["revision"]) == (target, 2)
    assert record["display_name"] == "Tên đã sửa"


def test_a_detail_read_during_an_erasure_finds_nobody(scenario: Scenario) -> None:
    case = scenario
    target = case.candidate["id"]
    answer = during(case, case.admin, ERASE, (target, 1), f"{CANDIDATES}/{target}")
    refusal(answer, 404, "CANDIDATE_NOT_FOUND")


def test_a_report_page_follows_the_longest_exact_total(scenario: Scenario) -> None:
    case = scenario
    total = "3." + "9" * (EXACT_TOTAL_CHARACTERS - 2)
    answer = case.workspace.client.get(
        f"/staff/v1/reports/applications?after_id={uuid4()}&after_total={total}",
        headers=headers(case.business.recruiter),
    )
    assert checked(answer)["items"] == []


def test_existing_support_thread_blocks_new_messages_after_staff_deactivation(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    w.bootstrap()
    admin = w.login()
    login_name = "synthetic-v22-" + uuid4().hex
    rec = checked(
        w.client.post(
            "/staff/v1/users",
            headers=headers(admin),
            json={"login_name": login_name, "password": w.password, "role": "recruiter"},
        )
    )
    recruiter = w.login(login_name)
    staff_id = str(rec["user_id"])
    thread_url = f"/staff/v1/support/threads/{staff_id}/messages"

    # Both sides write so the thread exists and the admin holds a prior idempotency key.
    from_staff = checked(
        w.client.post(
            thread_url,
            headers=headers(recruiter),
            json={"body": "Câu hỏi trước khi khóa (hư cấu)"},
        ),
        201,
    )["message"]
    admin_key = str(uuid4())
    from_admin = checked(
        w.client.post(
            thread_url,
            headers=headers(admin, admin_key),
            json={"body": "Phản hồi trước khi khóa (hư cấu)"},
        ),
        201,
    )["message"]

    # Admin deactivates the recruiter.
    checked(
        w.client.post(
            f"/staff/v1/users/{staff_id}",
            headers=headers(admin),
            json={"expected_revision": rec["revision"], "role": "recruiter", "active": False},
        )
    )

    # Reading the existing thread and marking it read still succeed.
    listed = checked(w.client.get(thread_url, headers=headers(admin)))
    assert [item["id"] for item in listed["items"]] == [from_staff["id"], from_admin["id"]]
    marked = checked(
        w.client.post(
            f"/staff/v1/support/threads/{staff_id}/read",
            headers=headers(admin),
            json={"through_seq": from_admin["seq"]},
        )
    )
    assert marked["read_seq"] == from_admin["seq"]

    # Replaying the admin's already-sent message still replays cleanly.
    replayed = checked(
        w.client.post(
            thread_url,
            headers=headers(admin, admin_key),
            json={"body": "Phản hồi trước khi khóa (hư cấu)"},
        ),
        201,
    )
    assert replayed["replayed"] is True and replayed["message"]["id"] == from_admin["id"]

    # Sending a new message to the deactivated staff member's thread is refused.
    refusal(
        w.client.post(
            thread_url,
            headers=headers(admin),
            json={"body": "Nhắn thêm sau khi khóa (hư cấu)"},
        ),
        404,
        "SUPPORT_THREAD_NOT_FOUND",
    )
    after = checked(w.client.get(thread_url, headers=headers(admin)))
    assert [item["id"] for item in after["items"]] == [from_staff["id"], from_admin["id"]]

    # Promoting a recruiter with an existing thread to admin also blocks new messages.
    promoted_login = "synthetic-v22-role-" + uuid4().hex
    promoted = checked(
        w.client.post(
            "/staff/v1/users",
            headers=headers(admin),
            json={"login_name": promoted_login, "password": w.password, "role": "recruiter"},
        )
    )
    promoted_id = str(promoted["user_id"])
    promoted_url = f"/staff/v1/support/threads/{promoted_id}/messages"
    first = checked(
        w.client.post(
            promoted_url,
            headers=headers(admin),
            json={"body": "Tin trước khi đổi vai trò (hư cấu)"},
        ),
        201,
    )["message"]
    checked(
        w.client.post(
            f"/staff/v1/users/{promoted_id}",
            headers=headers(admin),
            json={"expected_revision": promoted["revision"], "role": "admin", "active": True},
        )
    )
    promoted_listed = checked(w.client.get(promoted_url, headers=headers(admin)))
    assert [item["id"] for item in promoted_listed["items"]] == [first["id"]]
    refusal(
        w.client.post(
            promoted_url,
            headers=headers(admin),
            json={"body": "Tin sau khi thành quản trị viên (hư cấu)"},
        ),
        404,
        "SUPPORT_THREAD_NOT_FOUND",
    )


def test_support_threads_mark_promoted_admin_inactive_and_keep_recruiter_active(
    workspace: AuthWorkspace,
) -> None:
    w = workspace
    w.bootstrap()
    admin = w.login()
    promoted = checked(
        w.client.post(
            "/staff/v1/users",
            headers=headers(admin),
            json={
                "login_name": "synthetic-promoted-" + uuid4().hex,
                "password": w.password,
                "role": "recruiter",
            },
        )
    )
    active_staff = checked(
        w.client.post(
            "/staff/v1/users",
            headers=headers(admin),
            json={
                "login_name": "synthetic-recruiter-" + uuid4().hex,
                "password": w.password,
                "role": "recruiter",
            },
        )
    )
    promoted_id = str(promoted["user_id"])
    active_id = str(active_staff["user_id"])
    for staff_id in (promoted_id, active_id):
        checked(
            w.client.post(
                f"/staff/v1/support/threads/{staff_id}/messages",
                headers=headers(admin),
                json={"body": "Trao đổi hỗ trợ (hư cấu)"},
            ),
            201,
        )
    checked(
        w.client.post(
            f"/staff/v1/users/{promoted_id}",
            headers=headers(admin),
            json={"expected_revision": promoted["revision"], "role": "admin", "active": True},
        )
    )
    items = checked(w.client.get("/staff/v1/support/threads", headers=headers(admin)))["items"]
    by_staff = {item["staff_user_id"]: item["active"] for item in items}
    assert by_staff == {promoted_id: False, active_id: True}
