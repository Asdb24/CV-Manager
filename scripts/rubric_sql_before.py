"""Run independently observed predecessor defects in disposable synthetic databases."""

from __future__ import annotations

import sys
from uuid import UUID, uuid4

import pytest
from cv_api.authentication import Authentication
from cv_api.positions import Positions
from cv_foundation.database import configured_database
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from scripts.verification.core import EvidenceError, fail, read_json
from scripts.verification.storage import Child


def main() -> None:
    child = Child.from_environment()
    spec = read_json(child.root / read_json(child.folder / "run.json")["requirements_path"])
    sys.path.insert(0, str(child.root / "tests/auth"))
    from conftest import make_workspace
    from test_companies import company_authority
    from test_rubrics import body, setup_job

    config = pytest.Config.fromdictargs({"database_config": spec["database_config"]}, [])
    observations = []
    for case in [
        "control",
        "null_key",
        "mandatory_empty",
        "mandatory_kind_null",
        "mandatory_level_missing",
        "criterion_title_number",
        "engine_profile_number",
        "policy_fail_null",
    ]:
        directory = child.scratch("fixtures/" + case)
        directory.mkdir(parents=True, exist_ok=False)
        with (
            pytest.MonkeyPatch.context() as patch,
            make_workspace(
                config, patch, "local", directory, migration_revision="0030_rubric_feature_guard"
            ) as w,
        ):
            a = company_authority(w)
            c, p, j, s = setup_job(w, a)
            data = body(a, p, j, s)
            data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
            criterion = data["definition"]["criteria"][0]
            if case == "null_key":
                criterion["key"] = None
                data["reviewed_warnings"] = [None]
            elif case == "mandatory_empty":
                criterion["mandatory"] = {}
            elif case == "mandatory_kind_null":
                criterion["mandatory"] = {"kind": None}
            elif case == "mandatory_level_missing":
                criterion["mandatory"] = {"kind": "minimum_level"}
            elif case == "criterion_title_number":
                criterion["title"] = 123
            elif case == "engine_profile_number":
                data["definition"]["declared_engine"]["profile_reference"] = 123
            elif case == "policy_fail_null":
                data["definition"]["policy"]["mandatory_fail"] = None
            path = f"/staff/v1/companies/{c}/positions/{p['id']}/rubric-definitions"
            api_status = None
            if case != "control":
                api_status = w.client.post(path, headers=a.headers(), json=data).status_code
            payload = {
                k: v for k, v in data.items() if k not in {"purpose_id", "expected_revision"}
            }
            service = Positions(
                Authentication(configured_database(w.settings), w.settings), w.settings.resources
            )
            with w.connect() as db:
                head_row = db.execute("SELECT version_num FROM alembic_version").fetchone()
                if head_row is None:
                    raise EvidenceError("PREDECESSOR_HEAD_MISSING")
                head = head_row[0]
            fail("PREDECESSOR_HEAD_MISMATCH", head == "0030_rubric_feature_guard")
            with service.transaction(a.token, UUID(a.purpose)) as (tx, _):
                role_row = tx.execute("SELECT current_user").fetchone()
                if role_row is None:
                    raise EvidenceError("PREDECESSOR_ROLE_MISSING")
                role = role_row[0]
                saved_row = tx.execute(
                    "SELECT cv.rubric_write_v1(%s,%s,%s,%s,%s,%s,%s)",
                    ("definition", c, p["id"], p["revision"], a.purpose, uuid4(), Jsonb(payload)),
                ).fetchone()
                if saved_row is None:
                    raise EvidenceError("PREDECESSOR_RESULT_MISSING")
                saved = saved_row[0]
            with w.connect() as db:
                stored = db.execute(
                    "SELECT status,definition,reviewed_warnings "
                    "FROM cv.rubric_definition WHERE id=%s",
                    (saved["result_id"],),
                ).fetchone()
                if stored is None:
                    raise EvidenceError("PREDECESSOR_STORED_ROW_MISSING")
            client = TestClient(w.client.app, raise_server_exceptions=False)
            read_status = client.get(
                path, headers=a.headers(), params={"purpose_id": a.purpose}
            ).status_code
            fail(
                "PREDECESSOR_RUNTIME_PROOF_MISSING",
                role == "cv_runtime" and stored is not None and stored[1] == data["definition"],
            )
            fail(
                "PREDECESSOR_HTTP_PROOF_MISSING",
                read_status == (200 if case == "control" else 500)
                and (case == "control" or api_status == 422),
            )
            observations.append(
                {
                    "case": case,
                    "head": head,
                    "role": role,
                    "api_post": api_status,
                    "runtime_result": saved,
                    "persisted_status": stored[0],
                    "definition": stored[1],
                    "reviewed_warnings": stored[2],
                    "http_history_status": read_status,
                }
            )
    child.json(
        "predecessor-observations.json", {"synthetic_only": True, "observations": observations}
    )
    print(
        "PREDECESSOR: eight independent disposable fixtures observed; "
        "vulnerable cases are not repair PASS"
    )


if __name__ == "__main__":
    main()
