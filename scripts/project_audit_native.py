"""Owned synthetic native fixture: hold one real post-commit company response.
Only test harness/configuration is wrapped; authentication, SQL and app code are real.
"""

from __future__ import annotations

import asyncio
import json
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path.cwd()))
sys.path.insert(0, str(Path.cwd() / "tests/auth"))
import conftest
import pytest
from cv_api.app import create_app
from cv_foundation.settings import Settings

import scripts.phase10_ui as ui
from scripts.verification.core import encoded, fail, read_json, sha
from scripts.verification.storage import Child

child = Child.from_environment()
run_name = child.folder.relative_to(child.root).as_posix()
directory = (
    child.root / ".local/phase10-ui" / child.folder.name / child.context["namespace"].split("/")[1]
)
state: dict[str, Any] = {"posts": [], "held": None, "released": False, "native_http_read": None}
child.publish("native-fixture-source.py.txt", Path(__file__).read_bytes())
original_workspace = conftest.make_workspace
original_app = create_app


@contextmanager
def workspace(*args: Any, **kwargs: Any) -> Iterator[Any]:
    with original_workspace(*args, **kwargs) as w:
        raw = w.settings.model_dump(mode="json")
        raw["network"]["request_timeout_ms"] = 60000
        w.settings = Settings.model_validate(raw)
        child.json(
            "native-test-configuration.json",
            {
                "request_timeout_ms": 60000,
                "hold_deadline_seconds": 50,
                "reason": "Bounded test-only time for actual native pending/Escape observation; "
                "no production configuration or security change.",
            },
        )
        try:
            yield w
        finally:
            observations: Any = []
            if state["held"]:
                name = state["held"]["company"]["name"]
                with w.connect() as db:
                    data = db.execute(
                        "SELECT id::text,name,revision FROM cv.company WHERE name=%s ORDER BY id",
                        (name,),
                    ).fetchall()
                fixture = read_json(directory / "private.json")
                response = w.client.get(
                    "/staff/v1/companies",
                    headers={"Authorization": "Bearer " + fixture["admin_token"]},
                    params={"purpose_id": fixture["purpose"], "q": name},
                )
                observations = {
                    "sql_rows": data,
                    "http_asgi_read_status": response.status_code,
                    "http_asgi_read": response.json(),
                    "held": state["held"],
                    "post_observations": state["posts"],
                    "released": state["released"],
                    "native_http_read": state["native_http_read"],
                }
                child.json("native-company-readback.json", observations)
                fail(
                    "NATIVE_COMPANY_DUPLICATE_OR_MISSING",
                    len(data) == 1
                    and len(state["posts"]) == 1
                    and response.status_code == 200
                    and state["released"]
                    and state["native_http_read"] is not None,
                )
            else:
                child.json(
                    "native-company-readback.json",
                    {"observations": [], "required_company_workflow_completed": False},
                )
                fail("NATIVE_COMPANY_WORKFLOW_MISSING", False)


def app(settings: Settings) -> Any:
    actual = original_app(settings)

    async def instrument(scope: Any, receive: Any, send: Any) -> None:
        method, path = scope.get("method"), scope.get("path", "")
        post = scope.get("type") == "http" and method == "POST" and path == "/staff/v1/companies"
        detail = (
            scope.get("type") == "http"
            and method == "GET"
            and state["held"] is not None
            and path == "/staff/v1/companies/" + state["held"]["company"]["id"]
        )
        if not post and not detail:
            await actual(scope, receive, send)
            return
        messages: list[Any] = []
        payload = b""
        status: int | None = None

        async def capture(message: Any) -> None:
            nonlocal payload, status
            messages.append(message)
            if message["type"] == "http.response.start":
                status = message["status"]
            if message["type"] != "http.response.body":
                return
            payload += message.get("body", b"")
            if message.get("more_body", False):
                return
            value = json.loads(payload) if payload else None
            if post:
                if not isinstance(value, dict):
                    raise ValueError("NATIVE_COMPANY_RESPONSE_MISSING")
                headers = dict(scope["headers"])
                key = headers.get(b"idempotency-key", b"")
                state["posts"].append({"status": status, "key_sha256": sha(key)})
                if status == 201 and state["held"] is None:
                    fail(
                        "NATIVE_SYNTHETIC_COMPANY_REQUIRED",
                        value["company"]["name"].startswith("SYNTHETIC"),
                    )
                    state["held"] = value
                    info = {
                        "run": run_name,
                        "status": status,
                        "key_sha256": sha(key),
                        "company": value["company"],
                        "phase": "Real API command committed before response delivery.",
                    }
                    with (directory / "company-held.json").open("xb") as stream:
                        stream.write(encoded(info))
                    child.json("native-company-held.json", info)
                    deadline = time.monotonic() + 50
                    marker = directory / "company-release.json"
                    while not marker.exists():
                        fail("NATIVE_COMPANY_HOLD_DEADLINE", time.monotonic() < deadline)
                        await asyncio.sleep(0.1)
                    fail(
                        "NATIVE_COMPANY_RELEASE_INVALID",
                        read_json(marker) == {"run": run_name, "release": True},
                    )
                    state["released"] = True
            elif status == 200:
                state["native_http_read"] = {"status": status, "path": path, "company": value}
            for item in messages:
                await send(item)

        await actual(scope, receive, capture)

    return instrument


conftest.make_workspace = workspace
pytest.MonkeyPatch().setattr(ui, "create_app", app)
raise SystemExit(ui.main())
