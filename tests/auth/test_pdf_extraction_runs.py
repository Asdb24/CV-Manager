"""Phase 15 protected bytes, authority, durable run history and result reuse."""

import hmac
import json
from collections.abc import Iterator
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import uuid4

import psycopg
import pytest
from conftest import AuthWorkspace, make_workspace
from cv_api import candidates, documents, pdf_extraction
from cv_api.app import create_app
from cv_foundation import database
from cv_foundation.document_storage import LocalFileStorage, ServerFileStorage, StorageError
from cv_foundation.migration_ledger import current_migrations
from cv_worker.pdf_extract import (
    ExtractionError,
    canonical_result,
    definition_digest,
    parser_definition,
    run_pdf_extraction,
)
from cv_worker.pdf_normalization import Extraction
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter
from role_business_fixture import create_candidate, headers
from role_business_matrix_fixture import bind, finish
from test_application_migration import migrate, migration_revision
from test_pdf_upload import base, client, pdf
from test_storage_integration import Scenario, make_scenario, readback, scenario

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
    return base(case) + f"/{document['document_id']}/extraction"


@pytest.fixture
def predecessor_case(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[Scenario]:
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision="0044_staff_pdf_upload"
    ) as workspace:
        with monkeypatch.context() as patch:
            patch.setattr(candidates, "SCHEMA_REVISION", "0044_staff_pdf_upload")
            case = make_scenario(workspace, tmp_path)
        yield case


def test_live_fixture_keeps_existing_pdf_through_forward_upgrade(
    predecessor_case: Scenario,
) -> None:
    case = predecessor_case
    head = current_migrations(Path.cwd())["head"]  # current head; fixtures patch the constant
    original = pdf(message=b"SYNTHETIC Python")
    auth = headers(case.business.recruiter)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(database, "SCHEMA_REVISION", "0044_staff_pdf_upload")
        patch.setattr(documents, "SCHEMA_REVISION", "0044_staff_pdf_upload")
        with TestClient(
            create_app(case.settings()), base_url=str(case.workspace.client.base_url)
        ) as predecessor:
            prior = upload(predecessor, case, original)
    migrate(case.workspace, "upgrade", head)
    with TestClient(
        create_app(case.settings()), base_url=str(case.workspace.client.base_url)
    ) as upgraded:
        assert (
            upgraded.get(
                base(case) + f"/{prior['document_id']}/content?revision=1",
                headers=auth,
            ).content
            == original
        )
        result = upgraded.post(path(case, prior) + "?revision=1", headers=auth).json()
        assert result["state"] == "complete" and result["version_number"] == prior["version_number"]
        assert result["content_digest"] == sha256(original).hexdigest()


@pytest.mark.parametrize("workspace", ["local", "server"], indirect=True)
def test_verified_duplicate_is_bound_to_each_cv_version(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    data = pdf(message=b"Python; no SQL")
    recruiter = headers(scenario.business.recruiter)
    first = upload(client, scenario, data)
    original = path(scenario, first)
    assert client.get(original + "?revision=1").status_code == 401
    pending = client.get(original + "?revision=1", headers=recruiter)
    assert pending.status_code == 200 and pending.json()["state"] == "pending"
    ready = client.post(original + "?revision=1", headers=recruiter)
    assert ready.status_code == 200, ready.json()
    assert ready.json()["state"] == "complete" and ready.json()["assertion_count"] == 2
    page = client.get(original + "/pages/1?revision=1", headers=recruiter).json()
    item = client.get(original + "/assertions/2?revision=1", headers=recruiter).json()
    assert page["version_number"] == item["version_number"] == first["version_number"] == 1
    raw, span = item["assertion"]["quote"], item["assertion"]["locator"]
    assert raw == "no SQL" and item["assertion"]["polarity"] == "negated"
    assert page["page"]["text"][span["start"] : span["end"]] == raw
    assert client.get(original + "/pages/2?revision=1", headers=recruiter).status_code == 404

    renamed = upload(client, scenario, data, filename="Đã đổi tên.pdf", duplicate=True)
    duplicate_path = path(scenario, renamed)
    assert renamed["version_number"] == 2
    assert (
        client.get(duplicate_path + "?revision=1", headers=recruiter).json()["state"] == "pending"
    )
    assert client.get(duplicate_path + "/pages/1?revision=1", headers=recruiter).status_code == 404

    def unexpected_parser(*args: object, **kwargs: object) -> Extraction:
        pytest.fail("Verified same-scope bytes should reuse the existing extraction")

    monkeypatch.setattr(pdf_extraction, "run_pdf_extraction", unexpected_parser)
    second = client.post(duplicate_path + "?revision=1", headers=recruiter)
    assert second.status_code == 200, second.json()
    for key in ("result_digest", "content_digest", "definition_digest", "coverage"):
        assert second.json()[key] == ready.json()[key]
    assert second.json()["document_id"] != ready.json()["document_id"]
    attached = client.get(duplicate_path + "/assertions/2?revision=1", headers=recruiter).json()
    assert attached["version_number"] == 2 and attached["assertion"] == item["assertion"]
    assert client.post(original + "?revision=1", headers=recruiter).json() == ready.json()

    other = Scenario(
        scenario.workspace,
        scenario.business,
        create_candidate(scenario.workspace, scenario.business, display_name="SYNTHETIC distinct"),
        scenario.root,
    )
    third = upload(client, other, data)
    assert client.get(path(other, first) + "?revision=1", headers=recruiter).status_code == 404
    assert (
        client.get(path(other, third) + "?revision=1", headers=recruiter).json()["state"]
        == "pending"
    )
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_extraction").fetchone() == (1,)
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_parse_attempt").fetchone() == (2,)
    ready = client.get("/ready")
    assert ready.status_code == 200
    assert ready.json()["ready"] is True
    capabilities = ready.json()["capabilities"]
    assert capabilities["database"]["state"] == "ready"
    assert capabilities["authentication"]["code"] == "AUTH_REQUIRES_CURRENT_AUTHORITY"
    assert capabilities["document"]["code"] == "DOCUMENT_REQUIRES_CURRENT_AUTHORITY"
    assert capabilities["authentication"]["state"] == "unavailable"
    assert capabilities["document"]["state"] == "unavailable"

    readback(
        f"extraction_occurrence_{scenario.workspace.settings.realm}",
        realm=scenario.workspace.settings.realm,
        stored_content=1,
        ready_occurrences=2,
        checked_spans=True,
        cross_candidate_denied=True,
    )


@pytest.mark.parametrize("tamper", ["span", "digest"])
def test_database_rejects_forged_worker_provenance(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch, tamper: str
) -> None:
    source = upload(client, scenario, pdf(message=b"Python"))
    auth = headers(scenario.business.recruiter)

    def tampered_encoding(result: Extraction) -> bytes:
        payload = json.loads(canonical_result(result))
        if tamper == "span":
            payload["assertions"][0]["locator"]["start"] += 1
        else:
            payload["assertions"][0]["locator"]["quote_digest"] = "f" * 64
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()

    monkeypatch.setattr(pdf_extraction, "canonical_result", tampered_encoding)
    response = client.post(path(scenario, source) + "?revision=1", headers=auth)
    assert response.status_code == 422 and response.json()["code"] == "STORAGE_INPUT_INVALID"
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_extraction").fetchone() == (0,)


def test_duplicate_with_corrupt_file_cannot_acquire_ready_result(
    scenario: Scenario, client: TestClient
) -> None:
    data = pdf(message=b"Python")
    auth = headers(scenario.business.recruiter)
    first = upload(client, scenario, data)
    assert client.post(path(scenario, first) + "?revision=1", headers=auth).status_code == 200
    second = upload(client, scenario, data, filename="CV đổi tên.pdf", duplicate=True)
    with scenario.workspace.connect() as db:
        intent = db.execute(
            "SELECT id FROM cv.file_intent WHERE storage_document_id=%s", (second["document_id"],)
        ).fetchone()
    assert intent is not None
    final = scenario.disk_path(intent[0], "objects")
    with final.open("r+b") as stream:
        assert stream.write(b"BROKEN") == 6
    denied = client.post(path(scenario, second) + "?revision=1", headers=auth)
    assert denied.status_code == 409 and denied.json()["code"] == "STORAGE_UNAVAILABLE"
    assert (
        client.get(path(scenario, second) + "/pages/1?revision=1", headers=auth).status_code == 409
    )
    assert (
        client.get(path(scenario, first) + "?revision=1", headers=auth).json()["state"]
        == "complete"
    )
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.staff_pdf_parse_attempt WHERE state='ready'"
        ).fetchone() == (1,)
        assert db.execute(
            "SELECT error_code FROM cv.staff_pdf_parse_attempt WHERE state='failed'"
        ).fetchone() == ("EXTRACTION_SOURCE_UNAVAILABLE",)


