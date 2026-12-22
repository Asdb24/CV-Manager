"""Phase 16: staff review extracted CV facts before anything scores the CV."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from cv_api.app import create_app
from fastapi.testclient import TestClient
from role_business_fixture import headers
from test_pdf_extraction_runs import path, upload
from test_pdf_upload import client, pdf
from test_storage_integration import Scenario, scenario

assert scenario is not None and client is not None

LINES = [
    b"Skills",
    b"Python; Name: SQL",
    b"Experience",
    b"3 years Python",
]


def extracted(api: TestClient, case: Scenario) -> tuple[str, list[dict[str, Any]]]:
    document = upload(api, case, pdf(message=b") Tj 0 -20 Td (".join(LINES)))
    url = path(case, document)
    run = api.post(url + "?revision=1", headers=headers(case.business.recruiter))
    assert run.status_code == 200, run.json()
    assertions = []
    for index in range(1, run.json()["assertion_count"] + 1):
        response = api.get(
            url + f"/assertions/{index}?revision=1", headers=headers(case.business.recruiter)
        )
        assertions.append(response.json()["assertion"])
    return url, assertions


def review(
    api: TestClient,
    case: Scenario,
    url: str,
    item: int,
    body: dict[str, Any],
    key: str | None = None,
) -> Any:
    return api.post(
        url + f"/facts/{item}?revision=1",
        headers=headers(case.business.recruiter, key or str(uuid4())),
        json=body,
    )


def test_facts_need_an_extraction_first(scenario: Scenario, client: TestClient) -> None:
    document = upload(client, scenario, pdf(message=b"Skills) Tj 0 -20 Td (Python"))
    response = client.get(
        path(scenario, document) + "/facts?revision=1",
        headers=headers(scenario.business.recruiter),
    )
    assert response.status_code == 409 and response.json()["code"] == "FACT_EXTRACTION_REQUIRED"


def test_list_hides_private_facts_and_keeps_page_citations(
    scenario: Scenario, client: TestClient
) -> None:
    url, assertions = extracted(client, scenario)
    listed = client.get(url + "/facts?revision=1", headers=headers(scenario.business.recruiter))
    assert listed.status_code == 200, listed.json()
    facts = listed.json()["facts"]
    private = {i + 1 for i, a in enumerate(assertions) if a["kind"] in ("contact", "private")}
    assert private, "the fixture must contain a private line"
    assert {fact["item"] for fact in facts} == set(range(1, len(assertions) + 1)) - private
    for fact in facts:
        assert fact["assertion"] == assertions[fact["item"] - 1]
        assert fact["assertion"]["locator"]["page"] == 1
        assert fact["history"] == []
    # A private fact can never be reviewed into scoring.
    refused = review(
        client, scenario, url, min(private), {"expected_revision": 0, "decision": "confirmed"}
    )
    assert refused.status_code == 404 and refused.json()["code"] == "FACT_NOT_FOUND"


def test_a_cv_read_by_an_earlier_parser_waits_to_be_read_again(
    scenario: Scenario, client: TestClient
) -> None:
    """An upgrade that changes the parser definition keeps the old result stored and shows the
    CV as not read yet; staff's next reading stores the new one beside it."""
    url, _ = extracted(client, scenario)
    recruiter = headers(scenario.business.recruiter)
    old = client.get(url + "?revision=1", headers=recruiter).json()
    settings = scenario.settings()
    limits = settings.resources.model_copy(
        update={"max_text_characters": settings.resources.max_text_characters - 1}
    )
    with TestClient(
        create_app(settings.model_copy(update={"resources": limits})),
        base_url=str(scenario.workspace.client.base_url),
    ) as upgraded:
        waiting = upgraded.get(url + "?revision=1", headers=recruiter)
        assert waiting.status_code == 200 and waiting.json()["state"] == "pending"
        assert upgraded.get(url + "/pages/1?revision=1", headers=recruiter).status_code == 404
        facts = upgraded.get(url + "/facts?revision=1", headers=recruiter)
        assert facts.status_code == 409 and facts.json()["code"] == "FACT_EXTRACTION_REQUIRED"
        again = upgraded.post(url + "?revision=1", headers=recruiter).json()
        assert again["state"] == old["state"] == "complete"
        assert again["definition_digest"] != old["definition_digest"]
        assert upgraded.get(url + "/facts?revision=1", headers=recruiter).status_code == 200
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_extraction").fetchone() == (2,)


