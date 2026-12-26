"""M2 migration 0052: AI jobs, append-only proposals and SQL-derived rating sources."""

from __future__ import annotations

import copy
import hashlib
import json
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from network_fixture import network_workspace
from psycopg.types.json import Jsonb
from role_business_fixture import create_candidate
from test_application_migration import migrate, migration_revision
from test_applications import APPLICATIONS, Recruitment, checked, setup_recruitment

PREDECESSOR = "0051_assessment_evidence"
HEAD = "0052_ai_proposal"
DIGEST = "c" * 64
# The test runner: its id and the secret it queues every job with.
RUNNER = uuid4()
SECRET = bytes(range(32))
OTHER_SECRET = bytes(range(1, 33))


@pytest.fixture
def recruitment(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Recruitment]:
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as workspace:
        yield setup_recruitment(workspace)


def runtime(r: Recruitment, token: str | None = None) -> psycopg.Connection[Any]:
    db = r.workspace.connect("cv_runtime")
    if token is not None:
        db.execute("SELECT cv.auth_bind(%s,%s)", (r.workspace.instance_id, token))
    return db


def staff_call(r: Recruitment, statement: str, parameters: tuple[Any, ...]) -> Any:
    """One staff transaction as the API runs it: bind, call, validate, commit."""
    with runtime(r, r.recruiter.token) as db:
        row = db.execute(statement, parameters).fetchone()
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert row is not None
    return row[0]


def runner_call(r: Recruitment, statement: str, parameters: tuple[Any, ...] = ()) -> Any:
    with runtime(r) as db:
        row = db.execute(statement, parameters).fetchone()
    assert row is not None
    return row[0]


def application_id(application: dict[str, Any]) -> str:
    return str(application["application"]["id"])


def store_upload(
    r: Recruitment, application: dict[str, Any], content: str = DIGEST, **storage: Any
) -> UUID:
    """The candidate's next admitted staff PDF, as Phase 13/14 store it; returns its intent id.

    `storage` overrides file_intent columns (storage_removed_at, storage_scan_required, ...)."""
    intent = uuid4()
    columns: dict[str, Any] = {
        "storage_removed_at": None,
        "storage_invalidated_at": None,
        "storage_scan_required": False,
        **storage,
    }
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.file_intent(tenant_id,scope_id,id,object_key,purpose,state,byte_count,"
            "content_digest,expires_at,revision,storage_instance_id,storage_candidate_id,"
            "storage_epoch,storage_candidate_revision,storage_actor_id,storage_operation_key,"
            "storage_document_id,storage_scan_required,storage_integrity_verified_at,"
            "storage_removed_at,storage_invalidated_at) "
            "SELECT s.tenant_id,s.id,%s,%s,'resume','finalized',1,%s,now()+interval '1 day',1,"
            "%s,s.candidate_id,s.privacy_epoch,1,%s,%s,%s,%s,now(),%s,%s "
            "FROM cv.application a JOIN cv.privacy_scope s "
            "ON (s.tenant_id,s.id)=(a.tenant_id,a.scope_id) "
            "WHERE a.id=%s",
            (
                intent,
                uuid4(),
                content,
                r.workspace.instance_id,
                r.recruiter.user,
                uuid4(),
                uuid4(),
                columns["storage_scan_required"],
                columns["storage_removed_at"],
                columns["storage_invalidated_at"],
                application_id(application),
            ),
        )
        db.execute(
            "INSERT INTO cv.document_version(tenant_id,scope_id,id,intent_id,version,"
            "content_digest,media_type,byte_count,source_at,integrity_verified_at,"
            "security_state,parser_state) "
            "SELECT i.tenant_id,i.scope_id,i.storage_document_id,i.id,1,i.content_digest,"
            "'application/pdf',1,now(),now(),'not_required','pending' "
            "FROM cv.file_intent i WHERE i.id=%s",
            (intent,),
        )
        db.execute(
            "INSERT INTO cv.staff_pdf_upload(tenant_id,scope_id,intent_id,file_name,"
            "duplicate_allowed,page_count,version_number) "
            "SELECT i.tenant_id,i.scope_id,i.id,'cv.pdf',true,1,"
            "(SELECT coalesce(max(p.version_number),0)+1 FROM cv.staff_pdf_upload p "
            " WHERE (p.tenant_id,p.scope_id)=(i.tenant_id,i.scope_id)) "
            "FROM cv.file_intent i WHERE i.id=%s",
            (intent,),
        )
    return intent


def ready_attempt(r: Recruitment, intent: UUID, definition: str) -> None:
    """A ready parse attempt at the upload's current revision, idempotent per document and
    definition."""
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.staff_pdf_parse_attempt(tenant_id,scope_id,instance_id,id,"
            "document_id,document_revision,actor_id,session_id,definition_digest,deadline,"
            "state,error_code,closed_at) "
            "SELECT i.tenant_id,i.scope_id,i.storage_instance_id,%s,i.storage_document_id,"
            "i.revision,%s,%s,%s,now()+interval '1 minute','ready',NULL,now() "
            "FROM cv.file_intent i WHERE i.id=%s AND NOT EXISTS ("
            "SELECT 1 FROM cv.staff_pdf_parse_attempt p "
            "WHERE (p.tenant_id,p.scope_id,p.instance_id,p.document_id,p.document_revision,"
            "p.definition_digest,p.state)=(i.tenant_id,i.scope_id,i.storage_instance_id,"
            "i.storage_document_id,i.revision,%s,'ready'))",
            (uuid4(), r.recruiter.user, uuid4(), definition, intent, definition),
        )


def document_of(r: Recruitment, intent: UUID) -> str:
    """The document id staff open an upload by (PdfRecord.id)."""
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT storage_document_id FROM cv.file_intent WHERE id=%s", (intent,)
        ).fetchone()
    assert row is not None
    return str(row[0])


def has_upload(r: Recruitment, application: dict[str, Any]) -> bool:
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT EXISTS (SELECT 1 FROM cv.staff_pdf_upload p JOIN cv.application a "
            "ON (a.tenant_id,a.scope_id)=(p.tenant_id,p.scope_id) WHERE a.id=%s)",
            (application_id(application),),
        ).fetchone()
    assert row is not None
    return bool(row[0])


def create_job(
    r: Recruitment,
    application: dict[str, Any],
    key: str | None = None,
    *,
    runner: UUID = RUNNER,
    secret: bytes = SECRET,
    upload: bool = True,
) -> Any:
    """Queues a job as the API does. A job fixes the CV upload it reads, and only a job that
    had one can complete, so the candidate gets one first unless `upload` is off."""
    if upload and not has_upload(r, application):
        store_upload(r, application)
    return staff_call(
        r,
        "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
        (
            application_id(application),
            key or uuid4(),
            runner,
            hashlib.sha256(secret).hexdigest(),
        ),
    )


def claim(r: Recruitment, job: str, secret: bytes = SECRET) -> Any:
    return runner_call(r, "SELECT cv.ai_job_claim_v1(%s,%s)", (job, secret))


def complete(r: Recruitment, job: str, body: Any, secret: bytes = SECRET) -> Any:
    return runner_call(
        r,
        "SELECT cv.ai_job_complete_v1(%s,%s,%s)",
        (job, secret, None if body is None else Jsonb(body)),
    )


