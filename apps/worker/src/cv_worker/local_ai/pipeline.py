"""Evaluations: AI 1 → stop → check quotes → AI 2 per criterion → stop, for one CV or a batch.

Only one model runs at a time. A batch loads AI 1 once for all its CVs, then AI 2 once for the
CVs that kept a validated quote; CVs of one position and rubric run back to back, so AI 1 reads
their shared prompt prefix only once. Every CV keeps its own budget (ai1.task_budget_ms: a
base, plus a share per AI 1 request and per criterion, so a long rubric gets the time its work
needs), counted over its own requests plus its share of each model process it used, from asking
for the load until the process is gone (AI_QUALIFICATION R3 counts loading and unloading);
passing it is AI_TIMEOUT whatever step was running. For a batch of one this is the CV's
wall-clock time. One CV failing never fails another: after a failure that
leaves the model process gone or still busy (crash, memory ceiling, timeout, interruption) that
CV fails and the model is started again for the CVs left. `evaluate` is a batch of one.

The peak working set is read again after every turn that left the process up
(ModelClient.settle), before the answer counts. The peak never goes down, so a ceiling passed
while a CV's request ran fails that CV (or, when that CV failed already with an answered error,
ends the process); the CVs that settled before it ran under the ceiling and keep their results,
and the next CV is never blamed for it: it runs on a new start.

A batch gets its inputs through leases (`evaluate_leased`): each CV's lease is asked again
right before each of its model turns and before every request of a turn (one turn sends one AI 1
request per criterion group, or one AI 2 request per quoted criterion). A lease that refuses
(the job was erased or settled meanwhile) fails that CV before its next request is sent, so
nothing of it reaches a model after that. Between turns the pipeline keeps only what AI 1 wrote
and the quotes it checked, never the CV text. A failure is kept as a new error with its code
only (`_bare`), never as the error that was raised: that one's traceback holds the frames it
passed through, with their locals (the input, the AI 1 requests built from it, the model's
answer), and refers back to the item, a cycle that only the cyclic collector would free.

`on_done` hears each outcome as soon as it is final, while no model process runs: after the AI 1
stage for a CV that failed there or kept no validated quote, after the AI 2 stage for the rest.
The API runner stores each result then, so a CV does not wait for a stage it has no part in.
`on_spent` hears, right before, the time charged to that CV against its budget (measurement).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from time import monotonic
from uuid import UUID

from cv_foundation.ai_proposal_contracts import (
    AiCriterionProposal,
    AiJobStep,
    AiProposalDraft,
    AiStatus,
)
from cv_foundation.settings import LocalAISettings

from cv_worker.local_ai.ai1 import (
    OUTPUT_INVALID,
    SENTENCE_BREAK,
    Ai1Criterion,
    Ai1Output,
    CriterionBrief,
    EvaluationInput,
    ReviewedFact,
    ai1_shared_part,
    run_ai1,
    task_budget_ms,
    validated_quotes,
)
from cv_worker.local_ai.ai2 import NO_QUOTES, Ai2Decision, run_ai2
from cv_worker.local_ai.citations import Quote
from cv_worker.local_ai.supervisor import (
    INPUT_TOO_LONG,
    LocalAIError,
    ModelClient,
    ModelRole,
    Supervisor,
)

TIMEOUT = "AI_TIMEOUT"
# Failures that are the server's own answer: its process is alive and its slot free again.
ANSWERED = frozenset({OUTPUT_INVALID, INPUT_TOO_LONG})
BATCH_TOO_LARGE = "LOCAL_AI_BATCH_TOO_LARGE"

Outcome = AiProposalDraft | LocalAIError
# The input of one batch item, asked for right before each of its model turns. It raises
# LocalAIError when the input may no longer be used (its job was erased or settled meanwhile),
# and that item fails with the error before anything of it reaches a model.
Lease = Callable[[], EvaluationInput]
# Told the lease index and outcome of a batch item once that outcome is final, with no model
# process running. An exception it raises ends the batch.
Done = Callable[[int, Outcome], None]
# Told the lease index of a batch item and the seconds charged to it against
# its budget (its requests plus its shares of loads and stops), once, right before
# Done hears its outcome; nothing is charged to it after that.
Spent = Callable[[int, float], None]
# Told the lease index of a batch item and the step it is on (AiJobStep): "quotes" or
# "levels" right before each of its model turns, "quotes_done" when an AI 1 turn returned
# with a validated quote, "levels_done" when an AI 2 turn returned, and None when a turn
# returned without a quote or raised. A turn may start again on a new model process. Only
# the step is told, never the input.
StepTold = Callable[[int, AiJobStep | None], None]


def _bare(error: LocalAIError) -> LocalAIError:
    """The same code without the traceback, context or cause of a raised error."""
    return LocalAIError(error.code)


def _remaining(deadline: float) -> float:
    left = deadline - monotonic()
    if left <= 0:
        raise LocalAIError(TIMEOUT)
    return left


class DeadlineClient(ModelClient):
    """Clamps every request to the time left and reports a late answer as AI_TIMEOUT."""

    def __init__(self, inner: ModelClient, deadline: float) -> None:
        self._inner = inner
        self._deadline = deadline

    def health(self, timeout_s: float) -> bool:
        left = self._deadline - monotonic()
        if left <= 0:
            return False
        return self._inner.health(min(timeout_s, left))

    def settle(self) -> None:
        self._inner.settle()

    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]:
        left = _remaining(self._deadline)
        try:
            result = self._inner.post(path, body, min(timeout_s, left))
        except LocalAIError as error:
            if monotonic() >= self._deadline:
                raise LocalAIError(TIMEOUT) from error
            raise
        _remaining(self._deadline)
        return result


def criterion_status(written: Ai1Criterion, quotes: Sequence[Quote]) -> AiStatus:
    """What the CV shows for a criterion, as AI 1 said it and the validated quotes allow
    (AI_CV_Intelligence_PRD_Chi_Tiet.md, 9.2). The worker, never AI 1, says UNKNOWN: when AI 1
    claims evidence none of which is in the CV, or says NOT_SHOWN beside a validated quote. A
    MATCH resting only on DECLARED quotes is PARTIAL: a listed skill alone does not meet a
    criterion (10.5)."""
    if not quotes:
        return "NOT_SHOWN" if written.status == "NOT_SHOWN" and not written.quotes else "UNKNOWN"
    if written.status == "NOT_SHOWN":
        return "UNKNOWN"
    if written.status == "MATCH" and all(quote.kind == "DECLARED" for quote in quotes):
        return "PARTIAL"
    return written.status


def suggested_reviews(facts: Sequence[ReviewedFact], quotes: Sequence[Quote]) -> list[UUID]:
    ids: list[UUID] = []
    for fact in facts:
        overlaps = any(
            fact.page == quote.page and fact.start < quote.end and quote.start < fact.end
            for quote in quotes
        )
        if overlaps and fact.review_id not in ids:
            ids.append(fact.review_id)
    return ids


class _Leased(ModelClient):
    """Asks the item's lease again before every request: once its input is withdrawn, the
    turn fails before its next request is sent, and the process stays as the last request
    left it (up and free)."""

    def __init__(self, inner: ModelClient, lease: Lease) -> None:
        self._inner = inner
        self._lease = lease

    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]:
        self._lease()
        return self._inner.post(path, body, timeout_s)


class _Watch(ModelClient):
    """Passes requests through and tells whether the server is still busy with the last one."""

    def __init__(self, inner: ModelClient) -> None:
        self._inner = inner
        self.busy = False

    def post(self, path: str, body: dict[str, object], timeout_s: float) -> dict[str, object]:
        self.busy = True
        try:
            result = self._inner.post(path, body, timeout_s)
        except LocalAIError as error:
            self.busy = error.code not in ANSWERED
            raise
        self.busy = False
        return result


@dataclass(eq=False)
class _Item:
    """One CV of a batch while it is evaluated; dropped with the batch. It keeps no CV text:
    the input comes from `lease` at each turn, and only the rubric part, what AI 1 wrote and the
    quotes it checked stay between turns."""

    lease: Lease
    budget_s: float
    group: str = ""
    spent_s: float = 0.0
    failure: LocalAIError | None = None
    criteria: list[CriterionBrief] = field(default_factory=list)
    facts: list[ReviewedFact] = field(default_factory=list)
    written: Ai1Output | None = None
    quotes: dict[str, list[Quote]] = field(default_factory=dict)
    rejected: int = 0
    decisions: dict[str, Ai2Decision] = field(default_factory=dict)
    # Heard with the item each time it fails, wherever that happens (evaluate_leased clears its
    # step). Told the item, so the hook holds no reference to it.
    on_fail: Callable[[_Item], None] | None = None

    @property
    def left_s(self) -> float:
        return self.budget_s - self.spent_s

    def fail(self, error: LocalAIError) -> None:
        """The first failure counts; one after the budget ran out is a timeout. What the item
        produced so far is dropped: it is never part of a result. Only the code is kept
        (`_bare`), so nothing the raised error's traceback refers to outlives it."""
        if self.failure is None:
            late = error.code != TIMEOUT and self.left_s <= 0
            self.failure = LocalAIError(TIMEOUT) if late else _bare(error)
        self.written = None
        self.quotes.clear()
        self.decisions.clear()
        if self.on_fail is not None:
            self.on_fail(self)

    def result(self) -> Outcome:
        if self.failure is not None:
            return self.failure
        if self.written is None:
            raise RuntimeError("LOCAL_AI_ITEM_UNFINISHED")
        return _draft(
            self.criteria, self.facts, self.written, self.quotes, self.rejected, self.decisions
        )


