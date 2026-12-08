"""Integration fixture for the configured storage service and real PostgreSQL."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from cv_api.documents import DocumentError, DocumentReceipt, Documents, DocumentStorageUnavailable
from cv_foundation.document_storage import LocalFileStorage, ServerFileStorage
from cv_foundation.settings import Settings
from role_business_fixture import (
    BusinessFixture,
    bootstrap_business,
    create_candidate,
    headers,
    policy_body,
)
from role_business_matrix_fixture import bind, finish

DOCUMENT_BYTES = b"%PDF-1.7\n% SYNTHETIC Phase 13 storage fixture\n%%EOF\n"
DOCUMENT_DIGEST = hashlib.sha256(DOCUMENT_BYTES).hexdigest()


@dataclass(repr=False)
class Scenario:
    workspace: AuthWorkspace
    business: BusinessFixture
    candidate: dict[str, Any]
    root: Path

    @property
    def candidate_id(self) -> UUID:
        return UUID(self.candidate["id"])

    @property
    def recruiter(self) -> str:
        return str(self.business.recruiter["token"])

    @property
    def admin(self) -> str:
        return str(self.business.admin["token"])

    def settings(self, *, scanner_required: bool = False, **overrides: object) -> Settings:
        raw = self.workspace.settings.model_dump(mode="json")
        if self.workspace.settings.realm == "local":
            raw["profile"] = "standalone"
            raw["release_manifest"] = str(self.root.parent / "phase13-release.json")
        raw["dependencies"]["document_root"] = str(self.root)
        raw["dependencies"]["document_storage"] = {
            "staging_capacity_bytes": self.workspace.settings.resources.max_pdf_bytes,
            "free_reserve_bytes": 0,
            "intent_ttl_seconds": 60,
            "cleanup_batch_size": 5,
            "scanner_required": scanner_required,
            **overrides,
        }
        return Settings.model_validate(raw)

    def service(self, **settings: Any) -> Documents:
        service = create_app(self.settings(**settings)).state.documents
        assert isinstance(service, Documents)
        return service

    def identity(self, intent: UUID) -> tuple[UUID, str, int]:
        with self.workspace.connect() as connection:
            row = connection.execute(
                "SELECT object_key,state,revision FROM cv.file_intent WHERE id=%s", (intent,)
            ).fetchone()
        assert row is not None
        return UUID(str(row[0])), str(row[1]), int(row[2])

    def upload(self, service: Documents, operation: UUID) -> DocumentReceipt:
        args = (self.recruiter, self.candidate_id, 1, operation)
        service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
        service.stage(*args, (DOCUMENT_BYTES,))
        return service.finalize(*args)

    def disk_path(self, intent: UUID, directory: str) -> Path:
        key, _, _ = self.identity(intent)
        [namespace] = [path for path in self.root.iterdir() if path.is_dir()]
        return namespace / directory / key.hex


def make_scenario(workspace: AuthWorkspace, tmp_path: Path) -> Scenario:
    business = bootstrap_business(workspace)
    candidate = create_candidate(workspace, business)
    root = tmp_path / "phase13 documents"
    root.mkdir()
    if workspace.settings.realm == "local":
        (tmp_path / "phase13-release.json").write_text(
            json.dumps(
                {
                    "manifest_version": "phase13-synthetic",
                    "release_kind": "portable",
                    "owner": "native-release",
                }
            ),
            encoding="utf-8",
        )
    return Scenario(workspace, business, candidate, root)


@pytest.fixture
def scenario(workspace: AuthWorkspace, tmp_path: Path) -> Scenario:
    return make_scenario(workspace, tmp_path)


def readback(name: str, **observations: object) -> None:
    folder = os.environ.get("CV_PHASE13_READBACK")
    if folder is None:
        return
    directory = Path(folder)
    directory.mkdir(exist_ok=True)
    with (directory / f"{name}.json").open("x", encoding="utf-8") as stream:
        json.dump(observations, stream, sort_keys=True)
        stream.write("\n")


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_phase13_configured_service_selected(scenario: Scenario) -> None:
    app = create_app(scenario.settings())
    service = app.state.documents
    assert isinstance(service, Documents)
    assert service.realm == scenario.workspace.settings.realm
    assert service.policy.scanner_required is False
    assert isinstance(
        service.files, LocalFileStorage if service.realm == "local" else ServerFileStorage
    )
    assert not any(path.startswith("/public/v1/documents") for path in app.openapi()["paths"])
    readback(
        f"adapter-{service.realm}",
        realm=service.realm,
        adapter=type(service.files).__name__,
        public_document_routes=0,
    )


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_phase13_reserve_stage_finalize_retry_and_read(scenario: Scenario) -> None:
    service = scenario.service()
    operation = uuid4()
    args = (scenario.recruiter, scenario.candidate_id, 1, operation)
    reserved = service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
    assert reserved.state == "reserved" and reserved.integrity_verified_at is None
    assert service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST) == reserved
    with pytest.raises(DocumentError, match="^STORAGE_CONFLICT$"):
        service.reserve(*args, len(DOCUMENT_BYTES) + 1, DOCUMENT_DIGEST)
    assert not scenario.disk_path(reserved.id, "objects").exists()
    assert not scenario.disk_path(reserved.id, "staging").exists()
    with pytest.raises(DocumentError, match="^STORAGE_CONFLICT$"):
        service.finalize(*args)
    written = service.stage(*args, (DOCUMENT_BYTES[:7], DOCUMENT_BYTES[7:]))
    assert written.state == "written" and written.integrity_verified_at is None
    assert scenario.disk_path(reserved.id, "staging").read_bytes() == DOCUMENT_BYTES
    assert not scenario.disk_path(reserved.id, "objects").exists()
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(service.finalize, *args) for _ in range(2)]
        published, replay = (attempt.result(timeout=20) for attempt in attempts)
    assert published == replay
    assert published.state == "finalized" and published.integrity_verified_at is not None
    assert published.security_state == "not_required" and published.parser_state == "pending"
    assert "object_key" not in published.model_dump() and published.document_id is not None
    assert scenario.disk_path(reserved.id, "objects").read_bytes() == DOCUMENT_BYTES
    assert not scenario.disk_path(reserved.id, "staging").exists()
    assert (
        service.read(scenario.recruiter, scenario.candidate_id, 1, published.document_id)
        == DOCUMENT_BYTES
    )
    with scenario.workspace.connect() as db:
        values = db.execute(
            "SELECT byte_count,content_digest,security_state,parser_state "
            "FROM cv.document_version WHERE intent_id=%s",
            (reserved.id,),
        ).fetchall()
        audit = db.execute(
            "SELECT action,count(*) FROM cv.audit_event WHERE record_id=%s "
            "AND action LIKE 'storage.%%' GROUP BY action ORDER BY action",
            (published.document_id,),
        ).fetchall()
    assert values == [(len(DOCUMENT_BYTES), DOCUMENT_DIGEST, "not_required", "pending")]
    assert audit == [("storage.finalized", 1), ("storage.reserve", 1), ("storage.written", 1)]
    readback(
        f"commit-{service.realm}",
        states=[reserved.state, written.state, published.state],
        identical_retry=published == replay,
        database_documents=len(values),
        committed_audits=dict(audit),
        final_sha256=hashlib.sha256(
            scenario.disk_path(reserved.id, "objects").read_bytes()
        ).hexdigest(),
        staged_file_after_commit=False,
    )


def test_phase13_partial_corrupt_and_cancelled_stage(scenario: Scenario) -> None:
    service = scenario.service()
    args = (scenario.recruiter, scenario.candidate_id, 1, uuid4())
    reserved = service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
    stage = scenario.disk_path(reserved.id, "staging")
    final = scenario.disk_path(reserved.id, "objects")
    with pytest.raises(DocumentError, match="^STORAGE_CANCELLED$"):
        service.stage(*args, (DOCUMENT_BYTES,), cancelled=lambda: True)
    with pytest.raises(DocumentError, match="^STORAGE_INTEGRITY_FAILED$"):
        service.stage(*args, (DOCUMENT_BYTES[:7],))
    assert not stage.exists() and not stage.with_suffix(".part").exists() and not final.exists()
    assert scenario.identity(reserved.id)[1:] == ("reserved", 1)
    service.stage(*args, (DOCUMENT_BYTES,))
    stage.write_bytes(b"CORRUPT synthetic object")
    with pytest.raises(DocumentError, match="^STORAGE_INTEGRITY_FAILED$"):
        service.finalize(*args)
    assert scenario.identity(reserved.id)[1:] == ("written", 2)
    assert stage.exists() and not final.exists()
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.document_version WHERE intent_id=%s", (reserved.id,)
        ).fetchone() == (0,)
    readback("partial-corrupt-cancelled", partial_returned=False, intent_state="written", rows=0)


def test_phase13_staging_retry_revalidates_actual_stream(scenario: Scenario) -> None:
    service = scenario.service()
    args = (scenario.recruiter, scenario.candidate_id, 1, uuid4())
    intent = service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
    stored = service.stage(*args, (DOCUMENT_BYTES,))
    changed = bytes([DOCUMENT_BYTES[0] ^ 1]) + DOCUMENT_BYTES[1:]
    with pytest.raises(DocumentError, match="^STORAGE_INTEGRITY_FAILED$"):
        service.stage(*args, (changed,))
    with pytest.raises(DocumentError, match="^STORAGE_CANCELLED$"):
        service.stage(*args, (DOCUMENT_BYTES,), cancelled=lambda: True)
    stage = scenario.disk_path(intent.id, "staging")
    assert stage.read_bytes() == DOCUMENT_BYTES
    assert scenario.identity(intent.id)[1:] == ("written", stored.revision)
    assert service.stage(*args, (DOCUMENT_BYTES,)) == stored
    receipt = service.finalize(*args)
    with pytest.raises(DocumentError, match="^STORAGE_INTEGRITY_FAILED$"):
        service.stage(*args, (changed,))
    assert scenario.identity(intent.id)[1:] == ("finalized", receipt.revision)
    assert service.stage(*args, (DOCUMENT_BYTES,)) == receipt
    assert scenario.disk_path(intent.id, "objects").read_bytes() == DOCUMENT_BYTES
    readback(
        "replayed-stream",
        changed_staged_retry_denied=True,
        changed_finalized_retry_denied=True,
        cancelled_retry_denied=True,
        accepted_bytes_unchanged=True,
    )


def test_phase13_worker_process_death_recovers_owned_partial(scenario: Scenario) -> None:
    service = scenario.service()
    operation = uuid4()
    args = (scenario.recruiter, scenario.candidate_id, 1, operation)
    intent = service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
    child_source = """