def fail_job(r: Recruitment, job: str, code: str, secret: bytes = SECRET) -> Any:
    return runner_call(r, "SELECT cv.ai_job_fail_v1(%s,%s,%s)", (job, secret, code))


def second_application(r: Recruitment, name: str) -> dict[str, Any]:
    candidate = create_candidate(r.workspace, r.business, display_name=name)
    return checked(
        r.workspace.client.post(
            APPLICATIONS,
            headers=r.recruiter.headers(),
            json={"candidate_id": candidate["id"], "position_id": r.position["position_id"]},
        ),
        201,
    )


def proposal(level: int | None = 3, **changes: Any) -> dict[str, Any]:
    """A valid proposal for the fixture rubric (one criterion, "practice")."""
    criterion: dict[str, Any] = {
        "criterion_key": "practice",
        "level": level,
        "reason": "scored" if level is not None else "no_quotes",
        "status": "MATCH" if level is not None else "NOT_SHOWN",
        "probabilities": (
            {"1": 0.05, "2": 0.1, "3": 0.7, "4": 0.1, "5": 0.05} if level is not None else None
        ),
        "quotes": [{"page": 1, "start": 0, "end": 6, "text": "Python", "kind": "CONTEXTUAL"}]
        if level is not None
        else [],
        "jd_keywords": ["Python"],
        "explanation_vi": "Có kinh nghiệm Python thực tế.",
        "missing_vi": "CV chưa thể hiện thời gian làm việc với Python.",
        "suggested_review_ids": [],
    }
    body: dict[str, Any] = {
        "runtime_tag": "b11681",
        "manifest_digest": DIGEST,
        "criteria": [criterion],
        "summary_vi": "Ứng viên phù hợp một phần.",
        "verify_items_vi": ["Xác minh dự án gần nhất."],
        "interview_questions_vi": ["Bạn đã dùng Python vào việc gì?"],
        "rejected_quotes": 0,
    }
    body.update(changes)
    return body


def completed_proposal(
    r: Recruitment, application: dict[str, Any], level: int | None = 3
) -> dict[str, Any]:
    job = create_job(r, application)["job"]
    claimed = claim(r, job["id"])
    assert claimed["id"] == job["id"]
    record: dict[str, Any] = complete(r, job["id"], proposal(level))
    return record


def job_rows(r: Recruitment) -> list[tuple[Any, ...]]:
    with r.workspace.connect() as db:
        return db.execute(
            "SELECT application_id::text,state,error_code,started_at IS NOT NULL,"
            "finished_at IS NOT NULL FROM cv.ai_assessment_job ORDER BY created_at"
        ).fetchall()


def proposal_count(r: Recruitment) -> int:
    with r.workspace.connect() as db:
        row = db.execute("SELECT count(*) FROM cv.ai_assessment_proposal").fetchone()
    assert row is not None
    return int(row[0])


def test_one_open_job_per_application_and_same_key_replays(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    key = str(uuid4())
    first = create_job(r, application, key)
    assert first["replayed"] is False
    assert first["job"]["state"] == "queued" and first["job"]["error_code"] is None
    assert set(first["job"]) == {
        "id",
        "application_id",
        "state",
        "error_code",
        "created_at",
        "finished_at",
    }
    again = create_job(r, application, key)
    assert again == {"job": first["job"], "replayed": True}
    with pytest.raises(psycopg.Error, match="AI_BUSY") as busy:
        create_job(r, application)
    assert busy.value.sqlstate == "P1701"
    # The partial unique index holds even for a writer that skips the function.
    with pytest.raises(psycopg.errors.UniqueViolation):
        with r.workspace.connect() as db:
            db.execute(
                "INSERT INTO cv.ai_assessment_job(tenant_id,scope_id,id,application_id,"
                "position_id,rubric_definition_id,state,runner_id,runner_digest,created_by) "
                "SELECT tenant_id,scope_id,gen_random_uuid(),application_id,position_id,"
                "rubric_definition_id,'queued',runner_id,runner_digest,created_by "
                "FROM cv.ai_assessment_job"
            )
    # Another application may run, and a finished job frees its application.
    other = second_application(r, "SYNTHETIC second AI candidate")
    assert create_job(r, other)["job"]["state"] == "queued"
    fail_job(r, first["job"]["id"], "AI_MODEL_MISSING")
    assert create_job(r, application)["job"]["state"] == "queued"
    assert [row[1] for row in job_rows(r)] == ["failed", "queued", "queued"]


def test_create_needs_write_permission_and_an_approved_rubric(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    with pytest.raises(psycopg.Error, match="APPLICATION_NOT_FOUND"):
        staff_call(r, "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)", (uuid4(), uuid4(), RUNNER, DIGEST))
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        # No staff session bound: the runner role alone cannot queue work.
        runner_call(
            r,
            "SELECT cv.ai_job_create_v1(%s,%s,%s,%s)",
            (application_id(application), uuid4(), RUNNER, DIGEST),
        )
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=%s",
            (application_id(application),),
        )
    with pytest.raises(psycopg.Error, match="APPLICATION_LIFECYCLE_CONFLICT"):
        create_job(r, application)
    assert job_rows(r) == []


@pytest.mark.parametrize("target", ["position", "company"])
def test_create_refuses_archived_position_or_company_and_still_replays(
    recruitment: Recruitment, target: str
) -> None:
    r = recruitment
    application = r.create()
    other = second_application(r, "SYNTHETIC archived create")
    key = str(uuid4())
    first = create_job(r, application, key)
    if target == "position":
        checked(
            r.workspace.client.post(
                f"/staff/v1/companies/{r.position['company_id']}/positions/"
                f"{r.position['position_id']}/archive",
                headers=r.admin.headers(),
                json={"expected_revision": r.position["position_revision"]},
            )
        )
    else:
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.company SET removed_at=clock_timestamp() WHERE id=%s",
                (r.position["company_id"],),
            )
    with pytest.raises(psycopg.Error, match="APPLICATION_LIFECYCLE_CONFLICT") as refused:
        create_job(r, other)
    assert refused.value.sqlstate == "P1209"
    with pytest.raises(psycopg.Error, match="APPLICATION_LIFECYCLE_CONFLICT"):
        create_job(r, application)
    assert create_job(r, application, key) == {"job": first["job"], "replayed": True}
    assert len(job_rows(r)) == 1


