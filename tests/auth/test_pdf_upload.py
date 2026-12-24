"""Synthetic staff PDF tests through FastAPI and a disposable real database."""

import asyncio
from collections.abc import AsyncIterator, Iterator
from hashlib import sha256
from io import BytesIO
from uuid import UUID, uuid4

import pytest
from conftest import AuthWorkspace
from cv_api.app import create_app
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from role_business_fixture import create_candidate, headers
from role_business_matrix_fixture import bind, finish
from test_application_migration import migrate, migration_revision
from test_storage_integration import Scenario, readback, scenario

# Pytest discovers the shared isolated storage fixture through this import.
assert scenario is not None


def pdf(
    *,
    pages: int = 1,
    encrypted: bool = False,
    text: bool = True,
    message: bytes = b"SYNTHETIC resume",
    width: int = 300,
) -> bytes:
    writer = PdfWriter()
    for _ in range(pages):
        # Viewers clip text at the page edge, so a caller whose lines run longer than
        # about 280 points of Helvetica at 14 points passes a wider page.
        page = writer.add_blank_page(width=width, height=300)
        if text:
            page[NameObject("/Resources")] = DictionaryObject(
                {
                    NameObject("/Font"): DictionaryObject(
                        {
                            NameObject("/F1"): DictionaryObject(
                                {
                                    NameObject("/Type"): NameObject("/Font"),
                                    NameObject("/Subtype"): NameObject("/Type1"),
                                    NameObject("/BaseFont"): NameObject("/Helvetica"),
                                }
                            ),
                        }
                    ),
                }
            )
            content = DecodedStreamObject()
            content.set_data(b"BT /F1 14 Tf 20 250 Td (" + message + b") Tj ET")
            page[NameObject("/Contents")] = writer._add_object(content)
    if encrypted:
        writer.encrypt("synthetic fixture only")
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


@pytest.fixture
def client(scenario: Scenario) -> Iterator[TestClient]:
    with TestClient(
        create_app(scenario.settings()), base_url=str(scenario.workspace.client.base_url)
    ) as api:
        yield api


def base(scenario: Scenario) -> str:
    return f"/staff/v1/candidates/{scenario.candidate_id}/pdfs"


def reserve(
    api: TestClient, case: Scenario, key: UUID, data: bytes, *, duplicate: bool = False
) -> int:
    return api.post(
        base(case) + "/uploads?revision=1",
        headers=headers(case.business.recruiter, str(key)),
        json={
            "file_name": "CV thử nghiệm.pdf",
            "byte_count": len(data),
            "content_digest": sha256(data).hexdigest(),
            "allow_duplicate": duplicate,
        },
    ).status_code


