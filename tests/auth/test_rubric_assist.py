"""The rubric assistant over HTTP: a draft shares the AI runner's model slot, is kept in memory
for its owner only, and never writes to the database. No test loads a real model; the stub
evaluator's stand-in model gives a fixed chat answer."""

from __future__ import annotations

import json
import time
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any, NoReturn
from uuid import uuid4

import pytest
from cv_api import rubric_assist
from cv_api.authentication import Authentication
from cv_foundation.database import PersistenceError
from cv_foundation.rubric_assist_contracts import RubricAssistError
from cv_foundation.rubric_contracts import DEFAULT_ENGINE, DEFAULT_POLICY
from cv_worker.local_ai.supervisor import ModelRole
from network_fixture import network_workspace
from psycopg import sql
from test_ai_assessments import (
    WAIT_S,
    AiCase,
    ai_case,
    request_ai,
    store_extraction,
    wait_done,
    wait_for,
)
from test_ai_proposal_sql import second_application
from test_applications import (
    Recruitment,
    approved_position,
    authority,
    checked,
    setup_recruitment,
)
from test_rubrics import setup_job


def criterion(title: str, weight: int) -> dict[str, Any]:
    return {
        "title": title,
        "description": f"Kinh nghiệm {title} trong công việc.",
        "evidence_requirement": f"Dự án dùng {title}; CV chưa thể hiện thì để Chưa rõ.",
        "levels": [f"Năng lực {title} bậc {n} được mô tả rõ." for n in "abcde"],
        "weight": weight,
        "mandatory": title == "Python",
    }


def chat(content: str) -> dict[str, object]:
    return {"choices": [{"message": {"content": content}, "finish_reason": "stop"}]}


GOOD = chat(
    json.dumps(
        {
            "criteria": [criterion("Python", 40), criterion("SQL", 20), criterion("Docker", 20)],
            "notes_vi": "Chưa rõ yêu cầu tiếng Anh.",
        },
        ensure_ascii=False,
    )
)


@pytest.fixture
def ai(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[AiCase]:
    with ai_case(pytestconfig, monkeypatch, tmp_path, fake=False) as case:
        case.stub.task_answer = GOOD
        yield case


def drafts(r: Recruitment) -> str:
    p = r.position
    return f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}/rubric-drafts"


def source_id(r: Recruitment) -> str:
    p = r.position
    page = checked(
        r.workspace.client.get(
            f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}"
            "/job-source-versions",
            headers=r.admin.headers(),
        )
    )
    return str(page["items"][0]["id"])


def ask(
    r: Recruitment,
    requirement: str = "Cần backend Python, SQL và Docker; Python là bắt buộc.",
    *,
    previous: str | None = None,
    sources: list[str] | None = None,
    jd: str | None = None,
    staff: Any = None,
) -> Any:
    return r.workspace.client.post(
        drafts(r),
        headers=(staff or r.recruiter).headers(),
        json={
            "jd_id": jd or r.position["jd_id"],
            "requirement": requirement,
            "source_ids": [source_id(r)] if sources is None else sources,
            "previous_draft_id": previous,
        },
    )


def state(r: Recruitment, draft: str, staff: Any = None) -> dict[str, Any]:
    return checked(
        r.workspace.client.get(f"{drafts(r)}/{draft}", headers=(staff or r.recruiter).headers())
    )


def finished(r: Recruitment, draft: str, staff: Any = None) -> dict[str, Any]:
    deadline = time.monotonic() + WAIT_S
    while True:
        value = state(r, draft, staff)
        if value["state"] in ("completed", "failed"):
            return value
        assert time.monotonic() < deadline, value
        time.sleep(0.02)


# The authentication binding of each pooled connection (cv.auth_bind): every authenticated
# request rewrites its row, reads included, so it says nothing about what a route writes.
AUTH_BINDING = "transaction_context"


