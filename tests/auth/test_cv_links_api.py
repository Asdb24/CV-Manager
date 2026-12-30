"""Staff API tests for scanning web links in admitted candidate PDFs."""

from __future__ import annotations

import asyncio
import threading
from hashlib import sha256
from io import BytesIO
from typing import Any
from uuid import uuid4

import pytest
from cv_api import cv_links as cv_links_api
from cv_worker import cv_links as scan
from cv_worker.cv_links import CvLinks, run_link_scan
from cv_worker.pdf_extract import ExtractionError
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, DictionaryObject, NameObject, NumberObject, TextStringObject
from role_business_fixture import create_candidate, headers
from test_pdf_upload import base, client, pdf
from test_storage_integration import Scenario, scenario

assert scenario is not None and client is not None


def upload(
    api: TestClient,
    case: Scenario,
    data: bytes,
    *,
    filename: str = "CV mẫu.pdf",
    duplicate: bool = False,
) -> dict[str, Any]:
    key = uuid4()
    reserved = api.post(
        base(case) + "/uploads?revision=1",
        headers=headers(case.business.recruiter, str(key)),
        json={
            "file_name": filename,
            "byte_count": len(data),
            "content_digest": sha256(data).hexdigest(),
            "allow_duplicate": duplicate,
        },
    )
    assert reserved.status_code == 200, reserved.json()
    result = api.put(
        base(case) + f"/uploads/{key}/bytes?revision=1",
        headers={**headers(case.business.recruiter), "Content-Type": "application/pdf"},
        content=data,
    )
    assert result.status_code == 200, result.json()
    body: dict[str, Any] = result.json()
    return body


def path(case: Scenario, document: dict[str, Any]) -> str:
    return base(case) + f"/{document['document_id']}/links"


def _pdf_with_links(
    *,
    message: bytes = (
        b"vn.linkedin.com/in/ung-vien-mau | ung-vien-mau.github.io"
        b") Tj 0 -20 Td (Du an: Xem ma nguon"
    ),
    uris: tuple[str, ...] = (
        "https://github.com/ung-vien-mau/du-an-mau",
        "mailto:ung-vien-mau@example.com",
    ),
) -> bytes:
    base_bytes = pdf(message=message, width=600)
    writer = PdfWriter(clone_from=PdfReader(BytesIO(base_bytes)))
    page = writer.pages[0]
    entries = []
    for uri in uris:
        annotation = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Annot"),
                NameObject("/Subtype"): NameObject("/Link"),
                NameObject("/Rect"): ArrayObject(
                    [NumberObject(value) for value in (20, 220, 220, 240)]
                ),
                NameObject("/A"): DictionaryObject(
                    {
                        NameObject("/S"): NameObject("/URI"),
                        NameObject("/URI"): TextStringObject(uri),
                    }
                ),
            }
        )
        entries.append(writer._add_object(annotation))
    page[NameObject("/Annots")] = ArrayObject(entries)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_upload_and_read_links_with_auth_and_candidate_isolation(
    scenario: Scenario, client: TestClient
) -> None:
    data = _pdf_with_links()
    recruiter = headers(scenario.business.recruiter)
    document = upload(client, scenario, data)
    url = path(scenario, document) + "?revision=1"

    assert client.get(url).status_code == 401

    response = client.get(url, headers=recruiter)
    assert response.status_code == 200, response.json()
    assert response.json() == {
        "document_id": document["document_id"],
        "links": [
            {
                "kind": "github",
                "url": "https://github.com/ung-vien-mau/du-an-mau",
                "page": 1,
                "account": "ung-vien-mau",
            },
            {
                "kind": "linkedin",
                "url": "https://vn.linkedin.com/in/ung-vien-mau",
                "page": 1,
                "account": None,
            },
            {
                "kind": "web",
                "url": "https://ung-vien-mau.github.io",
                "page": 1,
                "account": None,
            },
        ],
        "omitted": 0,
        "unread_pages": 0,
    }

    other = Scenario(
        scenario.workspace,
        scenario.business,
        create_candidate(scenario.workspace, scenario.business, display_name="SYNTHETIC distinct"),
        scenario.root,
    )
    assert client.get(path(other, document) + "?revision=1", headers=recruiter).status_code == 404

    unsafe = _pdf_with_links(uris=("javascript:alert(1)",))
    key = uuid4()
    reserved = client.post(
        base(scenario) + "/uploads?revision=1",
        headers=headers(scenario.business.recruiter, str(key)),
        json={
            "file_name": "CV khong an toan.pdf",
            "byte_count": len(unsafe),
            "content_digest": sha256(unsafe).hexdigest(),
            "allow_duplicate": False,
        },
    )
    assert reserved.status_code == 200, reserved.json()
    rejected = client.put(
        base(scenario) + f"/uploads/{key}/bytes?revision=1",
        headers={**recruiter, "Content-Type": "application/pdf"},
        content=unsafe,
    )
    assert rejected.status_code == 422
    assert rejected.json()["code"] == "PDF_UNSUPPORTED"
    assert "liên kết không an toàn" in rejected.json()["message"]


