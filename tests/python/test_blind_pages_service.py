"""Blind scoring read: the CV staff see is the text the AI reads, without the person."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid4

import pytest
from cv_api.ai_assessments import redacted_pages
from cv_api.app import create_app
from cv_api.blind import BlindPages
from cv_api.integrity import ERRORS, IntegritySignals
from cv_foundation.settings import Component, Profile, Resources, load_settings
from cv_worker.local_ai.ai1 import EvaluationInput, ai1_cv_message
from cv_worker.local_ai.citations import REDACTED, as_ai1_reads
from cv_worker.local_ai.prompts import neutralized
from cv_worker.pdf_normalization import Extraction, normalize_pdf_pages
from cv_worker.pdf_text import Page
from cv_worker.person_names import recorded_names

ROOT = Path(__file__).resolve().parents[2]
PATH = "/staff/v1/applications/{application_id}/blind-pages"
RESOURCES = cast(Resources, SimpleNamespace(max_pdf_pages=100, max_text_characters=500000))

NAME = "Lê Thị Hồng Nhung"
EMAIL = "nhung.le.hu.cau@example.invalid"
PHONE = "0912 345 678"
CV = (
    f"{NAME}\n"
    f"Email: {EMAIL}\n"
    f"Điện thoại: {PHONE}\n"
    "Ngày sinh: 12/04/1996\n"
    "Giới tính: Nữ\n"
    "Kinh nghiệm\n"
    "03/2019 – nay: Kế toán tổng hợp, Công ty Mẫu C\n"
    "Kỹ năng: Excel, MISA, báo cáo thuế\n"
)
SECOND = "Học vấn\n2014 – 2018: Đại học Kinh tế Mẫu, ngành Kế toán\n"


def extracted(*texts: str) -> Extraction:
    pages = [
        Page(page=n, state="extracted", text=text, reason=None)
        for n, text in enumerate(texts, start=1)
    ]
    return normalize_pdf_pages(pages, content_digest="0" * 64)


class FakeTx:
    def __init__(self, source: dict[str, Any], name: str | None = NAME) -> None:
        self.source = source
        self.name = name
        self.statements: list[str] = []
        self.parameters: list[tuple[Any, ...]] = []

    def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
        self.statements.append(statement)
        self.parameters.append(parameters)
        if "integrity_source_v2" in statement:
            row: Any = self.source
        elif "application_get_v1" in statement:
            row = {"candidate_id": str(uuid4())}
        else:
            assert "candidate_get_v2" in statement, statement
            row = {"display_name": self.name}
        return SimpleNamespace(fetchone=lambda: (row,))


class FakeSignals(IntegritySignals):
    def __init__(self, tx: FakeTx) -> None:
        super().__init__(cast(Any, None), RESOURCES)
        self.tx = tx

    @contextmanager
    def transaction(
        self, proof: str, errors: Mapping[str, tuple[int, str]] = ERRORS
    ) -> Iterator[Any]:
        assert proof == "proof"
        yield self.tx


def source(extraction: Extraction | None) -> dict[str, Any]:
    if extraction is None:
        return {
            "application_id": str(uuid4()),
            "document_id": None,
            "version_number": None,
            "result_digest": None,
            "extraction": None,
        }
    return {
        "application_id": str(uuid4()),
        "document_id": str(uuid4()),
        "version_number": 3,
        "result_digest": "a" * 64,
        "extraction": extraction.model_dump(mode="json"),
    }


def read(row: dict[str, Any], name: str | None = NAME) -> Any:
    tx = FakeTx(row, name)
    report = BlindPages(FakeSignals(tx)).report("proof", uuid4())
    # The name is read only for a CV that has been read.
    assert len(tx.statements) == (1 if row["result_digest"] is None else 3)
    return report


def test_the_blind_pages_hide_the_person_and_keep_the_work() -> None:
    report = read(source(extracted(CV, SECOND)))
    assert report.state == "ready"
    assert report.version_number == 3
    assert report.marker == REDACTED
    assert [page.page for page in report.pages] == [1, 2]
    text = "\n".join(page.text for page in report.pages)
    for personal in (NAME, EMAIL, PHONE, "12/04/1996", "Nữ\n"):
        assert personal not in text, personal
    assert REDACTED in text
    assert "Kế toán tổng hợp, Công ty Mẫu C" in text
    assert "Excel, MISA, báo cáo thuế" in text
    assert "Đại học Kinh tế Mẫu" in report.pages[1].text


@pytest.mark.parametrize("name", ["Y Moan Niê", "John Smith", "H'Hen Niê", "Jean-Pierre Dupont"])
def test_the_ai_never_reads_the_name_staff_recorded(name: str) -> None:
    # Nothing about the line tells that it is a name.
    cv = f"{name} – Kế toán\nKinh nghiệm\nTrưởng nhóm: {name.upper()}\n"
    redacted = redacted_pages(source(extracted(cv)), f"{name} (hư cấu)")
    assert not isinstance(redacted, str)
    [page] = redacted[2]
    assert page.splitlines() == [
        f"{REDACTED} – Kế toán",
        "Kinh nghiệm",
        f"Trưởng nhóm: {REDACTED}",
    ]


def test_only_the_blind_view_hides_a_name_of_one_word() -> None:
    # The AI would lose "an toàn" with it.
    cv = "Kinh nghiệm\nBạn An phụ trách an toàn kho\n"
    redacted = redacted_pages(source(extracted(cv)), "An")
    assert not isinstance(redacted, str)
    assert "Bạn An phụ trách an toàn kho" in redacted[2][0]
    assert "An" not in read(source(extracted(cv)), "An").pages[0].text


def test_a_part_of_the_name_the_cv_opens_with_does_not_keep_the_rest() -> None:
    name = "Hoàng Bảo Ngọc Diệp"
    cv = f"Hoàng Bảo\nNgọc Diệp\nKế toán\nKinh nghiệm\n{name} lập báo cáo thuế\n"
    shown = read(source(extracted(cv)), name).pages[0].text
    assert "Diệp" not in shown
    assert f"{REDACTED} lập báo cáo thuế" in shown


def test_the_blind_pages_are_the_text_the_ai_reads() -> None:
    row = source(extracted(CV, SECOND))
    redacted = redacted_pages(row, NAME)
    assert not isinstance(redacted, str)
    # The CV turn reads only the pages; the rest of the input does not reach it.
    message = ai1_cv_message(EvaluationInput.model_construct(pages=redacted[2]))
    for page in read(row).pages:
        assert neutralized(page.text) in message


@pytest.mark.parametrize(
    "row",
    [
        source(None),
        {**source(extracted(CV)), "extraction": {"not": "an extraction"}},
        {**source(extracted(CV)), "result_digest": None},
        source(extracted("   ")),
    ],
)
def test_without_a_readable_cv_the_view_is_unavailable(row: dict[str, Any]) -> None:
    report = read(row)
    assert report.state == "unavailable"
    assert (report.document_id, report.version_number, report.pages) == (None, None, [])


def test_a_requested_document_reaches_the_sql_parameters() -> None:
    application = uuid4()
    picked = uuid4()
    tx_default = FakeTx(source(extracted(CV)))
    BlindPages(FakeSignals(tx_default)).report("proof", application)
    assert tx_default.parameters[0][0] == application
    assert tx_default.parameters[0][2] is None

    tx_picked = FakeTx(source(extracted(CV)))
    BlindPages(FakeSignals(tx_picked)).report("proof", application, picked)
    assert tx_picked.parameters[0][0] == application
    assert tx_picked.parameters[0][2] == picked


def test_the_api_serves_one_read_of_the_blind_pages() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    operation = create_app(settings).openapi()["paths"][PATH]
    assert set(operation) == {"get"}
    assert operation["get"]["operationId"] == "getBlindPages"
    assert operation["get"]["tags"] == ["staff"]
    assert {"401", "403", "404", "503"} <= set(operation["get"]["responses"])
    query_params = [
        param
        for param in operation["get"].get("parameters", [])
        if param.get("in") == "query" and param.get("name") == "document_id"
    ]
    assert len(query_params) == 1
    assert query_params[0].get("required", False) is False
    schema = json.loads((ROOT / "contracts/generated/staff.openapi.json").read_bytes())
    assert schema["paths"][PATH]["get"]["operationId"] == "getBlindPages"
    assert {"BlindPagesReport", "BlindPage"} <= set(schema["components"]["schemas"])


def test_a_name_recorded_with_a_note_is_hidden_without_it_too() -> None:
    pages = ["Trưởng nhóm: LÊ THỊ HỒNG NHUNG\nNgười viết: Lê Thị Hồng Nhung (hư cấu)"]
    out = as_ai1_reads(pages, recorded_names("Lê Thị Hồng Nhung (hư cấu)"))
    assert out == [f"Trưởng nhóm: {REDACTED}\nNgười viết: {REDACTED}"]


def test_a_name_is_hidden_where_it_is_written_without_its_marks() -> None:
    pages = ["Le Thi Hong Nhung | LE THI HONG NHUNG | Lê Thị Hồng Nhungg | Le Thi Hong"]
    out = as_ai1_reads(pages, recorded_names("Lê Thị Hồng Nhung"))
    assert out == [f"{REDACTED} | {REDACTED} | Lê Thị Hồng Nhungg | Le Thi Hong"]
    # A name of one word is also an ordinary word without its marks.
    assert as_ai1_reads(["Đó là Lê, le lói"], recorded_names("Lê")) == [f"Đó là {REDACTED}, le lói"]


@pytest.mark.parametrize(
    ("recorded", "line", "shown"),
    [
        ("Trương Phong", "Trưởng phòng kinh doanh", "Trưởng phòng kinh doanh"),
        ("Lê Tân", "Lễ tân khách sạn", "Lễ tân khách sạn"),
        ("Lê Thị Thuý Hoà", "LÊ THỊ THÚY HÒA ký", f"{REDACTED} ký"),
        ("Lê Thị Thuý Hoà", "Le Thi Thuy Hoa ký", f"{REDACTED} ký"),
        ("Le Thi Thuy Hoa", "Lê Thị Thuý Hoà ký", f"{REDACTED} ký"),
        ("Nguyễn Văn An", "CV_Nguyễn Văn An_Kế toán", f"CV_{REDACTED}_Kế toán"),
    ],
)
def test_the_name_is_told_by_its_marks_as_in_the_client(
    recorded: str, line: str, shown: str
) -> None:
    """The same cases as tests/blind-view.mjs: the desktop client hides the name in quotes."""
    assert as_ai1_reads([line], recorded_names(recorded)) == [shown]


@pytest.mark.parametrize(
    ("opening", "recorded"),
    [
        ("NGUYỄN HOÀNG BẢO TRÂN", "Bảo Trân"),
        ("NGUYỄN VĂN AN", "An"),
        ("NGUYỄN THỊ", "Nguyễn Thị Mỹ Hạnh"),
    ],
)
def test_the_whole_name_is_hidden_when_the_recorded_one_is_only_a_part(
    opening: str, recorded: str
) -> None:
    shown = read(source(extracted(f"{opening}\nKế toán")), recorded).pages[0].text
    assert shown == f"{REDACTED}\nKế toán"


@pytest.mark.parametrize(
    ("banner", "labelled"),
    [
        ("NGUYỄN AN\nKỹ sư phần mềm", "Nguyễn Văn An"),
        ("THANH NHÀN\nTRẦN THỊ\nKỹ sư phần mềm", "Trần Thị Thanh Nhàn"),
        ("DAVID NGUYEN\nKỹ sư phần mềm", "Nguyễn Văn An"),
        ("AN NGUYỄN\nKỹ sư phần mềm", "Nguyễn Văn An"),
    ],
)
def test_a_headline_name_above_a_labelled_name_is_hidden_in_blind_view_and_ai_input(
    banner: str, labelled: str
) -> None:
    cv = (
        f"{banner}\n"
        f"Họ và tên: {labelled}\n"
        "Bệnh viện Bạch Mai\n"
        "Lê Lợi\n"
        "Kinh nghiệm\n"
        f"03/2019 – nay: {labelled} làm việc tại Bệnh viện Bạch Mai, Lê Lợi.\n"
    )
    row = source(extracted(cv))
    redacted = redacted_pages(row, labelled)
    assert not isinstance(redacted, str)
    ai_text = as_ai1_reads(redacted[2])[0]
    blind_text = read(row, labelled).pages[0].text
    for view in (ai_text, blind_text):
        for part in banner.splitlines()[:-1]:
            assert part not in view
        assert labelled not in view
        assert "Bệnh viện Bạch Mai" in view
        assert "Lê Lợi" in view
