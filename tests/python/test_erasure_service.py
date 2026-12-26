"""Admin erasure service: maintenance after an erasure, the receipt, and the API surface."""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from cv_api.app import create_app
from cv_api.documents import DocumentError
from cv_api.erasure import MAINTENANCE_PASSES, STATUS_BATCH, Erasure
from cv_api.erasure_routes import validation_record as erasure_validation
from cv_foundation.database import PersistenceError
from cv_foundation.erasure_contracts import CandidateErase, ErasureDue, ErasureDueItem
from cv_foundation.settings import Component, Profile, load_settings
from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[2]


class FakeTx:
    def __init__(
        self,
        statuses: list[str],
        due: list[dict[str, Any]] | None = None,
        total: int | None = None,
    ) -> None:
        self.statuses = statuses
        self.due = [] if due is None else due
        self.total = len(self.due) if total is None else total
        self.requests: list[UUID] = []
        self.statements: list[str] = []
        self.parameters: list[tuple[Any, ...]] = []

    def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
        self.statements.append(statement)
        self.parameters.append(parameters)
        if "candidate_only_in_companies_v1" in statement:
            value: Any = True
        elif "candidate_erase_v2" in statement:
            self.requests = [uuid4() for _ in self.statuses]
            value = {"candidate_id": str(parameters[0]), "requests": self.requests}
        elif "erasure_status_v1" in statement:
            batch = parameters[0]
            if not 1 <= len(batch) <= STATUS_BATCH:
                raise PersistenceError("ERASURE_INPUT_INVALID")
            by_id = dict(zip(self.requests, self.statuses, strict=True))
            value = [{"id": str(request), "status": by_id[request]} for request in batch]
        elif "erasure_due_v1" in statement:
            value = {"items": self.due, "total": self.total, "files_pending": 0}
        else:
            raise AssertionError(statement)
        return SimpleNamespace(fetchone=lambda: (value,))


class FakeDocuments:
    def __init__(self, passes: list[int | Exception]) -> None:
        self.passes = list(passes)
        self.calls = 0

    def reconcile(self, proof: str) -> int:
        assert proof == "proof"
        self.calls += 1
        result = self.passes.pop(0) if self.passes else 1
        if isinstance(result, Exception):
            raise result
        return result


class Service(Erasure):
    def __init__(self, tx: FakeTx, documents: FakeDocuments | None) -> None:
        super().__init__(cast(Any, None), cast(Any, documents))
        self.tx = tx
        self.transactions = 0

    @contextmanager
    def transaction(self, proof: str) -> Iterator[Any]:
        assert proof == "proof"
        self.transactions += 1
        yield self.tx


def test_an_erasure_runs_maintenance_until_nothing_is_left() -> None:
    documents = FakeDocuments([2, 1, 0])
    candidate = uuid4()
    tx = FakeTx(["verified", "database_purged"])
    receipt = Service(tx, documents).erase("proof", candidate, 3)
    assert documents.calls == 3
    assert receipt.complete is True
    assert tx.parameters[0] == (candidate, 3)
    assert [state.status for state in receipt.requests] == ["verified", "database_purged"]


def test_files_left_pending_make_the_receipt_incomplete() -> None:
    for documents in (
        FakeDocuments([DocumentError("STORAGE_UNAVAILABLE")]),
        None,
        FakeDocuments([]),  # never finishes: stops after MAINTENANCE_PASSES
    ):
        receipt = Service(FakeTx(["files_pending"]), documents).erase("proof", uuid4(), 1)
        assert receipt.complete is False
    assert documents is not None and documents.calls == MAINTENANCE_PASSES


def test_the_due_list_finishes_earlier_maintenance_first() -> None:
    documents = FakeDocuments([1, 0])
    tx = FakeTx([])
    due = Service(tx, documents).due("proof")
    assert documents.calls == 2
    assert (due.items, due.total, due.files_pending) == ([], 0, 0)
    assert tx.statements == ["SELECT cv.erasure_due_v1(%s)"]


