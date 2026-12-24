"""A failing or slow item must not kill the worker's consumer."""

import asyncio
from dataclasses import dataclass, field
from typing import Any, cast
from uuid import UUID, uuid4

from cv_foundation.contracts import ApprovedInputManifest
from cv_worker.interfaces import BoundedWorker


@dataclass
class Item:
    # The runner below only reads the manifest to decide how to behave.
    manifest: ApprovedInputManifest
    task_id: UUID = field(default_factory=uuid4)
    cancelled: asyncio.Event = field(default_factory=asyncio.Event)


def item(behaviour: str) -> Item:
    return Item(cast(ApprovedInputManifest, behaviour))


class Runner:
    def __init__(self) -> None:
        self.completed: list[str] = []

    async def execute(self, manifest: Any, cancelled: asyncio.Event) -> None:
        if manifest == "fail":
            raise ValueError("SYNTHETIC_FAILURE")
        if manifest == "slow":
            await asyncio.sleep(1)
        self.completed.append(manifest)


def test_consumer_survives_failure_and_timeout() -> None:
    async def scenario() -> None:
        worker = BoundedWorker(queue_size=8, concurrency=1, timeout_ms=50)
        runner = Runner()
        worker.runner = runner
        await worker.start()
        failing, slow, ok = item("fail"), item("slow"), item("ok")
        for entry in (failing, slow, ok):
            worker.admit(entry)
        await asyncio.wait_for(worker.queue.join(), timeout=5)
        assert failing.cancelled.is_set()
        assert slow.cancelled.is_set()
        assert not ok.cancelled.is_set()
        assert worker.failures == 2
        assert runner.completed == ["ok"]
        assert not worker.tasks[0].done()
        await worker.stop()

    asyncio.run(scenario())


def test_worker_app_closes_database_on_shutdown(monkeypatch: Any) -> None:
    from pathlib import Path

    from cv_foundation.settings import Component, Profile, load_settings
    from cv_worker import app as worker_app
    from fastapi.testclient import TestClient

    closed = False

    class FakeDatabase:
        def ready(self) -> bool:
            return False

        def close(self) -> None:
            nonlocal closed
            closed = True

    settings = load_settings(Path("infra/config/test.json"), Profile.TEST, Component.WORKER)
    monkeypatch.setattr(worker_app, "configured_database", lambda _settings: FakeDatabase())
    with TestClient(worker_app.create_app(settings)) as client:
        assert client.get("/live").status_code == 200
        assert not closed
    assert closed
