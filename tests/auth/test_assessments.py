"""M1 staff assessments: exact server scoring, append-only history, idempotency."""

from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from cv_api.assessments import persistence_error
from cv_api.errors import APPLICATION_ACCESS_DENIED
from cv_foundation.database import _safe_error
from network_fixture import network_workspace
from psycopg import sql
from psycopg.types.json import Jsonb
from test_ai_proposal_sql import document_of, ready_attempt, store_upload
from test_applications import (
    APPLICATIONS,
    Recruitment,
    authority,
    checked,
    refusal,
    setup_recruitment,
)


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


# The fixture rubric has one criterion, "practice", weight 100, mandatory minimum level 2,
# and intervals [1,2.25) loai, [2.25,3.75) xem_xet, [3.75,5] tot.


def path(application: dict[str, Any], suffix: str = "assessments") -> str:
    return f"{APPLICATIONS}/{application['application']['id']}/{suffix}"


def write(
    r: Recruitment,
    application: dict[str, Any],
    level: int | None,
    *,
    expected: int = 0,
    reason: str | None = None,
    key: str | None = None,
    evidence: bool = True,
) -> Any:
    return r.workspace.client.post(
        path(application),
        headers=r.recruiter.headers(key),
        json={
            "expected_revision": expected,
            "ratings": [
                {"criterion_key": "practice", "level": level, "evidence_confirmed": evidence}
            ],
            "reason": reason,
        },
    )


def counts(r: Recruitment) -> tuple[int, int]:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT (SELECT count(*) FROM cv.assessment),"
            "(SELECT count(*) FROM cv.assessment_rating)"
        ).fetchone()
    assert row is not None
    return row[0], row[1]


