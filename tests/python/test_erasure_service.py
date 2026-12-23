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
from cv_api.erasure import MAINTENANCE_PASSES, Erasure
from cv_foundation.erasure_contracts import ErasureDueItem
from cv_foundation.settings import Component, Profile, load_settings
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[2]


class FakeTx:
    def __init__(self, statuses: list[str], due: list[dict[str, Any]] | None = None) -> None:
        self.statuses = statuses
        self.due = [] if due is None else due
        self.requests: list[UUID] = []
        self.statements: list[str] = []

    def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
        self.statements.append(statement)
        if "candidate_erase_v1" in statement:
            self.requests = [uuid4() for _ in self.statuses]
            value: Any = {"candidate_id": str(parameters[0]), "requests": self.requests}
        elif "erasure_status_v1" in statement:
            value = [
                {"id": str(request), "status": status}
                for request, status in zip(self.requests, self.statuses, strict=True)
            ]
        elif "erasure_due_v1" in statement:
            value = {"items": self.due, "files_pending": 0}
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

    @contextmanager
    def transaction(self, proof: str) -> Iterator[Any]:
        assert proof == "proof"
        yield self.tx


def test_an_erasure_runs_maintenance_until_nothing_is_left() -> None:
    documents = FakeDocuments([2, 1, 0])
    receipt = Service(FakeTx(["verified", "database_purged"]), documents).erase("proof", uuid4())
    assert documents.calls == 3
    assert receipt.complete is True
    assert [state.status for state in receipt.requests] == ["verified", "database_purged"]


def test_files_left_pending_make_the_receipt_incomplete() -> None:
    for documents in (
        FakeDocuments([DocumentError("STORAGE_UNAVAILABLE")]),
        None,
        FakeDocuments([]),  # never finishes: stops after MAINTENANCE_PASSES
    ):
        receipt = Service(FakeTx(["files_pending"]), documents).erase("proof", uuid4())
        assert receipt.complete is False
    assert documents is not None and documents.calls == MAINTENANCE_PASSES


def test_the_due_list_finishes_earlier_maintenance_first() -> None:
    documents = FakeDocuments([1, 0])
    tx = FakeTx([])
    due = Service(tx, documents).due("proof")
    assert documents.calls == 2
    assert (due.items, due.files_pending) == ([], 0)
    assert tx.statements == ["SELECT cv.erasure_due_v1(%s)"]


def test_the_due_list_reports_openable_and_requires_a_strict_boolean() -> None:
    openable_id, closed_id = uuid4(), uuid4()
    ended_at = "2026-12-01T00:00:00+00:00"
    raw_items: list[dict[str, Any]] = [
        {
            "candidate_id": str(openable_id),
            "consent_status": "expired",
            "consent_ended_at": ended_at,
            "applications": 1,
            "positions": ["Kỹ sư Backend"],
            "erasure_allowed": True,
            "openable": True,
        },
        {
            "candidate_id": str(closed_id),
            "consent_status": "expired",
            "consent_ended_at": ended_at,
            "applications": 0,
            "positions": [],
            "erasure_allowed": True,
            "openable": False,
        },
    ]
    due = Service(FakeTx([], due=raw_items), FakeDocuments([0])).due("proof")
    assert [(item.candidate_id, item.consent_status, item.openable) for item in due.items] == [
        (openable_id, "expired", True),
        (closed_id, "expired", False),
    ]

    missing = {k: v for k, v in raw_items[0].items() if k != "openable"}
    with pytest.raises(ValidationError):
        ErasureDueItem.model_validate(missing)
    for bad in (1, 0, "true", None):
        with pytest.raises(ValidationError):
            ErasureDueItem.model_validate({**missing, "openable": bad})


def test_the_api_serves_the_erasure_operations() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    live = create_app(settings).openapi()
    paths = live["paths"]
    assert paths["/staff/v1/erasure/due"]["get"]["operationId"] == "listErasureDue"
    erase = paths["/staff/v1/candidates/{candidate_id}/erasure"]
    assert set(erase) == {"post"} and erase["post"]["operationId"] == "eraseCandidate"
    due_item = live["components"]["schemas"]["ErasureDueItem"]
    assert due_item["properties"]["openable"]["type"] == "boolean"
    assert "openable" in due_item["required"]
    schema = json.loads((ROOT / "contracts/generated/staff.openapi.json").read_bytes())
    assert {"ErasureDue", "ErasureReceipt"} <= set(schema["components"]["schemas"])


def test_a_committed_erasure_always_answers_with_a_receipt() -> None:
    # The status read fails after the erasure committed: still a receipt, files pending.
    class Unreadable(FakeTx):
        def execute(self, statement: str, parameters: tuple[Any, ...]) -> Any:
            if "erasure_status_v1" in statement:
                raise RuntimeError("database went away")
            return super().execute(statement, parameters)

    tx = Unreadable(["verified"])
    receipt = Service(tx, FakeDocuments([0])).erase("proof", uuid4())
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
    from cv_foundation.database import PersistenceError

    class Refusing:
        def __init__(self, error: PersistenceError) -> None:
            self.error = error

        @manager
        def staff(self, proof: str) -> Iterator[Any]:
            raise self.error
            yield

    def refused(error: PersistenceError) -> tuple[int, str]:
        try:
            with Erasure(cast(Any, Refusing(error)), None).transaction("proof"):
                raise AssertionError("unreachable")
        except IntegrityError as raised:
            return raised.status, str(raised.record["code"])

    # Raised under SQLSTATE 42501: the reason is in `detail`.
    assert refused(PersistenceError("ACCESS_DENIED", "ERASURE_AUTH_REVOKED")) == (
        409,
        "ERASURE_AUTH_REVOKED",
    )
    assert refused(PersistenceError("ERASURE_POLICY_REQUIRED")) == (
        409,
        "ERASURE_POLICY_REQUIRED",
    )
    assert refused(PersistenceError("ACCESS_DENIED", "ACCESS_DENIED")) == (
        403,
        "STAFF_ACCESS_DENIED",
    )
