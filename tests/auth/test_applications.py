"""Phase 12 backend acceptance over actual loopback HTTP and PostgreSQL."""

from __future__ import annotations

import json
import socket
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from threading import Barrier
from typing import Any, Protocol
from uuid import uuid4

import pytest
from conftest import AuthWorkspace
from cv_foundation.database import SCHEMA_REVISION
from cv_foundation.settings import Settings
from network_fixture import evidence, network_workspace, rows, snapshot
from pydantic import ValidationError
from role_business_fixture import BusinessFixture, bootstrap_business, create_candidate, headers
from test_companies import RoleAuthority, disable_staff
from test_positions import prefix
from test_rubrics import definition_body, setup_job

APPLICATIONS = "/staff/v1/applications"
LABELS = {
    "received": "Đã nhận",
    "evaluating": "Đang đánh giá",
    "interview": "Phỏng vấn",
    "hired": "Đã tuyển",
    "not_continuing": "Không tiếp tục",
}


class Response(Protocol):
    @property
    def status_code(self) -> int: ...

    @property
    def text(self) -> str: ...

    def json(self) -> Any: ...


def checked(response: Response, status: int = 200) -> dict[str, Any]:
    assert response.status_code == status, (response.status_code, response.text)
    value: dict[str, Any] = response.json()
    return value


def refusal(response: Response, status: int, code: str, field: str | None = None) -> None:
    body = checked(response, status)
    assert body["code"] == code
    if field is not None:
        assert body["field"] == field
    assert not ({"detail", "ctx", "input", "traceback"} & body.keys())
    assert "PRIVATE_SYNTHETIC_EXTRA" not in response.text


def authority(session: dict[str, Any]) -> RoleAuthority:
    identity = session["identity"]
    return RoleAuthority(session["token"], identity["tenant_id"], identity["user_id"])


def approved_position(workspace: AuthWorkspace, admin: RoleAuthority) -> dict[str, Any]:
    company, position, jd, source = setup_job(workspace, admin)
    path = f"{prefix(company)}/{position['id']}/rubric-definitions"
    body = definition_body(position, jd, source)
    draft = checked(workspace.client.post(path, headers=admin.headers(), json=body), 201)
    body.update(
        expected_revision=draft["position_revision"],
        previous_id=draft["rubric"]["id"],
        status="approved",
        reviewed_warnings=["SEMANTIC_REVIEW:practice"],
    )
    approved = checked(workspace.client.post(path, headers=admin.headers(), json=body), 201)
    assert approved["rubric"]["execution_state"] == "unqualified"
    return {
        "company_id": company,
        "position_id": position["id"],
        "position_revision": approved["position_revision"],
        "jd_id": jd["id"],
        "rubric_definition_id": approved["rubric"]["id"],
    }


@dataclass(repr=False)
class Recruitment:
    workspace: AuthWorkspace
    business: BusinessFixture
    candidate: dict[str, Any]
    position: dict[str, Any]

    @property
    def admin(self) -> RoleAuthority:
        return authority(self.business.admin)

    @property
    def recruiter(self) -> RoleAuthority:
        return authority(self.business.recruiter)

    @property
    def create_body(self) -> dict[str, Any]:
        return {"candidate_id": self.candidate["id"], "position_id": self.position["position_id"]}

    def create(self, *, key: str | None = None) -> dict[str, Any]:
        return checked(
            self.workspace.client.post(
                APPLICATIONS, headers=self.recruiter.headers(key), json=self.create_body
            ),
            201,
        )


def setup_recruitment(workspace: AuthWorkspace) -> Recruitment:
    business = bootstrap_business(workspace)
    return Recruitment(
        workspace,
        business,
        create_candidate(workspace, business),
        approved_position(workspace, authority(business.admin)),
    )


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def move(
    r: Recruitment,
    application_id: str,
    revision: int,
    stage: str,
    *,
    reason: str | None = None,
    actor: RoleAuthority | None = None,
    key: str | None = None,
) -> Response:
    return r.workspace.client.post(
        f"{APPLICATIONS}/{application_id}/stage",
        headers=(actor or r.recruiter).headers(key),
        json={"expected_revision": revision, "target_stage": stage, "reason": reason},
    )


