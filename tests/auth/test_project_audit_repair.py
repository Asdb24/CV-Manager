"""Current restricted-runtime date/quality parity and transactional upgrade acceptance."""

from __future__ import annotations

import unicodedata
from copy import deepcopy
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from conftest import AuthWorkspace, make_workspace
from cv_api import companies, positions
from cv_api.authentication import Authentication
from cv_api.positions import PositionError, Positions
from cv_foundation import database
from cv_foundation.database import configured_database
from cv_foundation.position_contracts import JDRecord
from cv_foundation.rubric_contracts import RubricDefinition, quality, text_identity
from psycopg import sql
from psycopg.types.json import Jsonb
from test_companies import RoleAuthority, company_authority, historical_transaction
from test_companies import create as company_create
from test_positions import create as position_create
from test_positions import jd_body, prefix
from test_rubric_sql_migration import (
    catalog,
    legacy_position_command,
    legacy_rubric_command,
    legacy_rubric_read,
    legacy_setup_job,
    migrate,
)
from test_rubric_sql_structure import command as rubric_command
from test_rubrics import body, definition_body, setup_job

from scripts.rubric_sql_observations import retain

pytest_plugins = ["test_companies"]
HEAD = "0035_rubric_utf8_terms"
PREDECESSOR = "0032_rubric_text_readability"
TABLES = [
    "company",
    "company_change",
    "position",
    "jd_version",
    "position_change",
    "rubric_definition",
    "recommendation_policy_version",
    "rubric_source_reference",
    "rubric_change",
    "audit_event",
    "command_result",
    "job_source_version",
]


def rows(w: AuthWorkspace) -> dict[str, Any]:
    with w.connect() as connection:
        tables = TABLES + (
            ["command_result_v2"]
            if connection.execute("SELECT to_regclass('cv.command_result_v2')").fetchone()
            != (None,)
            else []
        )
        return {
            table: connection.execute(
                sql.SQL("SELECT to_jsonb(t)::text FROM cv.{} t ORDER BY 1").format(
                    sql.Identifier(table)
                )
            ).fetchall()
            for table in tables
        }


def jd_command(
    w: AuthWorkspace, a: RoleAuthority, c: str, p: dict[str, Any], value: Any, key: UUID
) -> dict[str, Any]:
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    data = jd_body(a, p, status="approved", reference_date=value)
    payload = {k: v for k, v in data.items() if k != "expected_revision"}
    with service.transaction(a.token) as (tx, _):
        assert tx.execute("SELECT current_user").fetchone() == ("cv_runtime",)
        bounds = {
            k: getattr(w.settings.resources, k)
            for k in ["position_title_characters", "jd_content_characters", "jd_source_characters"]
        }
        result = tx.execute(
            "SELECT cv.position_write_v2(%s,%s,%s,%s,%s,%s,%s)",
            ("jd", c, p["id"], p["revision"], key, Jsonb(payload), Jsonb(bounds)),
        ).fetchone()
        assert result is not None
        return dict(result[0])


INVALID_DATES = [
    "infinity",
    "-infinity",
    "10000-01-01",
    "0000-01-01",
    "0001-01-01 BC",
    "2026-1-01",
    "2026-01-1",
    "20260101",
    "2026-02-29",
    "2024-02-30",
    "2026-01-01T00:00:00",
    "2026-01-01 ",
    " 2026-01-01",
    "today",
    "epoch",
    "",
    True,
    1,
    [],
    {},
]