Step = Callable[[ModelClient, _Item], None]


def _charge(items: Sequence[_Item], seconds: float) -> None:
    """An even share of a model process's time outside requests (load, stop) for each item it
    was started for."""
    for item in items:
        item.spent_s += seconds / len(items)


def _stage(supervisor: Supervisor, role: ModelRole, items: Sequence[_Item], step: Step) -> None:
    """Run `step` for every item, in order, on as few starts of `role` as failures allow.

    A start is shared: its load time and, once the block is left, the time until the process
    is gone are split evenly over the items it was started for. The load may take as long as
    the most patient of them could pay for its share; an item whose budget is gone fails before
    its turn, and one whose budget the stop used up fails then (R3). A step that leaves the
    server busy or gone ends the process, and the items after it get a new one.

    An answer counts once the memory reading after it is under the ceiling (settle). A breach
    seen then fails the item that just ran. One seen before the first item ran means the
    loaded model alone does not fit: every item of that start fails, as when it never came up.
    One seen only on leaving, after the last item settled, fails that last item (R2)."""
    queue = [item for item in items if item.failure is None]
    while queue:
        for item in queue:
            if item.left_s <= 0:
                item.fail(LocalAIError(TIMEOUT))
        planned = [item for item in queue if item.failure is None]
        if not planned:
            return
        queue = list(planned)
        started = monotonic()
        load_deadline = started + len(planned) * max(item.left_s for item in planned)
        # When the block was left; None while the model never came up.
        leaving: float | None = None
        last: _Item | None = None
        failure: LocalAIError | None = None
        try:
            with supervisor.model(role, deadline=load_deadline) as client:
                try:
                    _charge(planned, monotonic() - started)
                    client.settle()
                    while queue:
                        item = queue.pop(0)
                        if item.left_s <= 0:
                            item.fail(LocalAIError(TIMEOUT))
                            continue
                        last = item
                        if _turn(client, item, step):
                            break
                finally:
                    leaving = monotonic()
        except LocalAIError as error:
            if leaving is None:
                # The model never came up: every item it was started for fails with it.
                _charge(planned, monotonic() - started)
                for item in planned:
                    item.fail(error)
                return
            failure = _bare(error)
        if failure is not None:
            # Before any item ran (e.g. over the ceiling once loaded), the model alone does not
            # fit and a new start would not either: every item left fails. Raised on leaving,
            # after the last answer settled, only the item that ran last can have caused it
            # (R2); one that failed already keeps its code.
            for item in queue if last is None else [last]:
                item.fail(failure)
        # Stopping the process is part of each item's time, as loading is.
        _charge(planned, monotonic() - leaving)
        for item in planned:
            if item.failure is None and item.left_s <= 0:
                item.fail(LocalAIError(TIMEOUT))
        if failure is not None and last is None:
            return


