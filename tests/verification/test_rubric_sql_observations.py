"""Negative controls: producer PASS labels cannot replace raw rollback/readback proof."""

from __future__ import annotations

from copy import deepcopy
from typing import Any

import pytest

from scripts.rubric_sql_observations import runtime_observation
from scripts.verification.core import EvidenceError


def observation() -> dict[str, Any]:
    draft = {"id": "synthetic-draft", "definition": {"title": "synthetic"}}
    rows = {"rubric_definition": ["exact synthetic immutable row"], "position": ["revision2"]}
    rejected = {
        "rows": rows,
        "http_post_status": 422,
        "code": "RUBRIC_INPUT_INVALID",
        "history_status": 200,
        "history": [draft],
        "position_status": 200,
        "position": {"revision": 2, "readiness": {"rubric_id": None}},
    }
    accepted = {
        "result_id": "synthetic-approval",
        "replayed": False,
        "observed_runtime_role": "cv_runtime",
    }
    return {
        "before": rows,
        "draft": draft,
        "expected_revision": 2,
        "rejected": [deepcopy(rejected), deepcopy(rejected)],
        "accepted": accepted,
        "replay": {**accepted, "replayed": True},
        "after_accepted": {"rubric_definition": ["exact row", "approved row"]},
        "after_replay": {"rubric_definition": ["exact row", "approved row"]},
        "final_history_status": 200,
        "final_history": [draft, {"id": "synthetic-approval"}],
    }


def test_complete_raw_observations_are_accepted_without_pass_flags() -> None:
    runtime_observation(observation())


@pytest.mark.parametrize(
    "failure",
    [
        "row",
        "missing_attempt",
        "http500",
        "hidden_history",
        "revision",
        "pointer",
        "error",
        "role",
        "poisoned_key",
        "replay_write",
        "old_version",
    ],
)
def test_pass_label_cannot_hide_changed_observation(failure: str) -> None:
    value = observation()
    value["outcome"] = "PASS"
    if failure == "row":
        value["rejected"][0]["rows"] = {}
    elif failure == "missing_attempt":
        value["rejected"].pop()
    elif failure == "http500":
        value["rejected"][0]["history_status"] = 500
    elif failure == "hidden_history":
        value["rejected"][0]["history"] = []
    elif failure == "revision":
        value["rejected"][0]["position"]["revision"] = 3
    elif failure == "pointer":
        value["rejected"][0]["position"]["readiness"]["rubric_id"] = "unexpected"
    elif failure == "error":
        value["rejected"][0]["http_post_status"] = 503
    elif failure == "role":
        value["accepted"]["observed_runtime_role"] = "cv_cluster_admin"
    elif failure == "poisoned_key":
        value["replay"]["result_id"] = "different"
    elif failure == "replay_write":
        value["after_replay"] = {}
    else:
        value["final_history"][0] = {"id": "changed"}
    with pytest.raises(EvidenceError):
        runtime_observation(value)
