"""The review screen's fact count (migration 0057).

The "Dữ kiện" tab lists the facts of the current CV as the current parser read it, so the
number beside it counts exactly those. Older readings and earlier CV versions stay stored and
still make ratings cite evidence, but they are never part of the number staff see.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from psycopg.types.json import Jsonb
from test_ai_proposal_sql import store_upload
from test_integrity_signals import CV, extract, parsed
from test_integrity_signals import recruitment as recruitment  # noqa: F401 - a pytest fixture
from test_phase12_backend import Recruitment, checked
from test_screening import app_id, apply

OLD_PARSER = "9" * 64


def context(r: Recruitment, application: dict[str, Any]) -> dict[str, Any]:
    return checked(
        r.workspace.client.get(
            f"/staff/v1/applications/{app_id(application)}/assessments",
            headers=r.recruiter.headers(),
        )
    )


def counts(r: Recruitment, application: dict[str, Any]) -> tuple[int, int]:
    shown = context(r, application)
    return shown["current_facts"], shown["reviewable_facts"]


def reviewable(lines: list[str], content: str) -> int:
    return sum(
        1 for fact in parsed(lines, content).assertions if fact.kind not in ("contact", "private")
    )


def store_older_reading(r: Recruitment, application: dict[str, Any], content: str) -> None:
    """The same CV as an earlier parser stored it: three facts and a contact line."""
    with r.workspace.connect() as db:
        db.execute(
            "INSERT INTO cv.staff_pdf_extraction(tenant_id,scope_id,instance_id,content_digest,"
            "definition_digest,result_digest,result) "
            "SELECT a.tenant_id,a.scope_id,%s,%s,%s,%s,%s FROM cv.application a WHERE a.id=%s",
            (
                r.workspace.instance_id,
                content,
                OLD_PARSER,
                "e" * 64,
                Jsonb(
                    {
                        "assertions": [
                            {"kind": "skill", "quote": "Excel", "locator": {"page": 1}},
                            {"kind": "skill", "quote": "SQL", "locator": {"page": 1}},
                            {"kind": "job_text", "quote": "Kế toán", "locator": {"page": 1}},
                            {"kind": "contact", "quote": "synthetic@example.invalid"},
                        ]
                    }
                ),
                app_id(application),
            ),
        )


def test_the_count_is_the_current_cv_as_the_current_parser_read_it(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    application = apply(r, "Lương Văn Đếm (hư cấu)")
    assert counts(r, application) == (0, 0)
    first = store_upload(r, application, "a" * 64)
    store_older_reading(r, application, "a" * 64)
    # Read only by an earlier parser: stored and citable, but not what the tab lists.
    assert counts(r, application) == (0, 3)
    extract(r, first, CV, "a" * 64)
    listed = reviewable(CV, "a" * 64)
    assert listed > 0
    # Contact and private lines never count; the older reading is not added to the number.
    assert counts(r, application) == (listed, listed + 3)
    # A newer CV version the parser has not read yet: the tab shows that CV, with no facts.
    second = store_upload(r, application, "b" * 64)
    assert counts(r, application) == (0, listed + 3)
    shorter = CV[:-1]
    extract(r, second, shorter, "b" * 64)
    assert counts(r, application) == (
        reviewable(shorter, "b" * 64),
        listed + 3 + reviewable(shorter, "b" * 64),
    )


def test_the_count_needs_a_readable_application_and_the_runtime_reads_only_v2(
    recruitment: Recruitment,
) -> None:
    r = recruitment
    missing = r.workspace.client.get(
        f"/staff/v1/applications/{uuid4()}/assessments", headers=r.recruiter.headers()
    )
    assert missing.status_code == 404 and missing.json()["code"] == "APPLICATION_NOT_FOUND"
    with r.workspace.connect() as db:
        assert db.execute(
            "SELECT has_function_privilege('cv_runtime',"
            "'cv.assessment_evidence_state_v2(uuid,cv.digest)','EXECUTE'),"
            "has_function_privilege('cv_runtime','cv.assessment_evidence_state_v1(uuid)',"
            "'EXECUTE'),"
            "has_function_privilege('cv_public',"
            "'cv.assessment_evidence_state_v2(uuid,cv.digest)','EXECUTE'),"
            "has_function_privilege('cv_probe',"
            "'cv.assessment_evidence_state_v2(uuid,cv.digest)','EXECUTE')"
        ).fetchone() == (True, False, False, False)
        assert db.execute(
            "SELECT prosecdef,pg_get_userbyid(proowner),"
            "('search_path=pg_catalog, cv'=ANY(proconfig) OR "
            "'search_path=pg_catalog,cv'=ANY(proconfig)) FROM pg_proc "
            "WHERE pronamespace='cv'::regnamespace AND proname='assessment_evidence_state_v2'"
        ).fetchone() == (True, "cv_guard", True)