def _turn(client: ModelClient, item: _Item, step: Step) -> bool:
    """One item's step on a running model; True when the process is gone or still busy, so
    the items after it need a new start."""
    watch = _Watch(client)
    begun = monotonic()
    failure: LocalAIError | None = None
    down = False
    try:
        step(DeadlineClient(_Leased(watch, item.lease), begun + item.left_s), item)
    except LocalAIError as error:
        # Never the raised error itself: its traceback holds this frame, and so `item`.
        failure, down = _bare(error), watch.busy
    if not down:
        try:
            # The process stayed under its ceiling while this turn ran, or the turn does not
            # count. After an answered failure the item keeps its code and a breach only ends
            # the process: the next item must not be blamed for it.
            client.settle()
        except LocalAIError as error:
            failure, down = failure or _bare(error), True
    item.spent_s += monotonic() - begun
    if failure is not None:
        item.fail(failure)
    return down


def _write(client: ModelClient, item: _Item, settings: LocalAISettings) -> None:
    """AI 1 for one CV, then its quotes checked against the CV."""
    inp = item.lease()
    written = run_ai1(client, inp, settings)
    by_key = {criterion.criterion_key: criterion for criterion in written.criteria}
    for criterion in inp.criteria:
        claims = by_key[criterion.key].quotes
        item.quotes[criterion.key], missing = validated_quotes(claims, inp.pages)
        item.rejected += missing
    item.criteria = list(inp.criteria)
    item.facts = list(inp.reviewed_facts)
    item.written = written


