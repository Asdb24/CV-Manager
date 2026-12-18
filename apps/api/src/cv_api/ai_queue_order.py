"""The order in which a cohort of queued AI jobs reaches the local model, when
screening.ai_queue_order is "keyword".

A cohort is the set of held jobs the runner seals at once (AiJobRunner._take); it is ordered
here once and taken in full before any later job. Every job of the cohort takes an arrival slot
of its own ranking group: the jobs of one screening run that share a rubric and JD (one group)
fill their group's slots highest keyword match first (cv_worker.keyword_rank), ties in arrival
order. A job queued from a single application (no run) is never ranked: it is a group of its
own and keeps its exact arrival place, and no job of a group ever takes another group's slot.

The order is all that leaves this module: no score, count or term is kept, stored, logged or
shown. Every queued job is still evaluated, on the same input; the order changes no proposal.
The text read is the CV as AI 1 reads it (as_ai1_reads of the redacted pages), nothing more.
Same inputs and arrival numbers give the same order: no clock, randomness or I/O here.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, MutableMapping, Sequence
from dataclasses import dataclass
from typing import NamedTuple
from uuid import UUID

from cv_worker.keyword_rank import KeywordProfile, profile_from, scores, term_counts
from cv_worker.local_ai.ai1 import EvaluationInput, ai1_shared_part
from cv_worker.local_ai.citations import as_ai1_reads

# Profiles kept between cohorts (one per ranking group); the oldest goes first past this.
MAX_PROFILES = 16
# Scores are compared rounded, so float summation noise cannot split a tie.
SCORE_DIGITS = 9

# A ranking group: the run, and a digest of what AI 1 is given of its rubric and JD.
GroupKey = tuple[str, str]


@dataclass(frozen=True)
class Queued:
    """A held job as the ordering sees it: `seq` is its arrival number in this process."""

    job: UUID
    seq: int
    run: UUID | None
    inp: EvaluationInput


class CohortOrder(NamedTuple):
    """The cohort's jobs in the order they will be taken; counts for the log only."""

    jobs: list[UUID]
    groups: int
    ranked: int


def group_key(item: Queued) -> GroupKey | None:
    """None for a single application's job (never ranked); else the run and the digest of its
    rubric and JD as AI 1 is given them. Keyed on the run, a later run on the same position
    never overtakes an earlier run's jobs."""
    if item.run is None:
        return None
    shared = hashlib.sha256(ai1_shared_part(item.inp).encode("utf-8")).hexdigest()
    return str(item.run), shared


def _profile(inp: EvaluationInput) -> KeywordProfile:
    return profile_from([(c.title, c.description) for c in inp.criteria], inp.jd_text)


def cohort_order(
    items: Sequence[Queued],
    profiles: MutableMapping[GroupKey, KeywordProfile],
    stopping: Callable[[], bool],
) -> CohortOrder:
    """The cohort in the order it will be taken: arrival order, except that the slots of a
    ranked group's jobs are filled by keyword score descending, then seq; a single job is a
    group of its own and stays in its slot. Once `stopping()` says so, the cohort is returned
    in arrival order."""
    arrival = sorted(items, key=lambda item: item.seq)
    keys: list[GroupKey | UUID] = [group_key(item) or item.job for item in arrival]
    groups: dict[GroupKey | UUID, list[Queued]] = {}
    for key, item in zip(keys, arrival, strict=True):
        groups.setdefault(key, []).append(item)
    ranked = 0
    for key, members in groups.items():
        if isinstance(key, UUID) or len(members) < 2:
            continue
        if stopping():
            return CohortOrder([item.job for item in arrival], len(groups), 0)
        profile = profiles.get(key)
        if profile is None:
            profile = profiles[key] = _profile(members[0].inp)
            while len(profiles) > MAX_PROFILES:
                del profiles[next(iter(profiles))]
        counts = {}
        for member in members:
            if stopping():
                return CohortOrder([item.job for item in arrival], len(groups), 0)
            counts[str(member.job)] = term_counts(
                profile, "\n".join(as_ai1_reads(member.inp.pages))
            )
        scored = scores(profile, counts)
        members.sort(key=lambda member: (-round(scored[str(member.job)], SCORE_DIGITS), member.seq))
        ranked += len(members)
    # Each arrival slot takes the next job of the group that arrived there.
    turns = {key: iter(members) for key, members in groups.items()}
    return CohortOrder([next(turns[key]).job for key in keys], len(groups), ranked)
