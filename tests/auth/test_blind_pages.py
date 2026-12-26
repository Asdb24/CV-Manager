"""Blind scoring read on a real database: the integrity source's rules hold for it, and the
pages show neither the candidate's name nor their contacts.

The view reads `cv.integrity_source_v2`, so erasure, a new CV and function privileges are
covered by test_integrity_signals; these check the route itself.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from test_ai_proposal_sql import store_upload
from test_applications import Recruitment, checked, refusal
from test_integrity_signals import document_of, extract, recruitment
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


def blind_of(r: Recruitment, application: dict[str, Any], document_id: str | None = None) -> Any:
    return r.workspace.client.get(
        f"/staff/v1/applications/{app_id(application)}/blind-pages",
        headers=r.recruiter.headers(),
        params={} if document_id is None else {"document_id": document_id},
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


def test_a_picked_version_is_the_one_shown(recruitment: Recruitment) -> None:
    r = recruitment
    application = apply(r, NAME)
    v1_intent = store_upload(r, application, "1" * 64)
    v1_doc = document_of(r, v1_intent)
    extract(
        r,
        v1_intent,
        [NAME, f"Email: {EMAIL}", "Kinh nghiệm", "Bản một: Kế toán tổng hợp tại Công ty Mẫu Một"],
        "1" * 64,
    )
    v2_intent = store_upload(r, application, "2" * 64)
    v2_doc = document_of(r, v2_intent)
    extract(
        r,
        v2_intent,
        [
            NAME,
            f"Điện thoại: {PHONE}",
            "Kinh nghiệm",
            "Bản hai: Kiểm toán nội bộ tại Công ty Mẫu Hai",
        ],
        "2" * 64,
    )

    newest = checked(blind_of(r, application))
    assert newest["state"] == "ready"
    assert newest["document_id"] == v2_doc
    assert newest["version_number"] == 2
    newest_text = "\n".join(page["text"] for page in newest["pages"])
    assert "Kiểm toán nội bộ tại Công ty Mẫu Hai" in newest_text
    assert "Kế toán tổng hợp tại Công ty Mẫu Một" not in newest_text
    assert "Đỗ Minh Khang" not in newest_text and PHONE not in newest_text

    older = checked(blind_of(r, application, v1_doc))
    assert older["state"] == "ready"
    assert older["document_id"] == v1_doc
    assert older["version_number"] == 1
    older_text = "\n".join(page["text"] for page in older["pages"])
    assert "Kế toán tổng hợp tại Công ty Mẫu Một" in older_text
    assert "Kiểm toán nội bộ tại Công ty Mẫu Hai" not in older_text
    assert "Đỗ Minh Khang" not in older_text and EMAIL not in older_text


def test_a_picked_document_outside_the_application_is_unavailable(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = apply(r, NAME)
    kept = store_upload(r, application, "3" * 64)
    extract(r, kept, CV, "3" * 64)

    removed_intent = store_upload(r, application, "4" * 64)
    extract(r, removed_intent, [NAME, "Kinh nghiệm", "Bản đã gỡ không được hiện"], "4" * 64)
    removed_doc = document_of(r, removed_intent)
    with r.workspace.connect() as db:
        db.execute(
            "UPDATE cv.file_intent SET storage_removed_at=clock_timestamp() WHERE id=%s",
            (removed_intent,),
        )

    other = apply(r, "Trần Thị Người Khác (hư cấu)")
    other_intent = store_upload(r, other, "5" * 64)
    extract(
        r,
        other_intent,
        ["Trần Thị Người Khác", "Kinh nghiệm", "Nội dung ứng viên khác"],
        "5" * 64,
    )
    other_doc = document_of(r, other_intent)

    for picked in (other_doc, removed_doc, str(uuid4())):
        report = checked(blind_of(r, application, picked))
        assert report["state"] == "unavailable"
        assert (report["document_id"], report["version_number"], report["pages"]) == (
            None,
            None,
            [],
        )
    assert checked(blind_of(r, application))["state"] == "ready"