def test_restricted_jd_dates_reject_atomically_and_leave_keys_usable(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC date contract")["id"]
    for index, value in enumerate(INVALID_DATES):
        p = position_create(w, a, c)
        endpoint = prefix(c) + "/" + p["id"] + "/jd-versions"
        key = uuid4()
        before = rows(w)
        http = w.client.post(
            endpoint, headers=a.headers(str(key)), json=jd_body(a, p, reference_date=value)
        )
        assert http.status_code == 422 and rows(w) == before
        rejected = []
        for _ in range(2):
            with pytest.raises(PositionError, match="POSITION_INPUT_INVALID"):
                jd_command(w, a, c, p, value, key)
            assert rows(w) == before
            history = w.client.get(endpoint, headers=a.headers(), params={})
            assert history.status_code == 200 and history.json()["items"] == []
            rejected.append(
                {"rows": rows(w), "history": history.json(), "status": history.status_code}
            )
        saved = jd_command(w, a, c, p, "2024-02-29", key)
        after = rows(w)
        replay = jd_command(w, a, c, p, "2024-02-29", key)
        assert saved["jd"]["id"] == replay["jd"]["id"] and replay["replayed"] and rows(w) == after
        retain(
            "date-rejection-" + str(index),
            {
                "input": value,
                "before": before,
                "rejected": rejected,
                "saved": saved,
                "replay": replay,
                "after_saved": after,
                "after_replay": rows(w),
            },
        )


def test_boundary_dates_and_explicit_null_roundtrip(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c = company_create(w, a, "SYNTHETIC valid date contract")["id"]
    for value in [None, "0001-01-01", "9999-12-31", "2000-02-29", "2026-10-23"]:
        p = position_create(w, a, c)
        saved = jd_command(w, a, c, p, value, uuid4())
        response = w.client.get(
            prefix(c) + "/" + p["id"] + "/jd-versions",
            headers=a.headers(),
            params={},
        )
        assert (
            response.status_code == 200 and response.json()["items"][0]["reference_date"] == value
        )
        assert saved["jd"]["reference_date"] == value


def changed_definition(data: dict[str, Any], case: str) -> None:
    c = data["definition"]["criteria"][0]
    if case == "protected_whitespace":
        c["description"] = "SYNTHETIC candidate\tage selection"
    elif case == "duplicate_casefold":
        c["levels"][0]["description"] = "SYNTHETIC Masse"
        c["levels"][1]["description"] = "SYNTHETIC Maße"
    elif case == "duplicate_normalization":
        c["levels"][0]["description"] = "SYNTHETIC CAFÉ"
        c["levels"][1]["description"] = "synthetic cafe\u0301"
    elif case == "blank_unicode_title":
        data["definition"]["title"] = "\u00a0\u2003"
    else:
        raise AssertionError(case)


@pytest.mark.parametrize(
    "case",
    [
        "protected_whitespace",
        "duplicate_casefold",
        "duplicate_normalization",
        "blank_unicode_title",
    ],
)
def test_quality_parity_at_actual_command_and_draft_readback(
    workspace: AuthWorkspace, authority: RoleAuthority, case: str
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    good = body(a, p, j, s)
    good.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    bad = deepcopy(good)
    changed_definition(bad, case)
    assert not quality(
        RubricDefinition.model_validate(bad["definition"]), bad["reviewed_warnings"]
    ).approval_ready
    endpoint = prefix(c) + "/" + p["id"] + "/rubric-definitions"
    before = rows(w)
    key = uuid4()
    http = w.client.post(endpoint, headers=a.headers(str(key)), json=bad)
    assert http.status_code == 422 and rows(w) == before
    rejected = []
    for _ in range(2):
        with pytest.raises(PositionError, match="RUBRIC_APPROVAL_INCOMPLETE"):
            rubric_command(w, a, c, p, bad, key)
        assert rows(w) == before
        rejected.append(rows(w))
    saved = rubric_command(w, a, c, p, good, key)
    after = rows(w)
    replay = rubric_command(w, a, c, p, good, key)
    assert replay["replayed"] and replay["result_id"] == saved["result_id"] and rows(w) == after
    read = w.client.get(endpoint + "/" + saved["result_id"], headers=a.headers(), params={})
    assert read.status_code == 200 and read.json()["quality"]["approval_ready"]
    # An incomplete but typed draft remains supported and readable.
    p["revision"] = saved["position_revision"]
    bad.update(
        status="draft",
        previous_id=saved["result_id"],
        expected_revision=p["revision"],
        reviewed_warnings=[],
    )
    draft = rubric_command(w, a, c, p, bad, uuid4())
    read_draft = w.client.get(endpoint + "/" + draft["result_id"], headers=a.headers(), params={})
    assert read_draft.status_code == 200 and not read_draft.json()["quality"]["approval_ready"]
    retain(
        "quality-" + case,
        {
            "before": before,
            "rejected": rejected,
            "saved": saved,
            "replay": replay,
            "after_saved": after,
            "after_replay": after,
            "approved_read": read.json(),
            "draft_read": read_draft.json(),
        },
    )


PROTECTED_TERMS = (
    "giới tính",
    "tôn giáo",
    "chủng tộc",
    "tình trạng hôn nhân",
    "pregnancy",
    "ethnicity",
    "religion",
    "marital status",
    "gender",
    "select by race",
    "candidate race",
    "candidate age",
    "date of birth",
    "tuổi ứng viên",
    "ngày sinh",
    "sexual orientation",
    "disability status",
)


def test_protected_term_utf8_whitespace_and_normalization_match_python(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    good = body(a, p, j, s)
    good.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    endpoint = prefix(c) + "/" + p["id"] + "/rubric-definitions"
    before = rows(w)
    observed = []
    for term in PROTECTED_TERMS:
        for variant in [term, unicodedata.normalize("NFD", term.upper()).replace(" ", "\t")]:
            bad = deepcopy(good)
            bad["definition"]["criteria"][0]["description"] = "SYNTHETIC " + variant
            assert not quality(
                RubricDefinition.model_validate(bad["definition"]), bad["reviewed_warnings"]
            ).approval_ready
            key = uuid4()
            http = w.client.post(endpoint, headers=a.headers(str(key)), json=bad)
            assert http.status_code == 422 and rows(w) == before
            for _ in range(2):
                with pytest.raises(PositionError, match="RUBRIC_APPROVAL_INCOMPLETE"):
                    rubric_command(w, a, c, p, bad, key)
                assert rows(w) == before
            observed.append({"term": term, "variant": variant, "http_status": http.status_code})
    retain("protected-term-utf8-parity", {"observed": observed, "before": before, "after": rows(w)})


def test_protected_term_upgrade_refuses_existing_approved_without_rewriting_history(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    predecessor = "0034_rubric_text_identity"
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=predecessor
    ) as w:
        a = company_authority(w)
        c, p, j, s = legacy_setup_job(w, a)
        bad = definition_body(p, j, s)
        bad.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
        bad["definition"]["criteria"][0]["description"] = "SYNTHETIC giới tính"
        saved = legacy_rubric_command(w, a, c, p, bad, uuid4())
        read = legacy_rubric_read(w, a, p["id"], saved["result_id"])
        assert not read["quality"]["approval_ready"]
        before, cat = rows(w), catalog(w)
        with pytest.raises(Exception, match="RUBRIC_EXISTING_QUALITY_INVALID"):
            migrate(w, "upgrade", HEAD)
        assert rows(w) == before and catalog(w) == cat
        retain(
            "protected-term-utf8-install-refusal",
            {
                "predecessor": predecessor,
                "saved": saved,
                "read": read,
                "before": before,
                "after": rows(w),
                "before_catalog": cat,
                "after_catalog": catalog(w),
            },
        )


def test_unicode_identity_matches_pinned_python_on_casefold_whitespace_and_boundaries(
    workspace: AuthWorkspace,
) -> None:
    assert unicodedata.unidata_version == "15.1.0"
    samples = {
        "SYNTHETIC Masse",
        "SYNTHETIC Maße",
        " candidate\tage ",
        "CAFE\u0301",
        "Σςσ",
        "İ",
        "\u0345",
        "\ufb03",
    }
    previous = None
    for n in range(1, 0x110000):
        c = chr(n)
        if 0xD800 <= n <= 0xDFFF:
            continue
        if c.casefold() != c or c.isspace() or unicodedata.normalize("NFC", c) != c:
            samples.add("A" + c + "Z")
            samples.add(c)
        cn = unicodedata.category(c) == "Cn"
        if previous is not None and previous != cn:
            samples.add("A" + c + "\u0301Z")
            if not 0xD800 <= n - 1 <= 0xDFFF:
                samples.add("A" + chr(n - 1) + "\u0301Z")
        previous = cn
    values = sorted(samples)
    with workspace.connect() as connection:
        actual = connection.execute(
            "SELECT value,cv.rubric_text_identity_v1(value) "
            "FROM unnest(%s::text[]) AS inputs(value)",
            (values,),
        ).fetchall()
    assert actual == [(value, text_identity(value)) for value in values]
    retain(
        "unicode-identity-parity",
        {
            "unicode_version": unicodedata.unidata_version,
            "observations": actual,
            "expected": [(v, text_identity(v)) for v in values],
        },
    )


@pytest.mark.parametrize(
    "case", ["jd_infinity", "protected_whitespace", "duplicate_casefold", "valid"]
)
def test_predecessor_failure_and_transactional_install_refusal_or_preservation(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, case: str
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=PREDECESSOR
    ) as w:
        a = company_authority(w)
        c, p, j, s = legacy_setup_job(w, a)
        before_observation = {}
        if case == "jd_infinity":
            saved = legacy_position_command(
                w,
                a,
                c,
                p,
                "jd",
                {
                    "content": "SYNTHETIC invalid predecessor date",
                    "source": "SYNTHETIC staff author",
                    "status": "approved",
                    "reference_date": "infinity",
                    "previous_jd_id": j["id"],
                },
                uuid4(),
            )
            with historical_transaction(w, a) as db:
                raw = db.execute(
                    "SELECT cv.jd_record_json(j) FROM cv.jd_version j WHERE id=%s",
                    (saved["jd"]["id"],),
                ).fetchone()
                assert raw is not None and raw[0]["reference_date"] == "infinity"
                with pytest.raises(ValueError):
                    JDRecord.model_validate(raw[0])
            # Current HTTP depends on v2, unavailable in this explicit0032 fixture.
            before_observation = {
                "sql_committed": True,
                "projection_decode_refused": True,
                "current_http_executed": False,
                "saved": saved,
            }
        else:
            data = definition_body(p, j, s)
            data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
            if case != "valid":
                changed_definition(data, case)
            saved = legacy_rubric_command(w, a, c, p, data, uuid4())
            read = legacy_rubric_read(w, a, p["id"], saved["result_id"])
            assert read["quality"]["approval_ready"] == (case == "valid")
            before_observation = {
                "sql_committed": True,
                "history_projection_decoded": True,
                "current_http_executed": False,
                "quality": read["quality"],
            }
        before, cat = rows(w), catalog(w)
        if case == "valid":
            migrate(w, "upgrade", HEAD)
            for module in [database, companies, positions]:
                monkeypatch.setattr(module, "SCHEMA_REVISION", HEAD)
            assert rows(w) == before and catalog(w)["revision"] == [(HEAD,)]
            installed = catalog(w)
            with pytest.raises(RuntimeError, match="POPULATED_DOWNGRADE_FORBIDDEN"):
                migrate(w, "downgrade", PREDECESSOR)
            assert rows(w) == before and catalog(w) == installed
        else:
            with pytest.raises(
                Exception,
                match="JD_EXISTING_REFERENCE_DATE_INVALID"
                if case == "jd_infinity"
                else "RUBRIC_EXISTING_QUALITY_INVALID",
            ):
                migrate(w, "upgrade", HEAD)
            assert rows(w) == before and catalog(w) == cat
        retain(
            "install-" + case,
            {
                "predecessor": PREDECESSOR,
                "case": case,
                "before_observation": before_observation,
                "before": before,
                "after": rows(w),
                "before_catalog": cat,
                "after_catalog": catalog(w),
            },
        )


def test_new_empty_migration_downgrade_and_upgrade(
    pytestconfig: pytest.Config, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    with make_workspace(
        pytestconfig, monkeypatch, "local", tmp_path, migration_revision=HEAD
    ) as workspace:
        before = rows(workspace)
        migrate(workspace, "downgrade", PREDECESSOR)
        assert catalog(workspace)["revision"] == [(PREDECESSOR,)] and rows(workspace) == before
        migrate(workspace, "upgrade", HEAD)
        assert catalog(workspace)["revision"] == [(HEAD,)] and rows(workspace) == before
