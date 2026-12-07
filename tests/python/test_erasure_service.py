"""Admin erasure service: maintenance after an erasure, the receipt, and the API surface."""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

from cv_api.app import create_app
from cv_api.documents import DocumentError
from cv_api.erasure import MAINTENANCE_PASSES, Erasure
from cv_foundation.settings import Component, Profile, load_settings

ROOT = Path(__file__).resolve().parents[2]


class FakeTx:
    def __init__(self, statuses: list[str]) -> None:
        self.statuses = statuses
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
            value = {"items": [], "files_pending": 0}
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


def test_the_api_serves_the_erasure_operations() -> None:
    settings = load_settings(ROOT / "infra/config/test.json", Profile.TEST, Component.API)
    paths = create_app(settings).openapi()["paths"]
    assert paths["/staff/v1/erasure/due"]["get"]["operationId"] == "listErasureDue"
    erase = paths["/staff/v1/candidates/{candidate_id}/erasure"]
    assert set(erase) == {"post"} and erase["post"]["operationId"] == "eraseCandidate"
    schema = json.loads((ROOT / "contracts/generated/staff.openapi.json").read_bytes())
    assert {"ErasureDue", "ErasureReceipt"} <= set(schema["components"]["schemas"])
