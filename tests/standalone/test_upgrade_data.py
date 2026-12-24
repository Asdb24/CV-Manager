"""The data check of tests/installer-upgrade.ps1 against a running installation: what was
entered is read back whole, and a record that says otherwise is refused."""

from __future__ import annotations

import json
import secrets
from pathlib import Path

import pytest
from standalone_fixture import call, installed
from test_supervised_run import Supervised

from scripts import upgrade_data


def test_entered_data_is_recorded_and_found_again(monkeypatch: pytest.MonkeyPatch) -> None:
    password = secrets.token_urlsafe(24)
    monkeypatch.setenv("CV_SMOKE_PASSWORD", password)
    with installed() as installation:
        run = Supervised(installation)
        try:
            origin = run.expect("prepared")["api_origin"]
            run.expect("ready")
            run.send("PROOF")
            authority = run.expect("proof")["startup"]
            account = {
                "instance_id": call(origin, "/auth/v1/instance")[1]["instance_id"],
                "login_name": upgrade_data.LOGIN,
                "password": password,
                "agency_name": "Cơ quan thử nghiệm (dữ liệu tổng hợp)",
            }
            status, created = call(
                origin, "/auth/v1/bootstrap", account, X_Bootstrap_Authority=authority
            )
            assert status == 200, created
            check_record(installation.data, installation.data.parent / "record.json")
            run.send("STOP")
            run.expect("stopped")
        finally:
            if run.process.poll() is None:
                run.process.kill()


def check_record(data: Path, record: Path) -> None:
    def run(action: str) -> None:
        """As tests/installer-upgrade.ps1 calls it."""
        upgrade_data.main([action, "--data", str(data), "--record", str(record)])

    run("create")
    answers = json.loads(record.read_text(encoding="utf-8"))
    assert sum(path.endswith("/content") for path in answers) == 2
    for part in ("/rubric-definitions", "/jd-versions", "/job-source-versions", "/history"):
        assert any(path.endswith(part) and value["items"] for path, value in answers.items()), part
    run("check")

    companies = "/staff/v1/companies?include_archived=true"
    answers[companies]["items"][0]["name"] = "Tên khác"
    record.write_text(json.dumps(answers), encoding="utf-8")
    with pytest.raises(SystemExit, match=r"DATA_CHANGED:\n.*companies.*name$"):
        run("check")