def snapshot(r: Recruitment) -> dict[str, list[str]]:
    """Every row of every table of the cv schema but the authentication binding."""
    with r.workspace.connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        tables = [
            name
            for (name,) in db.execute(
                "SELECT tablename FROM pg_tables WHERE schemaname='cv' ORDER BY 1"
            )
            if name != AUTH_BINDING
        ]
        return {
            table: [
                row
                for (row,) in db.execute(
                    sql.SQL("SELECT to_jsonb(t)::text FROM cv.{} t ORDER BY 1").format(
                        sql.Identifier(table)
                    )
                )
            ]
            for table in tables
        }


def test_a_draft_is_normalised_for_staff_and_writes_nothing(ai: AiCase) -> None:
    r = ai.r
    rubric = checked(
        r.workspace.client.get(
            f"/staff/v1/companies/{r.position['company_id']}/positions/"
            f"{r.position['position_id']}/rubric-definitions/{r.position['rubric_definition_id']}",
            headers=r.admin.headers(),
        )
    )["definition"]
    source = source_id(r)
    before = snapshot(r)
    accepted = checked(ask(r), 202)
    done = finished(r, accepted["draft_id"])
    assert snapshot(r) == before
    assert ai.stub.tasks == [ModelRole.AI1] and ai.stub.batches == []
    assert (done["state"], done["error_code"], done["queue_ahead"]) == ("completed", None, 0)
    result = done["result"]
    assert (result["prompt_version"], result["turn"]) == ("rd-v1", 1)
    assert result["notes_vi"] == "Chưa rõ yêu cầu tiếng Anh."
    definition = result["definition"]
    assert [c["key"] for c in definition["criteria"]] == ["python", "sql", "docker"]
    assert [c["weight"] for c in definition["criteria"]] == ["50", "25", "25"]
    assert all(c["source_ids"] == [source] for c in definition["criteria"])
    assert definition["criteria"][0]["mandatory"] == {"kind": "evidence_present"}
    # The current rubric's title, policy and declared engine; the JD staff chose.
    assert definition["policy"] == rubric["policy"]
    assert definition["declared_engine"] == rubric["declared_engine"]
    assert (definition["title"], definition["jd_id"]) == (rubric["title"], r.position["jd_id"])
    issues = result["quality"]["issues"]
    assert not [i for i in issues if i["severity"] == "error"]
    assert {i["id"] for i in issues} == {
        f"SEMANTIC_REVIEW:{k}" for k in ["python", "sql", "docker"]
    }
    assert result["quality"]["approval_ready"] is False
    # What AI 1 read: the JD and the requirement, as data in the user turn.
    [client] = ai.stub.clients
    [request] = client.requests
    user = request["messages"][1]["content"]  # type: ignore[index]
    assert "Cần backend Python, SQL và Docker" in user and "Chưa có bản nháp trước." in user
    # Staff save it through the existing flow, like a rubric they wrote.
    p = r.position
    saved = r.workspace.client.post(
        f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}/rubric-definitions",
        headers=r.admin.headers(),
        json={
            "expected_revision": p["position_revision"],
            "previous_id": p["rubric_definition_id"],
            "status": "draft",
            "definition": definition,
            "reviewed_warnings": [],
        },
    )
    assert checked(saved, 201)["rubric"]["status"] == "draft"


def test_first_draft_on_position_without_rubric_carries_both_defaults(ai: AiCase) -> None:
    r = ai.r
    company, position, jd, source = setup_job(r.workspace, r.admin)
    fresh = replace(
        r,
        position={
            "company_id": company,
            "position_id": position["id"],
            "position_revision": position["revision"],
            "jd_id": jd["id"],
        },
    )
    accepted = checked(ask(fresh, sources=[source["id"]], jd=jd["id"]), 202)
    done = finished(fresh, accepted["draft_id"])
    assert (done["state"], done["error_code"], done["queue_ahead"]) == ("completed", None, 0)
    result = done["result"]
    definition = result["definition"]
    assert definition["policy"] == DEFAULT_POLICY.model_dump(mode="json")
    assert definition["declared_engine"] == DEFAULT_ENGINE.model_dump(mode="json")
    codes = {issue["code"] for issue in result["quality"]["issues"]}
    assert "POLICY_MISSING" not in codes
    assert "ENGINE_REFERENCE_MISSING" not in codes
    assert not [issue for issue in result["quality"]["issues"] if issue["severity"] == "error"]