import json
import os
import sys
from uuid import UUID
from cv_api.app import create_app
from cv_foundation.settings import Settings
value = json.load(sys.stdin)
service = create_app(Settings.model_validate(value["settings"])).state.documents
def interrupted_chunks():
    yield bytes.fromhex(value["prefix"])
    os._exit(73)
service.stage(value["proof"], UUID(value["candidate"]), 1, UUID(value["operation"]),
              interrupted_chunks())
"""
    result = subprocess.run(  # noqa: S603 - fixed local Python and synthetic private stdin
        [sys.executable, "-B", "-c", child_source],
        input=json.dumps(
            {
                "settings": scenario.settings().model_dump(mode="json"),
                "proof": scenario.recruiter,
                "candidate": str(scenario.candidate_id),
                "operation": str(operation),
                "prefix": DOCUMENT_BYTES[:9].hex(),
            }
        ),
        text=True,
        capture_output=True,
        timeout=20,
        check=False,
    )
    assert result.returncode == 73
    stage = scenario.disk_path(intent.id, "staging")
    partial = stage.with_suffix(".part")
    final = scenario.disk_path(intent.id, "objects")
    assert partial.read_bytes() == DOCUMENT_BYTES[:9]
    assert not stage.exists() and not final.exists()
    assert scenario.identity(intent.id)[1:] == ("reserved", 1)
    restarted = scenario.service()
    restarted.stage(*args, (DOCUMENT_BYTES,))
    result_receipt = restarted.finalize(*args)
    assert result_receipt.state == "finalized"
    assert final.read_bytes() == DOCUMENT_BYTES and not partial.exists() and not stage.exists()
    readback(
        "owned-process-interruption",
        exit_code=result.returncode,
        prior_state="reserved",
        had_complete_bytes=False,
        recovered_state=result_receipt.state,
        recovered_sha256=result_receipt.content_digest,
    )


def test_phase13_publish_then_postgres_rollback_and_retry(scenario: Scenario) -> None:
    service = scenario.service()
    args = (scenario.recruiter, scenario.candidate_id, 1, uuid4())
    intent = service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
    service.stage(*args, (DOCUMENT_BYTES,))
    with scenario.workspace.connect() as db:
        db.execute(
            "CREATE FUNCTION cv.phase13_interrupt_publish() RETURNS trigger LANGUAGE plpgsql "
            "AS $$ BEGIN RAISE EXCEPTION 'synthetic commit interruption' "
            "USING ERRCODE='40001'; END $$"
        )
        db.execute(
            "CREATE CONSTRAINT TRIGGER phase13_interrupt_publish "
            "AFTER INSERT ON cv.document_version DEFERRABLE INITIALLY DEFERRED FOR EACH ROW "
            "EXECUTE FUNCTION cv.phase13_interrupt_publish()"
        )
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.finalize(*args)
    final = scenario.disk_path(intent.id, "objects")
    assert final.read_bytes() == DOCUMENT_BYTES and scenario.identity(intent.id)[1:] == (
        "written",
        2,
    )
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.document_version WHERE intent_id=%s", (intent.id,)
        ).fetchone() == (0,)
        db.execute("DROP TRIGGER phase13_interrupt_publish ON cv.document_version")
        db.execute("DROP FUNCTION cv.phase13_interrupt_publish()")
    restarted = scenario.service()
    result = restarted.finalize(*args)
    assert result.document_id is not None
    assert (
        restarted.read(scenario.recruiter, scenario.candidate_id, 1, result.document_id)
        == DOCUMENT_BYTES
    )
    readback(
        "publication-rollback-retry",
        initial_filesystem_published=True,
        initial_database_documents=0,
        initial_acknowledged=False,
        resumed_database_state=result.state,
        resumed_digest=result.content_digest,
    )


def test_phase13_required_scanner_keeps_quarantine(scenario: Scenario) -> None:
    service = scenario.service(scanner_required=True)
    result = scenario.upload(service, uuid4())
    assert result.document_id is not None and result.integrity_verified_at is not None
    assert result.security_state == "quarantined" and result.parser_state == "pending"
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.read(scenario.recruiter, scenario.candidate_id, 1, result.document_id)
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT security_state,parser_state FROM cv.document_version WHERE id=%s",
            (result.document_id,),
        ).fetchone() == ("quarantined", "pending")
    readback(
        "quarantine",
        complete_bytes=True,
        security_state=result.security_state,
        parser_state=result.parser_state,
        bytes_released=False,
    )


@pytest.mark.parametrize(("initial", "final"), [(False, True), (True, False)])
def test_phase13_policy_change_during_upload_never_relaxes_security(
    scenario: Scenario, initial: bool, final: bool
) -> None:
    source = scenario.service(scanner_required=initial)
    args = (scenario.recruiter, scenario.candidate_id, 1, uuid4())
    reserve = source.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
    source.stage(*args, (DOCUMENT_BYTES,))
    updated = scenario.service(scanner_required=final)
    receipt = updated.finalize(*args)
    assert receipt.state == "finalized" and receipt.security_state == "quarantined"
    assert receipt.document_id is not None and receipt.parser_state == "pending"
    assert scenario.disk_path(reserve.id, "objects").read_bytes() == DOCUMENT_BYTES
    assert updated.finalize(*args) == receipt
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        updated.read(scenario.recruiter, scenario.candidate_id, 1, receipt.document_id)
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT i.storage_scan_required,d.security_state FROM cv.file_intent i "
            "JOIN cv.document_version d ON (d.tenant_id,d.scope_id,d.intent_id)="
            "(i.tenant_id,i.scope_id,i.id) WHERE i.id=%s",
            (reserve.id,),
        ).fetchone() == (True, "quarantined")
    readback(
        f"scanner-policy-{initial}-{final}".lower(),
        initial_required=initial,
        final_required=final,
        stored_required=True,
        state=receipt.security_state,
        bytes_released=False,
    )


def test_phase13_tightened_scanner_policy_blocks_stale_finalized_replay(
    scenario: Scenario,
) -> None:
    original = scenario.service()
    operation = uuid4()
    receipt = scenario.upload(original, operation)
    assert receipt.document_id is not None and receipt.security_state == "not_required"
    tightened = scenario.service(scanner_required=True)
    args = (scenario.recruiter, scenario.candidate_id, 1, operation)
    with pytest.raises(DocumentError, match="^STORAGE_SECURITY_CHECK_REQUIRED$"):
        tightened.finalize(*args)
    with pytest.raises(DocumentError, match="^STORAGE_SECURITY_CHECK_REQUIRED$"):
        tightened.stage(*args, (DOCUMENT_BYTES,))
    with pytest.raises(DocumentError, match="^STORAGE_SECURITY_CHECK_REQUIRED$"):
        tightened.read(scenario.recruiter, scenario.candidate_id, 1, receipt.document_id)
    assert scenario.identity(receipt.id)[1:] == (receipt.state, receipt.revision)
    assert scenario.disk_path(receipt.id, "objects").read_bytes() == DOCUMENT_BYTES
    document_args = (scenario.recruiter, scenario.candidate_id, 1, receipt.document_id)
    removed = original.remove(*document_args, receipt.revision)
    with pytest.raises(DocumentError, match="^STORAGE_SECURITY_CHECK_REQUIRED$"):
        tightened.restore(*document_args, removed.revision)
    assert scenario.identity(receipt.id)[1:] == ("finalized", removed.revision)
    assert scenario.disk_path(receipt.id, "objects").read_bytes() == DOCUMENT_BYTES
    readback(
        "stale-scanner-replay",
        stale_receipt_denied=True,
        published_history_retained=True,
        policy_incompatible_restore_denied=True,
    )


@pytest.mark.parametrize("damage", ["missing", "corrupt"])
def test_phase13_read_invalidates_missing_or_corrupt_final(scenario: Scenario, damage: str) -> None:
    service = scenario.service()
    published = scenario.upload(service, uuid4())
    assert published.document_id is not None
    final = scenario.disk_path(published.id, "objects")
    if damage == "missing":
        final.unlink()
    else:
        final.write_bytes(b"CORRUPT synthetic object")
    for _ in range(2):
        with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
            service.read(scenario.recruiter, scenario.candidate_id, 1, published.document_id)
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT storage_invalidated_at IS NOT NULL,revision FROM cv.file_intent WHERE id=%s",
            (published.id,),
        ).fetchone() == (True, published.revision + 1)
        assert db.execute(
            "SELECT count(*) FROM cv.audit_event "
            "WHERE record_id=%s AND action='storage.invalidate'",
            (published.document_id,),
        ).fetchone() == (1,)
    readback(f"final-{damage}", unavailable=True, invalidated_audits=1, bytes_released=False)


def test_phase13_revoked_or_wrong_record_denied_after_stage(scenario: Scenario) -> None:
    service = scenario.service()
    args = (scenario.recruiter, scenario.candidate_id, 1, uuid4())
    reserved = service.reserve(*args, len(DOCUMENT_BYTES), DOCUMENT_DIGEST)
    service.stage(*args, (DOCUMENT_BYTES,))
    with pytest.raises(DocumentError, match="^STORAGE_NOT_FOUND$"):
        service.finalize(scenario.recruiter, uuid4(), 1, args[-1])
    with pytest.raises(DocumentError, match="^STORAGE_CONFLICT$"):
        service.finalize(scenario.recruiter, scenario.candidate_id, 2, args[-1])
    response = scenario.workspace.client.post(
        f"/staff/v1/candidates/{scenario.candidate_id}/withdraw",
        headers=headers(scenario.business.recruiter, str(uuid4())),
        json={"expected_revision": 1, "reason": "SYNTHETIC consent withdrawal"},
    )
    assert response.status_code == 200
    with pytest.raises(DocumentError, match="^STORAGE_DENIED$"):
        service.finalize(*args)
    with pytest.raises(DocumentError, match="^STORAGE_DENIED$"):
        service.finalize(scenario.recruiter, scenario.candidate_id, 2, args[-1])
    assert scenario.identity(reserved.id)[1:] == ("written", 2)
    assert scenario.disk_path(reserved.id, "staging").read_bytes() == DOCUMENT_BYTES
    assert not scenario.disk_path(reserved.id, "objects").exists()
    readback(
        "revocation-after-stage",
        wrong_record_denied=True,
        stale_revision_denied=True,
        withdrawn_denied=True,
        final_object=False,
        state="written",
    )


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_phase13_read_uses_current_staff_role_and_consent(scenario: Scenario) -> None:
    service = scenario.service()
    w = scenario.workspace
    published = scenario.upload(service, uuid4())
    assert published.document_id is not None
    args = (scenario.candidate_id, 1, published.document_id)
    final = scenario.disk_path(published.id, "objects")

    assert service.read(scenario.recruiter, *args) == DOCUMENT_BYTES
    assert service.read(scenario.admin, *args) == DOCUMENT_BYTES
    with w.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.purpose_grant").fetchone() == (0,)
    # No session at all is unauthenticated (401), not a document refusal.
    with pytest.raises(DocumentError, match="^AUTH_DENIED$"):
        service.read("", *args)
    other = create_candidate(w, scenario.business)
    with pytest.raises(DocumentError, match="^STORAGE_NOT_FOUND$"):
        service.read(scenario.admin, UUID(other["id"]), other["revision"], published.document_id)

    logout = w.client.post("/auth/v1/logout", headers=headers(scenario.business.recruiter))
    assert logout.status_code == 200
    with pytest.raises(DocumentError, match="^AUTH_DENIED$"):
        service.read(scenario.recruiter, *args)
    assert service.read(scenario.admin, *args) == DOCUMENT_BYTES

    withdraw = w.client.post(
        f"/staff/v1/candidates/{scenario.candidate_id}/withdraw",
        headers=headers(scenario.business.admin, str(uuid4())),
        json={"expected_revision": 1, "reason": "SYNTHETIC consent withdrawal"},
    )
    assert withdraw.status_code == 200
    with pytest.raises(DocumentError, match="^STORAGE_DENIED$"):
        service.read(scenario.admin, *args)
    assert final.read_bytes() == DOCUMENT_BYTES
    assert scenario.identity(published.id)[1:] == ("finalized", published.revision)
    readback(
        f"staff-cv-access-{service.realm}",
        roles_allowed_without_purpose_grants=["admin", "recruiter"],
        anonymous_and_wrong_record_denied=True,
        logged_out_recruiter_denied=True,
        admin_denied_after_consent_withdrawal=True,
        denied_reads_left_object_unchanged=True,
    )


def test_phase13_remove_restore_erase_and_reconcile(scenario: Scenario) -> None:
    service = scenario.service()
    published = scenario.upload(service, uuid4())
    assert published.document_id is not None
    args = (scenario.recruiter, scenario.candidate_id, 1, published.document_id)
    final = scenario.disk_path(published.id, "objects")
    unrelated = final.parent / uuid4().hex
    unrelated.write_bytes(b"SYNTHETIC foreign file")
    removed = service.remove(*args, published.revision)
    assert removed.removed_at is not None and final.exists()
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.read(*args)
    with pytest.raises(DocumentError, match="^STORAGE_CONFLICT$"):
        service.restore(*args, published.revision)
    restored = service.restore(*args, removed.revision)
    assert restored.removed_at is None and service.read(*args) == DOCUMENT_BYTES
    removed = service.remove(*args, restored.revision)
    with pytest.raises(DocumentError, match="^STORAGE_DENIED$"):
        service.reconcile(scenario.recruiter)
    request = uuid4()
    with scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, scenario.business.admin)
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (scenario.candidate["scope_id"], request)
        ).fetchone() == (request,)
        finish(db)
    assert final.exists()
    with pytest.raises(DocumentError, match="^STORAGE_NOT_FOUND$"):
        service.restore(*args, removed.revision)
    assert service.reconcile(scenario.admin) == 1
    assert service.reconcile(scenario.admin) == 0
    assert not final.exists() and unrelated.read_bytes() == b"SYNTHETIC foreign file"
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT status FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == ("verified",)
        assert db.execute(
            "SELECT count(*) FROM cv.erasure_file WHERE request_id=%s AND deleted_at IS NOT NULL",
            (request,),
        ).fetchone() == (1,)
        assert db.execute(
            "SELECT count(*) FROM cv.document_version WHERE id=%s", (published.document_id,)
        ).fetchone() == (0,)
    readback(
        "remove-restore-erasure",
        removed_hidden=True,
        restored_verified=True,
        erased_restore_denied=True,
        retained_foreign_file=True,
        owned_erasure_receipts=1,
    )


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_phase13_candidate_erasure_policy_denies_purge(scenario: Scenario) -> None:
    w = scenario.workspace
    policy = w.client.post(
        "/staff/v1/policies",
        headers=headers(scenario.business.admin),
        json=policy_body("erasure", {"candidate_erasure_allowed": False}),
    )
    assert policy.status_code == 200
    protected_candidate = create_candidate(
        w, scenario.business, erasure_policy_id=policy.json()["policy_id"]
    )
    protected = Scenario(w, scenario.business, protected_candidate, scenario.root)
    service = protected.service()
    published = protected.upload(service, uuid4())
    assert published.document_id is not None
    request = uuid4()
    with pytest.raises(psycopg.errors.InsufficientPrivilege, match="ERASURE_POLICY_REQUIRED"):
        with w.connect("cv_runtime") as db:
            bind(db, w, scenario.business.admin)
            db.execute("SELECT cv.erase_scope(%s,%s)", (protected_candidate["scope_id"], request))
            finish(db)
    with w.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == (0,)
        assert db.execute(
            "SELECT count(*) FROM cv.erasure_file WHERE request_id=%s", (request,)
        ).fetchone() == (0,)
    assert service.reconcile(protected.admin) == 0
    assert service.read(protected.admin, protected.candidate_id, 1, published.document_id) == (
        DOCUMENT_BYTES
    )
    readback(
        f"candidate-erasure-policy-{service.realm}",
        admin_denied_by_current_policy=True,
        no_erasure_request_or_file_receipt=True,
        original_bytes_still_readable=True,
    )


def test_phase13_erasure_policy_revocation_does_not_keep_data(scenario: Scenario) -> None:
    # Until 0058 a policy revoked before commit rolled the erasure back, and so did one that had
    # simply reached its end date: the pinned erasure policy had to be live. A scope pins that
    # version for life, so the data of the people whose policy ended first could never be
    # deleted. Since 0058 the pinned version only has to have come into force; a revocation in
    # the same transaction is recorded and the erasure still commits. A policy that must forbid
    # erasure says so in its definition (test_phase13_candidate_erasure_policy_denies_purge).
    # The recheck of the requesting admin at commit is unchanged
    # (tests/database/test_integrity.py).
    w = scenario.workspace
    service = scenario.service()
    published = scenario.upload(service, uuid4())
    assert published.document_id is not None
    final = scenario.disk_path(published.id, "objects")
    request = uuid4()
    policy = scenario.business.body["erasure_policy_id"]
    revocation = json.dumps({"policy_id": policy, "reason": "SYNTHETIC final recheck"})
    with w.connect("cv_runtime") as db:
        bind(db, w, scenario.business.admin)
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (scenario.candidate["scope_id"], request)
        ).fetchone() == (request,)
        db.execute(
            "SELECT cv.auth_policy_write_v2('policy-revoke',%s,%s,%s::jsonb)",
            (uuid4(), hashlib.sha256(revocation.encode()).hexdigest(), revocation),
        )
    with w.connect() as db:
        assert db.execute(
            "SELECT status FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == ("files_pending",)
        assert db.execute(
            "SELECT count(*) FROM cv.policy_revocation WHERE policy_id=%s", (policy,)
        ).fetchone() == (1,)
        assert db.execute(
            "SELECT count(*) FROM cv.privacy_scope WHERE id=%s", (scenario.candidate["scope_id"],)
        ).fetchone() == (0,)
    # The files go too, although the policy is revoked by now.
    assert final.exists()
    assert service.reconcile(scenario.admin) == 1
    assert not final.exists()
    with w.connect() as db:
        assert db.execute(
            "SELECT status FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == ("verified",)
    readback(
        "candidate-erasure-policy-finalization",
        revoked_policy_does_not_block_erasure=True,
        request_and_revocation_committed=True,
        files_deleted_after_revocation=True,
    )


def test_phase13_another_admin_finishes_a_pending_erasure(scenario: Scenario) -> None:
    # An erasure that left files pending is finished by whichever admin runs maintenance next,
    # also when the admin who asked for it has been disabled since.
    w = scenario.workspace
    service = scenario.service()
    published = scenario.upload(service, uuid4())
    assert published.document_id is not None
    final = scenario.disk_path(published.id, "objects")
    login = "synthetic-second-admin-" + uuid4().hex
    created = w.client.post(
        "/staff/v1/users",
        headers=headers(scenario.business.admin),
        json={"login_name": login, "password": w.password, "role": "admin"},
    )
    assert created.status_code == 200, created.json().get("code")
    second = w.login(login)
    request = uuid4()
    with w.connect("cv_runtime") as db:
        bind(db, w, scenario.business.admin)
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (scenario.candidate["scope_id"], request)
        ).fetchone() == (request,)
        finish(db)
    with w.connect() as db:
        requester = db.execute(
            "SELECT actor_id FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone()
        assert requester is not None
        db.execute("UPDATE cv.staff_user SET active=false WHERE id=%s", (requester[0],))
    assert final.exists()
    assert service.reconcile(str(second["token"])) == 1
    assert not final.exists()
    with w.connect() as db:
        assert db.execute(
            "SELECT status,actor_id FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == ("verified", requester[0])
        deleted_by = db.execute(
            "SELECT storage_deleted_by FROM cv.erasure_file WHERE request_id=%s", (request,)
        ).fetchall()
    assert len(deleted_by) == 1 and deleted_by[0][0] not in (None, requester[0])
    assert service.reconcile(str(second["token"])) == 0
    readback(
        "candidate-erasure-another-admin",
        files_deleted_by_second_admin=True,
        request_verified=True,
        requester_kept_on_request=True,
    )


def test_phase13_erasure_acknowledgment_can_recover_after_rollback(scenario: Scenario) -> None:
    service = scenario.service(cleanup_batch_size=1)
    publications = [scenario.upload(service, uuid4()) for _ in range(2)]
    objects = [scenario.disk_path(item.id, "objects") for item in publications]
    unrelated = objects[0].parent / uuid4().hex
    unrelated.write_bytes(b"SYNTHETIC unmanaged bytes")
    request = uuid4()
    with scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, scenario.business.admin)
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (scenario.candidate["scope_id"], request)
        ).fetchone() == (request,)
        finish(db)
    with scenario.workspace.connect() as db:
        db.execute(
            "CREATE FUNCTION cv.phase13_interrupt_erase() RETURNS trigger LANGUAGE plpgsql "
            "AS $$ BEGIN RAISE EXCEPTION 'synthetic erasure acknowledgment interruption' "
            "USING ERRCODE='40001'; END $$"
        )
        db.execute(
            "CREATE CONSTRAINT TRIGGER phase13_interrupt_erase AFTER UPDATE ON cv.erasure_file "
            "DEFERRABLE INITIALLY DEFERRED FOR EACH ROW "
            "EXECUTE FUNCTION cv.phase13_interrupt_erase()"
        )
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.reconcile(scenario.admin)
    assert sum(item.exists() for item in objects) == 1
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.erasure_file WHERE request_id=%s AND deleted_at IS NULL",
            (request,),
        ).fetchone() == (2,)
        db.execute("DROP TRIGGER phase13_interrupt_erase ON cv.erasure_file")
        db.execute("DROP FUNCTION cv.phase13_interrupt_erase()")
    assert service.reconcile(scenario.admin) == 1
    assert service.reconcile(scenario.admin) == 1
    assert service.reconcile(scenario.admin) == 0
    assert not any(item.exists() for item in objects)
    assert unrelated.read_bytes() == b"SYNTHETIC unmanaged bytes"
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT status FROM cv.erasure_request WHERE id=%s", (request,)
        ).fetchone() == ("verified",)
    readback(
        "erasure-rollback-retry",
        disk_deleted_before_rollback=1,
        database_pending_after_rollback=2,
        acknowledged_per_batch=[1, 1, 0],
        foreign_bytes_unchanged=True,
    )


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
@pytest.mark.parametrize("replacement", ["different-root", "recreated-root"])
def test_phase13_wrong_root_cannot_acknowledge_erasure(
    scenario: Scenario, tmp_path: Path, replacement: str
) -> None:
    published = scenario.upload(scenario.service(), uuid4())
    final = scenario.disk_path(published.id, "objects")
    assert final.read_bytes() == DOCUMENT_BYTES
    request = uuid4()
    with scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, scenario.business.admin)
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (scenario.candidate["scope_id"], request)
        ).fetchone() == (request,)
        finish(db)

    def erasure_state() -> tuple[str, int]:
        with scenario.workspace.connect() as db:
            row = db.execute(
                "SELECT r.status,count(e.deleted_at) FROM cv.erasure_request r "
                "JOIN cv.erasure_file e ON (e.tenant_id,e.request_id)=(r.tenant_id,r.id) "
                "WHERE r.id=%s GROUP BY r.status",
                (request,),
            ).fetchone()
        assert row is not None
        status, deleted_count = row
        assert isinstance(status, str) and isinstance(deleted_count, int)
        return status, deleted_count

    saved = tmp_path / "retained original root"
    wrong = tmp_path / "kho tài liệu thay thế"
    retained = final
    if replacement == "recreated-root":
        relative = final.relative_to(scenario.root)
        scenario.root.rename(saved)
        wrong = scenario.root
        retained = saved / relative
    wrong.mkdir()
    replacement_service = Scenario(
        scenario.workspace, scenario.business, scenario.candidate, wrong
    ).service()
    assert erasure_state() == ("files_pending", 0)
    with pytest.raises(DocumentError, match="^STORAGE_ROOT_MISMATCH$"):
        replacement_service.reconcile(scenario.admin)
    assert erasure_state() == ("files_pending", 0)
    assert retained.read_bytes() == DOCUMENT_BYTES

    if replacement == "recreated-root":
        wrong.rename(tmp_path / "rejected replacement root")
        saved.rename(scenario.root)
    restarted = scenario.service()
    assert restarted.reconcile(scenario.admin) == 1
    assert restarted.reconcile(scenario.admin) == 0
    assert not final.exists()
    assert erasure_state() == ("verified", 1)
    readback(
        f"wrong-root-{replacement}-{restarted.realm}",
        mismatched_root_denied=True,
        receipt_unchanged_on_mismatch=True,
        original_bytes_retained_on_mismatch=True,
        original_root_recovered_and_erased=True,
        verified_receipts=1,
    )


def test_phase13_first_use_pins_before_failed_operation(scenario: Scenario, tmp_path: Path) -> None:
    service = scenario.service()
    with pytest.raises(DocumentError, match="^STORAGE_NOT_FOUND$"):
        service.reserve(
            scenario.recruiter, uuid4(), 1, uuid4(), len(DOCUMENT_BYTES), DOCUMENT_DIGEST
        )
    wrong = tmp_path / "different first use root"
    wrong.mkdir()
    replacement = Scenario(scenario.workspace, scenario.business, scenario.candidate, wrong)
    with pytest.raises(DocumentError, match="^STORAGE_ROOT_MISMATCH$"):
        replacement.service().reconcile(scenario.admin)
    assert scenario.service().reconcile(scenario.admin) == 0
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.file_intent").fetchone() == (0,)
    readback("first-use-root-pin", failed_operation_wrote_no_intent=True, binding_committed=True)


@pytest.mark.parametrize("damage", ["missing", "corrupt"])
def test_phase13_restore_invalidates_damaged_retained_object(
    scenario: Scenario, damage: str
) -> None:
    service = scenario.service()
    published = scenario.upload(service, uuid4())
    assert published.document_id is not None
    args = (scenario.recruiter, scenario.candidate_id, 1, published.document_id)
    removed = service.remove(*args, published.revision)
    final = scenario.disk_path(published.id, "objects")
    if damage == "missing":
        final.unlink()
    else:
        final.write_bytes(b"CORRUPT synthetic object")
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.restore(*args, removed.revision)
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT storage_removed_at IS NOT NULL,storage_invalidated_at IS NOT NULL,revision "
            "FROM cv.file_intent WHERE id=%s",
            (published.id,),
        ).fetchone() == (True, True, removed.revision + 1)
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.restore(*args, removed.revision + 1)
    readback("restore-" + damage, removed_preserved=True, invalidated=True, restored=False)


@pytest.mark.parametrize("workspace", ["server"], indirect=True)
def test_phase13_offline_copy_expires_without_deleting_source(scenario: Scenario) -> None:
    service = scenario.service()
    source = scenario.upload(service, uuid4())
    assert source.document_id is not None
    expires = datetime.now(UTC) + timedelta(seconds=6)
    operation = uuid4()
    args = (scenario.recruiter, scenario.candidate_id, 1)
    copy = service.copy_for_offline(*args, source.document_id, operation, expires)
    assert copy.document_id is None and copy.state == "finalized"
    source_path = scenario.disk_path(source.id, "objects")
    copy_path = scenario.disk_path(copy.id, "objects")
    assert source_path != copy_path and copy_path.read_bytes() == DOCUMENT_BYTES
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT purpose,storage_copy_source_id,expires_at<=%s FROM cv.file_intent WHERE id=%s",
            (expires, copy.id),
        ).fetchone() == ("snapshot", source.document_id, True)
        db.execute(
            "SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM %s-clock_timestamp()))+0.02)", (expires,)
        )
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.finalize(*args, operation)
    assert service.reconcile(scenario.admin) == 1
    assert service.reconcile(scenario.admin) == 0
    assert not copy_path.exists() and source_path.read_bytes() == DOCUMENT_BYTES
    readback(
        "offline-expiry",
        server_realm=True,
        distinct_key=True,
        copy_expired=True,
        source_intact=True,
    )


def test_phase13_enabled_missing_root_fails_safely(scenario: Scenario) -> None:
    scenario.root.rmdir()
    with pytest.raises(DocumentStorageUnavailable, match="^DOCUMENT_STORAGE_ROOT_UNAVAILABLE$"):
        create_app(scenario.settings())
    assert not scenario.root.exists()


@pytest.mark.parametrize("workspace", ["server"], indirect=True)
def test_phase13_offline_copy_changed_deadline_cannot_replay(scenario: Scenario) -> None:
    service = scenario.service()
    source = scenario.upload(service, uuid4())
    assert source.document_id is not None
    operation = uuid4()
    first_request = datetime.now(UTC) + timedelta(days=1)
    args = (scenario.recruiter, scenario.candidate_id, 1, source.document_id, operation)
    copy = service.copy_for_offline(*args, first_request)
    staged = scenario.disk_path(copy.id, "staging")
    final = scenario.disk_path(copy.id, "objects")
    before = final.stat()
    assert not staged.exists() and final.read_bytes() == DOCUMENT_BYTES
    assert service.copy_for_offline(*args, first_request) == copy
    with pytest.raises(DocumentError, match="^STORAGE_CONFLICT$"):
        service.copy_for_offline(*args, first_request + timedelta(hours=1))
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT i.expires_at=s.consent_expires_at, i.revision "
            "FROM cv.file_intent i JOIN cv.privacy_scope s "
            "ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id) WHERE i.id=%s",
            (copy.id,),
        ).fetchone() == (True, copy.revision)
    assert not staged.exists() and final.read_bytes() == DOCUMENT_BYTES
    after = final.stat()
    assert (before.st_ino, before.st_mtime_ns) == (after.st_ino, after.st_mtime_ns)
    readback(
        "offline-deadline-conflict",
        exact_retry=True,
        changed_request_denied=True,
        effective_deadline_capped=True,
        file_unchanged=True,
    )


@pytest.mark.parametrize("damage", ["missing", "corrupt"])
def test_phase13_reserve_retry_checks_previously_published_bytes(
    scenario: Scenario, damage: str
) -> None:
    service = scenario.service()
    operation = uuid4()
    published = scenario.upload(service, operation)
    final = scenario.disk_path(published.id, "objects")
    if damage == "missing":
        final.unlink()
    else:
        final.write_bytes(b"CORRUPT synthetic object")
    with pytest.raises(DocumentError, match="^STORAGE_UNAVAILABLE$"):
        service.reserve(
            scenario.recruiter,
            scenario.candidate_id,
            1,
            operation,
            len(DOCUMENT_BYTES),
            DOCUMENT_DIGEST,
        )
    assert scenario.identity(published.id)[1:] == (published.state, published.revision)
    readback(
        "reserve-replay-" + damage, ready_receipt_denied=True, historical_revision_retained=True
    )
