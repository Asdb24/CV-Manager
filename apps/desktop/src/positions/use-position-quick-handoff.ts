import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Definition,
  JobSource,
  Position,
  PositionPage,
} from "@cv/api-client/position";
import { staffAuthorityKey } from "@cv/api-client/company";
import {
  clearQuickPositionHandoff,
  consumeQuickPositionHandoff,
  runQuickCreateFlow,
  saveQuickPositionHandoff,
  type PermissionCollection,
} from "./quick-create-flow";
import { createQuickCreateTransport } from "./quick-create-transport";
import type {
  QuickPositionCreated,
  QuickPositionSourceFailure,
} from "./quick-create";
import type { PositionTab } from "./use-position-tab";
import { useQuickCreateProgress } from "./use-quick-create-progress";
import {
  createdQuickPositionMessage,
  keepPendingSourceRetry,
  pendingSourceRetry,
  type DeferredQuickNotice,
  type DraftSnapshot,
} from "./workspace-store";

export function usePositionQuickHandoff({
  session,
  authority,
  companyId,
  permissions,
  selected,
  busy,
  uncertain,
  dirty,
  selectionLocked,
  aiDraft,
  position,
  sources,
  page,
  restoredRef,
  dirtyRef,
  selectionLockedRef,
  aiDraftRef,
  focusSelectedHeadingRef,
  handoffHandledPositionRef,
  resetEditorState,
  onSelectPosition,
  onSelectTab,
  onOpenPosition,
  onOpenCompany,
  onRefresh,
  onStatusReset,
  onSuccess,
  choose,
}: {
  session: MemorySessionState;
  authority: string | null;
  companyId: string;
  permissions: PermissionCollection;
  selected: string | null;
  busy: boolean;
  uncertain: boolean;
  dirty: boolean;
  selectionLocked: boolean;
  aiDraft: Definition | null;
  position: Position | null;
  sources: readonly JobSource[];
  page: PositionPage | null;
  restoredRef: RefObject<DraftSnapshot | undefined>;
  dirtyRef: RefObject<boolean>;
  selectionLockedRef: RefObject<boolean>;
  aiDraftRef: RefObject<Definition | null>;
  focusSelectedHeadingRef: RefObject<boolean>;
  handoffHandledPositionRef: RefObject<string | null>;
  resetEditorState: () => void;
  onSelectPosition: (id: string) => void;
  onSelectTab: (tab: PositionTab | null) => void;
  onOpenPosition?:
    | ((companyId: string, positionId: string, tab?: PositionTab) => void)
    | undefined;
  onOpenCompany?: ((companyId: string) => void) | undefined;
  onRefresh: () => void;
  onStatusReset: () => void;
  onSuccess: (message: string) => void;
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
  const [retryingSource, setRetryingSource] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSourceRetry(pendingSourceRetry(session, companyId, selected));
  }, [session, companyId, selected]);

  // Clear an obsolete step-4 retry once an approved source exists or the position is archived.
  useEffect(() => {
    if (sourceRetry === null || selected === null) return;
    const archived = position?.id === selected && position.archived_at !== null;
    const hasApprovedSource = sources.some(
      (item) => item.position_id === selected && item.status === "approved",
    );
    if (!archived && !hasApprovedSource) return;
    keepPendingSourceRetry(session, authority, companyId, selected, null);
    setSourceRetry(null);
  }, [sourceRetry, selected, position, sources, session, authority, companyId]);

  const takeQuickHandoff = useCallback(
    (onMount: boolean): boolean => {
      const handoff = consumeQuickPositionHandoff(authority, companyId);
      if (!handoff) return false;
      handoffHandledPositionRef.current = handoff.positionId;
      const restoredSnapshot = onMount ? restoredRef.current : undefined;
      const hasRestoredDirty = restoredSnapshot
        ? restoredSnapshot.dirty
        : dirtyRef.current || aiDraftRef.current !== null;
      if (selectionLockedRef.current || hasRestoredDirty) {
        onStatusReset();
        setDeferredQuickNotice({
          message: handoff.message,
          positionId: handoff.positionId,
          tab: handoff.tab ?? "criteria",
        });
        return true;
      }
      resetEditorState();
      setDeferredQuickNotice(null);
      onSelectTab(handoff.tab ?? "criteria");
      onSelectPosition(handoff.positionId);
      setSourceRetry(
        pendingSourceRetry(session, companyId, handoff.positionId),
      );
      onStatusReset();
      if (handoff.message !== "") {
        onSuccess(handoff.message);
      }
      focusSelectedHeadingRef.current = true;
      return true;
    },
    [
      authority,
      companyId,
      session,
      restoredRef,
      dirtyRef,
      selectionLockedRef,
      aiDraftRef,
      focusSelectedHeadingRef,
      handoffHandledPositionRef,
      resetEditorState,
      onSelectPosition,
      onSelectTab,
      onStatusReset,
      onSuccess,
    ],
  );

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
      if (!takeQuickHandoff(false)) {
        onStatusReset();
        const baseMessage = createdQuickPositionMessage(created);
        if (baseMessage !== "") {
          onSuccess(
            created.companyId !== companyId && created.companyName !== ""
              ? `${baseMessage} Vị trí thuộc công ty ${created.companyName}.`
              : baseMessage,
          );
        }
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
    if (
      quickCreateOpen ||
      quickRunPending ||
      keptPositionId === null ||
      keptJdSaved
    ) {
      return;
    }
    const records = [
      ...(position?.id === keptPositionId ? [position] : []),
      ...(page?.items.filter((item) => item.id === keptPositionId) ?? []),
    ];
    const reason = records.some((item) => item.archived_at !== null)
      ? "Vị trí vừa tạo đã được lưu trữ."
      : records.some((item) => item.current_jd_id !== null)
        ? "Vị trí vừa tạo đã có mô tả công việc."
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
    position,
    page,
  ]);

  useEffect(() => {
    takeQuickHandoff(true);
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
          message:
            createdMessage ||
            "Đã tạo vị trí và duyệt mô tả công việc (chưa ghi được nguồn).",
          positionId: created.positionId,
          tab: "criteria",
        });
        onRefresh();
        return;
      }
      resetEditorState();
      setDeferredQuickNotice(null);
      onStatusReset();
      if (createdMessage !== "") {
        onSuccess(createdMessage);
      }
      onSelectTab("criteria");
      onSelectPosition(created.positionId);
      setSourceRetry(created.sourceFailure ?? null);
      focusSelectedHeadingRef.current = true;
      onRefresh();
      return;
    }
    if (authority) {
      saveQuickPositionHandoff({
        authority,
        companyId: created.companyId,
        positionId: created.positionId,
        message: createdMessage,
        tab: "criteria",
      });
    }
    if (onOpenPosition) {
      onOpenPosition(created.companyId, created.positionId, "criteria");
      return;
    }
    if (typeof window !== "undefined") {
      const target = encodeURIComponent(created.companyId);
      window.location.hash = `#positions/${target}`;
    }
  }

  function handleOpenDeferredPosition() {
    if (!deferredQuickNotice) return;
    const {
      positionId,
      message: noticeMessage,
      tab: noticeTab,
    } = deferredQuickNotice;
    if (choose(positionId)) {
      setDeferredQuickNotice(null);
      if (noticeTab) onSelectTab(noticeTab);
      setSourceRetry(pendingSourceRetry(session, companyId, positionId));
      if (noticeMessage !== "") onSuccess(noticeMessage);
      focusSelectedHeadingRef.current = true;
    }
  }

  async function retryQuickSource() {
    if (
      sourceRetry === null ||
      sourceRetry.stale ||
      retryingSource ||
      busy ||
      uncertain ||
      selected === null
    ) {
      return;
    }
    const targetPositionId = selected;
    const ticket = session.ticket();
    setRetryingSource(true);
    try {
      const outcome = await runQuickCreateFlow(
        sourceRetry.input,
        sourceRetry.checkpoint,
        createQuickCreateTransport(session),
        permissions,
      );
      if (!mountedRef.current || !session.isCurrent(ticket)) return;
      if (outcome.ok) {
        keepPendingSourceRetry(
          session,
          authority,
          companyId,
          targetPositionId,
          null,
        );
        setSourceRetry(null);
        onStatusReset();
        onSuccess("Đã ghi mô tả công việc làm nguồn đã duyệt.");
        onRefresh();
        return;
      }
      const updatedRetry: QuickPositionSourceFailure = {
        ...sourceRetry,
        message: outcome.message,
        stale: outcome.stale === true,
        checkpoint: outcome.checkpoint,
      };
      keepPendingSourceRetry(
        session,
        authority,
        companyId,
        targetPositionId,
        updatedRetry,
      );
      setSourceRetry(updatedRetry);
    } finally {
      if (mountedRef.current && session.isCurrent(ticket)) {
        setRetryingSource(false);
      }
    }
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
    retryingSource,
    retryQuickSource,
    openQuickCreate,
    handleQuickPartialClose: progress.handleQuickPartialClose,
    handleQuickOpenCreatedCompany,
    handleQuickCreated,
    handleOpenDeferredPosition,
  };
}