def test_draft_on_position_with_incomplete_saved_draft_fills_missing_defaults(ai: AiCase) -> None:
    r = ai.r
    company, position, jd, source = setup_job(r.workspace, r.admin)
    incomplete_definition = {
        "title": "",
        "jd_id": jd["id"],
        "calculation": "ordinal-1-5-unknown-v1",
        "unknown": "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
        "rounding": "half_up_once_two_decimal_places",
        "criteria": [],
        "policy": {**DEFAULT_POLICY.model_dump(mode="json"), "intervals": []},
        "declared_engine": {
            **DEFAULT_ENGINE.model_dump(mode="json"),
            "profile_reference": "",
        },
    }
    saved = checked(
        r.workspace.client.post(
            f"/staff/v1/companies/{company}/positions/{position['id']}/rubric-definitions",
            headers=r.admin.headers(),
            json={
                "expected_revision": position["revision"],
                "previous_id": None,
                "status": "draft",
                "definition": incomplete_definition,
                "reviewed_warnings": [],
            },
        ),
        201,
    )
    incomplete = replace(
        r,
        position={
            "company_id": company,
            "position_id": position["id"],
            "position_revision": saved["position_revision"],
            "jd_id": jd["id"],
        },
    )
    accepted = checked(ask(incomplete, sources=[source["id"]], jd=jd["id"]), 202)
    done = finished(incomplete, accepted["draft_id"])
    assert (done["state"], done["error_code"], done["queue_ahead"]) == ("completed", None, 0)
    result = done["result"]
    definition = result["definition"]
    assert definition["title"] == f"Bộ tiêu chí {position['title']}"
    assert definition["policy"] == DEFAULT_POLICY.model_dump(mode="json")
    assert definition["declared_engine"] == DEFAULT_ENGINE.model_dump(mode="json")
    codes = {issue["code"] for issue in result["quality"]["issues"]}
    assert not ({"DEFINITION_INCOMPLETE", "POLICY_MISSING", "ENGINE_REFERENCE_MISSING"} & codes)
    assert not [issue for issue in result["quality"]["issues"] if issue["severity"] == "error"]


def test_a_draft_waits_for_the_running_batch_and_no_batch_starts_before_it(ai: AiCase) -> None:
    r = ai.r
    first = r.create()
    store_extraction(r, first)
    ai.stub.gate.clear()
    checked(request_ai(r, first), 202)
    wait_for(lambda: len(ai.stub.inputs) == 1)
    draft = checked(ask(r), 202)["draft_id"]
    waiting = state(r, draft)
    assert (waiting["state"], waiting["queue_ahead"]) == ("queued", 1)
    # A job queued while the draft waits must not be claimed before the draft has run.
    later = second_application(r, "SYNTHETIC sau bản nháp")
    store_extraction(r, later)
    checked(request_ai(r, later), 202)
    ai.stub.task_gate.clear()
    ai.stub.gate.set()
    assert wait_done(r, first)["job"]["state"] == "completed"
    wait_for(lambda: ai.stub.tasks == [ModelRole.AI1])
    assert state(r, draft)["state"] == "running"
    time.sleep(0.3)
    assert ai.stub.batches == [1]
    ai.stub.task_gate.set()
    assert finished(r, draft)["state"] == "completed"
    assert wait_done(r, later)["job"]["state"] == "completed"
    assert ai.stub.batches == [1, 1]