def _score(client: ModelClient, item: _Item, settings: LocalAISettings) -> None:
    """AI 2 for every criterion of one CV; one without a validated quote is not sent. The lease
    is asked again before each request (_Leased): quotes of a withdrawn input never reach AI 2."""
    for criterion in item.criteria:
        item.decisions[criterion.key] = run_ai2(
            client, criterion, item.quotes[criterion.key], settings
        )


def _grouped(items: Sequence[_Item]) -> list[_Item]:
    """Items of one position and rubric back to back, groups in order of their first item, so
    each AI 1 request after the first of a group reuses the cached shared prefix."""
    groups: dict[str, list[_Item]] = {}
    for item in items:
        groups.setdefault(item.group, []).append(item)
    return [item for group in groups.values() for item in group]


def _item(lease: Lease, settings: LocalAISettings) -> _Item:
    """A batch item grouped by its input's shared AI 1 prefix, with the budget its rubric needs
    (ai1.task_budget_ms); an input already withdrawn fails the item at once, before any model
    is loaded for it."""
    item = _Item(lease=lease, budget_s=settings.task_base_ms / 1000)
    try:
        inp = lease()
        item.budget_s = task_budget_ms(inp, settings) / 1000
        item.group = ai1_shared_part(inp)
    except LocalAIError as error:
        item.fail(error)
    return item


# The explanation of a criterion without a validated quote, in the worker's words: AI 1's own
# may only speak of what it quoted (AI_CV_Intelligence_PRD_Chi_Tiet.md, 13.6), and without a
# quote it described CV text it had not quoted (r3, T05 in English: "tự thiết kế và viết tài
# liệu OpenAPI cho 35 endpoint" beside quotes: []) or a list it had not quoted (r3, T03).
NOT_SHOWN_VI = "CV chưa thể hiện tiêu chí này."
UNCHECKED_VI = (
    "Chưa xác định được: không có đoạn nào của CV được kiểm chứng nguyên văn cho tiêu chí này."
)