def body_url(case: Scenario, key: UUID) -> str:
    return base(case) + f"/uploads/{key}/bytes?revision=1"


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_pdf_roundtrip_same_key_range_and_lifecycle(scenario: Scenario, client: TestClient) -> None:
    data = pdf()
    key = uuid4()
    auth = headers(scenario.business.recruiter)
    assert reserve(client, scenario, key, data) == 200
    upload = {**auth, "Content-Type": "application/pdf"}
    # A truncated transfer has no final acceptance. Reuse the exact reservation.
    rejected = client.put(body_url(scenario, key), headers=upload, content=data[:12])
    assert rejected.status_code == 422 and rejected.json()["code"] == "PDF_UPLOAD_MISMATCH"
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT state FROM cv.file_intent WHERE storage_operation_key=%s", (key,)
        ).fetchone() == ("reserved",)
    initial = client.put(body_url(scenario, key), headers=upload, content=data)
    assert initial.status_code == 200, initial.json()
    result = initial.json()
    # Discard the acknowledgment for client purposes and replay the original operation.
    retry = client.put(body_url(scenario, key), headers=upload, content=data)
    assert retry.json() == result
    assert result["version_number"] == 1 and result["page_count"] == 1
    assert result["parser_state"] == "pending" and "score" not in result
    assert not {"object_key", "scope_id", "path"}.intersection(result)
    assert reserve(client, scenario, key, data) == 200
    content = base(scenario) + f"/{result['document_id']}/content?revision=1"
    assert client.get(content).status_code == 401
    whole = client.get(content, headers=auth)
    assert whole.content == data and whole.headers["cache-control"] == "no-store"
    assert whole.headers["content-type"] == "application/pdf"
    assert whole.headers["content-disposition"] == 'inline; filename="tai-lieu.pdf"'
    partial = client.get(content, headers={**auth, "Range": "bytes=3-9"})
    assert partial.status_code == 206 and partial.content == data[3:10]
    assert partial.headers["content-range"] == f"bytes 3-9/{len(data)}"
    assert client.get(content, headers={**auth, "Range": "bytes=0-1,4-5"}).status_code == 416
    repeated = client.get(
        content, headers=[*auth.items(), ("Range", "bytes=0-1"), ("Range", "bytes=7-8")]
    )
    assert (
        repeated.status_code == 416 and repeated.headers["content-range"] == f"bytes */{len(data)}"
    )
    conditional = client.get(content, headers={**auth, "Range": "bytes=0-1", "If-Range": '"old"'})
    assert conditional.status_code == 200 and conditional.content == data
    assert client.get(content, headers={**auth, "Range": "bytes=-7"}).content == data[-7:]
    assert (
        client.get(content + "&download=true", headers=auth)
        .headers["content-disposition"]
        .startswith("attachment")
    )
    other = create_candidate(scenario.workspace, scenario.business)
    assert (
        client.get(
            content.replace(str(scenario.candidate_id), other["id"]), headers=auth
        ).status_code
        == 404
    )
    different_key = uuid4()
    assert reserve(client, scenario, different_key, data) == 200
    duplicate = client.put(body_url(scenario, different_key), headers=upload, content=data)
    assert duplicate.status_code == 409 and duplicate.json()["code"] == "PDF_DUPLICATE_REVIEW"
    confirmed_key = uuid4()
    assert reserve(client, scenario, confirmed_key, data, duplicate=True) == 200
    confirmed = client.put(body_url(scenario, confirmed_key), headers=upload, content=data)
    assert confirmed.status_code == 200 and confirmed.json()["version_number"] == 2
    lifecycle = base(scenario) + f"/{result['document_id']}"
    removed = client.post(
        lifecycle + "/remove?revision=1",
        headers=auth,
        json={"document_revision": result["revision"]},
    )
    assert removed.status_code == 200 and removed.json()["removed_at"]
    assert client.get(content, headers=auth).status_code == 409
    restored = client.post(
        lifecycle + "/restore?revision=1",
        headers=auth,
        json={"document_revision": removed.json()["revision"]},
    )
    assert restored.status_code == 200 and restored.json()["removed_at"] is None
    assert client.get(content, headers=auth).content == data
    items = client.get(base(scenario) + "?revision=1", headers=auth).json()["items"]
    assert [item["version_number"] for item in items] == [2, 1]
    assert len({item["document_id"] for item in items}) == 2
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.document_version WHERE scope_id=%s",
            (scenario.candidate["scope_id"],),
        ).fetchone() == (2,)
        assert db.execute("SELECT count(*) FROM cv.processing_task").fetchone() == (0,)
    request = uuid4()
    with scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, scenario.business.admin)
        db.execute("SELECT cv.erase_scope(%s,%s)", (scenario.candidate["scope_id"], request))
        finish(db)
    assert client.get(content, headers=auth).status_code in {403, 404}
    assert client.post(
        lifecycle + "/restore?revision=1",
        headers=auth,
        json={"document_revision": restored.json()["revision"]},
    ).status_code in {403, 404}
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.staff_pdf_upload WHERE scope_id=%s",
            (scenario.candidate["scope_id"],),
        ).fetchone() == (0,)
    readback(
        f"phase14-roundtrip-{scenario.workspace.settings.realm}",
        real_bytes=True,
        checksum=sha256(data).hexdigest(),
        duplicate_review=True,
        after_erasure_denied=True,
        lost_response_replayed=True,
        parser_pending=True,
    )


