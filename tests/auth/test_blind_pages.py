"""Blind scoring read on a real database: the integrity source's rules hold for it, and the
pages show neither the candidate's name nor their contacts.

The view reads `cv.integrity_source_v1`, so erasure, a new CV and function privileges are
covered by test_integrity_signals; these check the route itself.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from test_ai_proposal_sql import store_upload
from test_integrity_signals import extract, recruitment
from test_phase12_backend import Recruitment, checked, refusal
from test_screening import app_id, apply

__all__ = ["recruitment"]

NAME = "Đỗ Minh Khang (hư cấu)"
EMAIL = "khang.do.hu.cau@example.invalid"
PHONE = "0938 111 222"
CV = [
    NAME,
    f"Email: {EMAIL}",
    f"Điện thoại: {PHONE}",
    "Giới tính: Nam",
    "Kinh nghiệm",
    "05/2020 – nay: Điều phối kho, Công ty Mẫu D",
]


def blind_of(r: Recruitment, application: dict[str, Any]) -> Any:
    return r.workspace.client.get(
        f"/staff/v1/applications/{app_id(application)}/blind-pages",
        headers=r.recruiter.headers(),
    )


def test_the_blind_pages_need_a_read_cv_and_never_show_the_person(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = apply(r, NAME)
    first = checked(blind_of(r, application))
    assert (first["state"], first["document_id"], first["pages"]) == ("unavailable", None, [])
    intent = store_upload(r, application, "d" * 64)
    assert checked(blind_of(r, application))["state"] == "unavailable"
    extract(r, intent, CV, "d" * 64)
    report = checked(blind_of(r, application))
    assert report["state"] == "ready"
    assert report["version_number"] == 1
    text = "\n".join(page["text"] for page in report["pages"])
    for personal in ("Đỗ Minh Khang", EMAIL, PHONE, "Nam\n"):
        assert personal not in text, personal
    assert report["marker"] in text
    assert "Điều phối kho, Công ty Mẫu D" in text


def test_withdrawn_consent_closes_the_blind_pages(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Vũ Thị Rút (hư cấu)")
    extract(r, store_upload(r, application, "e" * 64), CV, "e" * 64)
    assert checked(blind_of(r, application))["state"] == "ready"
    checked(
        r.workspace.client.post(
            f"/staff/v1/candidates/{application['application']['candidate_id']}/withdraw",
            headers=r.recruiter.headers(),
            json={"expected_revision": 1, "reason": "Ứng viên rút đồng ý (hư cấu)"},
        )
    )
    response = blind_of(r, application)
    assert response.status_code in (403, 404)
    assert "Công ty Mẫu" not in response.text and "pages" not in response.text


def test_a_session_is_required(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, "Phan Văn Phiên (hư cấu)")
    url = f"/staff/v1/applications/{app_id(application)}/blind-pages"
    assert r.workspace.client.get(url).status_code == 401
    refusal(
        r.workspace.client.get(
            f"/staff/v1/applications/{uuid4()}/blind-pages", headers=r.recruiter.headers()
        ),
        404,
        "APPLICATION_NOT_FOUND",
    )