def test_context_lists_pinned_rubric_criteria_and_ai_unavailable(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    context = checked(r.workspace.client.get(path(application), headers=r.recruiter.headers()))
    assert context["unavailable_reason"] is None
    assert [c["key"] for c in context["criteria"]] == ["practice"]
    assert context["criteria"][0]["weight"] == "100"
    assert context["current_revision"] == 0 and context["history"] == []
    assert (context["ai"], context["ai_reason"]) == ("unavailable", "AI_DISABLED")
    assert context["job"] is None and context["proposal"] is None


@pytest.mark.parametrize(
    ("level", "total", "recommendation", "mandatory"),
    [
        (4, "4.00", "tot", "pass"),
        (3, "3.00", "xem_xet", "pass"),
        (2, "2.00", "loai", "pass"),
        (1, "1.00", "loai", "fail"),
        (None, None, "pending", "unknown"),
    ],
)
def test_server_computes_total_and_recommendation(
    recruitment: Recruitment,
    level: int | None,
    total: str | None,
    recommendation: str,
    mandatory: str,
) -> None:
    r = recruitment
    application = r.create()
    result = checked(write(r, application, level), 201)["assessment"]
    assert result["total"] == total
    assert result["recommendation"] == recommendation
    assert result["mandatory"] == {"practice": mandatory}
    assert result["revision"] == 1 and result["previous_id"] is None
    # Unknown is null, never 0.
    assert result["ratings"] == [
        {
            "criterion_key": "practice",
            "level": level,
            "source": "staff",
            "evidence_confirmed": True,
            # No reviewed CV facts exist in this fixture, so the attestation stands alone.
            "evidence": [],
            "override_reason": None,
        }
    ]


def test_revisions_are_append_only_and_need_a_reason(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    first = checked(write(r, application, 4), 201)["assessment"]
    # History names who scored, so a changed score is always attributable.
    assert first["actor_id"] == r.recruiter.user
    assert first["actor_login_name"].startswith("synthetic-business-")
    missing = write(r, application, 2, expected=1)
    assert missing.status_code == 422 and missing.json()["code"] == "ASSESSMENT_REASON_REQUIRED"
    second = checked(
        write(r, application, None, expected=1, reason="Chưa xác minh kinh nghiệm"), 201
    )["assessment"]
    assert second["revision"] == 2 and second["previous_id"] == first["id"]
    assert second["recommendation"] == "pending"
    stale = write(r, application, 3, expected=1, reason="Bản cũ")
    assert stale.status_code == 409 and stale.json()["code"] == "ASSESSMENT_REVISION_CONFLICT"
    history = checked(r.workspace.client.get(path(application), headers=r.recruiter.headers()))
    assert [h["revision"] for h in history["history"]] == [2, 1]
    assert history["history"][1]["total"] == "4.00"
    assert counts(r) == (2, 2)


def test_same_key_replays_one_assessment(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    key = str(uuid4())
    results = [checked(write(r, application, 4, key=key), 201) for _ in range(3)]
    assert len({result["assessment"]["id"] for result in results}) == 1
    assert [result["replayed"] for result in results] == [False, True, True]
    assert counts(r) == (1, 1)
    other = write(r, application, 3, key=key)
    assert other.status_code == 409 and other.json()["code"] == "IDEMPOTENCY_CONFLICT"


def test_invalid_ratings_write_nothing(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    for body in [
        {"expected_revision": 0, "ratings": [{"criterion_key": "other", "level": 3}]},
        {"expected_revision": 0, "ratings": [{"criterion_key": "practice", "level": 6}]},
        {"expected_revision": 0, "ratings": [{"criterion_key": "practice", "level": 2.0}]},
        {"expected_revision": 0, "ratings": [{"criterion_key": "practice", "level": True}]},
        {
            "expected_revision": 0,
            "ratings": [
                {"criterion_key": "practice", "level": 3},
                {"criterion_key": "practice", "level": 4},
            ],
        },
        # Clients never send totals or recommendations.
        {
            "expected_revision": 0,
            "ratings": [{"criterion_key": "practice", "level": 3}],
            "total": "5.00",
        },
    ]:
        response = r.workspace.client.post(
            path(application), headers=r.recruiter.headers(), json=body
        )
        assert response.status_code == 422, body
    assert counts(r) == (0, 0)


def test_a_level_needs_confirmed_evidence(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    refused = write(r, application, 4, evidence=False)
    assert refused.status_code == 422
    assert refused.json()["code"] == "ASSESSMENT_EVIDENCE_REQUIRED"
    assert counts(r) == (0, 0)
    # Unknown needs no evidence: it is the honest answer when the CV says nothing.
    result = checked(write(r, application, None, evidence=False), 201)["assessment"]
    assert result["ratings"][0] == {
        "criterion_key": "practice",
        "level": None,
        "source": "staff",
        "evidence_confirmed": False,
        "evidence": [],
        "override_reason": None,
    }
    assert result["recommendation"] == "pending"


def test_sql_refuses_a_level_without_evidence(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    body = {
        "ratings": [
            {
                "criterion_key": "practice",
                "level": 4,
                "evidence_confirmed": False,
            }
        ],
        "exact_total": "4",
        "total": "4.00",
        "recommendation": "tot",
        "mandatory": {"practice": "pass"},
        "reasons": [],
        "reason": None,
    }
    with pytest.raises(psycopg.Error, match="ASSESSMENT_EVIDENCE_REQUIRED"):
        with r.workspace.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
            db.execute(
                "SELECT cv.assessment_write_v3(%s,0,%s,%s,%s,NULL)",
                (application["application"]["id"], uuid4(), Jsonb(body), 500),
            )
    assert counts(r) == (0, 0)


def test_runtime_role_cannot_change_history_directly(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    checked(write(r, application, 4), 201)
    for statement in [
        "UPDATE cv.assessment SET total=5",
        "DELETE FROM cv.assessment",
        "UPDATE cv.assessment_rating SET level=5",
    ]:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with r.workspace.connect("cv_runtime") as db:
                db.execute(statement)
    assert counts(r) == (1, 1)


def test_ai_request_is_unavailable_and_writes_nothing(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    response = r.workspace.client.post(
        path(application, "ai-assessments"), headers=r.recruiter.headers()
    )
    # AI is off in the test configuration: 409 with the reason, never 503 (resend).
    assert response.status_code == 409 and response.json()["code"] == "AI_UNAVAILABLE"
    assert response.json()["reason"] == "AI_DISABLED"
    assert counts(r) == (0, 0)


def test_dead_session_is_401_and_unknown_application_404(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    missing = r.workspace.client.get(
        f"{APPLICATIONS}/{uuid4()}/assessments", headers=r.recruiter.headers()
    )
    assert missing.status_code == 404 and missing.json()["code"] == "APPLICATION_NOT_FOUND"
    assert (
        r.workspace.client.post("/auth/v1/logout", headers=r.recruiter.headers()).status_code == 200
    )
    closed = r.workspace.client.get(path(application), headers=r.recruiter.headers())
    assert closed.status_code == 401 and closed.json()["code"] == "AUTH_DENIED"


def test_deleting_the_privacy_scope_deletes_assessments(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    checked(write(r, application, 4), 201)
    with r.workspace.connect() as db:
        scope = db.execute(
            "SELECT scope_id FROM cv.assessment WHERE application_id=%s",
            (application["application"]["id"],),
        ).fetchone()
    assert scope is not None
    # The product's database erasure boundary, run under an authorized admin session.
    with r.workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.admin.token))
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert counts(r) == (0, 0)


def test_foreign_tenant_header_is_refused_without_writes(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    foreign = {"X-Tenant-Id": str(uuid4())}
    read = r.workspace.client.get(path(application), headers={**r.recruiter.headers(), **foreign})
    refusal(read, 403, "CLIENT_SCOPE_FORBIDDEN")
    response = r.workspace.client.post(
        path(application),
        headers={**r.recruiter.headers(), **foreign},
        json={
            "expected_revision": 0,
            "ratings": [{"criterion_key": "practice", "level": 4, "evidence_confirmed": True}],
        },
    )
    refusal(response, 403, "CLIENT_SCOPE_FORBIDDEN")
    assert counts(r) == (0, 0)


def test_other_realm_bearer_never_reads_or_writes_assessments(
    recruitment: Recruitment,
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    r = recruitment
    application = r.create()
    checked(write(r, application, 4), 201)
    server_path = tmp_path / "server"
    server_path.mkdir()
    with network_workspace(pytestconfig, monkeypatch, server_path, realm="server") as server:
        server.bootstrap()
        foreign = authority(server.login())
        assert foreign.tenant != r.admin.tenant
        read = r.workspace.client.get(path(application), headers=foreign.headers())
        assert read.status_code in (401, 403)
        changed = r.workspace.client.post(
            path(application),
            headers=foreign.headers(),
            json={
                "expected_revision": 1,
                "ratings": [{"criterion_key": "practice", "level": 1, "evidence_confirmed": True}],
                "reason": "Không được phép",
            },
        )
        assert changed.status_code in (401, 403)
    assert counts(r) == (1, 1)


def test_runtime_role_cannot_read_assessment_tables(recruitment: Recruitment) -> None:
    r = recruitment
    checked(write(r, r.create(), 4), 201)
    for table in ("cv.assessment", "cv.assessment_rating"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with r.workspace.connect("cv_runtime") as db:
                db.execute(f"SELECT count(*) FROM {table}")  # noqa: S608 - fixed names


def test_archived_application_refuses_new_writes_but_replays_a_committed_one(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = r.create()
    key = str(uuid4())
    first = checked(write(r, application, 4, key=key), 201)
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
            (application["application"]["id"],),
        )
    context = checked(r.workspace.client.get(path(application), headers=r.recruiter.headers()))
    assert context["archived"] is True and context["current_revision"] == 1
    # The lost-response retry still learns its committed result.
    replay = checked(write(r, application, 4, key=key), 201)
    assert replay["replayed"] is True and replay["assessment"] == first["assessment"]
    refused = write(r, application, 3, expected=1, reason="Sau khi lưu trữ")
    assert refused.status_code == 409 and refused.json()["code"] == "APPLICATION_LIFECYCLE_CONFLICT"
    assert counts(r) == (1, 1)


@pytest.mark.parametrize("parent", ["position", "company"])
def test_an_application_of_an_archived_position_or_company_takes_no_assessment(
    recruitment: Recruitment, parent: str
) -> None:
    r = recruitment
    application = r.create()
    with r.workspace.connect() as db:
        db.execute(
            sql.SQL("UPDATE cv.{} SET removed_at=clock_timestamp() WHERE id=%s").format(
                sql.Identifier(parent)
            ),
            (application["application"][f"{parent}_id"],),
        )
    refusal(write(r, application, 4), 409, "APPLICATION_LIFECYCLE_CONFLICT")
    context = checked(r.workspace.client.get(path(application), headers=r.recruiter.headers()))
    assert context["archived"] is True and context["current_revision"] == 0
    assert counts(r) == (0, 0)


def test_concurrent_first_saves_commit_one_and_conflict_the_other(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = r.create()
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda level: write(r, application, level), [4, 2]))
    statuses = sorted(response.status_code for response in responses)
    # Never a deadlock or a server error: one revision wins, the other must reload.
    assert statuses == [201, 409], [response.json() for response in responses]
    loser = next(response for response in responses if response.status_code == 409)
    assert loser.json()["code"] == "ASSESSMENT_REVISION_CONFLICT"
    assert counts(r) == (1, 1)


def test_reason_may_span_lines(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    checked(write(r, application, 4), 201)
    reason = "Phỏng vấn lại.\nKinh nghiệm thực tế thấp hơn CV."
    second = checked(write(r, application, 2, expected=1, reason=reason), 201)["assessment"]
    assert second["reason"] == reason


@pytest.mark.parametrize(
    ("recommendation", "mandatory"),
    [
        # Level 1 fails the minimum-level rule, so the policy demands "loai".
        ("tot", {"practice": "fail"}),
        ("loai", {"practice": "pass"}),
    ],
)
def test_sql_refuses_a_result_that_does_not_follow_from_the_ratings(
    recruitment: Recruitment, recommendation: str, mandatory: dict[str, str]
) -> None:
    r = recruitment
    application = r.create()
    body = {
        "ratings": [
            {
                "criterion_key": "practice",
                "level": 1,
                "evidence_confirmed": True,
            }
        ],
        "exact_total": "1",
        "total": "1.00",
        "recommendation": recommendation,
        "mandatory": mandatory,
        "reasons": [],
        "reason": None,
    }
    with pytest.raises(psycopg.Error, match="ASSESSMENT_TOTAL_MISMATCH"):
        with r.workspace.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
            db.execute(
                "SELECT cv.assessment_write_v3(%s,0,%s,%s,%s,NULL)",
                (application["application"]["id"], uuid4(), Jsonb(body), 500),
            )
    assert counts(r) == (0, 0)


def test_runtime_cannot_bypass_the_evidence_rule_through_v1(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with r.workspace.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
            db.execute(
                "SELECT cv.assessment_write_v1(%s,0,%s,%s,%s)",
                (application["application"]["id"], uuid4(), Jsonb({}), 500),
            )


def reviewed_fact(r: Recruitment, application: dict[str, Any], decision: str = "confirmed") -> str:
    """A reviewed CV fact in the application's privacy scope, as Phase 16 would store it."""
    review = uuid4()
    intent = store_upload(r, application, "a" * 64)
    ready_attempt(r, intent, "b" * 64)
    document = document_of(r, intent)
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.fact_review(tenant_id,scope_id,id,document_id,content_digest,"
            "definition_digest,item,revision,decision,value,actor_id) "
            "SELECT tenant_id,scope_id,%s,%s,%s,%s,1,1,%s,%s,%s FROM cv.application WHERE id=%s",
            (
                review,
                document,
                "a" * 64,
                "b" * 64,
                decision,
                "3 năm Python" if decision == "corrected" else None,
                r.recruiter.user,
                application["application"]["id"],
            ),
        )
    return str(review)


def test_with_reviewed_facts_a_level_must_cite_one(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    fact = reviewed_fact(r, application)

    def rate(evidence: list[str], level: int = 2) -> Any:
        return r.workspace.client.post(
            path(application),
            headers=r.recruiter.headers(),
            json={
                "expected_revision": 0,
                "ratings": [
                    {
                        "criterion_key": "practice",
                        "level": level,
                        "evidence_confirmed": True,
                        "evidence": evidence,
                    }
                ],
            },
        )

    # Attestation alone is not enough once the CV has reviewed facts.
    bare = rate([])
    assert bare.status_code == 422 and bare.json()["code"] == "ASSESSMENT_EVIDENCE_REQUIRED"
    unknown = rate([str(uuid4())])
    assert unknown.status_code == 409 and unknown.json()["code"] == "ASSESSMENT_EVIDENCE_INVALID"
    # This fact is not an experience fact, so a single citation caps the level at 2.
    high = rate([fact], level=4)
    assert high.status_code == 422 and high.json()["code"] == "ASSESSMENT_LEVEL_ABOVE_EVIDENCE"
    assert counts(r) == (0, 0)
    cited = checked(rate([fact]), 201)["assessment"]
    [evidence] = cited["ratings"][0]["evidence"]
    assert evidence["review_id"] == fact and evidence["decision"] == "confirmed"
    history = checked(r.workspace.client.get(path(application), headers=r.recruiter.headers()))
    assert [f["review_id"] for f in history["facts"]] == [fact]
    assert history["history"][0]["ratings"][0]["evidence"] == [evidence]


def test_a_rejected_fact_cannot_be_cited(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    rejected = reviewed_fact(r, application, "rejected")
    context = checked(r.workspace.client.get(path(application), headers=r.recruiter.headers()))
    assert context["facts"] == []
    response = r.workspace.client.post(
        path(application),
        headers=r.recruiter.headers(),
        json={
            "expected_revision": 0,
            "ratings": [
                {
                    "criterion_key": "practice",
                    "level": 4,
                    "evidence_confirmed": True,
                    "evidence": [rejected],
                }
            ],
        },
    )
    assert response.status_code == 409 and response.json()["code"] == "ASSESSMENT_EVIDENCE_INVALID"
    assert counts(r) == (0, 0)


def test_unreviewed_extracted_facts_block_the_attestation(recruitment: Recruitment) -> None:
    """A CV with extracted facts must be reviewed first; attestation is only for a CV with none."""
    r = recruitment
    application = r.create()
    intent = store_upload(r, application, "c" * 64)
    ready_attempt(r, intent, "d" * 64)
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.staff_pdf_extraction(tenant_id,scope_id,instance_id,content_digest,"
            "definition_digest,result_digest,result) "
            "SELECT a.tenant_id,a.scope_id,%s,%s,%s,%s,%s FROM cv.application a WHERE a.id=%s",
            (
                r.workspace.instance_id,
                "c" * 64,
                "d" * 64,
                "e" * 64,
                Jsonb(
                    {
                        "assertions": [
                            {"kind": "skill", "quote": "Python", "locator": {"page": 1}},
                            {"kind": "contact", "quote": "synthetic@example.invalid"},
                        ]
                    }
                ),
                application["application"]["id"],
            ),
        )
    context = checked(r.workspace.client.get(path(application), headers=r.recruiter.headers()))
    # Contact data never counts as something to review for scoring.
    assert context["reviewable_facts"] == 1 and context["facts"] == []
    refused = write(r, application, 2)
    assert refused.status_code == 422
    assert refused.json()["code"] == "ASSESSMENT_EVIDENCE_REQUIRED"
    assert counts(r) == (0, 0)
    # Unknown remains the honest answer until the facts are reviewed.
    checked(write(r, application, None, evidence=False), 201)


def test_withdrawn_consent_reports_application_access_denied(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{application['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )
    ai_refused = r.workspace.client.post(
        path(application, "ai-assessments"), headers=r.recruiter.headers()
    )
    assert ai_refused.status_code == 403
    assert ai_refused.json()["code"] == "APPLICATION_ACCESS_DENIED"
    assert ai_refused.json()["message"] == APPLICATION_ACCESS_DENIED[1]

    stage_refused = r.workspace.client.post(
        f"{APPLICATIONS}/{application['application']['id']}/stage",
        headers=r.recruiter.headers(),
        json={"expected_revision": 1, "target_stage": "evaluating", "reason": None},
    )
    assert stage_refused.status_code == 403
    assert stage_refused.json()["code"] == "APPLICATION_ACCESS_DENIED"
    assert stage_refused.json()["message"] == APPLICATION_ACCESS_DENIED[1]

    body = {
        "ratings": [{"criterion_key": "practice", "level": 4, "evidence_confirmed": True}],
        "exact_total": "4",
        "total": "4.00",
        "recommendation": "tot",
        "mandatory": {"practice": "pass"},
        "reasons": [],
        "reason": None,
    }
    with pytest.raises(psycopg.errors.InsufficientPrivilege) as refused:
        with r.workspace.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, r.recruiter.token))
            db.execute(
                "SELECT cv.assessment_write_v3(%s,0,%s,%s,%s,NULL)",
                (application["application"]["id"], uuid4(), Jsonb(body), 500),
            )
    mapped = persistence_error(_safe_error(refused.value))
    assert (mapped.status, mapped.record["code"], mapped.record["message"]) == (
        403,
        "APPLICATION_ACCESS_DENIED",
        APPLICATION_ACCESS_DENIED[1],
    )
    assert counts(r) == (0, 0)
