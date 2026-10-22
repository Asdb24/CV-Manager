"""Reproduce typed text at frozen predecessors through authenticated restricted commands."""

from __future__ import annotations

import sys
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from scripts.verification.core import EvidenceError, fail, read_json
from scripts.verification.storage import Child


def main() -> None:
    child = Child.from_environment()
    root = child.root
    sys.path.insert(0, str(root / "tests/auth"))
    from conftest import make_workspace
    from test_companies import company_authority
    from test_rubric_sql_structure import command
    from test_rubrics import body, setup_job

    spec = read_json(root / read_json(child.folder / "run.json")["requirements_path"])
    config = pytest.Config.fromdictargs({"database_config": spec["database_config"]}, [])
    observations = []
    for head in ["0030_rubric_feature_guard", "0031_rubric_json_structure"]:
        for kind in ["definition", "source"]:
            for label, char in [("control", "\x01"), ("format", "\u202e")]:
                private = child.scratch(f"fixtures/{head}-{kind}-{label}")
                private.mkdir(parents=True, exist_ok=False)
                with (
                    pytest.MonkeyPatch.context() as patch,
                    make_workspace(config, patch, "local", private, migration_revision=head) as w,
                ):
                    a = company_authority(w)
                    c, p, j, s = setup_job(w, a)
                    title = "SYNTHETIC" + char + "title"
                    if kind == "definition":
                        data = body(a, p, j, s)
                        data.update(
                            status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"]
                        )
                        data["definition"]["title"] = title
                        suffix = "rubric-definitions"
                    else:
                        data = {
                            "purpose_id": a.purpose,
                            "expected_revision": p["revision"],
                            "previous_id": s["id"],
                            "status": "approved",
                            "title": title,
                            "content": s["content"],
                            "provenance": s["provenance"],
                            "license": s["license"],
                        }
                        suffix = "job-source-versions"
                    path = f"/staff/v1/companies/{c}/positions/{p['id']}/{suffix}"
                    post = w.client.post(path, headers=a.headers(), json=data)
                    saved = command(w, a, c, p, data, uuid4(), kind=kind)
                    with w.connect() as db:
                        if kind == "definition":
                            row = db.execute(
                                "SELECT status,definition FROM cv.rubric_definition WHERE id=%s",
                                (saved["result_id"],),
                            ).fetchone()
                        else:
                            row = db.execute(
                                "SELECT status,to_jsonb(s) FROM cv.job_source_version s "
                                "WHERE id=%s",
                                (saved["result_id"],),
                            ).fetchone()
                    if row is None:
                        raise EvidenceError("RSQL_TEXT_PREDECESSOR_ROW_MISSING")
                    read = TestClient(w.client.app, raise_server_exceptions=False).get(
                        path, headers=a.headers(), params={"purpose_id": a.purpose}
                    )
                    fail(
                        "RSQL_TEXT_PREDECESSOR_NOT_OBSERVED",
                        row[0] == "approved"
                        and row[1]["title"] == title
                        and post.status_code == 422
                        and read.status_code == (500 if kind == "definition" else 200),
                    )
                    observations.append(
                        {
                            "head": head,
                            "kind": kind,
                            "case": label,
                            "codepoint": ord(char),
                            "role": saved["observed_runtime_role"],
                            "result": saved,
                            "http_post": post.status_code,
                            "history_status": read.status_code,
                            "persisted_status": row[0],
                            "persisted": row[1],
                        }
                    )
    child.json(
        "text-predecessor-observations.json", {"synthetic_only": True, "observations": observations}
    )
    print("TEXT_PREDECESSORS_OBSERVED: eight fixtures; source history200, definition history500")


if __name__ == "__main__":
    main()
