"""Actual restricted commands: typed rejection, immutable snapshots and usable key replay."""

from __future__ import annotations

import unicodedata
from copy import deepcopy
from typing import Any
from uuid import UUID, uuid4

import psycopg
import pytest
from conftest import AuthWorkspace
from cv_api.authentication import Authentication
from cv_api.positions import PositionError, Positions
from cv_foundation.database import configured_database
from cv_foundation.rubric_contracts import definition_text
from psycopg import sql
from psycopg.types.json import Jsonb
from pydantic_core import PydanticCustomError
from test_companies import RoleAuthority
from test_rubrics import body, setup_job

from scripts.rubric_sql_observations import retain

pytest_plugins = ["test_companies"]
MISSING = object()
C = ("definition", "criteria", 0)
A = (*C, "levels", 0)
P = ("definition", "policy")
INTERVAL = (*P, "intervals", 0)


def invalid_cases() -> list[tuple[str, tuple[Any, ...], Any]]:
    cases: list[tuple[str, tuple[Any, ...], Any]] = []

    def add(field: str, path: tuple[Any, ...], values: list[Any]) -> None:
        for index, value in enumerate(values):
            cases.append((field + "_" + str(index), path, value))

    add("key", (*C, "key"), [MISSING, None, "", "Bad key", 7, True, [], {}])
    add(
        "warnings",
        ("reviewed_warnings",),
        [
            MISSING,
            None,
            {},
            "SEMANTIC_REVIEW:practice",
            [None],
            [1],
            [True],
            [{}],
            ["SEMANTIC_REVIEW:practice"] * 2,
            ["SEMANTIC_REVIEW:foreign"],
            ["DURATION_GAP:practice"],
            ["not_valid"],
        ],
    )
    add(
        "mandatory",
        (*C, "mandatory"),
        [
            MISSING,
            {},
            {"kind": None},
            {"level": 1},
            {"kind": "other"},
            {"kind": "minimum_level"},
            {"kind": "evidence_present", "level": 1},
            {"kind": "minimum_level", "level": 1, "extra": True},
            [],
            True,
            "evidence_present",
        ],
    )
    minimum_values: list[Any] = [None, True, "1", 1.25, 0, 6, {}, [], 1.0]
    add(
        "minimum_level",
        (*C, "mandatory"),
        [{"kind": "minimum_level", "level": v} for v in minimum_values],
    )
    for field in ["title", "description", "evidence_requirement", "feature_kind"]:
        add(field, (*C, field), [MISSING, None, 123])
    add("criterion", C, [None, [], "bad"])
    add("criteria", ("definition", "criteria"), [MISSING, None, {}])
    add("levels", (*C, "levels"), [MISSING, None, {}])
    add("anchor", A, [None, {}])
    add("anchor_level", (*A, "level"), [MISSING, None, True, "1", 1.5, 1.0, 0, 6])
    add("anchor_description", (*A, "description"), [MISSING, None, 1])
    add(
        "duration",
        (*A, "duration"),
        [MISSING, {}, {"unit": "months", "lower": "0", "upper": None, "lower_closed": True}],
    )
    add("source_ids", (*C, "source_ids"), [MISSING, None, "bad", [None], [True], [{}], ["bad"]])
    add(
        "engine",
        ("definition", "declared_engine"),
        [
            MISSING,
            {},
            {
                "profile_reference": 123,
                "rating_contract": "ordinal-1-5-unknown-v1",
                "execution_state": "unqualified",
            },
        ],
    )
    add("policy_fail", (*P, "mandatory_fail"), [MISSING, None, 1])
    add("interval", INTERVAL, [None, {}])
    add("recommendation", (*INTERVAL, "recommendation"), [MISSING, None, 1])
    add("interval_bool", (*INTERVAL, "lower_closed"), [MISSING, None, 1])
    add("decimal", (*C, "weight"), [MISSING, None, 100, "1e2", "01", "-1"])
    add("jd", ("definition", "jd_id"), [MISSING, None, 1, "bad"])
    add("previous", ("previous_id",), [MISSING, 1, "bad"])
    add("status", ("status",), [MISSING, None, 1])
    for label, path in [
        ("definition_title", ("definition", "title")),
        ("criterion_title", (*C, "title")),
        ("criterion_description", (*C, "description")),
        ("evidence_text", (*C, "evidence_requirement")),
        ("anchor_description", (*A, "description")),
        ("engine_profile", ("definition", "declared_engine", "profile_reference")),
    ]:
        add("text_" + label, path, ["SYNTHETIC\x01text", "SYNTHETIC\u202etext"])
    return cases