def test_reviews_are_append_only_need_a_note_to_change_and_replay(
    scenario: Scenario, client: TestClient
) -> None:
    url, _ = extracted(client, scenario)
    facts = client.get(url + "/facts?revision=1", headers=headers(scenario.business.recruiter))
    item = facts.json()["facts"][0]["item"]
    key = str(uuid4())
    first = review(
        client, scenario, url, item, {"expected_revision": 0, "decision": "confirmed"}, key
    )
    assert first.status_code == 201, first.json()
    record = first.json()["review"]
    assert (record["revision"], record["decision"], record["value"]) == (1, "confirmed", None)
    assert record["actor_login_name"].startswith("synthetic-business-")
    replay = review(
        client, scenario, url, item, {"expected_revision": 0, "decision": "confirmed"}, key
    )
    assert replay.status_code == 201 and replay.json() == {"review": record, "replayed": True}
    reused = review(
        client, scenario, url, item, {"expected_revision": 0, "decision": "rejected"}, key
    )
    assert reused.status_code == 409 and reused.json()["code"] == "IDEMPOTENCY_CONFLICT"

    silent = review(
        client,
        scenario,
        url,
        item,
        {"expected_revision": 1, "decision": "corrected", "value": "4 năm"},
    )
    assert silent.status_code == 422 and silent.json()["code"] == "FACT_NOTE_REQUIRED"
    second = review(
        client,
        scenario,
        url,
        item,
        {
            "expected_revision": 1,
            "decision": "corrected",
            "value": "4 năm Python",
            "note": "Đối chiếu lại với dòng kinh nghiệm.\nỨng viên xác nhận qua điện thoại.",
        },
    )
    assert second.status_code == 201, second.json()
    assert second.json()["review"]["previous_id"] == record["id"]
    stale = review(
        client,
        scenario,
        url,
        item,
        {"expected_revision": 1, "decision": "rejected", "note": "Bản cũ"},
    )
    assert stale.status_code == 409 and stale.json()["code"] == "FACT_REVISION_CONFLICT"
    history = client.get(url + "/facts?revision=1", headers=headers(scenario.business.recruiter))
    current = next(f for f in history.json()["facts"] if f["item"] == item)
    assert [h["revision"] for h in current["history"]] == [2, 1]
    assert current["history"][0]["value"] == "4 năm Python"


def test_invalid_decisions_write_nothing(scenario: Scenario, client: TestClient) -> None:
    url, _ = extracted(client, scenario)
    facts = client.get(url + "/facts?revision=1", headers=headers(scenario.business.recruiter))
    item = facts.json()["facts"][0]["item"]
    for body in [
        {"expected_revision": 0, "decision": "corrected"},
        {"expected_revision": 0, "decision": "confirmed", "value": "thêm"},
        {"expected_revision": 0, "decision": "corrected", "value": "   "},
        {"expected_revision": 0, "decision": "corrected", "value": "a\nb"},
        {"expected_revision": 0, "decision": "approved"},
        {"expected_revision": -1, "decision": "confirmed"},
    ]:
        response = review(client, scenario, url, item, body)
        assert response.status_code == 422, (body, response.json())
    missing = review(client, scenario, url, 9999, {"expected_revision": 0, "decision": "confirmed"})
    assert missing.status_code == 404 and missing.json()["code"] == "FACT_NOT_FOUND"
    after = client.get(url + "/facts?revision=1", headers=headers(scenario.business.recruiter))
    assert all(fact["history"] == [] for fact in after.json()["facts"])
