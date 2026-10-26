"""Explicit synthetic candidate policy fixtures, never original development records."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

from conftest import AuthWorkspace
from test_companies import Authority, grant

from scripts.verification.core import private_path, read_json
from scripts.verification.storage import Child


@dataclass
class CandidateFixture:
    authority: Authority
    body: dict[str, Any]


def candidate_fixture(workspace: AuthWorkspace) -> CandidateFixture:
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
        response = workspace.client.post(
            "/staff/v1/policies",
            headers={"Authorization": "Bearer " + token, "Idempotency-Key": str(uuid4())},
            json={
                "kind": kind,
                "version": "synthetic-candidate-" + kind,
                "expires_at": expiry,
                "definition": {**common, **extra},
            },
        )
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
                        "actual_request_body": json.loads(response.request.content),
                        "status": response.status_code,
                        "actual_response_body": response.json(),
                    },
                    stream,
                    ensure_ascii=False,
                    indent=2,
                )
        assert response.status_code == 200, response.json().get("code")
        return str(response.json()["policy_id"])

    purpose = policy("purpose", {"candidate_enabled": True})
    identity = login["identity"]
    grant(workspace, token, identity["user_id"], purpose)
    authority = Authority(token, purpose, identity["tenant_id"], identity["user_id"])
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
    return CandidateFixture(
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
