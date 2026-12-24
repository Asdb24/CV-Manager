"""Records what an installed copy holds, to show that an upgrade keeps it.

    python -m scripts.upgrade_data create --data <data folder> --record <file>
    python -m scripts.upgrade_data check --data <data folder> --record <file>

Run by tests/installer-upgrade.ps1 while the application is open. Signs in as the first-run
administrator of tests/installer-smoke.ps1 (`quantri`, password in CV_SMOKE_PASSWORD).
`create` enters one synthetic recruitment (scripts/dev_seed.py) and writes down everything the
API then answers about it, with the digest of every CV file. `check` reads it all again: a
later version may answer more fields, but none of the recorded ones may differ.
"""

from __future__ import annotations

import argparse
import json
import os
from collections.abc import Iterator
from hashlib import sha256
from pathlib import Path
from typing import Any

from cv_foundation.settings import Resources

from scripts import dev_seed

ROOT = Path(__file__).resolve().parents[1]
LOGIN = "quantri"
# What the running version works out on each read: its limits and its opinion of a rubric.
NOT_DATA = frozenset({"constraints", "bounds", "quality"})


def connect(data: Path) -> dev_seed.Api:
    network = json.loads((ROOT / "infra/config/standalone.json").read_text(encoding="utf-8"))[
        "network"
    ]
    port = json.loads((data / "state.json").read_text(encoding="utf-8"))["api"]
    api = dev_seed.Api(f"http://127.0.0.1:{port}", network["request_timeout_ms"] / 1000)
    instance = api.call("GET", "/auth/v1/instance")["instance_id"]
    api.login(instance, LOGIN, os.environ["CV_SMOKE_PASSWORD"])
    return api


def stored(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: stored(item) for key, item in value.items() if key not in NOT_DATA}
    if isinstance(value, list):
        return [stored(item) for item in value]
    return value


def read(api: dev_seed.Api) -> dict[str, Any]:
    """Every answer by its address; a CV file by its digest."""
    answers: dict[str, Any] = {}

    def get(path: str) -> Any:
        answers[path] = stored(api.call("GET", path))
        return answers[path]

    def items(path: str) -> list[dict[str, Any]]:
        page: list[dict[str, Any]] = get(path)["items"]
        return page

    staff = "/staff/v1"
    for company in items(f"{staff}/companies?include_archived=true"):
        positions = f"{staff}/companies/{company['id']}/positions"
        for position in items(f"{positions}?include_archived=true"):
            for part in ("", "/jd-versions", "/job-source-versions", "/rubric-definitions"):
                get(f"{positions}/{position['id']}{part}")
    for candidate in items(f"{staff}/candidates?include_archived=true"):
        path = f"{staff}/candidates/{candidate['id']}"
        revision = get(path)["revision"]
        get(f"{path}/history")
        for document in items(f"{path}/pdfs?revision={revision}"):
            file = f"{path}/pdfs/{document['document_id']}"
            get(f"{file}/extraction/facts?revision={revision}")
            content = api.client.get(
                f"{file}/content?revision={revision}",
                headers={"Authorization": "Bearer " + api.token},
            )
            content.raise_for_status()
            answers[f"{file}/content"] = sha256(content.content).hexdigest()
    for application in items(f"{staff}/applications"):
        get(f"{staff}/applications/{application['id']}/history")
    return answers


def lost(before: Any, after: Any, where: str = "") -> Iterator[str]:
    """Where `after` no longer says what `before` said."""
    if isinstance(before, dict) and isinstance(after, dict):
        for key, value in before.items():
            if key in after:
                yield from lost(value, after[key], f"{where} {key}")
            else:
                yield f"{where} {key}"
    elif isinstance(before, list) and isinstance(after, list) and len(before) == len(after):
        for index, (one, other) in enumerate(zip(before, after, strict=True)):
            yield from lost(one, other, f"{where} [{index}]")
    elif before != after:
        yield where


def create(api: dev_seed.Api, record: Path) -> None:
    config = json.loads((ROOT / "infra/config/standalone.json").read_text(encoding="utf-8"))
    dev_seed.seed(
        api, Resources.model_validate(config["resources"]), record.with_suffix(".seed.json")
    )
    record.write_text(json.dumps(read(api), ensure_ascii=False, indent=1), encoding="utf-8")


def check(api: dev_seed.Api, record: Path) -> None:
    before = json.loads(record.read_text(encoding="utf-8"))
    if missing := list(lost(before, read(api))):
        raise SystemExit("DATA_CHANGED:\n" + "\n".join(missing))


def main(arguments: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("create", "check"))
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--record", type=Path, required=True)
    options = parser.parse_args(arguments)
    api = connect(options.data)
    try:
        (create if options.action == "create" else check)(api, options.record)
    finally:
        api.call("POST", "/auth/v1/logout")
    answers = json.loads(options.record.read_text(encoding="utf-8"))
    files = sum(path.endswith("/content") for path in answers)
    print(f"DATA_{options.action.upper()}: {len(answers)} answers, {files} CV files", flush=True)


if __name__ == "__main__":
    main()