def test_file_corrupted_after_parser_cannot_publish(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    document = upload(client, scenario, pdf(message=b"Python"))
    url = path(scenario, document)
    auth = headers(scenario.business.recruiter)
    with scenario.workspace.connect() as db:
        intent = db.execute(
            "SELECT id FROM cv.file_intent WHERE storage_document_id=%s", (document["document_id"],)
        ).fetchone()
    assert intent is not None
    final = scenario.disk_path(intent[0], "objects")

    def corrupt_after_worker(*args: Any, **kwargs: Any) -> Extraction:
        result = run_pdf_extraction(*args, **kwargs)
        with final.open("r+b") as stream:
            assert stream.write(b"BROKEN") == 6
        return result

    monkeypatch.setattr(pdf_extraction, "run_pdf_extraction", corrupt_after_worker)
    response = client.post(url + "?revision=1", headers=auth)
    assert response.status_code == 409 and response.json()["code"] == "STORAGE_UNAVAILABLE"
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_extraction").fetchone() == (0,)
        assert db.execute(
            "SELECT error_code FROM cv.staff_pdf_parse_attempt WHERE state='failed'"
        ).fetchone() == ("EXTRACTION_SOURCE_UNAVAILABLE",)


def test_read_opens_current_source_before_returning_saved_page(
    scenario: Scenario, client: TestClient
) -> None:
    document = upload(client, scenario, pdf(message=b"Python"))
    auth = headers(scenario.business.recruiter)
    url = path(scenario, document)
    assert client.post(url + "?revision=1", headers=auth).status_code == 200
    with scenario.workspace.connect() as db:
        intent = db.execute(
            "SELECT id FROM cv.file_intent WHERE storage_document_id=%s", (document["document_id"],)
        ).fetchone()
    assert intent is not None
    final = scenario.disk_path(intent[0], "objects")
    with final.open("r+b") as stream:
        assert stream.write(b"BROKEN") == 6
    assert client.get(url + "/pages/1?revision=1", headers=auth).status_code == 409


def test_runtime_sql_cannot_publish_without_storage_verification(
    scenario: Scenario, client: TestClient
) -> None:
    source = pdf(message=b"Python")
    auth = headers(scenario.business.recruiter)
    head = upload(client, scenario, source)
    url = path(scenario, head)
    ready = client.post(url + "?revision=1", headers=auth).json()
    duplicate = upload(client, scenario, source, duplicate=True, filename="CV dự phòng.pdf")
    args = (scenario.workspace.settings.realm, scenario.candidate_id, 1, duplicate["document_id"])
    root_digest = scenario.service().files.root_binding()
    actor = scenario.business.recruiter
    statement = (
        "SELECT cv.staff_pdf_parse_finish_v1("
        "%s,%s,%s,%s,%s,%s::cv.digest,%s::cv.digest,%s,%s,%s::cv.digest)"
    )
    with scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, actor)
        db.execute("SELECT cv.storage_use_root_v1(%s,%s::cv.digest)", (args[0], root_digest))
        claim = db.execute(
            "SELECT cv.staff_pdf_parse_claim_v1(%s,%s,%s,%s,%s::cv.digest,%s,%s)",
            (*args, ready["definition_digest"], 30000, 1),
        ).fetchone()
        assert claim is not None
        finish(db)
    with pytest.raises(psycopg.Error) as failure, scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, actor)
        db.execute("SELECT cv.storage_use_root_v1(%s,%s::cv.digest)", (args[0], root_digest))
        db.execute(
            statement,
            (
                *args,
                claim[0]["lease"],
                ready["definition_digest"],
                ready["result_digest"],
                None,
                None,
                "0" * 64,
            ),
        )
    assert failure.value.sqlstate == "42501"
    key = sha256(
        b"cv-pdf-extraction-key-v1" + scenario.service().files.extraction_root_proof()
    ).digest()
    lease, definition, digest = (
        claim[0]["lease"],
        ready["definition_digest"],
        ready["result_digest"],
    )

    def signed(result_digest: str) -> str:
        message = f"cv-pdf-extraction-result-v1:{lease}:{definition}:{result_digest}"
        return hmac.digest(key, message.encode("ascii"), "sha256").hex()

    resources = scenario.settings().resources
    parsed = run_pdf_extraction(
        source,
        content_digest=sha256(source).hexdigest(),
        max_pages=resources.max_pdf_pages,
        max_characters=resources.max_text_characters,
        timeout_ms=10000,
        expected_definition=definition,
    )
    forged_assertion = json.loads(canonical_result(parsed))
    forged_assertion["assertions"][0]["kind"] = "fabricated_kind"
    nested_assertion = json.loads(canonical_result(parsed))
    nested_assertion["assertions"][0]["quantity"] = {}
    nested_date = json.loads(canonical_result(parsed))
    nested_date["assertions"][0].update(
        kind="work_period",
        alias=None,
        period={
            "start": {},
            "end": {},
            "elapsed_days": None,
            "chronology": "unknown",
        },
    )
    extra_page = json.loads(canonical_result(parsed))
    extra_page["pages"][0]["extra"] = "unrecognized"
    for forged in [
        json.dumps({"state": "complete", "coverage": {}, "pages": [], "assertions": []}),
        json.dumps(forged_assertion),
        json.dumps(nested_assertion),
        json.dumps(nested_date),
        json.dumps(extra_page),
    ]:
        forged_digest = sha256(forged.encode()).hexdigest()
        with (
            pytest.raises(psycopg.Error) as malformed,
            scenario.workspace.connect("cv_runtime") as db,
        ):
            bind(db, scenario.workspace, actor)
            db.execute("SELECT cv.storage_use_root_v1(%s,%s::cv.digest)", (args[0], root_digest))
            db.execute(
                statement,
                (*args, lease, definition, forged_digest, forged, None, signed(forged_digest)),
            )
        assert malformed.value.sqlstate == "23514"

    with pytest.raises(psycopg.Error) as removed, scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, actor)
        db.execute("SELECT cv.storage_use_root_v1(%s,%s::cv.digest)", (args[0], root_digest))
        db.execute(statement, (*args, lease, definition, digest, None, None, signed(digest)))
        db.execute("SELECT cv.storage_remove_v1(%s,%s,%s,%s,%s)", (*args, duplicate["revision"]))
        finish(db)
    assert removed.value.sqlstate == "42501"
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT count(*) FROM cv.staff_pdf_parse_attempt WHERE state='ready'"
        ).fetchone() == (1,)