def test_the_runner_needs_the_job_secret(recruitment: Recruitment) -> None:
    r = recruitment
    job = create_job(r, r.create())["job"]
    # No staff session is bound: the job's secret is the only authority the runner has.
    for statement, parameters in [
        ("SELECT cv.ai_job_claim_v1(%s,%s)", (job["id"], OTHER_SECRET)),
        ("SELECT cv.ai_job_fail_v1(%s,%s,%s)", (job["id"], OTHER_SECRET, "AI_TIMEOUT")),
        ("SELECT cv.ai_job_claim_v1(%s,%s)", (uuid4(), SECRET)),
    ]:
        with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND") as refused:
            runner_call(r, statement, parameters)
        assert refused.value.sqlstate == "P1703"
    for secret in (None, b"short"):
        with pytest.raises(psycopg.Error, match="AI_INPUT_INVALID"):
            runner_call(r, "SELECT cv.ai_job_claim_v1(%s,%s)", (job["id"], secret))
    other = create_job(r, second_application(r, "SYNTHETIC held AI"), secret=OTHER_SECRET)["job"]
    # Only the live queued or running jobs of the given secrets are held, in the order asked.
    held = runner_call(
        r,
        "SELECT cv.ai_job_held_v1(%s,%s)",
        ([other["id"], job["id"], str(uuid4())], [OTHER_SECRET, OTHER_SECRET, SECRET]),
    )
    assert held == [UUID(other["id"])]
    claimed = claim(r, job["id"])
    assert claimed["state"] == "running"
    assert claim(r, job["id"]) == claimed
    # Only running jobs of the given secrets are still the runner's, in the order asked.
    assert runner_call(
        r,
        "SELECT cv.ai_job_running_v1(%s,%s)",
        ([str(uuid4()), job["id"], other["id"]], [SECRET, SECRET, OTHER_SECRET]),
    ) == [UUID(job["id"])]
    assert runner_call(r, "SELECT cv.ai_job_running_v1(%s,%s)", ([job["id"]], [OTHER_SECRET])) == []
    with pytest.raises(psycopg.Error, match="AI_INPUT_INVALID"):
        runner_call(r, "SELECT cv.ai_job_running_v1(%s,%s)", ([job["id"]], []))
    with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND"):
        complete(r, job["id"], proposal(), OTHER_SECRET)
    assert runner_call(
        r,
        "SELECT cv.ai_job_held_v1(%s,%s)",
        ([job["id"], other["id"]], [SECRET, OTHER_SECRET]),
    ) == [UUID(job["id"]), UUID(other["id"])]
    assert proposal_count(r) == 0
    assert [(row[1], row[3]) for row in job_rows(r)] == [("running", True), ("queued", False)]
    # The secret itself is never stored, only its digest.
    with r.workspace.connect() as db:
        stored = db.execute(
            "SELECT runner_id,runner_digest FROM cv.ai_assessment_job ORDER BY created_at"
        ).fetchall()
    assert stored == [
        (RUNNER, hashlib.sha256(SECRET).hexdigest()),
        (RUNNER, hashlib.sha256(OTHER_SECRET).hexdigest()),
    ]


def test_a_claim_can_be_repeated_by_its_runner(recruitment: Recruitment) -> None:
    r = recruitment
    job = create_job(r, r.create())["job"]
    first = claim(r, job["id"])
    assert (first["id"], first["state"]) == (job["id"], "running")
    with r.workspace.connect() as db:
        started_before = db.execute(
            "SELECT started_at FROM cv.ai_assessment_job WHERE id=%s", (job["id"],)
        ).fetchone()
    assert started_before is not None and started_before[0] is not None
    held = runner_call(r, "SELECT cv.ai_job_held_v1(%s,%s)", ([job["id"]], [SECRET]))
    assert held == [UUID(job["id"])]
    second = claim(r, job["id"])
    assert second == first
    with r.workspace.connect() as db:
        started_after = db.execute(
            "SELECT started_at FROM cv.ai_assessment_job WHERE id=%s", (job["id"],)
        ).fetchone()
    assert started_after == started_before
    with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND"):
        claim(r, job["id"], OTHER_SECRET)
    complete(r, job["id"], proposal())
    with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT"):
        claim(r, job["id"])


def _end_live_access(
    r: Recruitment,
    ending: str,
    apps: list[dict[str, Any]],
    intents: list[UUID],
) -> Callable[[], None] | None:
    """Apply one withdrawal ending to `apps`/`intents`; return an undo callback if reversible."""
    app_ids = [UUID(application_id(app)) for app in apps]
    candidate_ids = [str(app["application"]["candidate_id"]) for app in apps]
    if ending == "candidate_archived":
        for cid in candidate_ids:
            checked(
                r.workspace.client.post(
                    f"/staff/v1/candidates/{cid}/archive",
                    headers=r.recruiter.headers(),
                    json={"expected_revision": 1, "reason": "Lưu trữ ứng viên (hư cấu)"},
                )
            )

        def undo_candidates() -> None:
            for cid in candidate_ids:
                checked(
                    r.workspace.client.post(
                        f"/staff/v1/candidates/{cid}/restore",
                        headers=r.recruiter.headers(),
                        json={"expected_revision": 2, "reason": "Khôi phục ứng viên (hư cấu)"},
                    )
                )

        return undo_candidates
    if ending == "position_archived":
        pos_url = (
            f"/staff/v1/companies/{r.position['company_id']}/positions/{r.position['position_id']}"
        )
        archived = checked(
            r.workspace.client.post(
                pos_url + "/archive",
                headers=r.admin.headers(),
                json={"expected_revision": r.position["position_revision"]},
            )
        )
        rev = archived["position"]["revision"]

        def undo_position() -> None:
            checked(
                r.workspace.client.post(
                    pos_url + "/restore",
                    headers=r.admin.headers(),
                    json={"expected_revision": rev},
                )
            )

        return undo_position
    if ending == "company_archived":
        company_id = r.position["company_id"]
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.company SET removed_at=clock_timestamp() WHERE id=%s", (company_id,)
            )

        def undo_company() -> None:
            with r.workspace.connect() as db:
                db.execute("UPDATE cv.company SET removed_at=NULL WHERE id=%s", (company_id,))

        return undo_company
    if ending == "application_removed":
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.application SET removed_at=clock_timestamp() WHERE id=ANY(%s)",
                (app_ids,),
            )

        def undo_apps() -> None:
            with r.workspace.connect() as db:
                db.execute("UPDATE cv.application SET removed_at=NULL WHERE id=ANY(%s)", (app_ids,))

        return undo_apps
    if ending == "consent_revoked":
        for cid in candidate_ids:
            checked(
                r.workspace.client.post(
                    f"/staff/v1/candidates/{cid}/withdraw",
                    headers=r.recruiter.headers(),
                    json={"expected_revision": 1, "reason": "Rút đồng ý xử lý dữ liệu (hư cấu)"},
                )
            )
        return None
    if ending == "consent_expired":
        with r.workspace.connect() as db:
            db.execute("SET session_replication_role=replica")
            db.execute(
                "UPDATE cv.privacy_scope SET consent_at=clock_timestamp()-interval '2 days',"
                "consent_expires_at=clock_timestamp()-interval '1 day' "
                "WHERE id IN (SELECT scope_id FROM cv.application WHERE id=ANY(%s))",
                (app_ids,),
            )
        return None
    if ending == "policy_ended":
        with r.workspace.connect() as db:
            db.execute("SET session_replication_role=replica")
            db.execute(
                "UPDATE cv.policy_version SET activated_at=clock_timestamp()-interval '2 days',"
                "expires_at=clock_timestamp()-interval '1 day' WHERE id=%s",
                (r.business.body["consent_policy_id"],),
            )
        return None
    if ending == "storage_removed":
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.file_intent SET storage_removed_at=clock_timestamp() WHERE id=ANY(%s)",
                (intents,),
            )

        def undo_removed() -> None:
            with r.workspace.connect() as db:
                db.execute(
                    "UPDATE cv.file_intent SET storage_removed_at=NULL WHERE id=ANY(%s)",
                    (intents,),
                )

        return undo_removed
    if ending == "storage_invalidated":
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.file_intent SET storage_invalidated_at=clock_timestamp() "
                "WHERE id=ANY(%s)",
                (intents,),
            )

        def undo_invalidated() -> None:
            with r.workspace.connect() as db:
                db.execute(
                    "UPDATE cv.file_intent SET storage_invalidated_at=NULL WHERE id=ANY(%s)",
                    (intents,),
                )

        return undo_invalidated
    raise AssertionError(ending)