def test_a_conversation_continues_its_own_draft_up_to_the_turn_limit(ai: AiCase) -> None:
    r = ai.r
    limit = ai.settings.rubric_assistant.max_turns
    draft = checked(ask(r, "Lượt 1."), 202)["draft_id"]
    assert finished(r, draft)["result"]["turn"] == 1
    for turn in range(2, limit + 1):
        draft = checked(ask(r, f"Lượt {turn}.", previous=draft), 202)["draft_id"]
        assert finished(r, draft)["result"]["turn"] == turn
    last = ai.stub.clients[-1].requests[0]["messages"][1]["content"]  # type: ignore[index]
    assert "1. Lượt 1.\n2. Lượt 2." in last and f"{limit}. Lượt {limit}." in last
    assert "Bản nháp trước:" in last
    refused = checked(ask(r, "Thêm nữa.", previous=draft), 422)
    assert refused["code"] == "RUBRIC_DRAFT_TURNS_EXCEEDED"
    # Another staff user cannot continue it, nor read it.
    other = checked(ask(r, "Tiếp.", previous=draft, staff=r.admin), 409)
    assert other["code"] == "RUBRIC_DRAFT_PREVIOUS_UNAVAILABLE"
    unknown = state(r, draft, r.admin)
    assert (unknown["state"], unknown["error_code"], unknown["result"]) == (
        "failed",
        "AI_INTERRUPTED",
        None,
    )


def test_a_draft_belongs_to_its_position(ai: AiCase) -> None:
    r = ai.r
    here = checked(ask(r, staff=r.admin), 202)["draft_id"]
    assert finished(r, here, r.admin)["state"] == "completed"
    there = replace(r, position=approved_position(r.workspace, authority(r.business.admin)))
    # The same staff user, in another position they may write: neither read nor continued.
    read = state(there, here, r.admin)
    assert (read["state"], read["error_code"], read["result"]) == (
        "failed",
        "AI_INTERRUPTED",
        None,
    )
    refused = checked(ask(there, previous=here, staff=r.admin), 409)
    assert refused["code"] == "RUBRIC_DRAFT_PREVIOUS_UNAVAILABLE"
    assert state(r, here, r.admin)["state"] == "completed"


def test_one_open_draft_per_staff_user(ai: AiCase) -> None:
    r = ai.r
    ai.stub.task_gate.clear()
    first = checked(ask(r), 202)["draft_id"]
    busy = checked(ask(r), 409)
    assert busy["code"] == "RUBRIC_DRAFT_BUSY" and busy["message"]
    other = checked(ask(r, staff=r.admin), 202)["draft_id"]
    assert state(r, other, r.admin)["queue_ahead"] == 1
    ai.stub.task_gate.set()
    assert finished(r, first)["state"] == "completed"


def test_a_failed_draft_reports_its_code(ai: AiCase) -> None:
    r = ai.r
    ai.stub.task_answer = chat('{"criteria":[],"notes_vi":""}')
    done = finished(r, checked(ask(r), 202)["draft_id"])
    assert (done["state"], done["error_code"], done["result"]) == (
        "failed",
        "AI_OUTPUT_INVALID",
        None,
    )
    assert done["message"] == "Mô hình AI trả về kết quả không hợp lệ."


def test_refused_requests_queue_nothing_and_write_nothing(ai: AiCase) -> None:
    r = ai.r
    before = snapshot(r)
    client = r.workspace.client
    assert client.post(drafts(r), json={}).status_code == 401
    assert client.get(f"{drafts(r)}/{uuid4()}").status_code == 401
    assert checked(ask(r, jd=str(uuid4())), 404)["code"] == "JD_NOT_FOUND"
    assert checked(ask(r, sources=[str(uuid4())]), 422)["code"] == "RUBRIC_DRAFT_SOURCE_INVALID"
    too_long = "x" * (ai.settings.rubric_assistant.max_requirement_chars + 1)
    assert checked(ask(r, too_long), 422)["code"] == "RUBRIC_DRAFT_REQUIREMENT_INVALID"
    assert checked(ask(r, "   "), 422)["code"] == "RUBRIC_DRAFT_REQUIREMENT_INVALID"
    assert checked(ask(r, previous=str(uuid4())), 409)["code"] == (
        "RUBRIC_DRAFT_PREVIOUS_UNAVAILABLE"
    )
    p = r.position
    elsewhere = f"/staff/v1/companies/{p['company_id']}/positions/{uuid4()}/rubric-drafts"
    response = client.post(
        elsewhere,
        headers=r.recruiter.headers(),
        json={"jd_id": p["jd_id"], "requirement": "Python.", "source_ids": []},
    )
    assert response.status_code == 404
    assert ai.stub.tasks == []
    assert snapshot(r) == before