def test_delimited_privacy_and_ambiguity_remain_safe_over_staff_api(
    scenario: Scenario, client: TestClient
) -> None:
    lines = [
        b"Skills",
        b"Python; Name: SQL",
        b"CAD | Name: CRM",
        b"Python \\(no SQL\\)",
        b"Python \\(or SQL\\)",
        b"No \\(",
        b"Skills: Python or SQL",
        b"\\)",
        b"Experience",
        b"2 years or 3 years",
        b"2 or \\(3 years\\)",
    ]
    data = pdf(message=b") Tj 0 -20 Td (".join(lines))
    document = upload(client, scenario, data)
    auth = headers(scenario.business.recruiter)
    url = path(scenario, document)
    result = client.post(url + "?revision=1", headers=auth)
    assert result.status_code == 200 and result.json()["state"] == "partial"
    assert result.json()["coverage"]["omitted_assertion_lines"] == 3
    page = client.get(url + "/pages/1?revision=1", headers=auth)
    assert page.status_code == 200
    assert "Skills: Python or SQL" in page.json()["page"]["text"]
    assert "2 or (3 years)" in page.json()["page"]["text"]
    assertions = []
    for index in range(1, result.json()["assertion_count"] + 1):
        response = client.get(url + f"/assertions/{index}?revision=1", headers=auth)
        assert response.status_code == 200
        assertions.append(response.json()["assertion"])
    assert [(a["alias"], a["polarity"]) for a in assertions if a["kind"] == "skill"] == [
        ("python", "asserted"),
        ("computer_aided_design", "asserted"),
        ("python", "asserted"),
        ("sql", "negated"),
        ("python", "unknown"),
        ("sql", "unknown"),
    ]
    assert [a["quote"] for a in assertions if a["kind"] == "private"] == ["Name: SQL", "Name: CRM"]
    assert not any(a["kind"] == "quantity" for a in assertions)


def multipage_pdf(*streams: bytes | None, width: int = 300) -> bytes:
    writer = PdfWriter()
    for stream in streams:
        if stream is None:
            writer.add_blank_page(width=width, height=300)
        else:
            writer.add_page(PdfReader(BytesIO(pdf(message=stream, width=width))).pages[0])
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def test_cross_page_alternatives_keep_original_pages_without_assertions(
    scenario: Scenario, client: TestClient
) -> None:
    source = multipage_pdf(
        b"Experience) Tj 0 -20 Td (2 years or",
        None,
        b"3 years) Tj 0 -20 Td (Skills) Tj 0 -20 Td (Python",
        None,
        b"or SQL",
    )
    document = upload(client, scenario, source)
    auth = headers(scenario.business.recruiter)
    url = path(scenario, document)
    response = client.post(url + "?revision=1", headers=auth)
    assert response.status_code == 200
    result = response.json()
    assert result["state"] == "partial"
    assert result["coverage"]["textless_pages"] == 2
    assert result["coverage"]["omitted_assertion_lines"] == 4 and result["assertion_count"] == 0
    expected = ["Experience\n2 years or", "", "3 years\nSkills\nPython", "", "or SQL"]
    for index, text in enumerate(expected, start=1):
        page = client.get(url + f"/pages/{index}?revision=1", headers=auth)
        assert page.status_code == 200 and page.json()["page"]["text"] == text