def assert_attribution(
    workspace: AuthWorkspace,
    result: dict[str, Any],
    actor: RoleAuthority,
    *,
    previous: str | None,
    current: str,
    revision: int,
    reason: str | None = None,
    key: str,
) -> None:
    app, event = result["application"], result["event"]
    assert (app["stage"], app["stage_label"], app["revision"], app["score"]) == (
        current,
        LABELS[current],
        revision,
        None,
    )
    assert (event["from_stage"], event["to_stage"], event["revision"]) == (
        previous,
        current,
        revision,
    )
    assert event["actor_id"] == actor.user and event["reason"] == reason
    [account] = rows(workspace, "staff_user", tenant_id=actor.tenant, id=actor.user)
    assert event["actor_login_name"] == account["login_name"]
    assert event["expected_revision"] == (None if previous is None else revision - 1)
    [record] = rows(workspace, "application", id=app["id"])
    assert record["tenant_id"] == actor.tenant
    for field in (
        "scope_id",
        "candidate_id",
        "position_id",
        "stage",
        "revision",
        "jd_id",
        "rubric_definition_id",
    ):
        assert record[field] == app[field]
    [stored] = rows(workspace, "stage_event", id=event["id"])
    assert stored["application_id"] == app["id"] and stored["scope_id"] == app["scope_id"]
    for field in ("actor_id", "from_stage", "to_stage", "revision", "reason"):
        assert stored[field] == event[field]
    instant = datetime.fromisoformat(event["created_at"])
    assert instant.tzinfo is not None and datetime.fromisoformat(stored["created_at"]) == instant
    [receipt] = rows(workspace, "command_result_v2", operation_key=key)
    operation = "application.create" if previous is None else "application.stage"
    result_id = app["id"] if previous is None else event["id"]
    assert (receipt["result_id"], receipt["actor_id"], receipt["operation"]) == (
        result_id,
        actor.user,
        operation,
    )
    [audit] = rows(workspace, "audit_event", record_id=result_id, action=operation)
    assert audit["actor_id"] == actor.user and audit["scope_id"] == app["scope_id"]
    assert datetime.fromisoformat(audit["created_at"]) >= instant


