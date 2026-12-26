import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AssessmentRepository,
  AssessmentRequestError,
  type AiCriterionProposal,
  type AiProposal,
  type AssessmentContext,
  type AssessmentWrite,
} from "@cv/api-client/assessment";
import { outcomeUnknown, RetryKey } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  applyProposal,
  citingFacts,
  draftChanged,
  draftFrom,
  EMPTY_ENTRY,
  hasUnbasedLevel,
  isAttested,
  keepDraft,
  ratingsFor,
  withAllEvidence,
  withFacts,
  type Draft,
} from "./draft";

function without(record: Record<string, string>, key: string) {
  if (!(key in record)) return record;
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

/**
 * The staff's unsaved assessment of one application. It lives above the tabs of the review
 * panel, so switching tabs never loses it. The server computes every total and
 * recommendation; saving appends a revision and never edits one.
 */
/** Refusals that a fact withdrawn, reviewed again or newly read since the panel opened explains. */
const FACTS_CHANGED: ReadonlySet<string> = new Set([
  "ASSESSMENT_EVIDENCE_INVALID",
  "ASSESSMENT_EVIDENCE_REQUIRED",
  "ASSESSMENT_LEVEL_ABOVE_EVIDENCE",
]);

export function useAssessmentDraft(
  session: MemorySessionState,
  applicationId: string,
  /** Changed by the host after facts were reviewed beside the panel: read them again. */
  refreshKey: number,
) {
  const repository = useMemo(
    () => new AssessmentRepository(session),
    [session],
  );
  const lifetimeRef = useRef<AbortController | null>(null);
  const reloadRef = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const scopeRef = useRef({ repository, applicationId });
  const [context, setContext] = useState<AssessmentContext | null>(null);
  const contextRef = useRef<AssessmentContext | null>(null);
  contextRef.current = context;
  const [draft, setDraft] = useState<Draft>({});
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [conflictCount, setConflictCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [savedHere, setSavedHere] = useState(false);
  const [appliedProposal, setAppliedProposal] = useState<AiProposal | null>(
    null,
  );
  const [appliedCriteria, setAppliedCriteria] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [overrideReasons, setOverrideReasons] = useState<
    Record<string, string>
  >({});
  const [hints, setHints] = useState<Record<string, string>>({});
  // Reused after a lost response so a retry cannot create a second revision.
  const pendingKey = useRef(new RetryKey());

  const load = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
      reloadRef.current?.abort();
      reloadRef.current = null;
      try {
        const value = await repository.context(applicationId, signal);
        if (signal?.aborted) return false;
        setContext(value);
        setDraft(draftFrom(value));
        setMessage(null);
        setConflict(false);
        return true;
      } catch (error) {
        if (signal?.aborted) return false;
        setConflict(false);
        setMessage(
          error instanceof AssessmentRequestError
            ? error.detail
            : "Chưa đọc được đánh giá.",
        );
        return false;
      }
    },
    [repository, applicationId],
  );

  useEffect(() => {
    pendingKey.current.settle();
    const controller = new AbortController();
    lifetimeRef.current = controller;
    savingRef.current = false;
    setSaving(false);
    if (
      scopeRef.current.repository !== repository ||
      scopeRef.current.applicationId !== applicationId
    ) {
      scopeRef.current = { repository, applicationId };
      setContext(null);
      setDraft({});
      setReason("");
      setMessage(null);
      setConflict(false);
      setConflictCount(0);
      setSavedCount(0);
      setSavedHere(false);
      setAppliedProposal(null);
      setAppliedCriteria(new Set());
      setOverrideReasons({});
      setHints({});
    }
    void load(controller.signal);
    return () => {
      controller.abort();
      if (lifetimeRef.current === controller) lifetimeRef.current = null;
      reloadRef.current?.abort();
      reloadRef.current = null;
      savingRef.current = false;
    };
  }, [load, repository, applicationId]);

  /** Reads the facts that can be cited now but keeps the unsaved draft, without what is gone. */
  const reloadFacts = useCallback(
    async (signal?: AbortSignal) => {
      reloadRef.current?.abort();
      const controller = new AbortController();
      reloadRef.current = controller;
      const activeSignal = signal
        ? AbortSignal.any([signal, controller.signal])
        : controller.signal;
      try {
        const value = await repository.context(applicationId, activeSignal);
        if (activeSignal.aborted) return;
        setContext((previous) =>
          previous
            ? {
                ...value,
                current_revision: previous.current_revision,
                history: previous.history,
              }
            : value,
        );
        setDraft((previous) => keepDraft(value, previous));
      } catch {
        // The panel keeps what it shows; saving or opening it again reads the facts anew.
      } finally {
        if (reloadRef.current === controller) reloadRef.current = null;
      }
    },
    [repository, applicationId],
  );

  // Facts were reviewed beside the panel.
  const refreshedFor = useRef(refreshKey);
  useEffect(() => {
    if (refreshedFor.current === refreshKey) return;
    refreshedFor.current = refreshKey;
    void reloadFacts(lifetimeRef.current?.signal);
    return () => {
      reloadRef.current?.abort();
    };
  }, [refreshKey, reloadFacts]);

  /** Every manual change of a criterion drops its AI hint. */
  function change(key: string, next: (entry: Draft[string]) => Draft[string]) {
    setSavedHere(false);
    setHints((prev) => without(prev, key));
    setDraft((prev) => ({ ...prev, [key]: next(prev[key] ?? EMPTY_ENTRY) }));
  }

  function setLevel(key: string, level: number | null) {
    change(key, (entry) => ({ ...entry, level }));
  }

  function setFacts(key: string, facts: string[]) {
    if (!context) return;
    change(key, (entry) => withFacts(context, entry, facts));
  }

  function setAllEvidence(evidence: boolean) {
    if (!context) return;
    setSavedHere(false);
    setHints({});
    setDraft((prev) => withAllEvidence(context, prev, evidence));
  }

  function updateReason(text: string) {
    setSavedHere(false);
    setReason(text);
  }

  function setOverrideReason(key: string, text: string) {
    setSavedHere(false);
    setOverrideReasons((prev) => ({ ...prev, [key]: text }));
  }

  function applyItems(proposal: AiProposal, items: AiCriterionProposal[]) {
    if (!context) return;
    if (!citingFacts(context) && !isAttested(draft)) return;
    const switching =
      appliedProposal !== null && appliedProposal.id !== proposal.id;
    setSavedHere(false);
    setAppliedProposal(proposal);
    setAppliedCriteria((prev) => {
      const next = switching ? new Set<string>() : new Set(prev);
      for (const item of items) next.add(item.criterion_key);
      return next;
    });
    if (switching) setOverrideReasons({});
    setMessage(null);
    setConflict(false);
    const applied = applyProposal(
      context,
      draft,
      switching ? {} : hints,
      items,
      proposal.source.document_id,
    );
    setDraft(applied.draft);
    setHints(applied.hints);
  }

  function clearApplied() {
    setSavedHere(false);
    setAppliedProposal(null);
    setAppliedCriteria(new Set());
    setOverrideReasons({});
    setHints({});
  }

  async function save() {
    const signal = lifetimeRef.current?.signal;
    if (
      !context ||
      saving ||
      savingRef.current ||
      signal?.aborted ||
      hasUnbasedLevel(context, draft)
    )
      return;
    reloadRef.current?.abort();
    reloadRef.current = null;
    const revising = context.current_revision > 0;
    const body: AssessmentWrite = {
      expected_revision: context.current_revision,
      ai_proposal_id: appliedProposal ? appliedProposal.id : null,
      ratings: ratingsFor(
        context,
        draft,
        appliedProposal,
        overrideReasons,
        reason,
      ),
      reason: revising ? reason.trim() || null : null,
    };
    savingRef.current = true;
    setSaving(true);
    setSavedHere(false);
    setMessage(null);
    setConflict(false);
    try {
      const { assessment } = await repository.write(
        applicationId,
        pendingKey.current.for(body),
        body,
      );
      if (signal?.aborted) return;
      const base = contextRef.current ?? context;
      const nextContext: AssessmentContext = {
        ...base,
        current_revision: Math.max(base.current_revision, assessment.revision),
        history: [
          assessment,
          ...base.history.filter((item) => item.id !== assessment.id),
        ].sort((a, b) => b.revision - a.revision),
      };
      setContext(nextContext);
      setDraft(draftFrom(nextContext));
      setSavedCount((count) => count + 1);
      pendingKey.current.settle();
      setReason("");
      clearApplied();
      const loaded = await load(signal);
      if (signal?.aborted) return;
      setSavedHere(true);
      setMessage(
        loaded
          ? null
          : "Đã lưu đánh giá, nhưng chưa làm mới đầy đủ từ máy chủ. Nếu có thay đổi khác, hãy tải lại màn hình.",
      );
    } catch (error) {
      if (signal?.aborted) return;
      const failure = error instanceof AssessmentRequestError ? error : null;
      // Keep the key only when the outcome is unknown; a refusal needs a new command.
      if (!failure || !outcomeUnknown(failure.status))
        pendingKey.current.settle();
      if (failure?.code === "ASSESSMENT_REVISION_CONFLICT") {
        // Drop any bound AI proposal and reason before loading the newer revision.
        clearApplied();
        setReason("");
        // load() replaces the draft and clears the message, so explain afterwards.
        const loaded = await load(signal);
        if (signal?.aborted) return;
        setConflict(true);
        setConflictCount((count) => count + 1);
        setMessage(
          loaded
            ? "Đánh giá vừa được người khác lưu phiên bản mới. Bảng đang hiện phiên bản đó; nhập lại thay đổi của bạn nếu vẫn cần."
            : "Đánh giá vừa được người khác lưu phiên bản mới, nhưng chưa đọc lại được phiên bản đó. Hãy tải lại màn hình trước khi lưu lại.",
        );
      } else if (failure?.code === "ASSESSMENT_PROPOSAL_INVALID") {
        // Saving again with the same proposal would fail the same way: unbind it
        // and keep the staff's levels so they can save without it.
        clearApplied();
        setMessage(
          "Đề xuất AI đã gắn không còn dùng được cho hồ sơ này nên đã được bỏ gắn. Mức đã chọn vẫn giữ; lưu lại để ghi đánh giá không kèm đề xuất, hoặc chạy lại AI.",
        );
      } else {
        if (failure?.code && FACTS_CHANGED.has(failure.code)) {
          await reloadFacts(signal);
          if (signal?.aborted) return;
        }
        setMessage(failure?.detail ?? "Chưa lưu được đánh giá.");
      }
    } finally {
      if (!signal?.aborted) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }

  const attested = isAttested(draft);

  const dirty =
    context !== null &&
    (draftChanged(context, draft) ||
      reason.trim() !== "" ||
      appliedProposal !== null ||
      Object.values(overrideReasons).some((text) => text.trim() !== ""));

  // Warn before closing or reloading the window while manual scoring changes are unsaved.
  useEffect(() => {
    if (!dirty || typeof window === "undefined") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);

  return {
    repository,
    context,
    draft,
    attested,
    reason,
    setReason: updateReason,
    message,
    conflict,
    conflictCount,
    saving,
    savedCount,
    savedHere,
    appliedProposal,
    appliedCriteria,
    overrideReasons,
    hints,
    dirty,
    retry: () => {
      setSavedHere(false);
      setMessage(null);
      setConflict(false);
      void load(lifetimeRef.current?.signal);
    },
    setLevel,
    setFacts,
    setAllEvidence,
    setOverrideReason,
    applyItems,
    clearApplied,
    save,
  };
}

export type AssessmentDraft = ReturnType<typeof useAssessmentDraft>;
