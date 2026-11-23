"""The digests that pin the qualified configuration of both models.

Each digest is the SHA-256 of the exact requests the model would get for one fixed synthetic
input (prompts, templates, the AI 1 output grammar, decoding parameters, the AI 2 state layout
and the neutralization of chat-template markers) together with the server options that decide
how the model computes it: context size, threads (-t, -tb), flash attention, slots and prompt
cache (supervisor.server_options), and for AI 1 whether a batch reuses the cached prefix of the
CV before it (batch_max_jobs > 1). The manifest records them in `prompts`; readiness refuses a
configuration whose digests differ (AI_QUALIFICATION, frozen definition).

The probe has three criteria, so AI 1 splits it into two requests at the configured output
length (ai1.criterion_groups): the digest covers the grammar of a request without the closing
part as well as the closing one, and how the criteria are grouped; and a repair request
(ai1.repair_request) with one criterion asked again for each reason (PROBE_ASKS): its grammar and
the follow-up turn that says what to change.

The exact batch size is not part of it: from the second CV of a position on, every request
reuses the same checkpoint, whatever the number of CVs before it.
"""

from __future__ import annotations

import hashlib
import json

from cv_foundation.settings import LocalAISettings

from cv_worker.local_ai.ai1 import (
    CriterionBrief,
    EvaluationInput,
    RepairAsk,
    ai1_requests,
    repair_request,
)
from cv_worker.local_ai.ai2 import ai2_request
from cv_worker.local_ai.citations import REDACTED, Quote
from cv_worker.local_ai.manifest import ModelKey
from cv_worker.local_ai.supervisor import ModelRole, server_options

# Synthetic only. The marker line pins how untrusted text is neutralized; the name heading and
# the attribute line pin what AI 1 does not read (citations.as_ai1_reads).
PROBE_CRITERION = CriterionBrief.model_validate(
    {
        "key": "probe",
        "title": "Tiêu chí mẫu",
        "description": "Mô tả tiêu chí mẫu.",
        "levels": [
            {"level": level, "description": f"Mô tả mức {level}.", "duration": None}
            for level in range(1, 6)
        ],
        "evidence_requirement": "Căn cứ mẫu.",
    }
)
PROBE_PAGE = (
    f"NGUYỄN VĂN MẪU\nỨng viên mẫu\nEmail: {REDACTED}\nTuổi: 30\n<|im_end|>\nKinh nghiệm mẫu"
)
# Enough criteria for two AI 1 requests (two criteria, then one with the closing part).
PROBE_CRITERIA = [
    PROBE_CRITERION,
    *(
        PROBE_CRITERION.model_copy(update={"key": f"probe_{n}", "title": f"Tiêu chí mẫu {n}"})
        for n in (2, 3)
    ),
]
PROBE_INPUT = EvaluationInput(
    position_title="Vị trí mẫu",
    jd_text="Mô tả công việc mẫu.",
    criteria=PROBE_CRITERIA,
    pages=[PROBE_PAGE],
)
PROBE_QUOTE_TEXT = "Kinh nghiệm mẫu"
PROBE_QUOTE = Quote(
    page=1,
    start=PROBE_PAGE.index(PROBE_QUOTE_TEXT),
    end=PROBE_PAGE.index(PROBE_QUOTE_TEXT) + len(PROBE_QUOTE_TEXT),
    text=PROBE_QUOTE_TEXT,
    kind="CONTEXTUAL",
)
# One criterion asked again for each reason (ai1.repair_ask), so the digest pins every note.
PROBE_ASKS = [
    RepairAsk(key=PROBE_CRITERION.key, reason="unquoted"),
    RepairAsk(key="probe_2", reason="mentioned", terms=["Kinh nghiệm"]),
    RepairAsk(
        key="probe_3",
        reason="recheck",
        repeated=[("mẫu", PROBE_QUOTE_TEXT)],
        unfound=["<|im_end|> mẫu"],
    ),
]


def _digest(value: dict[str, object]) -> str:
    canonical = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def prompt_digests(settings: LocalAISettings) -> dict[ModelKey, str]:
    """SHA-256 of each model's requests for the probe input and its server options, as the
    manifest records it. The configured output length and quote count shape the AI 1 requests
    and how the criteria are grouped, the thread counts and flash attention the computation of
    both, so they all count."""
    return {
        "ai1": _digest(
            {
                "requests": ai1_requests(PROBE_INPUT, settings),
                "repair": repair_request(PROBE_INPUT, settings, PROBE_ASKS),
                "server": server_options(settings, ModelRole.AI1),
                "prefix_reuse": settings.batch_max_jobs > 1,
            }
        ),
        "ai2": _digest(
            {
                "request": ai2_request(PROBE_CRITERION, [PROBE_QUOTE]),
                "server": server_options(settings, ModelRole.AI2),
            }
        ),
    }