TABLES = [
    "rubric_definition",
    "recommendation_policy_version",
    "rubric_source_reference",
    "rubric_change",
    "job_source_version",
    "audit_event",
    "command_result",
    "position",
]


def snapshot(w: AuthWorkspace) -> dict[str, list[str]]:
    with w.connect() as db:
        tables = TABLES + (
            ["command_result_v2"]
            if db.execute("SELECT to_regclass('cv.command_result_v2')").fetchone() != (None,)
            else []
        )
        return {
            table: [
                row[0]
                for row in db.execute(
                    sql.SQL("SELECT to_jsonb(t)::text FROM cv.{} t ORDER BY 1").format(
                        sql.Identifier(table)
                    )
                ).fetchall()
            ]
            for table in tables
        }


def command(
    w: AuthWorkspace,
    a: RoleAuthority,
    c: str,
    p: dict[str, Any],
    data: dict[str, Any],
    key: UUID,
    kind: str = "definition",
) -> dict[str, Any]:
    service = Positions(
        Authentication(configured_database(w.settings), w.settings), w.settings.resources
    )
    payload = {k: v for k, v in data.items() if k != "expected_revision"}
    with service.transaction(a.token) as (tx, _):
        role_row = tx.execute("SELECT current_user").fetchone()
        assert role_row is not None
        role = role_row[0]
        assert role == "cv_runtime"
        row = tx.execute(
            "SELECT cv.rubric_write_v2(%s,%s,%s,%s,%s,%s)",
            (kind, c, p["id"], data["expected_revision"], key, Jsonb(payload)),
        ).fetchone()
        assert row is not None
        result: dict[str, Any] = row[0]
    return {**result, "observed_runtime_role": role}