@pytest.mark.parametrize(
    "ending",
    [
        "candidate_archived",
        "position_archived",
        "company_archived",
        "application_removed",
        "consent_revoked",
        "consent_expired",
        "policy_ended",
        "storage_removed",
        "storage_invalidated",
    ],
)
def test_a_withdrawn_job_is_failed_and_stores_nothing(
    recruitment: Recruitment, ending: str
) -> None:
    r = recruitment
    queued_app = r.create()
    running_app = second_application(r, "SYNTHETIC running withdrawn")
    queued_intent = store_upload(r, queued_app)
    running_intent = store_upload(r, running_app)
    queued_job = create_job(r, queued_app)["job"]
    running_job = create_job(r, running_app)["job"]
    assert claim(r, running_job["id"])["state"] == "running"

    undo = _end_live_access(r, ending, [queued_app, running_app], [queued_intent, running_intent])

    # Queued job: omitted from held, failed on claim.
    assert runner_call(r, "SELECT cv.ai_job_held_v1(%s,%s)", ([queued_job["id"]], [SECRET])) == []
    failed_queued = claim(r, queued_job["id"])
    assert (failed_queued["state"], failed_queued["error_code"]) == ("failed", "AI_JOB_WITHDRAWN")

    # Running job: omitted from running, failed on complete with no proposal stored.
    running = runner_call(r, "SELECT cv.ai_job_running_v1(%s,%s)", ([running_job["id"]], [SECRET]))
    assert running == []
    failed_running = complete(r, running_job["id"], proposal())
    assert (failed_running["state"], failed_running["error_code"]) == ("failed", "AI_JOB_WITHDRAWN")
    assert proposal_count(r) == 0
    by_app = {row[0]: (row[1], row[2]) for row in job_rows(r)}
    assert by_app == {
        application_id(queued_app): ("failed", "AI_JOB_WITHDRAWN"),
        application_id(running_app): ("failed", "AI_JOB_WITHDRAWN"),
    }

    if undo is not None:
        undo()
        assert create_job(r, queued_app)["job"]["state"] == "queued"
        assert create_job(r, running_app)["job"]["state"] == "queued"


def _hold_uncommitted_ending(
    r: Recruitment,
    ending: str,
    apps: list[dict[str, Any]],
    intents: list[UUID],
) -> psycopg.Connection[Any]:
    """Open a staff transaction that executes one access-ending write and stays uncommitted."""
    cids = [str(app["application"]["candidate_id"]) for app in apps]
    if ending in ("consent_revoked", "candidate_archived"):
        op = "withdraw" if ending == "consent_revoked" else "archive"
        reason = (
            "Rút đồng ý xử lý dữ liệu (hư cấu)" if op == "withdraw" else "Lưu trữ ứng viên (hư cấu)"
        )
        conn = runtime(r, r.recruiter.token)
        for cid in sorted(cids):
            conn.execute(
                "SELECT cv.candidate_write_v2("
                "%s,%s,1,%s,%s,cv.candidate_installed_limits()->'definition')",
                (op, cid, uuid4(), Jsonb({"reason": reason})),
            )
        return conn
    if ending == "position_archived":
        conn = runtime(r, r.admin.token)
        res = r.workspace.settings.resources
        bounds = {
            "position_title_characters": res.position_title_characters,
            "jd_content_characters": res.jd_content_characters,
            "jd_source_characters": res.jd_source_characters,
        }
        conn.execute(
            "SELECT cv.position_write_v2('archive',%s,%s,%s,%s,'{}'::jsonb,%s)",
            (
                r.position["company_id"],
                r.position["position_id"],
                r.position["position_revision"],
                uuid4(),
                Jsonb(bounds),
            ),
        )
        return conn
    if ending == "policy_revoked":
        conn = runtime(r, r.admin.token)
        body = {
            "policy_id": r.business.body["consent_policy_id"],
            "reason": "Thu hồi chính sách đồng ý (hư cấu)",
        }
        payload = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
        conn.execute(
            "SELECT cv.auth_policy_write_v2('policy-revoke',%s,%s,%s)",
            (uuid4(), payload, Jsonb(body)),
        )
        return conn
    if ending in ("storage_removed", "storage_invalidated"):
        statement = (
            "SELECT cv.storage_remove_v1(%s,%s,1,%s,1)"
            if ending == "storage_removed"
            else "SELECT cv.storage_invalidate_v1(%s,%s,1,%s,1)"
        )
        conn = runtime(r, r.recruiter.token)
        for cid, intent in sorted(zip(cids, intents, strict=True), key=lambda pair: pair[0]):
            conn.execute(statement, (r.workspace.settings.realm, cid, document_of(r, intent)))
        return conn
    raise AssertionError(ending)


def _wait_blocked_count(
    r: Recruitment,
    holder_pid: int,
    expected: int,
    futures: list[Any],
) -> int:
    deadline = time.monotonic() + r.workspace.configuration.lock_timeout_ms / 1000
    blocked = 0
    while blocked < expected and not any(f.done() for f in futures) and time.monotonic() < deadline:
        with r.workspace.connect() as observer:
            row = observer.execute(
                "SELECT count(*) FROM pg_stat_activity WHERE %s=ANY(pg_blocking_pids(pid))",
                (holder_pid,),
            ).fetchone()
            blocked = int(row[0]) if row is not None else 0
        if blocked < expected:
            time.sleep(0.01)
    return blocked


@pytest.mark.parametrize(
    "ending",
    [
        "consent_revoked",
        "candidate_archived",
        "position_archived",
        "policy_revoked",
        "storage_removed",
        "storage_invalidated",
    ],
)
def test_concurrent_access_revocation_blocks_claim_and_complete(
    recruitment: Recruitment, ending: str
) -> None:
    r = recruitment
    queued_app = r.create()
    running_app = second_application(r, "SYNTHETIC concurrent withdrawn")
    queued_intent = store_upload(r, queued_app)
    running_intent = store_upload(r, running_app)
    queued_job = create_job(r, queued_app)["job"]
    running_job = create_job(r, running_app)["job"]
    assert claim(r, running_job["id"])["state"] == "running"

    with _hold_uncommitted_ending(
        r, ending, [queued_app, running_app], [queued_intent, running_intent]
    ) as holder:
        with ThreadPoolExecutor(max_workers=2) as pool:
            claim_future = pool.submit(claim, r, queued_job["id"])
            complete_future = pool.submit(complete, r, running_job["id"], proposal())
            blocked = _wait_blocked_count(
                r, holder.info.backend_pid, 2, [claim_future, complete_future]
            )
            holder.execute("SET CONSTRAINTS ALL IMMEDIATE")
            holder.execute("SELECT cv.auth_validate_transaction()")
            holder.commit()
            timeout = r.workspace.settings.network.request_timeout_ms / 1000
            claimed_result = claim_future.result(timeout=timeout)
            completed_result = complete_future.result(timeout=timeout)

    assert blocked == 2
    assert (claimed_result["state"], claimed_result["error_code"]) == (
        "failed",
        "AI_JOB_WITHDRAWN",
    )
    assert (completed_result["state"], completed_result["error_code"]) == (
        "failed",
        "AI_JOB_WITHDRAWN",
    )
    assert proposal_count(r) == 0
    by_app = {row[0]: (row[1], row[2]) for row in job_rows(r)}
    assert by_app == {
        application_id(queued_app): ("failed", "AI_JOB_WITHDRAWN"),
        application_id(running_app): ("failed", "AI_JOB_WITHDRAWN"),
    }


