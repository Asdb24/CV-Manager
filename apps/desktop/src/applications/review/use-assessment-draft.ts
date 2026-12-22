import { useCallback, useEffect, useRef, useState } from "react";
import {
  AssessmentRepository,
  AssessmentRequestError,
  type AiCriterionProposal,
  type AiProposal,
  type AssessmentContext,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  applyProposal,
  draftChanged,
  draftFrom,
  EMPTY_ENTRY,
  keepDraft,
  ratingsFor,
  withEvidence,
  withFacts,
  type Draft,
} from "./draft";

/** The outcome is unknown: the same key may be resent and the server replays it. */
function outcomeUnknown(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

function without(record: Record<string, string>, key: string) {
  if (!(key in record)) return record;
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

/**
 * The staff's unsaved assessment of one application. It lives above the tabs of the review
 * panel, so switching tabs never loses it. The server computes every total and
 * recommendation; saving appends a revision and never edits one.
 */
export function useAssessmentDraft(
  session: MemorySessionState,
  applicationId: string,
  /** Changed by the host after facts were reviewed beside the panel: read them again. */
  refreshKey: number,
  onAccessRevoked?: (message: string) => void,
) {
  const repository = useRef(new AssessmentRepository(session));
  const onAccessRevokedRef = useRef(onAccessRevoked);
  onAccessRevokedRef.current = onAccessRevoked;
  const [context, setContext] = useState<AssessmentContext | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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
  const [hints, setHints] = useState<Record<string, string>>({});
  // Reused after a lost response so a retry cannot create a second revision.
  const pendingKey = useRef<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const value = await repository.current.context(applicationId, signal);
        setContext(value);
        setDraft(draftFrom(value));
        setMessage(null);
      } catch (error) {
        if (signal?.aborted) return;
        if (
          error instanceof AssessmentRequestError &&
          error.code === "BATCH_ACCESS_REVOKED"
        ) {
          setContext(null);
          setDraft({});
          clearApplied();
          const detail =
            error.detail ||
            "Lô chấm này đã được thu hồi hoặc giao cho nhân viên khác.";
          setMessage(detail);
          onAccessRevokedRef.current?.(detail);
          return;
        }
        setMessage(
          error instanceof AssessmentRequestError
            ? error.detail
            : "Chưa đọc được đánh giá.",
        );
      }
    },
    [applicationId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
    };
  }, [load]);

  // Facts reviewed beside the panel: read the context again but keep the unsaved draft.
  const refreshedFor = useRef(refreshKey);
  useEffect(() => {
    if (refreshedFor.current === refreshKey) return;
    refreshedFor.current = refreshKey;
    const controller = new AbortController();
    void repository.current
      .context(applicationId, controller.signal)
      .then((value) => {
        setContext(value);
        setDraft((previous) => keepDraft(value, previous));
      })
      .catch(() => {
        // The panel keeps what it shows; saving or opening it again reads the facts anew.
      });
    return () => {
      controller.abort();
    };
  }, [refreshKey, applicationId]);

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

  function setEvidence(key: string, evidence: boolean) {
    change(key, (entry) => withEvidence(entry, evidence));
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
    const applied = applyProposal(
      context,
      draft,
      switching ? {} : hints,
      items,
    );
    setDraft(applied.draft);
    setHints(applied.hints);
  }

  function clearApplied() {
    setAppliedProposal(null);
    setAppliedCriteria(new Set());
    setOverrideReasons({});
    setOverrideError(null);
    setHints({});
  }

  async function save() {
    if (!context) return;
    const revising = context.current_revision > 0;
    setOverrideError(null);
    setSaving(true);
    setMessage(null);
    pendingKey.current ??= crypto.randomUUID();
    try {
      await repository.current.write(applicationId, pendingKey.current, {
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
      });
      pendingKey.current = null;
      setReason("");
      clearApplied();
      await load();
      setMessage("Đã lưu đánh giá.");
    } catch (error) {
      const failure = error instanceof AssessmentRequestError ? error : null;
      // Keep the key only when the outcome is unknown; a refusal needs a new command.
      if (!failure || !outcomeUnknown(failure.status))
        pendingKey.current = null;
      if (failure?.code === "BATCH_ACCESS_REVOKED") {
        setContext(null);
        setDraft({});
        clearApplied();
        const detail =
          failure.detail ||
          "Lô chấm này đã được thu hồi hoặc giao cho nhân viên khác.";
        setMessage(detail);
        onAccessRevokedRef.current?.(detail);
      } else if (failure?.code === "ASSESSMENT_REVISION_CONFLICT") {
        // load() replaces the draft and clears the message, so explain afterwards.
        await load();
        setMessage(
          "Đánh giá vừa được người khác lưu phiên bản mới. Bảng đang hiện phiên bản đó; nhập lại thay đổi của bạn nếu vẫn cần.",
        );
      } else if (failure?.code === "ASSESSMENT_OVERRIDE_REASON_REQUIRED") {
        setOverrideError(
          "Nhập lý do cho mọi tiêu chí có mức khác đề xuất AI trước khi lưu.",
        );
      } else if (failure?.code === "ASSESSMENT_PROPOSAL_INVALID") {
        // Saving again with the same proposal would fail the same way: unbind it
        // and keep the staff's levels so they can save without it.
        clearApplied();
        setMessage(
          "Đề xuất AI đã gắn không còn dùng được cho hồ sơ này nên đã được bỏ gắn. Mức đã chọn vẫn giữ; lưu lại để ghi đánh giá không kèm đề xuất, hoặc chạy lại AI.",
        );
      } else {
        setMessage(failure?.detail ?? "Chưa lưu được đánh giá.");
      }
    } finally {
      setSaving(false);
    }
  }

  const dirty =
    context !== null &&
    (draftChanged(context, draft) ||
      reason.trim() !== "" ||
      appliedProposal !== null ||
      Object.values(overrideReasons).some((text) => text.trim() !== ""));

  return {
    repository: repository.current,
    context,
    draft,
    reason,
    setReason,
    message,
    saving,
    appliedProposal,
    appliedCriteria,
    overrideReasons,
    overrideError,
    hints,
    dirty,
    retry: () => {
      setMessage(null);
      void load();
    },
    setLevel,
    setFacts,
    setEvidence,
    setOverrideReason,
    applyItems,
    clearApplied,
    save,
  };
}

export type AssessmentDraft = ReturnType<typeof useAssessmentDraft>;