def test_fixture_smoke(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        business = bootstrap_business(workspace)
        candidate = create_candidate(workspace, business)
        response = workspace.client.get(
            f"/staff/v1/candidates/{candidate['id']}", headers=headers(business.recruiter)
        )
        assert response.status_code == 200
        assert response.json()["id"] == candidate["id"]
        with workspace.connect() as db:
            assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (
                SCHEMA_REVISION,
            )
        [profile] = rows(workspace, "candidate_profile_v2", candidate_id=candidate["id"])
        [change] = rows(workspace, "candidate_change_v2", candidate_id=candidate["id"])
        assert profile["revision"] == change["revision"] == 1
        assert change["actor_id"] == business.recruiter["identity"]["user_id"]
        assert not snapshot(workspace)["evaluation"]


def test_two_applications_keep_distinct_pins_stages_and_histories(recruitment: Recruitment) -> None:
    r = recruitment
    w = r.workspace
    second_position = approved_position(w, r.admin)
    first_key, second_key = str(uuid4()), str(uuid4())
    first = r.create(key=first_key)
    second_body = {**r.create_body, "position_id": second_position["position_id"]}
    second = checked(
        w.client.post(APPLICATIONS, headers=r.recruiter.headers(second_key), json=second_body),
        201,
    )
    for result, position, key in (
        (first, r.position, first_key),
        (second, second_position, second_key),
    ):
        assert_attribution(
            w, result, r.recruiter, previous=None, current="received", revision=1, key=key
        )
        app = result["application"]
        for field in ("position_id", "company_id", "jd_id", "rubric_definition_id"):
            assert app[field] == position[field]
        assert app["candidate_id"] == r.candidate["id"]
    a, b = first["application"], second["application"]
    assert a["id"] != b["id"] and a["scope_id"] == b["scope_id"]
    sibling_before = rows(w, "stage_event", application_id=b["id"])
    sibling_record = rows(w, "application", id=b["id"])
    key = str(uuid4())
    moved = checked(move(r, a["id"], 1, "evaluating", key=key))
    assert_attribution(
        w, moved, r.recruiter, previous="received", current="evaluating", revision=2, key=key
    )
    assert rows(w, "stage_event", application_id=b["id"]) == sibling_before
    assert rows(w, "application", id=b["id"]) == sibling_record

    page = checked(
        w.client.get(
            APPLICATIONS, headers=r.recruiter.headers(), params={"candidate_id": r.candidate["id"]}
        )
    )
    assert {item["id"]: item for item in page["items"]} == {
        a["id"]: moved["application"],
        b["id"]: b,
    }
    for record, event_list in (
        (moved["application"], [first["event"], moved["event"]]),
        (b, [second["event"]]),
    ):
        url = f"{APPLICATIONS}/{record['id']}"
        assert checked(w.client.get(url, headers=r.recruiter.headers())) == record
        assert (
            checked(w.client.get(url + "/history", headers=r.recruiter.headers()))["items"]
            == event_list
        )

    before = snapshot(w)
    assert r.create(key=first_key) == {
        **first,
        "application": moved["application"],
        "replayed": True,
    }
    refusal(
        w.client.post(APPLICATIONS, headers=r.recruiter.headers(), json=r.create_body),
        409,
        "APPLICATION_DUPLICATE",
    )
    refusal(
        w.client.post(APPLICATIONS, headers=r.recruiter.headers(first_key), json=second_body),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    assert snapshot(w) == before
    assert not before["evaluation"] and not before["intake"]
    evidence(
        "two-application-histories",
        application_rows=len(rows(w, "application")),
        first_stage=moved["application"]["stage"],
        first_revision=moved["application"]["revision"],
        sibling_stage=b["stage"],
        sibling_revision=b["revision"],
        first_history_rows=len(rows(w, "stage_event", application_id=a["id"])),
        sibling_history_rows=len(rows(w, "stage_event", application_id=b["id"])),
        sibling_unchanged=True,
        rejected_and_replayed_side_effects=0,
        evaluation_rows=len(before["evaluation"]),
        intake_rows=len(before["intake"]),
    )


def test_stage_rules_and_every_manual_path(recruitment: Recruitment) -> None:
    r = recruitment
    w = r.workspace
    application_id = r.create()["application"]["id"]
    current, revision = "received", 1

    def denied(stage: str, code: str, *, status: int = 409, reason: str | None = None) -> None:
        before = snapshot(w)
        response = move(r, application_id, revision, stage, reason=reason)
        refusal(response, status, code)
        if code == "APPLICATION_ACCESS_DENIED":
            assert "chỉ quản trị viên mở lại được" in response.json()["message"]
        assert snapshot(w) == before

    def allowed(stage: str, *, reason: str | None = None, admin: bool = False) -> None:
        nonlocal current, revision
        actor = r.admin if admin else r.recruiter
        key = str(uuid4())
        result = checked(
            move(r, application_id, revision, stage, reason=reason, actor=actor, key=key)
        )
        assert_attribution(
            w,
            result,
            actor,
            previous=current,
            current=stage,
            revision=revision + 1,
            reason=reason,
            key=key,
        )
        current, revision = stage, revision + 1

    for stage in ("received", "interview", "hired"):
        denied(stage, "STAGE_TRANSITION_DENIED")
    allowed("not_continuing", reason="Ứng viên xin dừng")
    denied("received", "APPLICATION_ACCESS_DENIED", status=403, reason="Xin mở lại")
    before = snapshot(w)
    refusal(
        move(r, application_id, revision, "received", actor=r.admin),
        422,
        "STAGE_REASON_REQUIRED",
        "reason",
    )
    assert snapshot(w) == before
    allowed("received", admin=True, reason="Đã xác nhận lại")
    allowed("evaluating")
    for blank in (None, "", "   ", "\u00a0\u2003"):
        denied("received", "STAGE_REASON_REQUIRED", status=422, reason=blank)
    denied("hired", "STAGE_TRANSITION_DENIED")
    allowed("received", reason="Cần xác nhận nguồn")
    allowed("evaluating")
    allowed("not_continuing")
    allowed("received", admin=True, reason="Mở lại hồ sơ đã dừng")
    allowed("evaluating")
    allowed("interview", reason="Đã kiểm tra thông tin")
    denied("received", "STAGE_TRANSITION_DENIED", reason="Không được nhảy bước")
    denied("evaluating", "STAGE_REASON_REQUIRED", status=422, reason=" ")
    allowed("evaluating", reason="Cần bổ sung đánh giá")
    allowed("interview")
    allowed("not_continuing")
    allowed("received", admin=True, reason="Ứng viên xác nhận lịch")
    allowed("evaluating", admin=True)
    allowed("interview", admin=True)
    allowed("hired")
    denied("received", "APPLICATION_ACCESS_DENIED", status=403, reason="Không đủ thẩm quyền")
    for stage in ("not_continuing", "hired"):
        denied(stage, "STAGE_TRANSITION_DENIED", reason="Không đủ thẩm quyền")
    allowed("received", admin=True, reason="Mở lại theo xác nhận")
    before = snapshot(w)
    refusal(
        move(r, application_id, revision - 1, "evaluating"), 409, "APPLICATION_REVISION_CONFLICT"
    )
    assert snapshot(w) == before

    evidence(
        "manual-stage-paths",
        final_stage=current,
        final_revision=revision,
        history_rows=len(rows(w, "stage_event", application_id=application_id)),
        evaluation_rows=len(rows(w, "evaluation")),
        rejected_side_effects=0,
    )


def test_invalid_raw_requests_binding_and_nonstaff_are_atomic(recruitment: Recruitment) -> None:
    r = recruitment
    w = r.workspace
    app = r.create()["application"]
    target = f"{APPLICATIONS}/{app['id']}/stage"
    unbound = checked(
        w.client.post(
            prefix(r.position["company_id"]),
            headers=r.admin.headers(),
            json={"title": "SYNTHETIC unbound"},
        ),
        201,
    )["position"]
    before = snapshot(w)
    for body in (
        {},
        {**r.create_body, "candidate_id": False},
        {**r.create_body, "position_id": None},
        {**r.create_body, "PRIVATE_SYNTHETIC_EXTRA": "private"},
        {**r.create_body, "purpose_id": str(uuid4())},
        {**r.create_body, "stage": "hired", "score": 5},
    ):
        refusal(
            w.client.post(APPLICATIONS, headers=r.recruiter.headers(), json=body),
            422,
            "APPLICATION_INPUT_INVALID",
        )
    refusal(
        w.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={**r.create_body, "position_id": unbound["id"]},
        ),
        409,
        "APPLICATION_BINDING_INVALID",
        "position_id",
    )
    for revision in (None, "1", True, 1.0, 0, -1, 2147483648):
        refusal(
            w.client.post(
                target,
                headers=r.recruiter.headers(),
                json={"expected_revision": revision, "target_stage": "evaluating"},
            ),
            422,
            "APPLICATION_INPUT_INVALID",
            "expected_revision",
        )
    for body in (
        {"target_stage": "evaluating"},
        {"expected_revision": 1},
        {"expected_revision": 1, "target_stage": "Hired"},
        {"expected_revision": 1, "target_stage": "evaluating", "reason": 4},
        {"expected_revision": 1, "target_stage": "evaluating", "actor_id": r.admin.user},
    ):
        refusal(
            w.client.post(target, headers=r.recruiter.headers(), json=body),
            422,
            "APPLICATION_INPUT_INVALID",
        )
    assert w.client.get(APPLICATIONS).status_code == 401
    assert (
        w.client.post(
            target,
            headers={"Idempotency-Key": str(uuid4())},
            json={"expected_revision": 1, "target_stage": "evaluating"},
        ).status_code
        == 401
    )
    assert w.client.get("/public/capabilities").json()["applications"] == "unavailable"
    assert snapshot(w) == before


def test_lost_response_retry_and_competing_revision(recruitment: Recruitment) -> None:
    r = recruitment
    w = r.workspace
    app = r.create()["application"]
    key = str(uuid4())
    reason = "SYNTHETIC lost client response"
    body = {"expected_revision": 1, "target_stage": "evaluating", "reason": reason}
    path = f"{APPLICATIONS}/{app['id']}/stage"
    url = w.client.base_url
    payload = json.dumps(body).encode()
    # A real HTTP request reaches Uvicorn. Drop the socket without reading any
    # response bytes once a separate SQL connection observes the committed receipt.
    assert url.host is not None and url.port is not None
    with socket.create_connection((url.host, url.port), timeout=5) as connection:
        request = (
            f"POST {path} HTTP/1.1\r\nHost: {url.host}:{url.port}\r\n"
            f"Authorization: Bearer {r.recruiter.token}\r\nIdempotency-Key: {key}\r\n"
            f"Content-Type: application/json\r\nContent-Length: {len(payload)}\r\n"
            "Connection: close\r\n\r\n"
        ).encode()
        connection.sendall(request + payload)
        deadline = time.monotonic() + w.settings.network.request_timeout_ms / 1000
        while not rows(w, "command_result_v2", operation_key=key):
            assert time.monotonic() < deadline, "Lost-response command did not commit"
            time.sleep(0.03)
    after_commit = snapshot(w)
    replay = checked(w.client.post(path, headers=r.recruiter.headers(key), json=body))
    assert replay["replayed"] is True
    assert_attribution(
        w,
        replay,
        r.recruiter,
        previous="received",
        current="evaluating",
        revision=2,
        reason=reason,
        key=key,
    )
    refusal(
        w.client.post(
            path, headers=r.recruiter.headers(key), json={**body, "reason": "SYNTHETIC changed"}
        ),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    assert snapshot(w) == after_commit

    def competing(stage: str, operation: str, gate: Barrier) -> Response:
        gate.wait(timeout=5)
        return move(r, app["id"], 2, stage, key=operation)

    gate = Barrier(2)
    choices = {"interview": str(uuid4()), "not_continuing": str(uuid4())}
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = {
            stage: pool.submit(competing, stage, key, gate) for stage, key in choices.items()
        }
        results = {stage: call.result() for stage, call in pending.items()}
    assert sorted(response.status_code for response in results.values()) == [200, 409]
    for stage, response in results.items():
        if response.status_code == 200:
            assert_attribution(
                w,
                checked(response),
                r.recruiter,
                previous="evaluating",
                current=stage,
                revision=3,
                key=choices[stage],
            )
        else:
            refusal(response, 409, "APPLICATION_REVISION_CONFLICT")
            assert not rows(w, "command_result_v2", operation_key=choices[stage])
    assert len(rows(w, "stage_event", application_id=app["id"])) == 3
    evidence(
        "response-loss-and-concurrency",
        final_revision=3,
        history_rows=len(rows(w, "stage_event", application_id=app["id"])),
        lost_response_receipts=len(rows(w, "command_result_v2", operation_key=key)),
        concurrent_successes=sum(response.status_code == 200 for response in results.values()),
        concurrent_conflicts=sum(response.status_code == 409 for response in results.values()),
        replay_side_effects=0,
    )


def test_simultaneous_same_key_create_and_stage_commit_once(recruitment: Recruitment) -> None:
    r = recruitment
    w = r.workspace
    create_key = str(uuid4())

    def create(gate: Barrier) -> Response:
        gate.wait(timeout=5)
        return w.client.post(
            APPLICATIONS, headers=r.recruiter.headers(create_key), json=r.create_body
        )

    gate = Barrier(2)
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(create, gate) for _ in range(2)]
        results = [checked(item.result(), 201) for item in pending]
    assert sorted(item["replayed"] for item in results) == [False, True]
    assert results[0]["application"] == results[1]["application"]
    assert results[0]["event"] == results[1]["event"]
    app = results[0]["application"]
    assert_attribution(
        w, results[0], r.recruiter, previous=None, current="received", revision=1, key=create_key
    )
    stage_key = str(uuid4())

    def stage(gate: Barrier) -> Response:
        gate.wait(timeout=5)
        return move(r, app["id"], 1, "evaluating", key=stage_key)

    gate = Barrier(2)
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(stage, gate) for _ in range(2)]
        results = [checked(item.result()) for item in pending]
    assert sorted(item["replayed"] for item in results) == [False, True]
    assert results[0]["application"] == results[1]["application"]
    assert results[0]["event"] == results[1]["event"]
    assert_attribution(
        w,
        results[0],
        r.recruiter,
        previous="received",
        current="evaluating",
        revision=2,
        key=stage_key,
    )
    assert len(rows(w, "application")) == 1
    assert len(rows(w, "stage_event", application_id=app["id"])) == 2
    evidence(
        "concurrent-duplicate-commands",
        application_rows=1,
        history_rows=2,
        create_receipts=len(rows(w, "command_result_v2", operation_key=create_key)),
        stage_receipts=len(rows(w, "command_result_v2", operation_key=stage_key)),
        final_revision=2,
    )