def test_a_draft_from_an_earlier_process_is_reported_interrupted(ai: AiCase) -> None:
    gone = state(ai.r, str(uuid4()))
    assert (gone["state"], gone["error_code"]) == ("failed", "AI_INTERRUPTED")
    assert gone["message"] == "Lượt chạy AI bị ngắt trước khi xong."


def test_an_unpinned_assistant_prompt_stops_only_the_assistant(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(rubric_assist, "qualified", lambda *_: False)
    with ai_case(pytestconfig, monkeypatch, tmp_path, fake=False) as case:
        refused = checked(ask(case.r), 409)
        assert (refused["code"], refused["reason"]) == (
            "RUBRIC_ASSIST_UNAVAILABLE",
            "RUBRIC_ASSIST_PROMPT_MISMATCH",
        )
        # CV assessments still run.
        application = case.r.create()
        store_extraction(case.r, application)
        checked(request_ai(case.r, application), 202)
        assert wait_done(case.r, application)["job"]["state"] == "completed"


def test_without_local_ai_the_assistant_is_unavailable(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        r = setup_recruitment(workspace)
        refused = checked(ask(r), 409)
        assert (refused["code"], refused["reason"]) == (
            "RUBRIC_ASSIST_UNAVAILABLE",
            "RUBRIC_ASSIST_DISABLED",
        )


def test_archived_position_and_company_refuse_new_drafts_but_keep_reading_existing(
    ai: AiCase,
) -> None:
    r = ai.r
    p = r.position
    existing = checked(ask(r), 202)["draft_id"]
    assert finished(r, existing)["state"] == "completed"
    assert ai.stub.tasks == [ModelRole.AI1]

    archived_message = "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới."
    position_url = f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}"
    checked(
        r.workspace.client.post(
            f"{position_url}/archive",
            headers=r.admin.headers(),
            json={"expected_revision": p["position_revision"]},
        )
    )
    assert state(r, existing)["state"] == "completed"
    pos_refused = checked(ask(r), 409)
    assert pos_refused["code"] == "POSITION_ARCHIVED"
    assert pos_refused["message"] == archived_message
    assert ai.stub.tasks == [ModelRole.AI1]

    checked(
        r.workspace.client.post(
            f"/staff/v1/companies/{p['company_id']}/archive",
            headers=r.admin.headers(),
            json={"expected_revision": 1},
        )
    )
    assert state(r, existing)["state"] == "completed"
    parent_refused = checked(ask(r), 409)
    assert parent_refused["code"] == "POSITION_PARENT_ARCHIVED"
    assert parent_refused["message"] == archived_message
    assert ai.stub.tasks == [ModelRole.AI1]


def test_too_many_sources_are_refused_with_the_rubric_limit_error(ai: AiCase) -> None:
    r = ai.r
    p = r.position
    limit = ai.settings.resources.rubric_source_limit
    sources = [source_id(r)]
    revision = p["position_revision"]
    sources_url = (
        f"/staff/v1/companies/{p['company_id']}/positions/{p['position_id']}/job-source-versions"
    )
    for index in range(limit):
        created = checked(
            r.workspace.client.post(
                sources_url,
                headers=r.admin.headers(),
                json={
                    "expected_revision": revision,
                    "previous_id": None,
                    "title": f"SYNTHETIC source {index + 2}",
                    "content": "SYNTHETIC domain requirement.",
                    "provenance": "SYNTHETIC staff author",
                    "license": "SYNTHETIC test use only",
                    "status": "approved",
                },
            ),
            201,
        )
        revision = created["position_revision"]
        sources.append(str(created["source"]["id"]))

    refused = checked(ask(r, sources=sources), 422)
    assert refused["code"] == "RUBRIC_LIMIT_EXCEEDED"
    assert refused["message"] == "Số tiêu chí, mức hoặc nguồn vượt giới hạn cấu hình."
    assert ai.stub.tasks == []

    accepted = checked(ask(r, sources=sources[:limit]), 202)
    assert finished(r, accepted["draft_id"])["state"] == "completed"


def test_position_errors_conform_to_rubric_assist_error_contract(
    ai: AiCase, monkeypatch: pytest.MonkeyPatch
) -> None:
    r = ai.r
    p = r.position
    client = r.workspace.client
    body = {"jd_id": p["jd_id"], "requirement": "Python.", "source_ids": []}
    draft_url = f"{drafts(r)}/{uuid4()}"

    def assert_error(response: Any, status: int, code: str) -> None:
        assert response.status_code == status, (response.status_code, response.text)
        assert response.headers.get("cache-control") == "no-store"
        payload = response.json()
        assert not ({"field", "action", "errors"} & payload.keys())
        parsed = RubricAssistError.model_validate(payload)
        assert parsed.code == code
        assert parsed.message

    # 1. Logged-out or invalid Bearer token (401).
    revoked_session = r.workspace.login()
    revoked_headers = {"Authorization": f"Bearer {revoked_session['token']}"}
    checked(client.post("/auth/v1/logout", headers=revoked_headers))
    before = snapshot(r)
    for bad_headers in (revoked_headers, {"Authorization": "Bearer synthetic-invalid-token"}):
        assert_error(client.post(drafts(r), headers=bad_headers, json=body), 401, "AUTH_DENIED")
        assert_error(client.get(draft_url, headers=bad_headers), 401, "AUTH_DENIED")

    # 2. Account lacking position.write (403).
    def deny_write(_tx: Any) -> NoReturn:
        raise PersistenceError("ACCESS_DENIED")

    with monkeypatch.context() as patch:
        patch.setattr(rubric_assist.RubricAssist, "_writer", staticmethod(deny_write))
        assert_error(
            client.post(drafts(r), headers=r.recruiter.headers(), json=body),
            403,
            "POSITION_ACCESS_DENIED",
        )
        assert_error(
            client.get(draft_url, headers=r.recruiter.headers()),
            403,
            "POSITION_ACCESS_DENIED",
        )

    # 3. Missing position_id on POST/GET and missing company_id on GET (404).
    missing_position = f"/staff/v1/companies/{p['company_id']}/positions/{uuid4()}/rubric-drafts"
    missing_company = f"/staff/v1/companies/{uuid4()}/positions/{p['position_id']}/rubric-drafts"
    assert_error(
        client.post(missing_position, headers=r.recruiter.headers(), json=body),
        404,
        "POSITION_NOT_FOUND",
    )
    assert_error(
        client.get(f"{missing_position}/{uuid4()}", headers=r.recruiter.headers()),
        404,
        "POSITION_NOT_FOUND",
    )
    assert_error(
        client.get(f"{missing_company}/{uuid4()}", headers=r.recruiter.headers()),
        404,
        "POSITION_PARENT_NOT_FOUND",
    )

    # 4. Simulated DATABASE_UNAVAILABLE (503).
    def unavailable_staff(*_args: Any, **_kwargs: Any) -> NoReturn:
        raise PersistenceError("DATABASE_UNAVAILABLE")

    with monkeypatch.context() as patch:
        patch.setattr(Authentication, "staff", unavailable_staff)
        assert_error(
            client.post(drafts(r), headers=r.recruiter.headers(), json=body),
            503,
            "DATABASE_UNAVAILABLE",
        )
        assert_error(
            client.get(draft_url, headers=r.recruiter.headers()),
            503,
            "DATABASE_UNAVAILABLE",
        )

    assert ai.stub.tasks == []
    assert snapshot(r) == before
