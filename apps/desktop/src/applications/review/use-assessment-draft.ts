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
  draftChanged,
  draftFrom,
  EMPTY_ENTRY,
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
  const savingRef = useRef(false);
  const scopeRef = useRef({ repository, applicationId });
  const [context, setContext] = useState<AssessmentContext | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [conflictCount, setConflictCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [appliedProposal, setAppliedProposal] = useState<AiProposal | null>(
    null,
  );
  const [appliedCriteria, setAppliedCriteria] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [overrideReasons, setOverrideReasons] = useState<
    Record<string, string>
  >({});
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [overrideFocusSeq, setOverrideFocusSeq] = useState(0);
  const [hints, setHints] = useState<Record<string, string>>({});
  // Reused after a lost response so a retry cannot create a second revision.
  const pendingKey = useRef(new RetryKey());

  const load = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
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
      setAppliedProposal(null);
      setAppliedCriteria(new Set());
      setOverrideReasons({});
      setOverrideError(null);
      setOverrideFocusSeq(0);
      setHints({});
    }
    void load(controller.signal);
    return () => {
      controller.abort();
      if (lifetimeRef.current === controller) lifetimeRef.current = null;
      savingRef.current = false;
    };
  }, [load, repository, applicationId]);

  /** Reads the facts that can be cited now but keeps the unsaved draft, without what is gone. */
  const reloadFacts = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const value = await repository.context(applicationId, signal);
        if (signal?.aborted) return;
        setContext(value);
        setDraft((previous) => keepDraft(value, previous));
      } catch {
        // The panel keeps what it shows; saving or opening it again reads the facts anew.
      }
    },
    [repository, applicationId],
  );

  // Facts were reviewed beside the panel.
  const refreshedFor = useRef(refreshKey);
  useEffect(() => {
    if (refreshedFor.current === refreshKey) return;
    refreshedFor.current = refreshKey;
    const controller = new AbortController();
    void reloadFacts(controller.signal);
    return () => {
      controller.abort();
    };
  }, [refreshKey, reloadFacts]);

  /** Every manual change of a criterion drops its AI hint and the override error. */
  function change(key: string, next: (entry: Draft[string]) => Draft[string]) {
    setHints((prev) => without(prev, key));
    setOverrideError(null);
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
    setHints({});
    setOverrideError(null);
    setDraft((prev) => withAllEvidence(context, prev, evidence));
  }

  function setOverrideReason(key: string, text: string) {
    setOverrideReasons((prev) => ({ ...prev, [key]: text }));
    setOverrideError(null);
  }

  function applyItems(proposal: AiProposal, items: AiCriterionProposal[]) {
    if (!context) return;
    const switching =
      appliedProposal !== null && appliedProposal.id !== proposal.id;
    setAppliedProposal(proposal);
    setAppliedCriteria((prev) => {
      const next = switching ? new Set<string>() : new Set(prev);
      for (const item of items) next.add(item.criterion_key);
      return next;
    });
    if (switching) setOverrideReasons({});
    setOverrideError(null);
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
    setAppliedProposal(null);
    setAppliedCriteria(new Set());
    setOverrideReasons({});
    setOverrideError(null);
    setOverrideFocusSeq(0);
    setHints({});
  }

  async function save() {
    const signal = lifetimeRef.current?.signal;
    if (!context || saving || savingRef.current || signal?.aborted) return;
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
    setOverrideError(null);
    setSaving(true);
    setMessage(null);
    setConflict(false);
    try {
      await repository.write(applicationId, pendingKey.current.for(body), body);
      if (signal?.aborted) return;
      setSavedCount((count) => count + 1);
      pendingKey.current.settle();
      setReason("");
      clearApplied();
      const loaded = await load(signal);
      if (signal?.aborted) return;
      setMessage(
        loaded
          ? "Đã lưu đánh giá."
          : "Đã lưu đánh giá, nhưng chưa đọc lại được phiên bản mới từ máy chủ. Hãy tải lại màn hình trước khi sửa tiếp.",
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
      } else if (failure?.code === "ASSESSMENT_OVERRIDE_REASON_REQUIRED") {
        setOverrideError(
          "Nhập lý do cho mọi tiêu chí có mức khác đề xuất AI trước khi lưu.",
        );
        setOverrideFocusSeq((value) => value + 1);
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
    setReason,
    message,
    conflict,
    conflictCount,
    saving,
    savedCount,
    appliedProposal,
    appliedCriteria,
    overrideReasons,
    overrideError,
    overrideFocusSeq,
    hints,
    dirty,
    retry: () => {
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