def test_the_due_list_reports_openable_and_requires_a_strict_boolean() -> None:
    openable_id, closed_id = uuid4(), uuid4()
    ended_at = "2026-12-01T00:00:00+00:00"
    raw_items: list[dict[str, Any]] = [
        {
            "candidate_id": str(openable_id),
            "revision": 2,
            "consent_status": "expired",
            "consent_ended_at": ended_at,
            "applications": 1,
            "positions": ["Kỹ sư Backend"],
            "erasure_allowed": True,
            "openable": True,
        },
        {
            "candidate_id": str(closed_id),
            "revision": 1,
            "consent_status": "expired",
            "consent_ended_at": ended_at,
            "applications": 0,
            "positions": [],
            "erasure_allowed": True,
            "openable": False,
        },
    ]
    due = Service(FakeTx([], due=raw_items, total=250), FakeDocuments([0])).due("proof")
    assert due.total == 250
    assert [
        (item.candidate_id, item.revision, item.consent_status, item.openable) for item in due.items
    ] == [
        (openable_id, 2, "expired", True),
        (closed_id, 1, "expired", False),
    ]

    with pytest.raises(ValidationError):
        ErasureDue.model_validate({"items": raw_items, "files_pending": 0})
    with pytest.raises(ValidationError, match="ERASURE_TOTAL_INCONSISTENT"):
        ErasureDue.model_validate({"items": raw_items, "total": 1, "files_pending": 0})
    for bad_total in (-1, "2", True, 2.5, None):
        with pytest.raises(ValidationError):
            ErasureDue.model_validate({"items": [], "total": bad_total, "files_pending": 0})

    missing = {k: v for k, v in raw_items[0].items() if k != "openable"}
    with pytest.raises(ValidationError):
        ErasureDueItem.model_validate(missing)
    for bad in (1, 0, "true", None):
        with pytest.raises(ValidationError):
            ErasureDueItem.model_validate({**missing, "openable": bad})

    missing_rev = {k: v for k, v in raw_items[0].items() if k != "revision"}
    with pytest.raises(ValidationError):
        ErasureDueItem.model_validate(missing_rev)
    for bad_rev in (0, -1, "1", True, 1.5, None):
        with pytest.raises(ValidationError):
            ErasureDueItem.model_validate({**missing_rev, "revision": bad_rev})
        with pytest.raises(ValidationError):
            CandidateErase.model_validate({"expected_revision": bad_rev})
    with pytest.raises(ValidationError):
        CandidateErase.model_validate({})
    with pytest.raises(ValidationError):
        CandidateErase.model_validate({"expected_revision": 1, "extra": True})
    assert CandidateErase.model_validate({"expected_revision": 4}).expected_revision == 4


def test_the_api_serves_the_erasure_operations() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    live = create_app(settings).openapi()
    paths = live["paths"]
    assert paths["/staff/v1/erasure/due"]["get"]["operationId"] == "listErasureDue"
    erase = paths["/staff/v1/candidates/{candidate_id}/erasure"]
    assert set(erase) == {"post"} and erase["post"]["operationId"] == "eraseCandidate"
    assert erase["post"]["requestBody"]["required"] is True
    due_schema = live["components"]["schemas"]["ErasureDue"]
    assert due_schema["properties"]["total"]["type"] == "integer"
    assert "total" in due_schema["required"]
    due_item = live["components"]["schemas"]["ErasureDueItem"]
    assert due_item["properties"]["openable"]["type"] == "boolean"
    assert due_item["properties"]["revision"]["type"] == "integer"
    assert {"openable", "revision"} <= set(due_item["required"])
    erase_body = live["components"]["schemas"]["CandidateErase"]
    assert erase_body["properties"]["expected_revision"]["type"] == "integer"
    assert "expected_revision" in erase_body["required"]
    schema = json.loads((ROOT / "contracts/generated/staff.openapi.json").read_bytes())
    assert {"ErasureDue", "ErasureReceipt"} <= set(schema["components"]["schemas"])

    routes = APIRouter()
    routes.add_api_route(
        "/synthetic", lambda: None, methods=["POST"], operation_id="eraseCandidate"
    )
    routes.add_api_route("/due", lambda: None, methods=["GET"], operation_id="listErasureDue")
    projected = erasure_validation(
        routes.routes[0],
        RequestValidationError([{"type": "missing", "loc": ("body", "expected_revision")}]),
    )
    assert projected == {
        "code": "ERASURE_INPUT_INVALID",
        "message": "Yêu cầu xóa dữ liệu không hợp lệ.",
    }
    assert erasure_validation(routes.routes[1], RequestValidationError([])) is None
    assert erasure_validation(object(), RequestValidationError([])) is None