def test_wrapped_predicates_and_qualified_durations_remain_safe_over_staff_api(
    scenario: Scenario, client: TestClient
) -> None:
    lines = [
        b"Skills",
        b"Haven't used",
        b"SQL",
        b"Never used SQL,",
        b"and CAD",
        b"and CRM",
        b"Used Python and I cannot currently confirm SQL.",
        b"Experience",
        b"under 2 years",
        b"At",
        b"least 4 years",
        b"- 2 years",
        b"1.999 years",
    ]
    # The longest line ends near x=324 in Helvetica at 14 points, past a 300-point page.
    source = pdf(message=b") Tj 0 -18 Td (".join(lines), width=400)
    document = upload(client, scenario, source)
    auth = headers(scenario.business.recruiter)
    url = path(scenario, document)
    response = client.post(url + "?revision=1", headers=auth)
    assert response.status_code == 200
    summary = response.json()
    assert summary["state"] == "partial" and summary["coverage"]["omitted_assertion_lines"] == 7
    assertions = []
    for index in range(1, summary["assertion_count"] + 1):
        response = client.get(url + f"/assertions/{index}?revision=1", headers=auth)
        assert response.status_code == 200
        assertions.append(response.json()["assertion"])
    assert [(a["alias"], a["polarity"]) for a in assertions if a["kind"] == "skill"] == [
        ("python", "asserted"),
        ("sql", "unknown"),
    ]
    (quantity,) = [a["quantity"] for a in assertions if a["kind"] == "quantity"]
    assert (quantity["months_numerator"], quantity["months_denominator"]) == ("5997", "250")
    page = client.get(url + "/pages/1?revision=1", headers=auth)
    assert page.status_code == 200 and "under 2 years" in page.json()["page"]["text"]


