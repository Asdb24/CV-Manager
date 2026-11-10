"""Explicit synthetic candidate policy fixtures, never original development records."""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

from conftest import AuthWorkspace
from cv_foundation.candidate_contracts import candidate_constraints
from cv_foundation.database import SCHEMA_REVISION
from psycopg.types.json import Jsonb
from role_business_fixture import bootstrap_business

from scripts.verification.core import private_path, read_json
from scripts.verification.storage import Child


@dataclass(repr=False)
class LegacyCandidateAuthority:
    token: str
    purpose: str
    tenant: str
    user: str

    def headers(self, key: str | None = None) -> dict[str, str]:
        return {"Authorization": "Bearer " + self.token, "Idempotency-Key": key or str(uuid4())}


@dataclass(repr=False)
class LegacyCandidateFixture:
    authority: LegacyCandidateAuthority
    body: dict[str, Any]


def legacy_policy_command(
    workspace: AuthWorkspace,
    token: str,
    operation: str,
    key: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Only explicit predecessor fixtures; never a current API compatibility layer."""
    with workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, token))
        row = db.execute(
            "SELECT cv.auth_policy_write(%s,%s,%s,%s)",
            (
                operation,
                key,
                hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest(),
                Jsonb(payload),
            ),
        ).fetchone()
        assert row is not None
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    return dict(row[0])


def legacy_candidate_fixture(workspace: AuthWorkspace) -> LegacyCandidateFixture:
    with workspace.connect() as db:
        revision = db.execute("SELECT version_num FROM alembic_version").fetchone()
        assert revision is not None and revision[0] in {
            "0035_rubric_utf8_terms",
            "0036_candidate_consent",
            "0037_candidate_limits",
            "0038_candidate_search",
        }
    workspace.bootstrap()
    login = workspace.login()
    token = login["token"]
    expiry = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
    common: dict[str, Any] = {
        "synthetic_only": True,
        "production_approval": False,
        "clock": "database-utc",
        "description": "SYNTHETIC candidate policy; no real onboarding approval",
    }

    def policy(kind: str, extra: dict[str, Any]) -> str:
        request = {
            "kind": kind,
            "version": "synthetic-candidate-" + kind,
            "expires_at": expiry,
            "definition": {**common, **extra},
        }
        with workspace.connect("cv_runtime") as db:
            db.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, token))
            row = db.execute(
                "SELECT cv.auth_policy_write('policy-activate',%s,%s,%s)",
                (
                    uuid4(),
                    hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest(),
                    Jsonb(request),
                ),
            ).fetchone()
            assert row is not None
            db.execute("SET CONSTRAINTS ALL IMMEDIATE")
            db.execute("SELECT cv.auth_validate_transaction()")
        result = row[0]

        if os.environ.get("CV_EVIDENCE_CONTEXT"):
            child = Child.from_environment()
            run = read_json(child.folder / "run.json")
            folder = private_path(
                child.root,
                Path(run["requirements_path"]).parent / "policy-exchanges" / run["run_id"],
            )
            folder.mkdir(parents=True, exist_ok=True)
            # Synthetic request/response only, no authorization headers or tokens.
            # Kept outside command scratch so the coordinator cannot export it.
            with (folder / (uuid4().hex + ".json")).open("x", encoding="utf-8") as stream:
                json.dump(
                    {
                        "kind": kind,
                        "actual_sql_payload": request,
                        "transport": "legacy restricted SQL, not HTTP",
                        "actual_sql_result": result,
                    },
                    stream,
                    ensure_ascii=False,
                    indent=2,
                )
        assert "policy_id" in result and result["policy_id"]
        return str(result["policy_id"])

    purpose = policy("purpose", {"candidate_enabled": True})
    identity = login["identity"]
    grant = {
        "user_id": identity["user_id"],
        "purpose_id": purpose,
        "active": True,
        "expected_revision": 0,
    }
    with workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, token))
        db.execute(
            "SELECT cv.auth_policy_write('purpose-grant',%s,%s,%s)",
            (
                uuid4(),
                hashlib.sha256(json.dumps(grant, sort_keys=True).encode()).hexdigest(),
                Jsonb(grant),
            ),
        )
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    authority = LegacyCandidateAuthority(token, purpose, identity["tenant_id"], identity["user_id"])
    scoped = {"candidate_purpose_ids": [purpose]}
    definitions: dict[str, dict[str, Any]] = {
        "source": {"candidate_source_kinds": ["staff_entry", "candidate_provided", "referral"]},
        "consent": {"candidate_consent_required": True},
        "retention": {
            "retention_seconds": 1800,
            "candidate_restore_allowed": True,
            "candidate_data_classes": ["contact", "source_assertion", "consent", "history"],
        },
        "erasure": {"candidate_erasure_allowed": True},
        "resource": {
            "contact_max_characters": 2000,
            "public_submission_quota": workspace.settings.resources.public_submission_quota,
            "max_pdf_bytes": workspace.settings.resources.max_pdf_bytes,
            "candidate_max_page_size": workspace.settings.resources.candidate_max_page_size,
            "candidate_duplicate_limit": workspace.settings.resources.candidate_duplicate_limit,
            "candidate_search_characters": workspace.settings.resources.candidate_search_characters,
        },
    }
    pins = {
        kind + "_policy_id": policy(kind, {**scoped, **definition})
        for kind, definition in definitions.items()
    }
    return LegacyCandidateFixture(
        authority,
        {
            "purpose_id": purpose,
            "display_name": "  Ứng viên MẪU  ",
            "email": "SYNTHETIC@example.invalid",
            "phone": "+84 (00) 123-456",
            "source_kind": "staff_entry",
            "source_description": "Nhân viên nhập hồ sơ tổng hợp mẫu",
            **pins,
            "consent_confirmed": True,
            "synthetic": True,
            "consent_expires_at": (datetime.now(UTC) + timedelta(minutes=15)).isoformat(),
        },
    )


@dataclass(repr=False)
class CandidateAuthority:
    token: str
    tenant: str
    user: str

    def headers(self, key: str | None = None) -> dict[str, str]:
        return {"Authorization": "Bearer " + self.token, "Idempotency-Key": key or str(uuid4())}


@dataclass(repr=False)
class CandidateFixture:
    authority: CandidateAuthority
    body: dict[str, Any]


def candidate_fixture(workspace: AuthWorkspace) -> CandidateFixture:
    """Current role-only fixture; historical schemas require the explicit legacy helper."""
    with workspace.connect() as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (
            SCHEMA_REVISION,
        )
    fixture = bootstrap_business(workspace)
    session = fixture.admin
    identity = session["identity"]
    return CandidateFixture(
        CandidateAuthority(session["token"], identity["tenant_id"], identity["user_id"]),
        {
            **fixture.body,
            "display_name": "  Ứng viên MẪU  ",
            "email": "SYNTHETIC@example.invalid",
            "phone": "+84 (00) 123-456",
            "source_description": "Nhân viên nhập hồ sơ tổng hợp mẫu",
        },
    )


def legacy_candidate_command(
    workspace: AuthWorkspace,
    fixture: LegacyCandidateFixture,
    operation: str,
    key: str,
    body: dict[str, Any],
    *,
    target: str | None = None,
    expected_revision: int | None = None,
) -> dict[str, Any]:
    """Execute frozen predecessor protocol, retaining its original purpose provenance."""
    with workspace.connect("cv_runtime") as db:
        db.execute("SELECT cv.auth_bind(%s,%s)", (workspace.instance_id, fixture.authority.token))
        row = db.execute(
            "SELECT cv.candidate_write_v1(%s,%s,%s,%s,%s,%s,%s)",
            (
                operation,
                target,
                expected_revision,
                fixture.authority.purpose,
                key,
                Jsonb({k: v for k, v in body.items() if k != "purpose_id"}),
                Jsonb(candidate_constraints(workspace.settings.resources).model_dump()),
            ),
        ).fetchone()
        assert row is not None
        db.execute("SET CONSTRAINTS ALL IMMEDIATE")
        db.execute("SELECT cv.auth_validate_transaction()")
    return dict(row[0])