def test_concurrent_company_delete_serializes_with_claim_and_complete(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    queued_app = r.create()
    running_app = second_application(r, "SYNTHETIC concurrent company delete")
    store_upload(r, queued_app)
    store_upload(r, running_app)
    queued_job = create_job(r, queued_app)["job"]
    running_job = create_job(r, running_app)["job"]
    assert claim(r, running_job["id"])["state"] == "running"
    company_id = str(r.position["company_id"])
    company_rev = int(
        checked(
            r.workspace.client.get(f"/staff/v1/companies/{company_id}", headers=r.admin.headers())
        )["revision"]
    )

    with runtime(r, r.admin.token) as holder:
        holder.execute(
            "SELECT cv.company_delete_v2(%s,%s,1,2,%s)",
            (company_id, company_rev, uuid4()),
        )
        with ThreadPoolExecutor(max_workers=2) as pool:
            claim_future = pool.submit(claim, r, queued_job["id"])
            complete_future = pool.submit(complete, r, running_job["id"], proposal())
            blocked = _wait_blocked_count(
                r, holder.info.backend_pid, 2, [claim_future, complete_future]
            )
            holder.execute("SET CONSTRAINTS ALL IMMEDIATE")
            holder.execute("SELECT cv.auth_validate_transaction()")
            holder.commit()
            timeout = r.workspace.settings.network.request_timeout_ms / 1000
            with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND") as claim_err:
                claim_future.result(timeout=timeout)
            with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND") as complete_err:
                complete_future.result(timeout=timeout)

    assert blocked == 2
    assert claim_err.value.sqlstate == "P1703"
    assert complete_err.value.sqlstate == "P1703"
    assert proposal_count(r) == 0
    assert job_rows(r) == []


def test_a_newer_upload_does_not_stop_a_running_job(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    first = document_of(r, store_upload(r, application, "c" * 64))
    job = create_job(r, application)["job"]
    assert claim(r, job["id"])["state"] == "running"
    store_upload(r, application, "d" * 64)
    running = runner_call(r, "SELECT cv.ai_job_running_v1(%s,%s)", ([job["id"]], [SECRET]))
    assert running == [UUID(job["id"])]
    stored = complete(r, job["id"], proposal())
    assert stored["job_id"] == job["id"]
    assert stored["source"] == {"document_id": first, "version_number": 1, "state": "replaced"}
    assert proposal_count(r) == 1


def test_replay_returns_the_job_of_a_used_key_and_writes_nothing(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    target = application_id(application)
    key = str(uuid4())
    assert staff_call(r, "SELECT cv.ai_job_replay_v1(%s,%s)", (target, key)) == {"job": None}
    job = create_job(r, application, key)["job"]
    assert staff_call(r, "SELECT cv.ai_job_replay_v1(%s,%s)", (target, key)) == {"job": job}
    other = second_application(r, "SYNTHETIC replay AI")
    with pytest.raises(psycopg.Error, match="IDEMPOTENCY_CONFLICT"):
        staff_call(r, "SELECT cv.ai_job_replay_v1(%s,%s)", (application_id(other), key))
    with pytest.raises(psycopg.Error, match="APPLICATION_NOT_FOUND"):
        staff_call(r, "SELECT cv.ai_job_replay_v1(%s,%s)", (uuid4(), key))
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        runner_call(r, "SELECT cv.ai_job_replay_v1(%s,%s)", (target, key))
    assert len(job_rows(r)) == 1


def invalid_proposals() -> list[tuple[str, dict[str, Any] | None]]:
    def criterion(**changes: Any) -> dict[str, Any]:
        body = proposal()
        body["criteria"][0].update(changes)
        return body

    quote = {"page": 1, "start": 0, "end": 6, "text": "Python", "kind": "CONTEXTUAL"}
    listed = {**quote, "kind": "DECLARED"}
    duplicate = proposal()
    duplicate["criteria"].append(copy.deepcopy(duplicate["criteria"][0]))
    extra = proposal()
    extra["model"] = "other"
    missing = proposal()
    del missing["summary_vi"]
    return [
        ("null", None),
        ("no criteria", proposal(criteria=[])),
        ("duplicate criterion", duplicate),
        ("unknown criterion", criterion(criterion_key="other")),
        ("extra field", extra),
        ("missing field", missing),
        ("level 6", criterion(level=6)),
        ("level 0", criterion(level=0)),
        ("fractional level", criterion(level=2.5)),
        ("unknown reason", criterion(reason="guess")),
        ("scored without level", criterion(level=None)),
        ("level without score", criterion(reason="low_confidence")),
        (
            "no_quotes with quotes",
            criterion(level=None, reason="no_quotes", status="UNKNOWN", probabilities=None),
        ),
        ("scored without quotes", criterion(quotes=[])),
        ("missing probability", criterion(probabilities={"1": 0.5, "2": 0.5})),
        (
            "probability above 1",
            criterion(probabilities={"1": 0, "2": 0, "3": 1.5, "4": 0, "5": 0}),
        ),
        ("page 0", criterion(quotes=[{**quote, "page": 0}])),
        ("start not before end", criterion(quotes=[{**quote, "start": 6, "end": 6, "text": ""}])),
        ("span length", criterion(quotes=[{**quote, "end": 7}])),
        ("quote field", criterion(quotes=[{**quote, "source": "ai1"}])),
        # The status, the evidence kind and what is missing (AI_CV_Intelligence_PRD_Chi_Tiet.md
        # 9.2, 8.2, 13.6), and the cap on a skill the CV only lists (10.5).
        ("unknown status", criterion(status="LACKING_SKILL")),
        ("status missing", proposal(criteria=[{**proposal()["criteria"][0], "status": None}])),
        ("not shown with quotes", criterion(status="NOT_SHOWN")),
        (
            "match without quotes",
            criterion(level=None, reason="no_quotes", probabilities=None, quotes=[]),
        ),
        ("unknown kind", criterion(quotes=[{**quote, "kind": "EXTERNALLY_VERIFIED"}])),
        ("kind missing", criterion(quotes=[{k: v for k, v in quote.items() if k != "kind"}])),
        ("listed skill above the cap", criterion(quotes=[listed])),
        ("declared_only without a listed quote", criterion(level=2, reason="declared_only")),
        ("missing_vi control character", criterion(missing_vi="Thiếu\x07")),
        ("missing_vi not text", criterion(missing_vi=None)),
        ("unknown review", criterion(suggested_review_ids=[str(uuid4())])),
        ("not a uuid", criterion(suggested_review_ids=["fact-1"])),
        ("control character", proposal(summary_vi="Tóm tắt\x07")),
        ("bad digest", proposal(manifest_digest="C" * 64)),
        ("bad runtime tag", proposal(runtime_tag="b 11681")),
        ("negative rejected", proposal(rejected_quotes=-1)),
        ("text item", proposal(verify_items_vi=[1])),
    ]


def valid_variants() -> list[tuple[str, dict[str, Any]]]:
    """Shapes a proposal may take: the worker's UNKNOWN status, a level held at the cap for a
    skill the CV only lists, and an Unknown level over listed quotes."""
    listed = [{"page": 1, "start": 0, "end": 6, "text": "Python", "kind": "DECLARED"}]

    def criterion(**changes: Any) -> dict[str, Any]:
        body = proposal()
        body["criteria"][0].update(changes)
        return body

    return [
        ("unknown status", criterion(status="UNKNOWN")),
        ("held at the cap", criterion(level=2, reason="declared_only", quotes=listed)),
        ("listed at the cap", criterion(level=2, status="PARTIAL", quotes=listed)),
        ("listed, low confidence", criterion(level=None, reason="low_confidence", quotes=listed)),
        (
            "no quotes, unknown",
            criterion(
                level=None,
                reason="no_quotes",
                probabilities=None,
                quotes=[],
                status="UNKNOWN",
                missing_vi="",
            ),
        ),
    ]


def test_valid_proposal_variants_are_stored(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    # One job after the other: an application has at most one unfinished job.
    for label, body in valid_variants():
        job = create_job(r, application)["job"]
        claim(r, job["id"])
        stored = complete(r, job["id"], body)
        assert stored is not None, label


def test_complete_refuses_an_invalid_proposal(recruitment: Recruitment) -> None:
    r = recruitment
    job = create_job(r, r.create())["job"]
    # A queued job has not run, so it cannot complete.
    with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT") as early:
        complete(r, job["id"], proposal())
    assert early.value.sqlstate == "P1702"
    claim(r, job["id"])
    for label, body in invalid_proposals():
        with pytest.raises(psycopg.Error, match="AI_PROPOSAL_INVALID") as refused:
            complete(r, job["id"], body)
        assert refused.value.sqlstate == "P1704", label
    assert proposal_count(r) == 0 and job_rows(r)[0][1] == "running"
    stored = complete(r, job["id"], proposal())
    assert stored["job_id"] == job["id"] and stored["criteria"] == proposal()["criteria"]
    assert stored["manifest_digest"] == DIGEST and stored["rejected_quotes"] == 0
    assert job_rows(r)[0][1:] == ("completed", None, True, True)
    with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT"):
        complete(r, job["id"], proposal())
    with pytest.raises(psycopg.Error, match="AI_JOB_NOT_FOUND"):
        complete(r, str(uuid4()), proposal())
    assert proposal_count(r) == 1


def reviewed_document(r: Recruitment, application: dict[str, Any]) -> UUID:
    """An uploaded CV staff can open: only its facts count as evidence."""
    intent = store_upload(r, application, "a" * 64)
    ready_attempt(r, intent, "b" * 64)
    return UUID(document_of(r, intent))


def insert_review(
    r: Recruitment,
    application: dict[str, Any],
    item: int,
    *,
    revision: int = 1,
    previous: UUID | None = None,
    decision: str = "confirmed",
    document: UUID | None = None,
) -> UUID:
    review = uuid4()
    target = document or reviewed_document(r, application)
    with r.workspace.connect() as db:
        row = db.execute(
            "SELECT id FROM cv.file_intent WHERE storage_document_id=%s", (target,)
        ).fetchone()
    assert row is not None
    ready_attempt(r, UUID(str(row[0])), "b" * 64)
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.fact_review(tenant_id,scope_id,id,document_id,content_digest,"
            "definition_digest,item,revision,previous_id,decision,note,actor_id) "
            "SELECT tenant_id,scope_id,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s "
            "FROM cv.application WHERE id=%s",
            (
                review,
                target,
                "a" * 64,
                "b" * 64,
                item,
                revision,
                previous,
                decision,
                None if revision == 1 else "Duyệt lại",
                r.recruiter.user,
                application_id(application),
            ),
        )
    return review


def test_suggested_reviews_must_be_facts_of_the_candidate(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    review = insert_review(r, application, 1)
    document = reviewed_document(r, application)
    revised = insert_review(r, application, 2, document=document)
    rejected = insert_review(r, application, 3, decision="rejected")
    job = create_job(r, application)["job"]
    claim(r, job["id"])
    body = proposal()
    body["criteria"][0]["suggested_review_ids"] = [str(review), str(review)]
    with pytest.raises(psycopg.Error, match="AI_PROPOSAL_INVALID"):
        complete(r, job["id"], body)
    # Reviewed again after the job read it: the older review no longer counts as evidence.
    insert_review(r, application, 2, revision=2, previous=revised, document=document)
    body["criteria"][0]["suggested_review_ids"] = [str(rejected), str(review), str(revised)]
    stored = complete(r, job["id"], body)
    # Only usable evidence is kept, so "Dùng đề xuất" never cites a fact the save refuses.
    assert stored["criteria"][0]["suggested_review_ids"] == [str(review)]
    assert stored["criteria"][0]["quotes"] == body["criteria"][0]["quotes"]


def test_proposals_are_append_only(recruitment: Recruitment) -> None:
    r = recruitment
    completed_proposal(r, r.create())
    with r.workspace.connect() as db:
        privileges = db.execute(
            "SELECT has_table_privilege('cv_guard','cv.ai_assessment_proposal','UPDATE'),"
            "has_table_privilege('cv_guard','cv.ai_assessment_proposal','DELETE'),"
            "has_table_privilege('cv_runtime','cv.ai_assessment_proposal','SELECT'),"
            "has_table_privilege('cv_runtime','cv.ai_assessment_job','SELECT')"
        ).fetchone()
    assert privileges == (False, False, False, False)
    for statement in [
        "SELECT count(*) FROM cv.ai_assessment_proposal",
        "UPDATE cv.ai_assessment_proposal SET summary_vi='khác'",
        "UPDATE cv.ai_assessment_job SET state='queued'",
    ]:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with runtime(r) as db:
                db.execute(statement)
    # Even the table owner's path is sealed: history never changes in place.
    for statement in [
        "UPDATE cv.ai_assessment_proposal SET summary_vi='khác'",
        "DELETE FROM cv.ai_assessment_proposal",
    ]:
        with pytest.raises(psycopg.Error, match="IMMUTABLE_HISTORY"):
            with r.workspace.connect() as db:
                db.execute(statement)
    assert proposal_count(r) == 1


def test_fail_interrupt_and_forward_only_states(recruitment: Recruitment) -> None:
    r = recruitment
    done = completed_proposal(r, r.create())
    running = create_job(r, second_application(r, "SYNTHETIC running AI"))["job"]
    claim(r, running["id"])
    queued = create_job(r, second_application(r, "SYNTHETIC queued AI"))["job"]
    with pytest.raises(psycopg.Error, match="AI_INPUT_INVALID"):
        fail_job(r, queued["id"], "timeout")
    with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT"):
        fail_job(r, done["job_id"], "AI_TIMEOUT")
    with pytest.raises(psycopg.Error, match="AI_INPUT_INVALID"):
        runner_call(r, "SELECT cv.ai_job_interrupt_running_v1(NULL)")
    # The runner that queued them keeps its jobs, even when its interrupt runs late.
    assert runner_call(r, "SELECT cv.ai_job_interrupt_running_v1(%s)", (RUNNER,)) == 0
    # API startup: every unfinished job of the previous process stops, finished ones stay.
    assert runner_call(r, "SELECT cv.ai_job_interrupt_running_v1(%s)", (uuid4(),)) == 2
    assert runner_call(r, "SELECT cv.ai_job_interrupt_running_v1(%s)", (uuid4(),)) == 0
    states = {row[0]: row[1:] for row in job_rows(r)}
    assert states[running["application_id"]] == ("failed", "AI_INTERRUPTED", True, True)
    assert states[queued["application_id"]] == ("failed", "AI_INTERRUPTED", False, True)
    assert sorted(state[0] for state in states.values()) == ["completed", "failed", "failed"]
    with r.workspace.connect() as db:
        with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT"):
            db.execute("UPDATE cv.ai_assessment_job SET state='running',error_code=NULL")
        db.rollback()
        # A job's runner and secret digest never change.
        with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT"):
            db.execute(
                "UPDATE cv.ai_assessment_job SET runner_digest=%s WHERE state='completed'",
                ("d" * 64,),
            )
        db.rollback()
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(
                "INSERT INTO cv.ai_assessment_job(tenant_id,scope_id,id,application_id,"
                "position_id,rubric_definition_id,state,runner_id,runner_digest,created_by,"
                "finished_at) "
                "SELECT tenant_id,scope_id,gen_random_uuid(),application_id,position_id,"
                "rubric_definition_id,'completed',runner_id,runner_digest,created_by,"
                "clock_timestamp() "
                "FROM cv.ai_assessment_job LIMIT 1"
            )
        db.rollback()


def test_latest_reads_the_newest_job_and_proposal(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    target = application_id(application)
    assert staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (target,)) == {
        "job": None,
        "proposal": None,
        "busy": None,
    }
    stored = completed_proposal(r, application)
    newer = create_job(r, application)["job"]
    latest = staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (target,))
    # A new run is visible while the previous proposal stays readable.
    assert latest["job"] == newer and latest["proposal"] == stored
    with pytest.raises(psycopg.Error, match="APPLICATION_NOT_FOUND"):
        staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (uuid4(),))


def source_rows(r: Recruitment) -> list[tuple[Any, ...]]:
    with r.workspace.connect() as db:
        return db.execute(
            "SELECT source_document_id::text,source_version FROM cv.ai_assessment_job "
            "ORDER BY created_at"
        ).fetchall()


def test_a_job_fixes_its_upload_and_the_proposal_says_where_it_stands(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = r.create()
    target = application_id(application)
    first = document_of(r, store_upload(r, application))
    # Removed and quarantined uploads, even newer ones, are never a job's source.
    store_upload(r, application, "d" * 64, storage_removed_at=datetime.now(UTC))
    store_upload(r, application, "e" * 64, storage_invalidated_at=datetime.now(UTC))
    job = create_job(r, application)["job"]
    assert source_rows(r) == [(first, 1)]
    claim(r, job["id"])
    stored = complete(r, job["id"], proposal())
    assert stored["source"] == {"document_id": first, "version_number": 1, "state": "current"}
    # A newer upload: the proposal keeps its source and says its quotes belong to the older one.
    second = document_of(r, store_upload(r, application, "a" * 64))
    shown = staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (target,))["proposal"]
    assert shown["source"] == {"document_id": first, "version_number": 1, "state": "replaced"}
    # A job queued now reads the newer one.
    newer = create_job(r, application)["job"]
    assert source_rows(r) == [(first, 1), (second, 4)]
    # The binding is part of the job: it never changes once queued.
    with r.workspace.connect() as db:
        with pytest.raises(psycopg.Error, match="AI_JOB_CONFLICT"):
            db.execute(
                "UPDATE cv.ai_assessment_job SET source_document_id=%s,state='failed',"
                "error_code='AI_TIMEOUT',finished_at=clock_timestamp() WHERE id=%s",
                (first, newer["id"]),
            )
        db.rollback()
    fail_job(r, newer["id"], "AI_TIMEOUT")
    # The source no longer opens: the desktop says so and never opens another upload instead.
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.file_intent SET storage_removed_at=now() WHERE storage_document_id=%s",
            (first,),
        )
    shown = staff_call(r, "SELECT cv.ai_assessment_latest_v2(%s)", (target,))["proposal"]
    assert shown["source"] == {"document_id": first, "version_number": 1, "state": "unavailable"}


def test_a_job_without_an_upload_never_completes(recruitment: Recruitment) -> None:
    r = recruitment
    job = create_job(r, r.create(), upload=False)["job"]
    assert source_rows(r) == [(None, None)]
    claim(r, job["id"])
    with pytest.raises(psycopg.Error, match="AI_INPUT_INVALID"):
        complete(r, job["id"], proposal())
    assert proposal_count(r) == 0
    # Even a writer that skips the functions cannot complete it.
    with pytest.raises(psycopg.errors.CheckViolation):
        with r.workspace.connect() as db:
            db.execute(
                "UPDATE cv.ai_assessment_job SET state='completed',finished_at=clock_timestamp()"
            )


def assess(
    r: Recruitment,
    application: dict[str, Any],
    level: int | None,
    *,
    expected: int,
    proposal_id: str | None = None,
    override: str | None = None,
) -> Any:
    return r.workspace.client.post(
        f"{APPLICATIONS}/{application_id(application)}/assessments",
        headers=r.recruiter.headers(),
        json={
            "expected_revision": expected,
            "ratings": [
                {
                    "criterion_key": "practice",
                    "level": level,
                    "evidence_confirmed": level is not None,
                    "override_reason": override,
                }
            ],
            "reason": None if expected == 0 else "Chấm lại theo đề xuất AI",
            "ai_proposal_id": proposal_id,
        },
    )


def test_v3_derives_each_rating_source_from_the_proposal(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    ai = completed_proposal(r, application, level=3)
    staff = checked(assess(r, application, 4, expected=0), 201)["assessment"]
    assert staff["ai_proposal_id"] is None
    assert staff["ratings"][0]["source"] == "staff"
    assert staff["ratings"][0]["override_reason"] is None
    confirmed = checked(assess(r, application, 3, expected=1, proposal_id=ai["id"]), 201)
    assert confirmed["assessment"]["ai_proposal_id"] == ai["id"]
    assert confirmed["assessment"]["ratings"][0]["source"] == "ai_confirmed"
    assert confirmed["assessment"]["ratings"][0]["override_reason"] is None
    # A level other than the AI's needs a reason; Unknown differs from an AI level too.
    for level in (2, None):
        refused = assess(r, application, level, expected=2, proposal_id=ai["id"])
        assert refused.status_code == 422, refused.json()
        assert refused.json()["code"] == "ASSESSMENT_OVERRIDE_REASON_REQUIRED"
    blank = assess(r, application, 2, expected=2, proposal_id=ai["id"], override="  \n ")
    assert blank.json()["code"] == "ASSESSMENT_OVERRIDE_REASON_REQUIRED"
    overridden = checked(
        assess(
            r,
            application,
            2,
            expected=2,
            proposal_id=ai["id"],
            override="  Kinh nghiệm thực tế ít hơn CV nêu.  ",
        ),
        201,
    )["assessment"]
    assert overridden["ratings"][0]["source"] == "ai_overridden"
    assert overridden["ratings"][0]["override_reason"] == "Kinh nghiệm thực tế ít hơn CV nêu."
    # A reason only explains leaving the AI level.
    stray = assess(r, application, 3, expected=3, proposal_id=ai["id"], override="Đồng ý")
    assert stray.status_code == 422 and stray.json()["code"] == "ASSESSMENT_INPUT_INVALID"
    stray = assess(r, application, 3, expected=3, override="Không có đề xuất")
    assert stray.status_code == 422 and stray.json()["code"] == "ASSESSMENT_INPUT_INVALID"
    history = checked(
        r.workspace.client.get(
            f"{APPLICATIONS}/{application_id(application)}/assessments",
            headers=r.recruiter.headers(),
        )
    )["history"]
    assert [h["ratings"][0]["source"] for h in history] == [
        "ai_overridden",
        "ai_confirmed",
        "staff",
    ]


def test_ai_unknown_kept_as_unknown_is_confirmed(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    ai = completed_proposal(r, application, level=None)
    result = checked(assess(r, application, None, expected=0, proposal_id=ai["id"]), 201)
    assert result["assessment"]["ratings"][0]["source"] == "ai_confirmed"
    assert result["assessment"]["recommendation"] == "pending"


def test_v3_refuses_a_proposal_of_another_application(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    other = second_application(r, "SYNTHETIC other proposal")
    foreign = completed_proposal(r, other)
    for proposal_id in (foreign["id"], str(uuid4())):
        refused = assess(r, application, 3, expected=0, proposal_id=proposal_id)
        assert refused.status_code == 409, refused.json()
        assert refused.json()["code"] == "ASSESSMENT_PROPOSAL_INVALID"
    with r.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.assessment").fetchone() == (0,)


def test_v3_owns_the_source_and_runtime_lost_v2(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    body = {
        "ratings": [
            {
                "criterion_key": "practice",
                "level": 4,
                "source": "ai_confirmed",
                "evidence_confirmed": True,
            }
        ],
        "exact_total": "4",
        "total": "4.00",
        "recommendation": "tot",
        "mandatory": {"practice": "pass"},
        "reasons": [],
        "reason": None,
    }
    with pytest.raises(psycopg.Error, match="ASSESSMENT_INPUT_INVALID"):
        staff_call(
            r,
            "SELECT cv.assessment_write_v3(%s,0,%s,%s,%s,NULL)",
            (application_id(application), uuid4(), Jsonb(body), 500),
        )
    for signature in ("v2(%s,0,%s,%s,%s)", "v1(%s,0,%s,%s,%s)"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            staff_call(
                r,
                f"SELECT cv.assessment_write_{signature}",
                (application_id(application), uuid4(), Jsonb(body), 500),
            )
    with r.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.assessment").fetchone() == (0,)


def test_override_reason_check_binds_to_the_source(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    checked(assess(r, application, 4, expected=0), 201)
    for source, reason in [("ai_overridden", None), ("staff", "Lý do"), ("ai_confirmed", "x")]:
        with pytest.raises(psycopg.errors.CheckViolation):
            with r.workspace.connect() as db:
                db.execute(
                    "INSERT INTO cv.assessment_rating(tenant_id,scope_id,assessment_id,"
                    "criterion_key,level,source,evidence_confirmed,override_reason) "
                    "SELECT tenant_id,scope_id,id,'other',NULL,%s,false,%s FROM cv.assessment",
                    (source, reason),
                )


def test_scope_erasure_deletes_jobs_and_proposals(recruitment: Recruitment) -> None:
    r = recruitment
    application = r.create()
    ai = completed_proposal(r, application)
    checked(assess(r, application, 3, expected=0, proposal_id=ai["id"]), 201)
    create_job(r, application)
    with r.workspace.connect() as db:
        scope = db.execute(
            "SELECT scope_id FROM cv.application WHERE id=%s", (application_id(application),)
        ).fetchone()
    assert scope is not None
    with runtime(r, r.admin.token) as db:
        db.execute("SELECT cv.erase_scope(%s,%s)", (scope[0], uuid4()))
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    assert job_rows(r) == [] and proposal_count(r) == 0


def test_empty_database_downgrade_and_upgrade(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # Alembic's env refuses any downgrade of a populated database, so only an empty one moves.
    with network_workspace(pytestconfig, monkeypatch, tmp_path) as w:
        migrate(w, "downgrade", PREDECESSOR)
        assert migration_revision(w) == PREDECESSOR
        with w.connect() as db:
            assert db.execute(
                "SELECT to_regclass('cv.ai_assessment_job'),"
                "to_regclass('cv.ai_assessment_proposal'),"
                "has_function_privilege('cv_runtime',"
                "'cv.assessment_write_v2(uuid,integer,uuid,jsonb,integer)','EXECUTE'),"
                "(SELECT count(*) FROM information_schema.columns WHERE table_schema='cv' "
                "AND column_name IN ('override_reason','ai_proposal_id'))"
            ).fetchone() == (None, None, True, 0)
            # The 0048 body of v1 is back: it no longer names the 0052 columns.
            body = db.execute(
                "SELECT prosrc FROM pg_proc WHERE oid="
                "'cv.assessment_write_v1(uuid,integer,uuid,jsonb,integer)'::regprocedure"
            ).fetchone()
            assert body is not None and "override_reason" not in body[0]
        migrate(w, "upgrade", HEAD)
        assert migration_revision(w) == HEAD
        with w.connect() as db:
            assert db.execute(
                "SELECT has_function_privilege('cv_runtime',"
                "'cv.assessment_write_v2(uuid,integer,uuid,jsonb,integer)','EXECUTE'),"
                "has_function_privilege('cv_runtime',"
                "'cv.assessment_write_v1(uuid,integer,uuid,jsonb,integer)','EXECUTE'),"
                "has_function_privilege('cv_runtime',"
                "'cv.assessment_write_v3(uuid,integer,uuid,jsonb,integer,uuid)','EXECUTE'),"
                "has_function_privilege('cv_runtime','cv.ai_job_claim_v1(uuid,bytea)','EXECUTE'),"
                "has_function_privilege('cv_public','cv.ai_job_claim_v1(uuid,bytea)','EXECUTE'),"
                "has_function_privilege('cv_runtime',"
                "'cv.ai_job_lock_v1(uuid,bytea,text[])','EXECUTE'),"
                "has_function_privilege('cv_runtime',"
                "'cv.ai_proposal_valid_v1(jsonb,cv.rubric_definition,uuid)','EXECUTE')"
            ).fetchone() == (False, False, True, True, False, False, False)
            # Every new SECURITY DEFINER function is guard-owned with a fixed search_path.
            assert db.execute(
                "SELECT count(*) FROM pg_proc WHERE pronamespace='cv'::regnamespace "
                "AND (left(proname,3)='ai_' OR proname IN ('assessment_write_v3',"
                "'assessment_list_v3','assessment_record_v3')) AND prosecdef AND "
                "(pg_get_userbyid(proowner)<>'cv_guard' OR NOT "
                "('search_path=pg_catalog, cv'=ANY(proconfig) OR "
                "'search_path=pg_catalog,cv'=ANY(proconfig)))"
            ).fetchone() == (0,)