def test_staff_read_keeps_unverified_clauses_and_definite_negation_distinct(
    scenario: Scenario, client: TestClient
) -> None:
    lines = (
        b"Skills",
        b"Used Python and SQL experience cannot be independently verified.",
        b"Used Python and there is no direct evidence of CAD experience.",
        b"I am unable to confirm SQL experience.",
        b"I cannot rule Python out.",
        b"I am unable to use CAD.",
        b"Used Python and SQL usage remains unverified.",
        b"Evidence of CAD use is insufficient to verify proficiency.",
        b"Python use is not in doubt.",
        b"Evidence of SQL experience is not sufficient.",
        b"I do not doubt that I used Python.",
        b"I doubt that I used SQL.",
        b"Python was used, yet CAD use is still unverified.",
        b"Evidence for Python experience appears weak.",
        b"I have no doubt whatsoever about whether SQL was used.",
        b"Evidence appears weak.",
        b"Used Python while SQL was never used.",
        b"Evidence appears weak.",
        b"I did not use SQL.",
        b"Evidence appears weak.",
        b"SQL was not used.",
        b"Evidence appears weak.",
        b"I cannot confirm SQL experience.",
    )
    pages = (
        lines[:10],
        (b"Skills", *lines[10:17]),
        (b"Skills", *lines[17:]),
        (
            b"Skills",
            b"Evidence appears weak.",
            b"Proficient in SQL.",
            b"Evidence appears weak.",
            b"I have no SQL experience.",
            b"Evidence appears weak.",
            b"There is insufficient evidence of SQL use.",
        ),
        (
            b"Skills",
            b"I cannot confirm that I used Python and applied SQL.",
            b"I doubt that I used Python and applied CAD.",
            b"I cannot confirm that I used Python, but I applied SQL.",
            b"I cannot confirm that I used Python, applied SQL, and used CAD.",
            b"I do not know whether I used Python and applied SQL.",
            b"I cannot verify SQL, and I did not use Python.",
            b"I doubt my SQL experience, and I used Python.",
            b"I am unsure about SQL, and I applied CAD.",
        ),
        (
            b"Skills",
            b"Evidence that I used Python and applied SQL is weak.",
            b"Whether I used Python and applied SQL remains unclear.",
            b"Evidence that I used Python is weak.",
            b"Evidence that I used Python but applied SQL is weak.",
            b"I cannot confirm that I used Python but applied SQL.",
            b"Evidence that I used Python is weak, but I applied SQL.",
        ),
        (
            b"Skills",
            b"Evidence that I used Python but applied SQL is weak, but I used CAD.",
            b"Whether I used Python but applied SQL remains unclear, but I used CAD.",
            b"Evidence that I used Python and applied SQL is weak, and I did not use CAD.",
            b"Evidence that I used Python and applied SQL is too weak to verify.",
            b"Evidence that I used Python and applied SQL does not establish either skill.",
            b"Whether I used Python and applied SQL cannot be verified.",
            b"Whether I used Python and applied SQL is too uncertain to say.",
        ),
        (
            b"Skills",
            b"Whether I used Python and applied SQL cannot be verified independently.",
            b"Evidence that I used Python is reliable, but evidence that I applied SQL is weak.",
            b"Evidence that I used Python is strong, and evidence that I applied SQL is weak.",
            b"Evidence that I used Python (in production) and applied SQL is weak.",
            b"I cannot confirm that I used Python (in production) and applied SQL.",
            b"Evidence that I used Python (daily) and applied SQL is weak, but I used CAD.",
        ),
        (
            b"Skills",
            b"Evidence that I used Python (not SQL) and applied CAD is weak.",
            b"Evidence that I used Python (not SQL) and applied CAD is weak, but I used CRM.",
            b"I cannot confirm that I used (Python) and applied SQL.",
            b"I cannot confirm that I used Python (part-time), but I used SQL.",
            b"Evidence that I used Python (daily) and applied SQL is weak (so far).",
        ),
    )
    # The longest line ends near x=528 in Helvetica at 14 points, past a 300-point page.
    source = multipage_pdf(*(b") Tj 0 -18 Td (".join(page) for page in pages), width=600)
    document = upload(client, scenario, source)
    auth = headers(scenario.business.recruiter)
    url = path(scenario, document)
    response = client.post(url + "?revision=1", headers=auth)
    assert response.status_code == 200
    summary = response.json()
    assert summary["state"] == "complete" and summary["assertion_count"] == 97
    page_texts = {}
    for page_number in range(1, len(pages) + 1):
        response = client.get(url + f"/pages/{page_number}?revision=1", headers=auth)
        assert response.status_code == 200
        page_texts[page_number] = response.json()["page"]["text"]
    actual = []
    for index in range(1, summary["assertion_count"] + 1):
        response = client.get(url + f"/assertions/{index}?revision=1", headers=auth)
        assert response.status_code == 200
        assertion = response.json()["assertion"]
        locator = assertion["locator"]
        page = page_texts[locator["page"]]
        assert page[locator["start"] : locator["end"]] == assertion["quote"]
        actual.append((assertion["alias"], assertion["polarity"], assertion["quote"]))
    assert actual == [
        ("python", "asserted", "Used Python"),
        ("sql", "unknown", "SQL experience cannot be independently verified."),
        ("python", "asserted", "Used Python"),
        ("computer_aided_design", "unknown", "there is no direct evidence of CAD experience."),
        ("sql", "unknown", "I am unable to confirm SQL experience."),
        ("python", "unknown", "I cannot rule Python out."),
        ("computer_aided_design", "negated", "I am unable to use CAD."),
        ("python", "asserted", "Used Python"),
        ("sql", "unknown", "SQL usage remains unverified."),
        (
            "computer_aided_design",
            "unknown",
            "Evidence of CAD use is insufficient to verify proficiency.",
        ),
        ("python", "asserted", "Python use is not in doubt."),
        ("sql", "unknown", "Evidence of SQL experience is not sufficient."),
        ("python", "asserted", "I do not doubt that I used Python."),
        ("sql", "unknown", "I doubt that I used SQL."),
        ("python", "asserted", "Python was used"),
        ("computer_aided_design", "unknown", "CAD use is still unverified."),
        ("python", "unknown", "Evidence for Python experience appears weak."),
        ("sql", "unknown", "I have no doubt whatsoever about whether SQL was used."),
        ("python", "asserted", "Used Python"),
        ("sql", "negated", "SQL was never used."),
        ("sql", "negated", "I did not use SQL."),
        ("sql", "negated", "SQL was not used."),
        ("sql", "unknown", "I cannot confirm SQL experience."),
        ("sql", "asserted", "Proficient in SQL."),
        ("sql", "negated", "I have no SQL experience."),
        ("sql", "unknown", "There is insufficient evidence of SQL use."),
        ("python", "unknown", "I cannot confirm that I used Python and applied SQL."),
        ("sql", "unknown", "I cannot confirm that I used Python and applied SQL."),
        ("python", "unknown", "I doubt that I used Python and applied CAD."),
        ("computer_aided_design", "unknown", "I doubt that I used Python and applied CAD."),
        ("python", "unknown", "I cannot confirm that I used Python"),
        ("sql", "asserted", "I applied SQL."),
        ("python", "unknown", "I cannot confirm that I used Python, applied SQL, and used CAD."),
        ("sql", "unknown", "I cannot confirm that I used Python, applied SQL, and used CAD."),
        (
            "computer_aided_design",
            "unknown",
            "I cannot confirm that I used Python, applied SQL, and used CAD.",
        ),
        ("python", "unknown", "I do not know whether I used Python and applied SQL."),
        ("sql", "unknown", "I do not know whether I used Python and applied SQL."),
        ("sql", "unknown", "I cannot verify SQL,"),
        ("python", "negated", "I did not use Python."),
        ("sql", "unknown", "I doubt my SQL experience,"),
        ("python", "asserted", "I used Python."),
        ("sql", "unknown", "I am unsure about SQL,"),
        ("computer_aided_design", "asserted", "I applied CAD."),
        ("python", "unknown", "Evidence that I used Python and applied SQL is weak."),
        ("sql", "unknown", "Evidence that I used Python and applied SQL is weak."),
        ("python", "unknown", "Whether I used Python and applied SQL remains unclear."),
        ("sql", "unknown", "Whether I used Python and applied SQL remains unclear."),
        ("python", "unknown", "Evidence that I used Python is weak."),
        ("python", "unknown", "Evidence that I used Python but applied SQL is weak."),
        ("sql", "unknown", "Evidence that I used Python but applied SQL is weak."),
        ("python", "unknown", "I cannot confirm that I used Python but applied SQL."),
        ("sql", "unknown", "I cannot confirm that I used Python but applied SQL."),
        ("python", "unknown", "Evidence that I used Python is weak"),
        ("sql", "asserted", "I applied SQL."),
        ("python", "unknown", "Evidence that I used Python but applied SQL is weak"),
        ("sql", "unknown", "Evidence that I used Python but applied SQL is weak"),
        ("computer_aided_design", "asserted", "I used CAD."),
        ("python", "unknown", "Whether I used Python but applied SQL remains unclear"),
        ("sql", "unknown", "Whether I used Python but applied SQL remains unclear"),
        ("computer_aided_design", "asserted", "I used CAD."),
        ("python", "unknown", "Evidence that I used Python and applied SQL is weak,"),
        ("sql", "unknown", "Evidence that I used Python and applied SQL is weak,"),
        ("computer_aided_design", "negated", "I did not use CAD."),
        ("python", "unknown", "Evidence that I used Python and applied SQL is too weak to verify."),
        ("sql", "unknown", "Evidence that I used Python and applied SQL is too weak to verify."),
        (
            "python",
            "unknown",
            "Evidence that I used Python and applied SQL does not establish either skill.",
        ),
        (
            "sql",
            "unknown",
            "Evidence that I used Python and applied SQL does not establish either skill.",
        ),
        ("python", "unknown", "Whether I used Python and applied SQL cannot be verified."),
        ("sql", "unknown", "Whether I used Python and applied SQL cannot be verified."),
        ("python", "unknown", "Whether I used Python and applied SQL is too uncertain to say."),
        ("sql", "unknown", "Whether I used Python and applied SQL is too uncertain to say."),
        (
            "python",
            "unknown",
            "Whether I used Python and applied SQL cannot be verified independently.",
        ),
        (
            "sql",
            "unknown",
            "Whether I used Python and applied SQL cannot be verified independently.",
        ),
        ("python", "asserted", "Evidence that I used Python is reliable"),
        ("sql", "unknown", "evidence that I applied SQL is weak."),
        ("python", "asserted", "Evidence that I used Python is strong,"),
        ("sql", "unknown", "evidence that I applied SQL is weak."),
        (
            "python",
            "unknown",
            "Evidence that I used Python (in production) and applied SQL is weak.",
        ),
        ("sql", "unknown", "Evidence that I used Python (in production) and applied SQL is weak."),
        (
            "python",
            "unknown",
            "I cannot confirm that I used Python (in production) and applied SQL.",
        ),
        ("sql", "unknown", "I cannot confirm that I used Python (in production) and applied SQL."),
        ("python", "unknown", "Evidence that I used Python (daily) and applied SQL is weak"),
        ("sql", "unknown", "Evidence that I used Python (daily) and applied SQL is weak"),
        ("computer_aided_design", "asserted", "I used CAD."),
        ("python", "unknown", "Evidence that I used Python (not SQL) and applied CAD is weak."),
        ("sql", "unknown", "Evidence that I used Python (not SQL) and applied CAD is weak."),
        (
            "computer_aided_design",
            "unknown",
            "Evidence that I used Python (not SQL) and applied CAD is weak.",
        ),
        ("python", "unknown", "Evidence that I used Python (not SQL) and applied CAD is weak"),
        ("sql", "unknown", "Evidence that I used Python (not SQL) and applied CAD is weak"),
        (
            "computer_aided_design",
            "unknown",
            "Evidence that I used Python (not SQL) and applied CAD is weak",
        ),
        ("customer_relationship_management", "asserted", "I used CRM."),
        ("python", "unknown", "I cannot confirm that I used (Python) and applied SQL."),
        ("sql", "unknown", "I cannot confirm that I used (Python) and applied SQL."),
        ("python", "unknown", "I cannot confirm that I used Python (part-time)"),
        ("sql", "asserted", "I used SQL."),
        (
            "python",
            "unknown",
            "Evidence that I used Python (daily) and applied SQL is weak (so far).",
        ),
        ("sql", "unknown", "Evidence that I used Python (daily) and applied SQL is weak (so far)."),
    ]


