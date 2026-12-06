"""CV timeline route (tl-v1) on a real database: the integrity source's rules hold for it.

The timeline reads `cv.integrity_source_v1`, so erasure, a new CV and function privileges are
covered by test_integrity_signals; these check the route itself and that it shows no contact.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

from test_ai_proposal_sql import store_upload
from test_integrity_signals import extract, recruitment
from test_phase12_backend import Recruitment, checked, refusal
from test_screening import app_id, apply

__all__ = ["recruitment"]

EMAIL = "binh.tran.hu.cau@example.invalid"
PHONE = "0987 654 321"
CV = [
    "Trần Văn Bình (hư cấu)",
    f"Email: {EMAIL}",
    f"Điện thoại: {PHONE}",
    "Kinh nghiệm",
    "03/2018 – 10/2022: Nhân viên kho, Công ty Mẫu A",
    "06/2023 – nay: Trưởng ca kho lạnh, Công ty Mẫu B",
    "Học vấn",
    "2014 – 2018: Cao đẳng Giao thông Vận tải Mẫu",
]


def timeline_of(r: Recruitment, application: dict[str, Any]) -> Any:
    return r.workspace.client.get(
        f"/staff/v1/applications/{app_id(application)}/timeline",
        headers=r.recruiter.headers(),
    )


def test_the_timeline_needs_a_read_cv_and_never_shows_contacts(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = apply(r, "Trần Văn Bình (hư cấu)")
    first = checked(timeline_of(r, application))
    assert first["state"] == "unavailable"
    assert (first["document_id"], first["spans"], first["notes"]) == (None, [], [])
    intent = store_upload(r, application, "b" * 64)
    assert checked(timeline_of(r, application))["state"] == "unavailable"
    extract(r, intent, CV, "b" * 64)
    report = checked(timeline_of(r, application))
    assert report["state"] == "ready"
    assert report["version"] == "tl-v1"
    assert report["version_number"] == 1
    assert [(s["kind"], s["start"]["year"], s["open_ended"]) for s in report["spans"]] == [
        ("education", 2014, False),
        ("work", 2018, False),
        ("work", 2023, True),
    ]
    assert report["spans"][-1]["end"] == report["as_of"]
    assert [note["code"] for note in report["notes"]] == ["GAP"]
    text = json.dumps(report, ensure_ascii=False)
    assert EMAIL not in text and PHONE not in text


def test_withdrawn_consent_closes_the_timeline(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Lê Thị Rút (hư cấu)")
    extract(r, store_upload(r, application, "c" * 64), CV, "c" * 64)
    assert checked(timeline_of(r, application))["state"] == "ready"
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{application['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )
    response = timeline_of(r, application)
    assert response.status_code in (403, 404)
    assert "Công ty Mẫu" not in response.text and "spans" not in response.text


def test_a_session_is_required(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Phạm Văn Phiên (hư cấu)")
    url = f"/staff/v1/applications/{app_id(application)}/timeline"
    assert r.workspace.client.get(url).status_code == 401
    refusal(
        r.workspace.client.get(
            f"/staff/v1/applications/{uuid4()}/timeline", headers=r.recruiter.headers()
        ),
        404,
        "APPLICATION_NOT_FOUND",
    )