@pytest.mark.parametrize(
    "kind,code",
    [
        ("signature", "PDF_SIGNATURE_INVALID"),
        ("corrupt", "PDF_CORRUPT"),
        ("encrypted", "PDF_ENCRYPTED"),
        ("textless", "PDF_NO_TEXT"),
    ],
)
def test_pdf_rejects_actual_input_without_document(
    scenario: Scenario, client: TestClient, kind: str, code: str
) -> None:
    variants = {
        "signature": b"not a PDF",
        "corrupt": b"%PDF-1.7\ninvalid xref\n%%EOF\n",
        "encrypted": pdf(encrypted=True),
        "textless": pdf(text=False),
    }
    data = variants[kind]
    key = uuid4()
    assert reserve(client, scenario, key, data) == 200
    response = client.put(
        body_url(scenario, key),
        headers={**headers(scenario.business.recruiter), "Content-Type": "application/pdf"},
        content=data,
    )
    assert response.status_code == 422 and response.json()["code"] == code
    assert str(scenario.root) not in response.text
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)
        assert db.execute(
            "SELECT state FROM cv.file_intent WHERE storage_operation_key=%s", (key,)
        ).fetchone() == ("reserved",)


def test_pdf_media_size_pages_and_expired_authority(scenario: Scenario, client: TestClient) -> None:
    auth = headers(scenario.business.recruiter)
    reserved = client.post(
        base(scenario) + "/uploads?revision=1",
        headers={**auth, "Idempotency-Key": str(uuid4())},
        json={
            "file_name": "oversized.pdf",
            "byte_count": scenario.workspace.settings.resources.max_pdf_bytes + 1,
            "content_digest": "0" * 64,
        },
    )
    assert reserved.status_code == 413
    data = pdf(pages=scenario.workspace.settings.resources.max_pdf_pages + 1)
    key = uuid4()
    assert reserve(client, scenario, key, data) == 200
    assert (
        client.put(
            body_url(scenario, key), headers={**auth, "Content-Type": "text/plain"}, content=data
        ).status_code
        == 415
    )
    rejected = client.put(
        body_url(scenario, key), headers={**auth, "Content-Type": "application/pdf"}, content=data
    )
    assert rejected.status_code == 422 and rejected.json()["code"] == "PDF_PAGE_LIMIT"
    valid = pdf()
    key = uuid4()
    assert reserve(client, scenario, key, valid) == 200
    accepted = client.put(
        body_url(scenario, key), headers={**auth, "Content-Type": "application/pdf"}, content=valid
    )
    assert accepted.status_code == 200, accepted.json()
    with scenario.workspace.connect() as db:
        db.execute(
            "UPDATE cv.staff_session SET expires_at=clock_timestamp() WHERE id=%s",
            (scenario.business.recruiter["identity"]["session_id"],),
        )
    content = base(scenario) + f"/{accepted.json()['document_id']}/content?revision=1"
    assert client.get(content, headers=auth).status_code in {401, 403}
    assert client.get(content, headers=headers(scenario.business.admin)).content == valid


def test_inflight_progress_is_scoped_and_anonymous_body_is_never_read(
    scenario: Scenario, client: TestClient
) -> None:
    data = pdf()
    key = uuid4()
    assert reserve(client, scenario, key, data) == 200
    progress_url = base(scenario) + f"/uploads/{key}/progress?revision=1"
    auth = headers(scenario.business.recruiter)
    upload = {**auth, "Content-Type": "application/pdf"}

    async def exercise() -> None:
        started = asyncio.Event()
        release = asyncio.Event()

        async def stalled() -> AsyncIterator[bytes]:
            yield data[:27]
            started.set()
            await release.wait()
            yield data[27:]

        async def forbidden_body() -> AsyncIterator[bytes]:
            pytest.fail("anonymous PDF body was read")
            yield b""

        async with AsyncClient(
            transport=ASGITransport(app=client.app), base_url=str(client.base_url)
        ) as api:
            rejected = await api.put(
                body_url(scenario, uuid4()),
                headers={"Content-Type": "application/pdf"},
                content=forbidden_body(),
            )
            assert rejected.status_code == 401
            sending = asyncio.create_task(
                api.put(body_url(scenario, key), headers=upload, content=stalled())
            )
            try:
                await asyncio.wait_for(started.wait(), 5)
                observed = await api.get(progress_url, headers=auth)
                assert observed.status_code == 200 and observed.json() == {"received_bytes": 27}
                assert (await api.get(progress_url)).status_code == 401
                forbidden = await api.get(progress_url, headers=headers(scenario.business.admin))
                assert forbidden.status_code == 404
                simultaneous = await api.put(body_url(scenario, key), headers=upload, content=data)
                assert simultaneous.status_code == 503
            finally:
                release.set()
                result = await sending
            assert result.status_code == 200, result.text
            assert (await api.get(progress_url, headers=auth)).json() == {"received_bytes": 0}
            assert (
                await api.put(body_url(scenario, key), headers=upload, content=data)
            ).json() == result.json()

    asyncio.run(exercise())
    readback("pdf-authorized-transfer-progress", observed_bytes=27, unauthorized_body_reads=0)


