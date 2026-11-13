"""Legacy receipts are read-only; new writes need the run-owned adapter."""

from pathlib import Path

import pytest

from scripts.evidence_records import verify_json_evidence, write_json_evidence
from scripts.verification.core import EvidenceError, encoded


def test_old_writer_cannot_replace_a_receipt(tmp_path: Path) -> None:
    target = tmp_path / "plans.json"
    original = encoded({"state": "dated"})
    target.write_bytes(original)
    with pytest.raises(EvidenceError, match="LEGACY_EVIDENCE_PATH_RETIRED"):
        write_json_evidence(target, {"state": "replacement"})
    assert target.read_bytes() == original


def test_identical_legacy_verification_writes_nothing(tmp_path: Path) -> None:
    target = tmp_path / "plans.json"
    target.write_bytes(encoded({"state": "same"}))
    before = target.stat().st_mtime_ns
    verify_json_evidence(target, {"state": "same"})
    assert target.stat().st_mtime_ns == before
    assert [p.name for p in tmp_path.iterdir()] == ["plans.json"]


def test_corrupt_legacy_receipt_is_never_repaired_in_place(tmp_path: Path) -> None:
    target = tmp_path / "plans.json"
    target.write_bytes(b"corrupt prior receipt")
    with pytest.raises(EvidenceError, match="EVIDENCE_CONTENT_MISMATCH"):
        verify_json_evidence(target, {"state": "new"})
    assert target.read_bytes() == b"corrupt prior receipt"
