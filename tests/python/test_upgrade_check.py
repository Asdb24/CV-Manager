"""Unit tests for scripts/upgrade_data.py re-extraction and selective digest comparison."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, cast

import pytest

from scripts import dev_seed, upgrade_data


class _FakeResponse:
    def __init__(self, content: bytes) -> None:
        self.content = content

    def raise_for_status(self) -> None:
        return None


class _FakeClient:
    def __init__(self, content: bytes) -> None:
        self._content = content
        self.gets: list[str] = []

    def get(self, path: str, *, headers: dict[str, str]) -> _FakeResponse:
        self.gets.append(path)
        return _FakeResponse(self._content)


class _FakeApi:
    def __init__(
        self,
        responses: dict[str, Any],
        *,
        pre_extracted: bool = False,
        extraction_state: str = "complete",
        pdf_bytes: bytes = b"%PDF-synthetic",
    ) -> None:
        self.token = ""
        self.client = _FakeClient(pdf_bytes)
        self._responses = responses
        self._extraction_state = extraction_state
        self.calls: list[tuple[str, str]] = []
        self.extracted: set[str] = (
            {path.split("/facts?", 1)[0] for path in responses if "/extraction/facts?" in path}
            if pre_extracted
            else set()
        )

    def call(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        self.calls.append((method, path))
        if method == "POST" and "/extraction?" in path:
            base = path.split("?", 1)[0]
            if self._extraction_state in upgrade_data.READY_EXTRACTION_STATES:
                self.extracted.add(base)
            return {
                "state": self._extraction_state,
                "error_code": None if self._extraction_state != "failed" else "EXTRACTION_TIMEOUT",
            }
        if method == "GET" and "/extraction/facts?" in path:
            base = path.split("/facts?", 1)[0]
            if base not in self.extracted:
                raise SystemExit(f"GET {path}: 409 FACT_EXTRACTION_REQUIRED")
        return self._responses[path]


def _snapshot(
    *,
    parser_digest: str = "1" * 64,
    rubric_digest: str = "a" * 64,
    quote: str = "3 years Python",
) -> dict[str, Any]:
    staff = "/staff/v1"
    co = "co-1"
    pos = "pos-1"
    cand = "cand-1"
    doc = "doc-1"
    app = "app-1"
    return {
        f"{staff}/companies?include_archived=true": {"items": [{"id": co}]},
        f"{staff}/companies/{co}/positions?include_archived=true": {"items": [{"id": pos}]},
        f"{staff}/companies/{co}/positions/{pos}": {"id": pos, "revision": 1},
        f"{staff}/companies/{co}/positions/{pos}/jd-versions": {"items": [{"id": "jd-1"}]},
        f"{staff}/companies/{co}/positions/{pos}/job-source-versions": {"items": [{"id": "src-1"}]},
        f"{staff}/companies/{co}/positions/{pos}/rubric-definitions": {
            "items": [{"id": "rub-1", "definition_digest": rubric_digest}]
        },
        f"{staff}/candidates?include_archived=true": {"items": [{"id": cand}]},
        f"{staff}/candidates/{cand}": {"id": cand, "revision": 2},
        f"{staff}/candidates/{cand}/history": {"items": []},
        f"{staff}/candidates/{cand}/pdfs?revision=2": {"items": [{"document_id": doc}]},
        f"{staff}/candidates/{cand}/pdfs/{doc}/extraction/facts?revision=2": {
            "document_id": doc,
            "version_number": 1,
            "content_digest": "f" * 64,
            "definition_digest": parser_digest,
            "facts": [
                {
                    "item": 1,
                    "assertion": {"kind": "quantity", "quote": quote},
                    "history": [],
                }
            ],
        },
        f"{staff}/applications": {"items": [{"id": app}]},
        f"{staff}/applications/{app}/history": {"items": []},
    }


def _write_record(tmp_path: Path, responses: dict[str, Any]) -> Path:
    before_api = _FakeApi(responses, pre_extracted=True)
    record = tmp_path / "record.json"
    record.write_text(
        json.dumps(upgrade_data.read(cast(dev_seed.Api, before_api)), ensure_ascii=False),
        encoding="utf-8",
    )
    return record


def test_check_reextracts_before_reading_facts_and_ignores_only_facts_definition_digest(
    tmp_path: Path,
) -> None:
    record = _write_record(tmp_path, _snapshot(parser_digest="1" * 64, rubric_digest="a" * 64))
    after_api = _FakeApi(_snapshot(parser_digest="2" * 64, rubric_digest="a" * 64))

    upgrade_data.check(cast(dev_seed.Api, after_api), record)

    extract_call = ("POST", "/staff/v1/candidates/cand-1/pdfs/doc-1/extraction?revision=2")
    facts_call = ("GET", "/staff/v1/candidates/cand-1/pdfs/doc-1/extraction/facts?revision=2")
    assert extract_call in after_api.calls
    assert facts_call in after_api.calls
    assert after_api.calls.index(extract_call) < after_api.calls.index(facts_call)


def test_check_rejects_changed_extracted_fact_even_when_definition_digest_differs(
    tmp_path: Path,
) -> None:
    record = _write_record(tmp_path, _snapshot(parser_digest="1" * 64, quote="3 years Python"))
    after_api = _FakeApi(_snapshot(parser_digest="2" * 64, quote="4 years Python"))

    with pytest.raises(SystemExit, match="DATA_CHANGED"):
        upgrade_data.check(cast(dev_seed.Api, after_api), record)


def test_check_rejects_changed_rubric_definition_digest(tmp_path: Path) -> None:
    record = _write_record(tmp_path, _snapshot(parser_digest="1" * 64, rubric_digest="a" * 64))
    after_api = _FakeApi(_snapshot(parser_digest="2" * 64, rubric_digest="b" * 64))

    with pytest.raises(SystemExit, match="rubric-definitions.*definition_digest"):
        upgrade_data.check(cast(dev_seed.Api, after_api), record)


def test_check_fails_when_reextraction_is_not_ready(tmp_path: Path) -> None:
    record = _write_record(tmp_path, _snapshot())
    after_api = _FakeApi(_snapshot(), extraction_state="failed")

    with pytest.raises(SystemExit, match="EXTRACTION_NOT_READY"):
        upgrade_data.check(cast(dev_seed.Api, after_api), record)
