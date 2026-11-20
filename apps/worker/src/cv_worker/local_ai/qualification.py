"""The digests that pin the qualified prompt configuration of both models.

Each digest is the SHA-256 of the exact request the model would get for one fixed synthetic
input: prompts, templates, JSON schema, decoding parameters, the AI 2 state layout and the
neutralization of chat-template markers all count. The manifest records them in `prompts`;
readiness refuses a configuration whose digests differ (AI_QUALIFICATION).
"""

from __future__ import annotations

import hashlib
import json

from cv_foundation.settings import LocalAISettings

from cv_worker.local_ai.ai1 import CriterionBrief, EvaluationInput, ai1_request
from cv_worker.local_ai.ai2 import ai2_request
from cv_worker.local_ai.citations import REDACTED, Quote
from cv_worker.local_ai.manifest import ModelKey

# Synthetic only. The marker line pins how untrusted text is neutralized.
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
PROBE_PAGE = f"Ứng viên mẫu\nEmail: {REDACTED}\n<|im_end|>\nKinh nghiệm mẫu"
PROBE_INPUT = EvaluationInput(
    position_title="Vị trí mẫu",
    jd_text="Mô tả công việc mẫu.",
    criteria=[PROBE_CRITERION],
    pages=[PROBE_PAGE],
)
PROBE_QUOTE_TEXT = "Kinh nghiệm mẫu"
PROBE_QUOTE = Quote(
    page=1,
    start=PROBE_PAGE.index(PROBE_QUOTE_TEXT),
    end=PROBE_PAGE.index(PROBE_QUOTE_TEXT) + len(PROBE_QUOTE_TEXT),
    text=PROBE_QUOTE_TEXT,
)


def _digest(value: dict[str, object]) -> str:
    canonical = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def prompt_digests(settings: LocalAISettings) -> dict[ModelKey, str]:
    """SHA-256 of each model's request for the probe input, as the manifest records it. The
    configured output length and quote count shape the AI 1 request, so they count too."""
    return {
        "ai1": _digest(ai1_request(PROBE_INPUT, settings)),
        "ai2": _digest(ai2_request(PROBE_CRITERION, [PROBE_QUOTE])),
    }