def test_a_committed_erasure_always_answers_with_a_receipt() -> None:
    # The status read fails after the erasure committed: still a receipt, files pending.
    class Unreadable(FakeTx):
        def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
            if "erasure_status_v1" in statement:
                raise RuntimeError("database went away")
            return super().execute(statement, parameters)

    tx = Unreadable(["verified"])
    receipt = Service(tx, FakeDocuments([0])).erase("proof", uuid4(), 1)
    assert receipt.complete is False
    assert [(state.id, state.status) for state in receipt.requests] == [
        (tx.requests[0], "files_pending")
    ]


def test_maintenance_stops_at_its_time_budget(monkeypatch: Any) -> None:
    import cv_api.erasure as module

    clock = iter([0.0, 0.0, module.MAINTENANCE_BUDGET_S + 1])
    monkeypatch.setattr("cv_api.erasure.time.monotonic", lambda: next(clock))
    documents = FakeDocuments([])
    assert Service(FakeTx([]), documents).maintain("proof") is False
    assert documents.calls == 2


def test_a_policy_refusal_is_told_as_one_not_as_missing_admin_rights() -> None:
    from contextlib import contextmanager as manager

    from cv_api.integrity import IntegrityError

    class Refusing:
        def __init__(self, error: PersistenceError) -> None:
            self.error = error

        @manager
        def staff(self, proof: str) -> Iterator[Any]:
            raise self.error
            yield

    def refused(error: PersistenceError) -> tuple[int, str, str]:
        try:
            with Erasure(cast(Any, Refusing(error)), None).transaction("proof"):
                raise AssertionError("unreachable")
        except IntegrityError as raised:
            return raised.status, str(raised.record["code"]), str(raised.record["message"])

    # Raised under SQLSTATE 42501: the reason is in `detail`.
    assert refused(PersistenceError("ACCESS_DENIED", "ERASURE_AUTH_REVOKED"))[:2] == (
        409,
        "ERASURE_AUTH_REVOKED",
    )
    assert refused(PersistenceError("ERASURE_POLICY_REQUIRED"))[:2] == (
        409,
        "ERASURE_POLICY_REQUIRED",
    )
    assert refused(PersistenceError("CANDIDATE_REVISION_CONFLICT")) == (
        409,
        "CANDIDATE_REVISION_CONFLICT",
        "Hồ sơ này vừa được thay đổi. Tải lại rồi xem lại trước khi xóa.",
    )
    assert refused(PersistenceError("ACCESS_DENIED", "ACCESS_DENIED"))[:2] == (
        403,
        "STAFF_ACCESS_DENIED",
    )


def test_a_candidate_leaving_with_companies_is_checked_in_the_erasing_transaction() -> None:
    candidate, companies = uuid4(), [uuid4(), uuid4()]
    tx = FakeTx(["verified"])
    Service(tx, FakeDocuments([0])).erase("proof", candidate, 3, companies)
    assert tx.statements[:2] == [
        "SELECT cv.candidate_only_in_companies_v1(%s,%s)",
        "SELECT cv.candidate_erase_v2(%s,%s)",
    ]
    assert tx.parameters[:2] == [(candidate, companies), (candidate, 3)]


def test_erasure_batches_status_reads_when_candidate_has_over_100_scopes() -> None:
    total = STATUS_BATCH + 1
    tx = FakeTx(["database_purged"] * total)
    service = Service(tx, FakeDocuments([0]))
    receipt = service.erase("proof", uuid4(), total)
    assert receipt.complete is True
    assert len(receipt.requests) == total
    assert all(state.status == "database_purged" for state in receipt.requests)
    status_batches = [
        len(params[0])
        for stmt, params in zip(tx.statements, tx.parameters, strict=True)
        if "erasure_status_v1" in stmt
    ]
    assert status_batches == [STATUS_BATCH, 1]
    assert service.transactions == 2