def test_removed_cv_and_mid_scan_changes_return_no_links(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    recruiter = headers(scenario.business.recruiter)
    first = upload(client, scenario, _pdf_with_links(), filename="CV-1.pdf")
    removed = client.post(
        base(scenario) + f"/{first['document_id']}/remove?revision=1",
        headers=recruiter,
        json={"document_revision": first["revision"]},
    )
    assert removed.status_code == 200, removed.json()
    denied = client.get(path(scenario, first) + "?revision=1", headers=recruiter)
    assert denied.status_code == 409
    assert "links" not in denied.json()

    second = upload(client, scenario, _pdf_with_links(), filename="CV-2.pdf", duplicate=True)

    def remove_during_scan(*args: Any, **kwargs: Any) -> CvLinks:
        result = run_link_scan(*args, **kwargs)
        mid = client.post(
            base(scenario) + f"/{second['document_id']}/remove?revision=1",
            headers=recruiter,
            json={"document_revision": second["revision"]},
        )
        assert mid.status_code == 200, mid.json()
        return result

    with monkeypatch.context() as patch:
        patch.setattr(scan, "run_link_scan", remove_during_scan)
        after_remove = client.get(path(scenario, second) + "?revision=1", headers=recruiter)
    assert after_remove.status_code == 409
    assert after_remove.json()["code"] == "STORAGE_UNAVAILABLE"
    assert "links" not in after_remove.json()

    third = upload(client, scenario, _pdf_with_links(), filename="CV-3.pdf", duplicate=True)

    def withdraw_during_scan(*args: Any, **kwargs: Any) -> CvLinks:
        result = run_link_scan(*args, **kwargs)
        withdrawn = scenario.workspace.client.post(
            f"/staff/v1/candidates/{scenario.candidate_id}/withdraw",
            headers=headers(scenario.business.admin, str(uuid4())),
            json={"expected_revision": 1, "reason": "SYNTHETIC withdrawal during link scan"},
        )
        assert withdrawn.status_code == 200, withdrawn.json()
        return result

    with monkeypatch.context() as patch:
        patch.setattr(scan, "run_link_scan", withdraw_during_scan)
        after_withdraw = client.get(path(scenario, third) + "?revision=1", headers=recruiter)
    assert after_withdraw.status_code == 403
    assert "links" not in after_withdraw.json()


def test_unread_pages_reported_over_api(scenario: Scenario, client: TestClient) -> None:
    recruiter = headers(scenario.business.recruiter)
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_pdf_with_links(uris=()))))
    writer.add_blank_page(width=600, height=300)
    output = BytesIO()
    writer.write(output)
    document = upload(client, scenario, output.getvalue(), filename="CV-trang-trong.pdf")

    response = client.get(path(scenario, document) + "?revision=1", headers=recruiter)
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["document_id"] == document["document_id"]
    assert body["unread_pages"] == 1
    assert body["omitted"] == 0


def test_busy_scan_slot_and_worker_failure_codes(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert cv_links_api.SLOT_WAIT_SECONDS == 10.0
    recruiter = headers(scenario.business.recruiter)
    document = upload(client, scenario, _pdf_with_links())
    url = path(scenario, document) + "?revision=1"

    async def exercise_slot_wait() -> None:
        loop = asyncio.get_running_loop()
        started = asyncio.Event()
        release = threading.Event()

        def hold_scan(*args: Any, **kwargs: Any) -> CvLinks:
            loop.call_soon_threadsafe(started.set)
            assert release.wait(timeout=10)
            return run_link_scan(*args, **kwargs)

        with monkeypatch.context() as patch:
            patch.setattr(scan, "run_link_scan", hold_scan)
            async with AsyncClient(
                transport=ASGITransport(app=client.app), base_url=str(client.base_url)
            ) as api:
                # A second request waits for the slot and succeeds once the first finishes.
                first_call = asyncio.create_task(api.get(url, headers=recruiter))
                second_call: asyncio.Task[Any] | None = None
                try:
                    await asyncio.wait_for(started.wait(), 5)
                    second_call = asyncio.create_task(api.get(url, headers=recruiter))
                    await asyncio.sleep(0.05)
                    assert not second_call.done()
                finally:
                    release.set()
                first = await first_call
                assert first.status_code == 200, first.text
                assert len(first.json()["links"]) == 3
                assert second_call is not None
                second = await second_call
                assert second.status_code == 200, second.text
                assert len(second.json()["links"]) == 3

                # Once the wait limit expires, the server returns 503 PDF_EXTRACTION_BUSY.
                started.clear()
                release.clear()
                patch.setattr(cv_links_api, "SLOT_WAIT_SECONDS", 0.1)
                first_call = asyncio.create_task(api.get(url, headers=recruiter))
                try:
                    await asyncio.wait_for(started.wait(), 5)
                    busy = await api.get(url, headers=recruiter)
                    assert busy.status_code == 503
                    assert busy.json()["code"] == "PDF_EXTRACTION_BUSY"
                finally:
                    release.set()
                completed = await first_call
                assert completed.status_code == 200, completed.text
                assert len(completed.json()["links"]) == 3

    asyncio.run(exercise_slot_wait())

    # After the busy scan finishes, its semaphore slot is released.
    recovered = client.get(url, headers=recruiter)
    assert recovered.status_code == 200

    def fail_scan(*args: Any, **kwargs: Any) -> CvLinks:
        raise ExtractionError("EXTRACTION_TIMEOUT")

    with monkeypatch.context() as patch:
        patch.setattr(scan, "run_link_scan", fail_scan)
        unavailable = client.get(url, headers=recruiter)
    assert unavailable.status_code == 503
    assert unavailable.json()["code"] == "PDF_LINKS_UNAVAILABLE"
    assert unavailable.json()["message"] == "Hiện chưa tìm được đường dẫn trong CV."