def test_removed_restorable_pdf_still_requires_duplicate_confirmation(
    scenario: Scenario, client: TestClient
) -> None:
    data = pdf()
    auth = headers(scenario.business.recruiter)
    upload = {**auth, "Content-Type": "application/pdf"}
    key = uuid4()
    assert reserve(client, scenario, key, data) == 200
    accepted = client.put(body_url(scenario, key), headers=upload, content=data)
    assert accepted.status_code == 200, accepted.text
    first = accepted.json()
    path = base(scenario) + f"/{first['document_id']}"
    removed = client.post(
        path + "/remove?revision=1", headers=auth, json={"document_revision": first["revision"]}
    )
    assert removed.status_code == 200 and removed.json()["removed_at"]
    retry = uuid4()
    assert reserve(client, scenario, retry, data) == 200
    denied = client.put(body_url(scenario, retry), headers=upload, content=data)
    assert denied.status_code == 409 and denied.json()["code"] == "PDF_DUPLICATE_REVIEW"
    restored = client.post(
        path + "/restore?revision=1",
        headers=auth,
        json={"document_revision": removed.json()["revision"]},
    )
    assert restored.status_code == 200 and restored.json()["removed_at"] is None
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (1,)


def test_pdf_upload_returns_503_when_staging_capacity_is_exceeded(
    scenario: Scenario, client: TestClient
) -> None:
    data = pdf()
    key = uuid4()
    auth = headers(scenario.business.recruiter)
    upload = {**auth, "Content-Type": "application/pdf"}
    assert reserve(client, scenario, key, data) == 200
    [namespace] = [path for path in scenario.root.iterdir() if path.is_dir()]
    filler = namespace / "staging" / f"{uuid4().hex}.part"
    try:
        with filler.open("wb") as handle:
            handle.truncate(scenario.workspace.settings.resources.max_pdf_bytes)
        rejected = client.put(body_url(scenario, key), headers=upload, content=data)
        assert rejected.status_code == 503, rejected.text
        body = rejected.json()
        assert body["code"] == "STORAGE_CAPACITY_EXCEEDED"
        assert "vùng tạm" in body["message"].lower() and "đầy" in body["message"].lower()
        assert str(scenario.root) not in rejected.text
        with scenario.workspace.connect() as db:
            assert db.execute("SELECT count(*) FROM cv.document_version").fetchone() == (0,)
            assert db.execute(
                "SELECT state FROM cv.file_intent WHERE storage_operation_key=%s", (key,)
            ).fetchone() == ("reserved",)
    finally:
        filler.unlink(missing_ok=True)
    # Once staging space is freed, retrying the same reservation succeeds.
    accepted = client.put(body_url(scenario, key), headers=upload, content=data)
    assert accepted.status_code == 200, accepted.text


def test_pdf_migration_empty_down_up_and_runtime_privileges(workspace: AuthWorkspace) -> None:
    head = "0044_staff_pdf_upload"
    migrate(workspace, "downgrade", head)
    assert migration_revision(workspace) == head
    with workspace.connect() as db:
        assert db.execute(
            "SELECT has_table_privilege('cv_runtime','cv.staff_pdf_upload','SELECT'), "
            "has_table_privilege('cv_public','cv.staff_pdf_upload','SELECT')"
        ).fetchone() == (False, False)
        assert db.execute(
            "SELECT has_function_privilege('cv_public',"
            "'cv.staff_pdf_list_v1(text,uuid,integer,integer,uuid)','EXECUTE')"
        ).fetchone() == (False,)
    migrate(workspace, "downgrade", "0043_document_storage")
    with workspace.connect() as db:
        assert db.execute("SELECT to_regclass('cv.staff_pdf_upload')").fetchone() == (None,)
    migrate(workspace, "upgrade", head)
    assert migration_revision(workspace) == head