def test_expired_revoked_inactive_and_foreign_agency_are_atomic(recruitment: Recruitment) -> None:
    r = recruitment
    w = r.workspace
    app = r.create()["application"]
    foreign_agency, foreign_company, foreign_position = (str(uuid4()) for _ in range(3))
    with w.connect() as db:
        db.execute(
            "INSERT INTO cv.agency(id,realm_key,name) VALUES(%s,%s,%s)",
            (foreign_agency, "foreign-synthetic", "SYNTHETIC other agency"),
        )
        db.execute(
            "INSERT INTO cv.company(tenant_id,id,name,revision) VALUES(%s,%s,%s,1)",
            (foreign_agency, foreign_company, "SYNTHETIC other company"),
        )
        db.execute(
            "INSERT INTO cv.position(tenant_id,id,company_id,title,revision) VALUES(%s,%s,%s,%s,1)",
            (foreign_agency, foreign_position, foreign_company, "SYNTHETIC other position"),
        )
    before = snapshot(w)
    response = w.client.post(
        APPLICATIONS,
        headers={**r.recruiter.headers(), "X-Tenant-Id": foreign_agency},
        json={**r.create_body, "position_id": foreign_position},
    )
    refusal(response, 403, "CLIENT_SCOPE_FORBIDDEN")
    refusal(
        w.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={**r.create_body, "position_id": foreign_position},
        ),
        404,
        "APPLICATION_NOT_FOUND",
    )
    page = checked(
        w.client.get(
            APPLICATIONS, headers=r.recruiter.headers(), params={"position_id": foreign_position}
        )
    )
    assert page["items"] == []
    assert snapshot(w) == before

    admin = r.business.admin
    for state in ("expired", "revoked", "inactive"):
        login_name = f"synthetic-{state}-{uuid4().hex}"
        checked(
            w.client.post(
                "/staff/v1/users",
                headers=headers(admin),
                json={
                    "login_name": login_name,
                    "password": w.password,
                    "role": "recruiter",
                },
            )
        )
        session = w.login(login_name)
        ident = session["identity"]
        actor = authority(session)
        if state == "expired":
            with w.connect() as db:
                db.execute(
                    "UPDATE cv.staff_session SET created_at=clock_timestamp()-interval '2 min',"
                    "expires_at=clock_timestamp()-interval '1 min' WHERE (tenant_id,id)=(%s,%s)",
                    (ident["tenant_id"], ident["session_id"]),
                )
        elif state == "revoked":
            checked(
                w.client.post(
                    "/auth/v1/revoke",
                    headers=headers(admin),
                    json={"session_id": ident["session_id"]},
                )
            )
        else:
            disable_staff(w, r.admin, actor.user)
        before = snapshot(w)
        assert move(r, app["id"], 1, "evaluating", actor=actor).status_code in (401, 403), state
        assert w.client.get(f"{APPLICATIONS}/{app['id']}", headers=actor.headers()).status_code in (
            401,
            403,
        ), state
        assert snapshot(w) == before, state


