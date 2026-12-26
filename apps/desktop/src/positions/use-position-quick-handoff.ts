import { useCallback, useEffect, useState, type RefObject } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Definition,
  JD,
  JobSource,
  Position,
  PositionPage,
} from "@cv/api-client/position";
import { staffAuthorityKey } from "@cv/api-client/company";
import { jdSourceOrDefault, sourceDraftFromJd } from "./jd-source";
import {
  clearQuickPositionHandoff,
  consumeQuickPositionHandoff,
  saveQuickPositionHandoff,
} from "./quick-create-handoff";
import type {
  QuickPositionCreated,
  QuickPositionSourceFailure,
} from "./quick-create-types";
import type { PositionTab } from "./use-position-tab";
import { useQuickCreateProgress } from "./use-quick-create-progress";
import {
  createdQuickPositionMessage,
  keepPendingSourceRetry,
  pendingSourceRetry,
  type DeferredQuickNotice,
  type SourceDraft,
} from "./workspace-store";
import type { OpenedPositionFocus } from "./next-step-focus";

export function usePositionQuickHandoff({
  session,
  authority,
  companyId,
  selected,
  detailLoaded,
  busy,
  uncertain,
  dirty,
  selectionLocked,
  aiDraft,
  position,
  jds,
  sources,
  page,
  dirtyRef,
  selectionLockedRef,
  aiDraftRef,
  focusOpenedRef,
  handoffHandledPositionRef,
  resetEditorState,
  onSelectPosition,
  onSelectTab,
  onOpenPosition,
  onOpenCompany,
  onRefresh,
  onStatusReset,
  onSuccess,
  onSubmitJdSource,
  choose,
}: {
  session: MemorySessionState;
  authority: string | null;
  companyId: string;
  selected: string | null;
  detailLoaded: boolean;
  busy: boolean;
  uncertain: boolean;
  dirty: boolean;
  selectionLocked: boolean;
  aiDraft: Definition | null;
  position: Position | null;
  jds: readonly JD[];
  sources: readonly JobSource[];
  page: PositionPage | null;
  dirtyRef: RefObject<boolean>;
  selectionLockedRef: RefObject<boolean>;
  aiDraftRef: RefObject<Definition | null>;
  focusOpenedRef: RefObject<OpenedPositionFocus | null>;
  handoffHandledPositionRef: RefObject<string | null>;
  resetEditorState: () => void;
  onSelectPosition: (id: string) => void;
  onSelectTab: (tab: PositionTab | null) => void;
  onOpenPosition?:
    ((companyId: string, positionId: string) => void) | undefined;
  onOpenCompany?: ((companyId: string) => void) | undefined;
  onRefresh: () => void;
  onStatusReset: () => void;
  onSuccess: (message: string) => void;
  onSubmitJdSource: (
    draft: SourceDraft,
    options?: { key?: string | undefined },
  ) => Promise<void>;
  choose: (id: string | null) => boolean;
}) {
  const [droppedQuickProgress, setDroppedQuickProgress] = useState<
    string | null
  >(null);
  const [deferredQuickNotice, setDeferredQuickNotice] =
    useState<DeferredQuickNotice | null>(null);
  const [sourceRetry, setSourceRetry] =
    useState<QuickPositionSourceFailure | null>(() =>
      pendingSourceRetry(session, companyId, selected),
    );

  useEffect(() => {
    setSourceRetry(pendingSourceRetry(session, companyId, selected));
  }, [session, companyId, selected]);

  const clearSourceRetryFor = useCallback(
    (positionId: string | null) => {
      if (positionId === null) return;
      keepPendingSourceRetry(session, authority, companyId, positionId, null);
      if (positionId === selected) {
        setSourceRetry(null);
      }
    },
    [session, authority, companyId, selected],
  );

  // Clear an obsolete step-4 retry once this mount has read the position's detail
  // and an approved source exists, the position is archived, or the current JD moved away.
  useEffect(() => {
    if (!detailLoaded || sourceRetry === null || selected === null) return;
    const active = position?.id === selected ? position : null;
    if (active === null) return;
    const archived = active.archived_at !== null;
    const hasApprovedSource = sources.some(
      (item) => item.position_id === selected && item.status === "approved",
    );
    const currentJd =
      active.current_jd_id !== null
        ? jds.find(
            (jd) =>
              jd.id === active.current_jd_id && jd.position_id === selected,
          )
        : undefined;
    const jdChangedOrUnapproved =
      active.current_jd_id === null ||
      (sourceRetry.checkpoint.jdId !== null &&
        active.current_jd_id !== sourceRetry.checkpoint.jdId) ||
      (currentJd !== undefined
        ? currentJd.status !== "approved"
        : active.readiness.authored_requirements !== "approved");
    if (!archived && !hasApprovedSource && !jdChangedOrUnapproved) return;
    keepPendingSourceRetry(session, authority, companyId, selected, null);
    setSourceRetry(null);
  }, [
    detailLoaded,
    sourceRetry,
    selected,
    position,
    jds,
    sources,
    session,
    authority,
    companyId,
  ]);

  const takeQuickHandoff = useCallback((): boolean => {
    const handoff = consumeQuickPositionHandoff(authority, companyId);
    if (!handoff) return false;
    handoffHandledPositionRef.current = handoff.positionId;
    const hasUnsaved = dirtyRef.current || aiDraftRef.current !== null;
    if (selectionLockedRef.current || hasUnsaved) {
      onStatusReset();
      setDeferredQuickNotice({
        message: handoff.message,
        positionId: handoff.positionId,
      });
      return true;
    }
    resetEditorState();
    setDeferredQuickNotice(null);
    onSelectTab(null);
    onSelectPosition(handoff.positionId);
    const retry = pendingSourceRetry(session, companyId, handoff.positionId);
    setSourceRetry(retry);
    onStatusReset();
    if (retry === null && handoff.message !== "") {
      onSuccess(handoff.message);
    }
    focusOpenedRef.current = "next-step";
    return true;
  }, [
    authority,
    companyId,
    session,
    dirtyRef,
    selectionLockedRef,
    aiDraftRef,
    focusOpenedRef,
    handoffHandledPositionRef,
    resetEditorState,
    onSelectPosition,
    onSelectTab,
    onStatusReset,
    onSuccess,
  ]);

  const progress = useQuickCreateProgress(session, authority, companyId, {
    onBeforeOpen: () => {
      setDroppedQuickProgress(null);
    },
    onPartialSaved: () => {
      onRefresh();
    },
    onBackgroundSettled: (created) => {
      onRefresh();
      if (created === null || staffAuthorityKey(session) !== authority) return;
      if (!takeQuickHandoff()) {
        onStatusReset();
        const baseMessage = createdQuickPositionMessage(created);
        const prefix = baseMessage.endsWith(".")
          ? baseMessage
          : `${baseMessage}.`;
        onSuccess(
          created.companyId !== companyId && created.companyName !== ""
            ? `${prefix} Vị trí thuộc công ty ${created.companyName}.`
            : baseMessage,
        );
      }
    },
  });

  const {
    quickCreateOpen,
    quickRunPending,
    quickCreateCheckpoint,
    clearQuickProgress,
  } = progress;
  const keptPositionId = quickCreateCheckpoint.positionId;
  const keptJdSaved = quickCreateCheckpoint.jdSaved;

  useEffect(() => {
    if (quickCreateOpen || quickRunPending || keptPositionId === null) {
      return;
    }
    const records = [
      ...(detailLoaded && position?.id === keptPositionId ? [position] : []),
      ...(page?.items.filter((item) => item.id === keptPositionId) ?? []),
    ];
    const reason = records.some((item) => item.archived_at !== null)
      ? "Vị trí vừa tạo đã được lưu trữ."
      : !keptJdSaved && records.some((item) => item.current_jd_id !== null)
        ? "Vị trí vừa tạo đã có mô tả công việc."
        : keptJdSaved &&
            detailLoaded &&
            sources.some(
              (item) =>
                item.position_id === keptPositionId &&
                item.status === "approved",
            )
          ? "Vị trí vừa tạo đã có nguồn đã duyệt."
          : null;
    if (reason === null) return;
    clearQuickProgress();
    setDroppedQuickProgress(reason);
  }, [
    quickCreateOpen,
    quickRunPending,
    keptPositionId,
    keptJdSaved,
    clearQuickProgress,
    detailLoaded,
    position,
    page,
    sources,
  ]);

  useEffect(() => {
    takeQuickHandoff();
  }, [takeQuickHandoff]);

  useEffect(() => {
    return () => {
      if (!authority || staffAuthorityKey(session) !== authority) {
        clearQuickPositionHandoff();
      }
    };
  }, [session, authority]);

  function openQuickCreate() {
    progress.openQuickCreate(busy || uncertain);
  }

  function handleQuickOpenCreatedCompany(targetCompanyId: string) {
    progress.clearQuickProgress();
    if (targetCompanyId === companyId) {
      onRefresh();
      return;
    }
    if (onOpenCompany) {
      onOpenCompany(targetCompanyId);
      return;
    }
    if (typeof window !== "undefined") {
      const target = encodeURIComponent(targetCompanyId);
      window.location.hash = `#positions/${target}`;
    }
  }

  function handleQuickCreated(created: QuickPositionCreated) {
    progress.clearQuickProgress();
    if (created.sourceFailure && authority !== null) {
      keepPendingSourceRetry(
        session,
        authority,
        created.companyId,
        created.positionId,
        created.sourceFailure,
      );
    }
    const createdMessage = createdQuickPositionMessage(created);
    if (created.companyId === companyId) {
      if (
        selectionLocked ||
        ((dirty || aiDraft !== null) &&
          (typeof window === "undefined" ||
            !window.confirm(
              "Nội dung đang soạn chưa lưu sẽ bị bỏ qua nếu mở vị trí vừa tạo. Bạn có muốn tiếp tục?",
            )))
      ) {
        onStatusReset();
        setDeferredQuickNotice({
          message: createdMessage,
          positionId: created.positionId,
        });
        onRefresh();
        return;
      }
      const retry = created.sourceFailure ?? null;
      resetEditorState();
      setDeferredQuickNotice(null);
      onStatusReset();
      if (retry === null) {
        onSuccess(createdMessage);
      }
      onSelectTab(null);
      onSelectPosition(created.positionId);
      setSourceRetry(retry);
      focusOpenedRef.current = "next-step";
      onRefresh();
      return;
    }
    if (authority) {
      saveQuickPositionHandoff({
        authority,
        companyId: created.companyId,
        positionId: created.positionId,
        message: createdMessage,
      });
    }
    if (onOpenPosition) {
      onOpenPosition(created.companyId, created.positionId);
      return;
    }
    if (typeof window !== "undefined") {
      const target = encodeURIComponent(created.companyId);
      window.location.hash = `#positions/${target}`;
    }
  }

  function handleOpenDeferredPosition() {
    if (!deferredQuickNotice) return;
    const { positionId, message: noticeMessage } = deferredQuickNotice;
    if (choose(positionId)) {
      setDeferredQuickNotice(null);
      onSelectTab(null);
      const retry = pendingSourceRetry(session, companyId, positionId);
      setSourceRetry(retry);
      if (retry === null && noticeMessage !== "") onSuccess(noticeMessage);
      focusOpenedRef.current = "next-step";
    }
  }

  function retryQuickSource() {
    if (
      !detailLoaded ||
      sourceRetry === null ||
      busy ||
      uncertain ||
      selected === null ||
      position === null ||
      position.id !== selected
    ) {
      return;
    }
    const targetJdId = sourceRetry.checkpoint.jdId;
    if (
      position.current_jd_id === null ||
      (targetJdId !== null && position.current_jd_id !== targetJdId)
    ) {
      clearSourceRetryFor(selected);
      return;
    }
    const matchedJd = jds.find(
      (jd) =>
        jd.id === (targetJdId ?? position.current_jd_id) &&
        jd.position_id === position.id,
    );
    if (matchedJd !== undefined) {
      if (matchedJd.status !== "approved") {
        clearSourceRetryFor(selected);
        return;
      }
    } else if (
      jds.length > 0 ||
      position.readiness.authored_requirements !== "approved"
    ) {
      clearSourceRetryFor(selected);
      return;
    }
    const jdForSource = matchedJd ?? {
      version: sourceRetry.checkpoint.jdVersion ?? 1,
      source:
        sourceRetry.checkpoint.jdSource ??
        jdSourceOrDefault(sourceRetry.input.jdSource),
    };
    const sourceDraft = sourceDraftFromJd(
      jdForSource,
      sourceRetry.input.jdUsageRight,
    );
    const sameRevision =
      sourceRetry.checkpoint.positionRevision !== null &&
      position.revision === sourceRetry.checkpoint.positionRevision;
    void onSubmitJdSource(
      sourceDraft,
      sameRevision ? { key: sourceRetry.checkpoint.keys.source } : undefined,
    );
  }

  return {
    quickCreateOpen: progress.quickCreateOpen,
    setQuickCreateOpen: progress.setQuickCreateOpen,
    quickCreateCheckpoint: progress.quickCreateCheckpoint,
    setQuickCreateCheckpoint: progress.setQuickCreateCheckpoint,
    quickCreateDraft: progress.quickCreateDraft,
    setQuickCreateDraft: progress.setQuickCreateDraft,
    quickRunPending: progress.quickRunPending,
    quickRunFailure: progress.quickRunFailure,
    droppedQuickProgress,
    deferredQuickNotice,
    setDeferredQuickNotice,
    quickProgressStore: progress.quickProgressStore,
    sourceRetry,
    clearSourceRetryFor,
    retryQuickSource,
    openQuickCreate,
    handleQuickPartialClose: progress.handleQuickPartialClose,
    handleQuickOpenCreatedCompany,
    handleQuickCreated,
    handleOpenDeferredPosition,
  };
}