# The worker's explanation of a criterion with validated quotes when nothing of AI 1's own is
# left (consistent): one for quotes that only list a skill, one for quotes that tell of work done.
LISTED_VI = "Các đoạn trích chỉ liệt kê kỹ năng hoặc công cụ liên quan tới tiêu chí này."
APPLIED_VI = "Các đoạn trích kể việc đã làm có liên quan tới tiêu chí này."
# A sentence that says the CV only lists the skill ("CV chỉ liệt kê Python trong kỹ năng"), and
# the sentence meant for a criterion without quotes.
LISTED_TALK = re.compile(r"(?<!\w)chỉ\s+(?:liệt\s+kê|nêu\s+tên|ghi\s+tên|nhắc\s+tên)(?!\w)", re.I)
NOT_SHOWN_TALK = re.compile(r"(?<!\w)CV\s+chưa\s+thể\s+hiện\s+tiêu\s+chí\s+này(?!\w)", re.I)


def consistent(text: str, quotes: Sequence[Quote]) -> str:
    """AI 1's explanation without the sentences its quotes contradict: one that says the CV only
    lists the skill beside a quote that tells of work done (r4: "CV chỉ liệt kê Python trong kỹ
    năng…" beside three CONTEXTUAL quotes of a job or a graduation project, in cv03, cv05 and T04),
    and the sentence for a criterion without quotes ("CV chưa thể hiện tiêu chí này.") beside
    validated quotes. With nothing left, the worker's sentence for the kinds of the quotes
    (LISTED_VI, APPLIED_VI). The explanation must speak of its evidence
    (AI_CV_Intelligence_PRD_Chi_Tiet.md, bản 1.0, 21/11/2026, 13.6)."""
    listed = all(quote.kind == "DECLARED" for quote in quotes)
    kept = [
        sentence
        for sentence in SENTENCE_BREAK.split(text)
        if sentence
        and not NOT_SHOWN_TALK.search(sentence)
        and (listed or not LISTED_TALK.search(sentence))
    ]
    if not any(char.isalpha() for char in " ".join(kept)):
        return LISTED_VI if listed else APPLIED_VI
    return " ".join(kept)


def explanation(written: Ai1Criterion, quotes: Sequence[Quote], status: AiStatus) -> str:
    """AI 1's explanation, as far as its validated quotes bear it out (consistent), when the
    criterion kept one; else the worker's."""
    if quotes:
        return consistent(written.explanation_vi, quotes)
    return NOT_SHOWN_VI if status == "NOT_SHOWN" else UNCHECKED_VI


def _draft(
    criteria: Sequence[CriterionBrief],
    facts: Sequence[ReviewedFact],
    written: Ai1Output,
    quotes: dict[str, list[Quote]],
    rejected: int,
    scored: dict[str, Ai2Decision],
) -> AiProposalDraft:
    by_key = {criterion.criterion_key: criterion for criterion in written.criteria}
    # A criterion AI 2 was not asked about has no validated quote; with none at all AI 2 is
    # not loaded.
    decisions = {criterion.key: scored.get(criterion.key, NO_QUOTES) for criterion in criteria}
    statuses = {
        criterion.key: criterion_status(by_key[criterion.key], quotes[criterion.key])
        for criterion in criteria
    }
    return AiProposalDraft(
        criteria=[
            AiCriterionProposal(
                criterion_key=criterion.key,
                level=decisions[criterion.key].level,
                reason=decisions[criterion.key].reason,
                status=statuses[criterion.key],
                probabilities=decisions[criterion.key].probabilities,
                quotes=quotes[criterion.key],
                jd_keywords=by_key[criterion.key].jd_keywords,
                explanation_vi=explanation(
                    by_key[criterion.key], quotes[criterion.key], statuses[criterion.key]
                ),
                missing_vi=by_key[criterion.key].missing_vi,
                suggested_review_ids=suggested_reviews(facts, quotes[criterion.key]),
            )
            for criterion in criteria
        ],
        summary_vi=written.summary_vi,
        verify_items_vi=written.verify_items_vi,
        interview_questions_vi=written.interview_questions_vi,
        rejected_quotes=rejected,
    )