def test_revocation_between_worker_and_commit_blocks_publication(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = upload(client, scenario, pdf(message=b"Python"))
    recruiter = headers(scenario.business.recruiter)
    url = path(scenario, source)

    def revoke_after_worker(*args: Any, **kwargs: Any) -> Extraction:
        result = run_pdf_extraction(*args, **kwargs)
        withdrawn = scenario.workspace.client.post(
            f"/staff/v1/candidates/{scenario.candidate_id}/withdraw",
            headers=headers(scenario.business.admin, str(uuid4())),
            json={"expected_revision": 1, "reason": "SYNTHETIC withdrawal during extraction"},
        )
        assert withdrawn.status_code == 200, withdrawn.json()
        return result

    monkeypatch.setattr(pdf_extraction, "run_pdf_extraction", revoke_after_worker)
    assert client.post(url + "?revision=1", headers=recruiter).status_code == 403
    assert client.get(url + "?revision=2", headers=recruiter).status_code == 403
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_extraction").fetchone() == (0,)


def _claim_sql(
    case: Scenario, document_id: str, actor: dict[str, Any], *, revision: int = 1
) -> dict[str, Any]:
    resources = case.settings().resources
    definition = definition_digest(
        parser_definition(resources.max_pdf_pages, resources.max_text_characters)
    )
    root_digest = case.service().files.root_binding()
    with case.workspace.connect("cv_runtime") as db:
        bind(db, case.workspace, actor)
        db.execute(
            "SELECT cv.storage_use_root_v1(%s,%s::cv.digest)",
            (case.workspace.settings.realm, root_digest),
        )
        row = db.execute(
            "SELECT cv.staff_pdf_parse_claim_v1(%s,%s,%s,%s,%s::cv.digest,%s,%s)",
            (
                case.workspace.settings.realm,
                case.candidate_id,
                revision,
                document_id,
                definition,
                60000,
                1,
            ),
        ).fetchone()
        finish(db)
    assert row is not None
    return dict(row[0])


def test_interrupted_lease_is_recoverable_and_erasure_cascades(
    scenario: Scenario, client: TestClient
) -> None:
    document = upload(client, scenario, pdf(message=b"Python"))
    auth = headers(scenario.business.recruiter)
    url = path(scenario, document)

    # Simulate a process killed after claim before any cleanup could run.
    claimed = _claim_sql(scenario, str(document["document_id"]), scenario.business.recruiter)
    assert claimed["state"] == "claimed"
    busy = client.post(url + "?revision=1", headers=auth)
    assert busy.status_code == 503 and busy.json()["code"] == "PDF_EXTRACTION_BUSY"
    with scenario.workspace.connect() as db:
        db.execute("UPDATE cv.staff_pdf_parse_attempt SET deadline=clock_timestamp()")
    expired = client.get(url + "?revision=1", headers=auth).json()
    assert expired["state"] == "failed" and expired["error_code"] == "EXTRACTION_INTERRUPTED"
    assert client.post(url + "?revision=1", headers=auth).json()["state"] == "complete"
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT state,error_code FROM cv.staff_pdf_parse_attempt ORDER BY closed_at"
        ).fetchall() == [("failed", "EXTRACTION_INTERRUPTED"), ("ready", None)]
    request = uuid4()
    with scenario.workspace.connect("cv_runtime") as db:
        bind(db, scenario.workspace, scenario.business.admin)
        assert db.execute(
            "SELECT cv.erase_scope(%s,%s)", (scenario.candidate["scope_id"], request)
        ).fetchone() == (request,)
        finish(db)
    assert client.get(url + "?revision=1", headers=auth).status_code == 404
    with scenario.workspace.connect() as db:
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_extraction").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM cv.staff_pdf_parse_attempt").fetchone() == (0,)
    assert scenario.service().reconcile(scenario.admin) == 1
    readback("extraction_erasure", derived_results=0, parse_attempts=0, physical_erasure=True)


