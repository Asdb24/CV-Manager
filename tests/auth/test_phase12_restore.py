"""Operational restore checks with persisted history and no child revival."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from phase12_fixture import evidence, network_workspace, rows, snapshot
from role_business_fixture import create_candidate, definitions, policy_body
from role_business_matrix_fixture import bind, finish
from test_phase12_backend import APPLICATIONS, Recruitment, checked, refusal, setup_recruitment
from test_positions import prefix

COMPANIES = "/staff/v1/companies"
CANDIDATES = "/staff/v1/candidates"


@pytest.fixture
def restoration(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def archive_application(r: Recruitment, application: str) -> None:
    # Phase 12 exposes restore only for company, position and candidate. Seed the
    # archived child precondition with its existing storage lifecycle marker.
    with r.workspace.connect() as db:
        result = db.execute(
            "UPDATE cv.application SET removed_at=clock_timestamp() WHERE (tenant_id,id)=(%s,%s)",
            (r.admin.tenant, application),
        )
        assert result.rowcount == 1


def restored(
    r: Recruitment,
    kind: str,
    record_id: str,
    before: dict[str, Any],
    result: dict[str, Any],
    key: str,
    children: list[str],
) -> None:
    workspace = r.workspace
    record, summary = result[kind], result["restore"]
    assert result["replayed"] is False
    assert record["id"] == record_id and record["archived_at"] is None
    assert record["revision"] == before["revision"] + 1
    assert summary == {
        "history_retained": True,
        "restored_revision": record["revision"],
        "archived_related_kind": "position" if kind == "company" else "application",
        "archived_related_ids": children,
        "archived_related_has_more": False,
    }
    table = "candidate_profile_v2" if kind == "candidate" else kind
    identity = {"candidate_id" if kind == "candidate" else "id": record_id}
    [current] = rows(workspace, table, **identity)
    assert current["revision"] == record["revision"]
    assert current["archived_at" if kind == "candidate" else "removed_at"] is None
    [receipt] = rows(workspace, "command_result_v2", operation_key=key)
    assert (receipt["operation"], receipt["actor_id"], receipt["result_id"]) == (
        f"{kind}.restore",
        r.admin.user,
        record_id,
    )
    if kind == "candidate":
        [entry] = rows(workspace, "candidate_change_v2", candidate_id=record_id, action="restore")
        assert entry["revision"] == record["revision"]
        assert entry["scope_id"] == receipt["scope_id"]
    else:
        [entry] = rows(workspace, f"{kind}_change", **{f"{kind}_id": record_id}, action="restore")
        assert entry["purpose_id"] is None and entry["operation_key"] == key
        assert entry["before_record"]["revision"] == before["revision"]
        assert entry["after_record"]["revision"] == record["revision"]
        [audit] = rows(workspace, "audit_event", action=f"{kind}.restore", record_id=record_id)
        assert audit["actor_id"] == r.admin.user
        assert datetime.fromisoformat(audit["created_at"]) >= datetime.fromisoformat(
            entry["observed_at"]
        )
    assert entry["actor_id"] == r.admin.user
    assert datetime.fromisoformat(entry["observed_at"]).tzinfo is not None


def test_company_position_restore_retains_history_refuses_wrong_parent_and_replays(
    restoration: Recruitment,
) -> None:
    r = restoration
    w = r.workspace
    app = r.create()["application"]
    company_id = r.position["company_id"]
    position_id = r.position["position_id"]
    company_path = f"{COMPANIES}/{company_id}"
    position_path = f"{prefix(company_id)}/{position_id}"
    company = checked(w.client.get(company_path, headers=r.admin.headers()))
    # Use a same-name company to prove normalized duplicate suggestions do not
    # impersonate the immutable identifier of the archived company.
    duplicate = checked(
        w.client.post(COMPANIES, headers=r.admin.headers(), json={"name": company["name"]}), 201
    )["company"]
    assert duplicate["id"] != company_id
    archive_application(r, app["id"])
    archived_position = checked(
        w.client.post(
            position_path + "/archive",
            headers=r.admin.headers(),
            json={"expected_revision": r.position["position_revision"]},
        )
    )["position"]
    archived_company = checked(
        w.client.post(
            company_path + "/archive",
            headers=r.admin.headers(),
            json={"expected_revision": company["revision"]},
        )
    )["company"]
    prior = snapshot(w)
    position_body = {"expected_revision": archived_position["revision"]}
    refusal(
        w.client.post(position_path + "/restore", headers=r.admin.headers(), json=position_body),
        409,
        "POSITION_PARENT_ARCHIVED",
    )
    refusal(
        w.client.post(
            f"{prefix(duplicate['id'])}/{position_id}/restore",
            headers=r.admin.headers(),
            json=position_body,
        ),
        404,
        "POSITION_NOT_FOUND",
    )
    refusal(
        w.client.post(
            f"{prefix(str(uuid4()))}/{position_id}/restore",
            headers=r.admin.headers(),
            json=position_body,
        ),
        404,
        "POSITION_PARENT_NOT_FOUND",
    )
    refusal(
        w.client.post(
            company_path + "/restore",
            headers=r.admin.headers(),
            json={"expected_revision": archived_company["revision"] - 1},
        ),
        409,
        "COMPANY_REVISION_CONFLICT",
    )
    assert snapshot(w) == prior

    key = str(uuid4())
    company_body = {"expected_revision": archived_company["revision"]}
    result = checked(
        w.client.post(company_path + "/restore", headers=r.admin.headers(key), json=company_body)
    )
    restored(r, "company", company_id, archived_company, result, key, [position_id])
    after = snapshot(w)
    assert after["position"] == prior["position"] and after["application"] == prior["application"]
    assert all(entry in after["company_change"] for entry in prior["company_change"])
    assert checked(w.client.get(company_path, headers=r.admin.headers())) == result["company"]
    assert checked(
        w.client.post(company_path + "/restore", headers=r.admin.headers(key), json=company_body)
    ) == {**result, "replayed": True}
    refusal(
        w.client.post(
            company_path + "/restore",
            headers=r.admin.headers(key),
            json={"expected_revision": result["company"]["revision"]},
        ),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    refusal(
        w.client.post(
            f"{COMPANIES}/{duplicate['id']}/restore",
            headers=r.admin.headers(key),
            json=company_body,
        ),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    refusal(
        w.client.post(
            company_path + "/restore",
            headers=r.admin.headers(),
            json={"expected_revision": result["company"]["revision"]},
        ),
        409,
        "COMPANY_NOT_ARCHIVED",
    )
    assert snapshot(w) == after

    key = str(uuid4())
    refusal(
        w.client.post(
            position_path + "/restore",
            headers=r.admin.headers(),
            json={"expected_revision": position_body["expected_revision"] - 1},
        ),
        409,
        "POSITION_REVISION_CONFLICT",
    )
    assert snapshot(w) == after
    position_result = checked(
        w.client.post(position_path + "/restore", headers=r.admin.headers(key), json=position_body)
    )
    restored(r, "position", position_id, archived_position, position_result, key, [app["id"]])
    end = snapshot(w)
    assert end["application"] == prior["application"] and end["stage_event"] == prior["stage_event"]
    assert all(entry in end["position_change"] for entry in prior["position_change"])
    assert checked(
        w.client.post(position_path + "/restore", headers=r.admin.headers(key), json=position_body)
    ) == {**position_result, "replayed": True}
    refusal(
        w.client.post(
            position_path + "/restore",
            headers=r.admin.headers(key),
            json={"expected_revision": position_result["position"]["revision"]},
        ),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    refusal(
        w.client.post(
            position_path + "/restore",
            headers=r.admin.headers(),
            json={"expected_revision": position_result["position"]["revision"]},
        ),
        409,
        "POSITION_NOT_ARCHIVED",
    )
    refusal(
        w.client.get(f"{APPLICATIONS}/{app['id']}", headers=r.admin.headers()),
        404,
        "APPLICATION_NOT_FOUND",
    )
    assert snapshot(w) == end
    evidence(
        "company-position-restore",
        company_revision=result["company"]["revision"],
        position_revision=position_result["position"]["revision"],
        archived_positions=1,
        archived_applications=1,
        company_restore_audits=1,
        position_restore_audits=1,
        rejected_and_replayed_side_effects=0,
    )


def test_candidate_restore_retains_history_and_refuses_withdrawn_or_erased_candidate(
    restoration: Recruitment,
) -> None:
    r = restoration
    w = r.workspace
    record_id = r.candidate["id"]
    app = r.create()["application"]
    archive_application(r, app["id"])
    path = f"{CANDIDATES}/{record_id}"
    duplicate = create_candidate(w, r.business, display_name=r.candidate["display_name"])
    assert duplicate["id"] != record_id
    reason = "SYNTHETIC operational restore"
    archived = checked(
        w.client.post(
            path + "/archive",
            headers=r.admin.headers(),
            json={"expected_revision": r.candidate["revision"], "reason": reason},
        )
    )["candidate"]
    body = {"expected_revision": archived["revision"], "reason": reason}
    prior = snapshot(w)
    refusal(
        w.client.post(
            path + "/restore",
            headers=r.admin.headers(),
            json={**body, "expected_revision": archived["revision"] - 1},
        ),
        409,
        "CANDIDATE_REVISION_CONFLICT",
    )
    assert snapshot(w) == prior
    key = str(uuid4())
    result = checked(w.client.post(path + "/restore", headers=r.admin.headers(key), json=body))
    restored(r, "candidate", record_id, archived, result, key, [app["id"]])
    after = snapshot(w)
    assert (
        after["application"] == prior["application"]
        and after["stage_event"] == prior["stage_event"]
    )
    assert all(entry in after["candidate_change_v2"] for entry in prior["candidate_change_v2"])
    assert checked(w.client.post(path + "/restore", headers=r.admin.headers(key), json=body)) == {
        **result,
        "replayed": True,
    }
    refusal(
        w.client.post(
            path + "/restore",
            headers=r.admin.headers(key),
            json={**body, "reason": "SYNTHETIC changed reason"},
        ),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    refusal(
        w.client.post(
            f"{CANDIDATES}/{duplicate['id']}/restore", headers=r.admin.headers(key), json=body
        ),
        409,
        "IDEMPOTENCY_CONFLICT",
    )
    refusal(
        w.client.post(
            path + "/restore",
            headers=r.admin.headers(),
            json={**body, "expected_revision": result["candidate"]["revision"]},
        ),
        409,
        "CANDIDATE_LIFECYCLE_CONFLICT",
    )
    assert snapshot(w) == after

    current = checked(
        w.client.post(
            path + "/archive",
            headers=r.admin.headers(),
            json={**body, "expected_revision": result["candidate"]["revision"]},
        )
    )["candidate"]
    withdrawn = checked(
        w.client.post(
            path + "/withdraw",
            headers=r.admin.headers(),
            json={**body, "expected_revision": current["revision"]},
        )
    )["candidate"]
    before_withdrawn = snapshot(w)
    for expected, retry_key in (
        (withdrawn["revision"], str(uuid4())),
        (body["expected_revision"], key),
    ):
        refusal(
            w.client.post(
                path + "/restore",
                headers=r.admin.headers(retry_key),
                json={**body, "expected_revision": expected},
            ),
            403,
            "CANDIDATE_ACCESS_DENIED",
        )
    assert snapshot(w) == before_withdrawn

    with w.connect("cv_runtime") as db:
        bind(db, w, r.business.admin)
        request_id = uuid4()
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (app["scope_id"], request_id)
        ).fetchone() == (request_id,)
        finish(db)
    purged = snapshot(w)
    assert not rows(w, "candidate_profile_v2", candidate_id=record_id)
    assert not rows(w, "candidate_change_v2", candidate_id=record_id)
    assert not rows(w, "application", id=app["id"])
    [erasure] = rows(w, "erasure_request", id=str(request_id))
    assert erasure["status"] == "database_purged"
    refusal(
        w.client.post(path + "/restore", headers=r.admin.headers(key), json=body),
        404,
        "CANDIDATE_NOT_FOUND",
    )
    assert snapshot(w) == purged
    evidence(
        "candidate-restore-privacy",
        restore_revision=result["candidate"]["revision"],
        attributed_restore_events=1,
        archived_applications=1,
        erased_profile_rows=0,
        erased_application_rows=0,
        erased_candidate_history_rows=0,
        erasure_status=erasure["status"],
        rejected_and_replayed_side_effects=0,
    )


def test_candidate_restore_policy_and_current_authority_are_rechecked(
    restoration: Recruitment,
) -> None:
    r = restoration
    w = r.workspace
    retention = definitions(w)["retention"]
    retention["candidate_restore_allowed"] = False
    policy = checked(
        w.client.post(
            "/staff/v1/policies",
            headers=r.admin.headers(),
            json=policy_body("retention", retention),
        )
    )
    candidate = create_candidate(w, r.business, retention_policy_id=policy["policy_id"])
    path = f"{CANDIDATES}/{candidate['id']}"
    reason = "SYNTHETIC policy refusal"
    archived = checked(
        w.client.post(
            path + "/archive",
            headers=r.admin.headers(),
            json={
                "expected_revision": 1,
                "reason": reason,
            },
        )
    )["candidate"]
    before = snapshot(w)
    refusal(
        w.client.post(
            path + "/restore",
            headers=r.admin.headers(),
            json={
                "expected_revision": archived["revision"],
                "reason": reason,
            },
        ),
        409,
        "CANDIDATE_LIFECYCLE_CONFLICT",
    )
    for revision in (None, True, 1.0, "2", -1):
        refusal(
            w.client.post(
                path + "/restore",
                headers=r.admin.headers(),
                json={
                    "expected_revision": revision,
                    "reason": reason,
                },
            ),
            422,
            "CANDIDATE_INPUT_INVALID",
        )
    assert snapshot(w) == before

    allowed = create_candidate(w, r.business, display_name="SYNTHETIC authorized restore")
    path = f"{CANDIDATES}/{allowed['id']}"
    archived = checked(
        w.client.post(
            path + "/archive",
            headers=r.recruiter.headers(),
            json={
                "expected_revision": 1,
                "reason": reason,
            },
        )
    )["candidate"]
    body = {"expected_revision": archived["revision"], "reason": reason}
    key = str(uuid4())
    restored = checked(
        w.client.post(path + "/restore", headers=r.recruiter.headers(key), json=body)
    )
    assert restored["candidate"]["revision"] == 3 and restored["restore"]["history_retained"]
    [entry] = rows(w, "candidate_change_v2", candidate_id=allowed["id"], action="restore")
    assert entry["actor_id"] == r.recruiter.user
    checked(
        w.client.post(
            "/auth/v1/revoke",
            headers=r.admin.headers(),
            json={
                "session_id": r.business.recruiter["identity"]["session_id"],
            },
        )
    )
    before = snapshot(w)
    response = w.client.post(path + "/restore", headers=r.recruiter.headers(key), json=body)
    assert response.status_code in (401, 403)
    assert snapshot(w) == before
    evidence(
        "restore-policy-and-revocation",
        policy_restore_refused=True,
        recruiter_restore_revision=3,
        recruiter_attributed_restore_events=1,
        revoked_replay_status=response.status_code,
        rejected_side_effects=0,
    )