def evaluate_leased(
    supervisor: Supervisor,
    leases: Sequence[Lease],
    settings: LocalAISettings,
    on_done: Done | None = None,
    on_spent: Spent | None = None,
    on_step: StepTold | None = None,
) -> list[Outcome]:
    """One outcome per lease, in lease order: its proposal or the error it failed with.

    AI 1 is started once for all inputs and AI 2 once for those with a validated quote; more
    often only after a failure that took the process down. At most settings.batch_max_jobs
    leases. `on_done` hears every outcome once, as soon as it is final (module docstring),
    before this returns, and `on_spent` that item's charged time right before. `on_step` hears
    where each item is as its model turns start and end (StepTold). Nothing of the inputs is
    kept once this returns."""
    if len(leases) > settings.batch_max_jobs:
        raise ValueError(BATCH_TOO_LARGE)
    items = [_item(lease, settings) for lease in leases]
    reported: set[int] = set()

    def report(final: Callable[[_Item], bool]) -> None:
        for index, item in enumerate(items):
            if index in reported or not final(item):
                continue
            reported.add(index)
            if on_spent is not None:
                on_spent(index, item.spent_s)
            if on_done is not None:
                on_done(index, item.result())

    position = {id(item): index for index, item in enumerate(items)}

    told: dict[int, AiJobStep | None] = {}

    def tell(item: _Item, step: AiJobStep | None) -> None:
        index = position[id(item)]
        # Each change once (a turn that raised and the failure it brings both clear the step),
        # and no clearing for an item never told a step.
        if on_step is None or told.get(index) == step:
            return
        told[index] = step
        on_step(index, step)

    def cleared(item: _Item) -> None:
        if id(item) in position:
            tell(item, None)

    # A failure after a turn returned (the memory check after the answer, a breach seen on
    # leaving, a budget spent by a stop) clears the step that turn told.
    for item in items:
        item.on_fail = cleared

    def write(client: ModelClient, item: _Item) -> None:
        tell(item, "quotes")
        try:
            _write(client, item, settings)
        except BaseException:
            tell(item, None)
            raise
        tell(item, "quotes_done" if any(item.quotes.values()) else None)

    def score(client: ModelClient, item: _Item) -> None:
        tell(item, "levels")
        try:
            _score(client, item, settings)
        except BaseException:
            tell(item, None)
            raise
        tell(item, "levels_done")

    ordered = _grouped(items)
    _stage(supervisor, ModelRole.AI1, ordered, write)
    quoted = [item for item in ordered if item.failure is None and any(item.quotes.values())]
    # The AI 1 process is gone: an item without an AI 2 turn is final now.
    report(lambda item: item not in quoted)
    _stage(supervisor, ModelRole.AI2, quoted, score)
    report(lambda _item: True)
    return [item.result() for item in items]


def _fixed(inp: EvaluationInput) -> Lease:
    return lambda: inp


def evaluate_batch(
    supervisor: Supervisor,
    inputs: Sequence[EvaluationInput],
    settings: LocalAISettings,
    on_done: Done | None = None,
    on_spent: Spent | None = None,
) -> list[Outcome]:
    """`evaluate_leased` over inputs that stay usable for the whole batch."""
    return evaluate_leased(supervisor, [_fixed(inp) for inp in inputs], settings, on_done, on_spent)


def evaluate(
    supervisor: Supervisor, inp: EvaluationInput, settings: LocalAISettings
) -> AiProposalDraft:
    """One CV: a batch of one, whose failure is raised."""
    [outcome] = evaluate_batch(supervisor, [inp], settings)
    if isinstance(outcome, LocalAIError):
        raise outcome
    return outcome