@pytest.mark.parametrize(
    ("failure_mode", "expected_status", "expected_code", "expected_attempt_error"),
    [
        ("read_session_expired", 401, "AUTH_DENIED", "EXTRACTION_INTERRUPTED"),
        ("read_revision_conflict", 409, "STORAGE_CONFLICT", "EXTRACTION_INTERRUPTED"),
        ("read_storage_io_failed", 503, "STORAGE_IO_FAILED", "EXTRACTION_INTERRUPTED"),
        ("worker_exception", 500, None, "EXTRACTION_INTERRUPTED"),
        ("finish_session_expired", 401, "AUTH_DENIED", "EXTRACTION_INTERRUPTED"),
        ("finish_error_session_expired", 401, "AUTH_DENIED", "EXTRACTION_TIMEOUT"),
    ],
)
def test_failed_extraction_releases_lease_immediately_for_other_candidates(
    scenario: Scenario,
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    failure_mode: str,
    expected_status: int,
    expected_code: str | None,
    expected_attempt_error: str,
) -> None:
    """With worker_concurrency=1, any post-claim failure closes its own lease immediately so
    another candidate's extraction is never blocked with 503 PDF_EXTRACTION_BUSY."""
    first = upload(client, scenario, pdf(message=b"Python candidate one"))
    other = Scenario(
        scenario.workspace,
        scenario.business,
        create_candidate(
            scenario.workspace,
            scenario.business,
            display_name="SYNTHETIC candidate two",
            email=f"second-{uuid4().hex[:8]}@example.invalid",
        ),
        scenario.root,
    )
    second = upload(client, other, pdf(message=b"SQL candidate two"))
    recruiter = headers(scenario.business.recruiter)
    admin = headers(scenario.business.admin)
    first_url = path(scenario, first) + "?revision=1"
    second_url = path(other, second) + "?revision=1"

    def revoke_recruiter() -> None:
        with scenario.workspace.connect() as db:
            db.execute(
                "UPDATE cv.staff_session SET revoked_at=clock_timestamp() WHERE id=%s",
                (scenario.business.recruiter["identity"]["session_id"],),
            )

    original_read = documents.Documents.read

    def read_with_session_expired(self: documents.Documents, *args: Any, **kwargs: Any) -> bytes:
        revoke_recruiter()
        return original_read(self, *args, **kwargs)

    def read_with_revision_conflict(self: documents.Documents, *args: Any, **kwargs: Any) -> bytes:
        edited = scenario.workspace.client.post(
            f"/staff/v1/candidates/{scenario.candidate_id}",
            headers=headers(scenario.business.admin),
            json={
                **scenario.business.body,
                "email": f"edited-{uuid4().hex[:8]}@example.invalid",
                "expected_revision": 1,
                "correction_reason": "SYNTHETIC revision bump during extraction",
                "display_name": "SYNTHETIC edited during extraction",
            },
        )
        assert edited.status_code == 200, edited.json()
        return original_read(self, *args, **kwargs)

    def read_io_failed(*args: Any, **kwargs: Any) -> bytes:
        raise StorageError("STORAGE_IO_FAILED")

    def worker_crash(*args: Any, **kwargs: Any) -> Extraction:
        raise RuntimeError("SYNTHETIC worker crash after claim")

    def expire_after_worker(*args: Any, **kwargs: Any) -> Extraction:
        result = run_pdf_extraction(*args, **kwargs)
        revoke_recruiter()
        return result

    def expire_on_timeout(*args: Any, **kwargs: Any) -> Extraction:
        revoke_recruiter()
        raise ExtractionError("EXTRACTION_TIMEOUT")

    with (
        TestClient(
            create_app(scenario.settings()),
            base_url=str(scenario.workspace.client.base_url),
            raise_server_exceptions=False,
        ) as active_client,
        monkeypatch.context() as patch,
    ):
        if failure_mode == "read_session_expired":
            patch.setattr(documents.Documents, "read", read_with_session_expired)
        elif failure_mode == "read_revision_conflict":
            patch.setattr(documents.Documents, "read", read_with_revision_conflict)
        elif failure_mode == "read_storage_io_failed":
            patch.setattr(LocalFileStorage, "read_verified", read_io_failed)
            patch.setattr(ServerFileStorage, "read_verified", read_io_failed)
        elif failure_mode == "worker_exception":
            patch.setattr(pdf_extraction, "run_pdf_extraction", worker_crash)
        elif failure_mode == "finish_session_expired":
            patch.setattr(pdf_extraction, "run_pdf_extraction", expire_after_worker)
        else:
            patch.setattr(pdf_extraction, "run_pdf_extraction", expire_on_timeout)
        failed = active_client.post(first_url, headers=recruiter)

    assert failed.status_code == expected_status, failed.text
    if expected_code is not None:
        assert failed.json()["code"] == expected_code

    with scenario.workspace.connect() as db:
        attempts = db.execute(
            "SELECT state, error_code, closed_at IS NOT NULL FROM cv.staff_pdf_parse_attempt"
        ).fetchall()
    assert attempts == [("failed", expected_attempt_error, True)]

    # Another candidate's extraction runs immediately instead of returning 503 PDF_EXTRACTION_BUSY.
    unblocked = client.post(second_url, headers=admin)
    assert unblocked.status_code == 200, unblocked.json()
    assert unblocked.json()["state"] == "complete"