@pytest.mark.parametrize("case,path,value", invalid_cases(), ids=[c[0] for c in invalid_cases()])
def test_invalid_runtime_write_is_atomic_and_does_not_poison_key(
    workspace: AuthWorkspace, authority: RoleAuthority, case: str, path: tuple[Any, ...], value: Any
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    endpoint = f"/staff/v1/companies/{c}/positions/{p['id']}/rubric-definitions"
    data = body(a, p, j, s)
    draft_response = w.client.post(endpoint, headers=a.headers(), json=data)
    assert draft_response.status_code == 201
    draft = draft_response.json()["rubric"]
    data.update(
        previous_id=draft["id"],
        expected_revision=draft_response.json()["position_revision"],
        status="approved",
        reviewed_warnings=["SEMANTIC_REVIEW:practice"],
    )
    bad = deepcopy(data)
    target: Any = bad
    for part in path[:-1]:
        target = target[part]
    if value is MISSING:
        target.pop(path[-1])
    else:
        target[path[-1]] = deepcopy(value)
    before = snapshot(w)
    key = uuid4()
    rejected = []
    http_denied = w.client.post(endpoint, headers=a.headers(str(key)), json=bad)
    assert http_denied.status_code == 422 and snapshot(w) == before
    for _ in range(2):
        with pytest.raises(PositionError, match="RUBRIC_INPUT_INVALID") as denied:
            command(w, a, c, p, bad, key)
        assert str(denied.value) == "RUBRIC_INPUT_INVALID"
        assert snapshot(w) == before, case
        history = w.client.get(endpoint, headers=a.headers(), params={})
        assert history.status_code == 200 and history.json()["items"] == [draft]
        current = w.client.get(
            endpoint.removesuffix("/rubric-definitions"),
            headers=a.headers(),
            params={},
        )
        assert (
            current.status_code == 200 and current.json()["revision"] == data["expected_revision"]
        )
        assert current.json()["readiness"]["rubric_id"] is None
        rejected.append(
            {
                "rows": snapshot(w),
                "code": str(denied.value),
                "http_post_status": http_denied.status_code,
                "history_status": history.status_code,
                "history": history.json()["items"],
                "position_status": current.status_code,
                "position": current.json(),
            }
        )
    accepted = command(w, a, c, p, data, key)
    after = snapshot(w)
    replay = command(w, a, c, p, data, key)
    assert accepted["result_id"] == replay["result_id"] and replay["replayed"] is True
    assert snapshot(w) == after
    history = w.client.get(endpoint, headers=a.headers(), params={})
    assert history.status_code == 200 and history.json()["items"][0] == draft
    assert len(history.json()["items"]) == 2
    retain(
        "runtime-" + case,
        {
            "case": case,
            "before": before,
            "draft": draft,
            "expected_revision": data["expected_revision"],
            "rejected": rejected,
            "accepted": accepted,
            "replay": replay,
            "after_accepted": after,
            "after_replay": snapshot(w),
            "final_history_status": history.status_code,
            "final_history": history.json()["items"],
        },
    )


@pytest.mark.parametrize(
    "mandatory",
    [
        None,
        {"kind": "evidence_present"},
        {"kind": "minimum_level", "level": 1},
        {"kind": "minimum_level", "level": 5},
    ],
)
def test_valid_mandatory_runtime_controls(
    workspace: AuthWorkspace, authority: RoleAuthority, mandatory: Any
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    data["definition"]["criteria"][0]["mandatory"] = mandatory
    result = command(w, a, c, p, data, uuid4())
    response = w.client.get(
        f"/staff/v1/companies/{c}/positions/{p['id']}/rubric-definitions/{result['result_id']}",
        headers=a.headers(),
        params={},
    )
    assert response.status_code == 200
    assert response.json()["definition"]["criteria"][0]["mandatory"] == mandatory
    label = "null" if mandatory is None else mandatory["kind"] + str(mandatory.get("level", ""))
    retain(
        "control-" + label,
        {
            "case": label,
            "mandatory": mandatory,
            "response_status": response.status_code,
            "response": response.json(),
            "result": result,
        },
    )


def test_incomplete_typed_draft_and_optional_nulls_remain_readable(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data["definition"].update(title="", criteria=[], policy=None, declared_engine=None)
    result = command(w, a, c, p, data, uuid4())
    response = w.client.get(
        f"/staff/v1/companies/{c}/positions/{p['id']}/rubric-definitions/{result['result_id']}",
        headers=a.headers(),
        params={},
    )
    assert response.status_code == 200 and response.json()["quality"]["approval_ready"] is False
    assert response.json()["definition"] == data["definition"]
    retain(
        "control-incomplete",
        {
            "case": "incomplete",
            "response_status": response.status_code,
            "response": response.json(),
            "definition": data["definition"],
            "result": result,
        },
    )


SOURCE_CASES = [
    (f"source_{field}_{label}", field, char)
    for field in ["title", "content", "provenance", "license"]
    for label, char in [("control", "\x01"), ("format", "\u202e")]
]


@pytest.mark.parametrize("case,field,char", SOURCE_CASES, ids=[v[0] for v in SOURCE_CASES])
def test_invalid_source_text_is_atomic_and_does_not_poison_key(
    workspace: AuthWorkspace, authority: RoleAuthority, case: str, field: str, char: str
) -> None:
    w, a = workspace, authority
    c, p, _, s = setup_job(w, a)
    endpoint = f"/staff/v1/companies/{c}/positions/{p['id']}/job-source-versions"
    data = {
        "expected_revision": p["revision"],
        "previous_id": s["id"],
        "status": "approved",
        "title": "SYNTHETIC next source",
        "content": s["content"],
        "provenance": s["provenance"],
        "license": s["license"],
    }
    bad = deepcopy(data)
    bad[field] = "SYNTHETIC" + char + "text"
    before, key = snapshot(w), uuid4()
    denied_post = w.client.post(endpoint, headers=a.headers(str(key)), json=bad)
    assert denied_post.status_code == 422 and snapshot(w) == before
    rejected = []
    for _ in range(2):
        with pytest.raises(PositionError, match="RUBRIC_INPUT_INVALID") as denied:
            command(w, a, c, p, bad, key, kind="source")
        rows = snapshot(w)
        history = w.client.get(endpoint, headers=a.headers(), params={})
        position = w.client.get(
            endpoint.removesuffix("/job-source-versions"),
            headers=a.headers(),
            params={},
        )
        assert rows == before and history.status_code == 200 and history.json()["items"] == [s]
        assert position.status_code == 200 and position.json()["revision"] == p["revision"]
        rejected.append(
            {
                "rows": rows,
                "code": str(denied.value),
                "http_post_status": denied_post.status_code,
                "history_status": history.status_code,
                "history": history.json()["items"],
                "position_status": position.status_code,
                "position": position.json(),
            }
        )
    accepted = command(w, a, c, p, data, key, kind="source")
    after = snapshot(w)
    replay = command(w, a, c, p, data, key, kind="source")
    assert (
        after == snapshot(w) and replay["replayed"] and accepted["result_id"] == replay["result_id"]
    )
    history = w.client.get(endpoint, headers=a.headers(), params={})
    assert history.status_code == 200 and len(history.json()["items"]) == 2
    assert history.json()["items"][0] == s
    retain(
        "runtime-" + case,
        {
            "case": case,
            "before": before,
            "draft": s,
            "expected_revision": p["revision"],
            "rejected": rejected,
            "accepted": accepted,
            "replay": replay,
            "after_accepted": after,
            "after_replay": snapshot(w),
            "final_history_status": history.status_code,
            "final_history": history.json()["items"],
        },
    )


def test_allowed_vietnamese_tabs_and_line_feeds_roundtrip(
    workspace: AuthWorkspace, authority: RoleAuthority
) -> None:
    w, a = workspace, authority
    c, p, j, s = setup_job(w, a)
    data = body(a, p, j, s)
    data.update(status="approved", reviewed_warnings=["SEMANTIC_REVIEW:practice"])
    title = "SYNTHETIC\nTiêu chí\tViệt Nam"
    data["definition"]["title"] = title
    result = command(w, a, c, p, data, uuid4())
    response = w.client.get(
        f"/staff/v1/companies/{c}/positions/{p['id']}/rubric-definitions/{result['result_id']}",
        headers=a.headers(),
        params={},
    )
    assert response.status_code == 200 and response.json()["definition"]["title"] == title
    retain(
        "control-allowed-text",
        {
            "case": "allowed-text",
            "title": title,
            "response_status": response.status_code,
            "response": response.json(),
            "result": result,
        },
    )


def test_database_text_guard_matches_current_python_unicode_contract(
    workspace: AuthWorkspace,
) -> None:
    assert unicodedata.unidata_version == "15.1.0"
    forbidden = {
        n
        for n in range(1, 0x110000)
        if unicodedata.category(chr(n)) in {"Cc", "Cf"} and n not in {9, 10}
    }
    points = forbidden | {9, 10, 32, 65, 0x00E9, 0x0301, 0x1F600}
    points |= {
        n + delta
        for n in forbidden
        for delta in [-1, 1]
        if 0 < n + delta <= 0x10FFFF and not 0xD800 <= n + delta <= 0xDFFF
    }
    ordered = sorted(points)
    inputs = ["q" + chr(n) + "r" for n in ordered]
    with workspace.connect() as db:
        rows = db.execute(
            "SELECT cv.rubric_text_v1(value) FROM jsonb_array_elements(%s) "
            "WITH ORDINALITY ORDER BY ordinality",
            (Jsonb(inputs),),
        ).fetchall()
    observations = []
    for point, text, row in zip(ordered, inputs, rows, strict=True):
        try:
            definition_text(text)
            expected = True
        except PydanticCustomError:
            expected = False
        assert row[0] is expected
        observations.append({"codepoint": point, "sql_allowed": row[0], "python_allowed": expected})
    for role in ["cv_runtime", "cv_public"]:
        with workspace.connect(role) as db, pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("SELECT cv.rubric_text_v1(%s)", (Jsonb("SYNTHETIC"),))
    retain(
        "unicode-contract",
        {
            "unicode_version": unicodedata.unidata_version,
            "input_definition": "q + chr(codepoint) + r",
            "observations": observations,
            "unrepresentable_not_tested": ["NUL", "surrogates"],
            "scope": "Supplementary admin helper parity only; other cases exercise "
            "authenticated runtime writes and no-side-effects.",
        },
    )