def test_wrong_realm_bearer_never_reads_or_mutates_local_application(
    recruitment: Recruitment,
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    r = recruitment
    local = r.workspace
    record = r.create()["application"]
    before = snapshot(local)
    # A second live realm has different synthetic credentials and storage.
    server_path = tmp_path / "server"
    server_path.mkdir()
    with network_workspace(pytestconfig, monkeypatch, server_path, realm="server") as server:
        server.bootstrap()
        foreign = authority(server.login())
        assert foreign.tenant != r.admin.tenant
        assert move(r, record["id"], 1, "evaluating", actor=foreign).status_code in (401, 403)
        assert local.client.get(APPLICATIONS, headers=foreign.headers()).status_code in (401, 403)
        assert server.client.get(APPLICATIONS, headers=r.admin.headers()).status_code in (401, 403)
    assert snapshot(local) == before


def test_application_settings_validate_and_drive_two_http_profiles(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    baseline = json.loads(Path("infra/config/test.json").read_bytes())
    for key, bad in (
        ("application_page_size", False),
        ("application_max_page_size", "200"),
        ("application_reason_characters", 0),
        ("application_page_size", 1000),
    ):
        raw = {**baseline, "resources": {**baseline["resources"], key: bad}}
        with pytest.raises(ValidationError, match="(?i)application"):
            Settings.model_validate(raw)
        del raw["resources"][key]
        with pytest.raises(ValidationError, match=key):
            Settings.model_validate(raw)

    alternate = {
        "application_page_size": 1,
        "application_max_page_size": 2,
        "application_reason_characters": 12,
    }
    for label, overrides in (("default", {}), ("alternate", alternate)):
        profile = tmp_path / label
        profile.mkdir()
        with network_workspace(
            pytestconfig, monkeypatch, profile, resource_overrides=overrides
        ) as w:
            r = setup_recruitment(w)
            first = r.create()["application"]
            next_candidate = create_candidate(w, r.business, display_name="SYNTHETIC second")
            second = checked(
                w.client.post(
                    APPLICATIONS,
                    headers=r.recruiter.headers(),
                    json={**r.create_body, "candidate_id": next_candidate["id"]},
                ),
                201,
            )
            expected = {**baseline["resources"], **overrides}
            page = checked(w.client.get(APPLICATIONS, headers=r.recruiter.headers()))
            assert page["constraints"] == {
                "page_size": expected["application_page_size"],
                "max_page_size": expected["application_max_page_size"],
                "reason_characters": expected["application_reason_characters"],
            }
            assert page["limit"] == expected["application_page_size"]
            items = page["items"]
            if page["next_after"]:
                next_page = checked(
                    w.client.get(
                        APPLICATIONS,
                        headers=r.recruiter.headers(),
                        params={"after": page["next_after"]},
                    )
                )
                assert next_page["next_after"] is None
                items += next_page["items"]
            assert {item["id"] for item in items} == {first["id"], second["application"]["id"]}
            before = snapshot(w)
            for limit in (expected["application_max_page_size"] + 1, "1.0", "０", "0"):
                refusal(
                    w.client.get(
                        APPLICATIONS, headers=r.recruiter.headers(), params={"limit": limit}
                    ),
                    422,
                    "APPLICATION_INPUT_INVALID",
                    "limit",
                )
            cap = expected["application_reason_characters"]
            refusal(
                move(r, first["id"], 1, "evaluating", reason="ơ" * (cap + 1)),
                422,
                "APPLICATION_INPUT_INVALID",
                "reason",
            )
            assert snapshot(w) == before
            key = str(uuid4())
            reason = "ơ" * cap
            saved = checked(move(r, first["id"], 1, "evaluating", reason=reason, key=key))
            assert_attribution(
                w,
                saved,
                r.recruiter,
                previous="received",
                current="evaluating",
                revision=2,
                reason=reason,
                key=key,
            )