def test_claim_sweeps_stale_attempts_and_release_protects_other_live_work(
    scenario: Scenario, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """claim_v1 sweeps abandoned leases whose session ended or document revision changed across
    the installation, while leaving genuinely running work of another caller untouched."""
    other = Scenario(
        scenario.workspace,
        scenario.business,
        create_candidate(
            scenario.workspace,
            scenario.business,
            display_name="SYNTHETIC sweep candidate two",
            email=f"sweep-{uuid4().hex[:8]}@example.invalid",
        ),
        scenario.root,
    )
    admin = headers(scenario.business.admin)
    recruiter = headers(scenario.business.recruiter)

    # 1. Abandoned lease whose staff session was logged out is swept by another candidate's claim.
    c1_doc1 = upload(client, scenario, pdf(message=b"Python one"))
    c2_doc1 = upload(client, other, pdf(message=b"SQL one"))
    disposable = scenario.workspace.login()
    claimed_dead = _claim_sql(scenario, str(c1_doc1["document_id"]), disposable)
    assert claimed_dead["state"] == "claimed"
    logged_out = scenario.workspace.client.post("/auth/v1/logout", headers=headers(disposable))
    assert logged_out.status_code == 200
    after_logout = client.post(path(other, c2_doc1) + "?revision=1", headers=admin)
    assert after_logout.status_code == 200 and after_logout.json()["state"] == "complete"
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT state, error_code FROM cv.staff_pdf_parse_attempt WHERE id=%s",
            (claimed_dead["lease"],),
        ).fetchone() == ("failed", "EXTRACTION_INTERRUPTED")

    # 2. Abandoned lease whose document revision changed is swept by another candidate's claim.
    c1_doc2 = upload(client, scenario, pdf(message=b"Python two"), filename="cv2.pdf")
    c2_doc2 = upload(client, other, pdf(message=b"SQL two"), filename="cv2.pdf")
    claimed_drifted = _claim_sql(scenario, str(c1_doc2["document_id"]), scenario.business.recruiter)
    assert claimed_drifted["state"] == "claimed"
    removed = client.post(
        base(scenario) + f"/{c1_doc2['document_id']}/remove?revision=1",
        headers=recruiter,
        json={"document_revision": c1_doc2["revision"]},
    )
    assert removed.status_code == 200
    after_drift = client.post(path(other, c2_doc2) + "?revision=1", headers=recruiter)
    assert after_drift.status_code == 200 and after_drift.json()["state"] == "complete"
    with scenario.workspace.connect() as db:
        assert db.execute(
            "SELECT state, error_code FROM cv.staff_pdf_parse_attempt WHERE id=%s",
            (claimed_drifted["lease"],),
        ).fetchone() == ("failed", "EXTRACTION_INTERRUPTED")

    # 3. Live running work of another caller is neither swept nor closable with a wrong secret.
    c1_doc3 = upload(client, scenario, pdf(message=b"Python three"), filename="cv3.pdf")
    c2_doc3 = upload(client, other, pdf(message=b"SQL three"), filename="cv3.pdf")
    observed_while_running: dict[str, Any] = {}

    def probe_while_c1_runs(*args: Any, **kwargs: Any) -> Extraction:
        with scenario.workspace.connect() as db:
            row = db.execute(
                "SELECT id FROM cv.staff_pdf_parse_attempt "
                "WHERE document_id=%s AND state='running'",
                (c1_doc3["document_id"],),
            ).fetchone()
        assert row is not None
        live_lease = row[0]
        with scenario.workspace.connect("cv_runtime") as db:
            wrong = db.execute(
                "SELECT cv.staff_pdf_parse_release_v1(%s,%s,%s)",
                (live_lease, b"\x00" * 32, "EXTRACTION_INTERRUPTED"),
            ).fetchone()
        observed_while_running["wrong_secret_released"] = wrong[0] if wrong else None
        busy_other = _claim_sql(other, str(c2_doc3["document_id"]), scenario.business.admin)
        observed_while_running["other_claim"] = busy_other["state"]
        with scenario.workspace.connect() as db:
            still = db.execute(
                "SELECT state FROM cv.staff_pdf_parse_attempt WHERE id=%s",
                (live_lease,),
            ).fetchone()
        observed_while_running["still_state"] = still[0] if still else None
        return run_pdf_extraction(*args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(pdf_extraction, "run_pdf_extraction", probe_while_c1_runs)
        completed = client.post(path(scenario, c1_doc3) + "?revision=1", headers=recruiter)
    assert completed.status_code == 200 and completed.json()["state"] == "complete"
    assert observed_while_running == {
        "wrong_secret_released": False,
        "other_claim": "busy",
        "still_state": "running",
    }

    # 4. With concurrency=2, a failing run closes ONLY its own lease; another user's live run
    # stays running and completes normally.
    c1_doc4 = upload(client, scenario, pdf(message=b"Python four"), filename="cv4.pdf")
    c2_doc4 = upload(client, other, pdf(message=b"SQL four"), filename="cv4.pdf")
    base_settings = scenario.settings()
    cap2_resources = base_settings.resources.model_copy(update={"worker_concurrency": 2})
    cap2_settings = base_settings.model_copy(update={"resources": cap2_resources})
    failing_session = scenario.workspace.login()
    concurrent_obs: dict[str, Any] = {}
    original_read = documents.Documents.read

    with TestClient(
        create_app(cap2_settings), base_url=str(scenario.workspace.client.base_url)
    ) as cap2_client:

        def fail_c2_during_c1(*args: Any, **kwargs: Any) -> Extraction:
            def logout_then_read(self: documents.Documents, *rargs: Any, **rkwargs: Any) -> bytes:
                ended = scenario.workspace.client.post(
                    "/auth/v1/logout", headers=headers(failing_session)
                )
                assert ended.status_code == 200
                return original_read(self, *rargs, **rkwargs)

            with monkeypatch.context() as inner:
                inner.setattr(documents.Documents, "read", logout_then_read)
                c2_failed = cap2_client.post(
                    path(other, c2_doc4) + "?revision=1", headers=headers(failing_session)
                )
            concurrent_obs["c2_status"] = c2_failed.status_code
            concurrent_obs["c2_code"] = c2_failed.json()["code"]
            with scenario.workspace.connect() as db:
                concurrent_obs["c1_state"] = db.execute(
                    "SELECT state FROM cv.staff_pdf_parse_attempt WHERE document_id=%s",
                    (c1_doc4["document_id"],),
                ).fetchone()
                concurrent_obs["c2_state"] = db.execute(
                    "SELECT state, error_code FROM cv.staff_pdf_parse_attempt WHERE document_id=%s",
                    (c2_doc4["document_id"],),
                ).fetchone()
            return run_pdf_extraction(*args, **kwargs)

        with monkeypatch.context() as patch:
            patch.setattr(pdf_extraction, "run_pdf_extraction", fail_c2_during_c1)
            c1_done = cap2_client.post(path(scenario, c1_doc4) + "?revision=1", headers=recruiter)

    assert c1_done.status_code == 200 and c1_done.json()["state"] == "complete"
    assert concurrent_obs == {
        "c2_status": 401,
        "c2_code": "AUTH_DENIED",
        "c1_state": ("running",),
        "c2_state": ("failed", "EXTRACTION_INTERRUPTED"),
    }


def test_forward_migration_retains_predecessor_and_denies_direct_reads(
    workspace: AuthWorkspace,
) -> None:
    head = current_migrations(Path.cwd())["head"]  # current head; fixtures patch the constant
    assert migration_revision(workspace) == head
    with workspace.connect() as db:
        assert db.execute(
            "SELECT has_table_privilege('cv_runtime','cv.staff_pdf_extraction','SELECT'), "
            "has_table_privilege('cv_public','cv.staff_pdf_parse_attempt','SELECT'), "
            "has_function_privilege('cv_public',"
            "'cv.staff_pdf_parse_read_v1(text,uuid,integer,uuid,cv.digest,text,integer)','EXECUTE')"
        ).fetchone() == (False, False, False)
    migrate(workspace, "downgrade", "0044_staff_pdf_upload")
    with workspace.connect() as db:
        assert db.execute(
            "SELECT to_regclass('cv.staff_pdf_extraction'), "
            "to_regclass('cv.staff_pdf_upload')::text"
        ).fetchone() == (None, "cv.staff_pdf_upload")
    migrate(workspace, "upgrade", head)
    assert migration_revision(workspace) == head
