import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type {
  Definition,
  Position,
  PositionPage,
} from "@cv/api-client/position";
import { staffAuthorityKey } from "@cv/api-client/company";
import {
  clearQuickPositionHandoff,
  consumeQuickPositionHandoff,
  createQuickCreateCheckpoint,
  saveQuickPositionHandoff,
  type QuickCreateCheckpoint,
} from "./quick-create-flow";
import type {
  QuickPositionCreated,
  QuickPositionDraft,
  QuickPositionProgressStore,
} from "./quick-create";
import {
  createdQuickPositionMessage,
  keepQuickPositionFailure,
  keepQuickPositionProgress,
  keptQuickPositionProgress,
  pendingQuickPositionRun,
  quickPositionFailure,
  quickPositionProgressStore,
  type DeferredQuickNotice,
  type DraftSnapshot,
} from "./workspace-store";

export function usePositionQuickHandoff({
  session,
  authority,
  companyId,
  appearance,
  busy,
  uncertain,
  dirty,
  selectionLocked,
  aiDraft,
  position,
  page,
  restoredRef,
  dirtyRef,
  selectionLockedRef,
  aiDraftRef,
  focusSelectedHeadingRef,
  resetEditorState,
  onSelectPosition,
  onRefresh,
  onStatusReset,
  onSuccess,
  choose,
}: {
  session: MemorySessionState;
  authority: string | null;
  companyId: string;
  appearance: "authoring" | "reference";
  busy: boolean;
  uncertain: boolean;
  dirty: boolean;
  selectionLocked: boolean;
  aiDraft: Definition | null;
  position: Position | null;
  page: PositionPage | null;
  restoredRef: RefObject<DraftSnapshot | undefined>;
  dirtyRef: RefObject<boolean>;
  selectionLockedRef: RefObject<boolean>;
  aiDraftRef: RefObject<Definition | null>;
  focusSelectedHeadingRef: RefObject<boolean>;
  resetEditorState: () => void;
  onSelectPosition: (id: string) => void;
  onRefresh: () => void;
  onStatusReset: () => void;
  onSuccess: (message: string) => void;
  choose: (id: string | null) => boolean;
}) {
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [keptQuick] = useState(() =>
    keptQuickPositionProgress(session, companyId),
  );
  const [quickCreateCheckpoint, setQuickCreateCheckpoint] =
    useState<QuickCreateCheckpoint>(
      () => keptQuick?.checkpoint ?? createQuickCreateCheckpoint(),
    );
  const [quickCreateDraft, setQuickCreateDraft] =
    useState<QuickPositionDraft | null>(() => keptQuick?.draft ?? null);
  const [quickRun, setQuickRun] = useState(() =>
    pendingQuickPositionRun(session, companyId),
  );
  const quickRunPending = quickRun !== null;
  const [quickRunFailure, setQuickRunFailure] = useState(() =>
    quickPositionFailure(session, companyId),
  );
  const [droppedQuickProgress, setDroppedQuickProgress] = useState<
    string | null
  >(null);
  const [deferredQuickNotice, setDeferredQuickNotice] =
    useState<DeferredQuickNotice | null>(null);

  const quickProgressStore = useMemo<QuickPositionProgressStore>(
    () => ({
      ...quickPositionProgressStore(session, authority, companyId),
      leftRunning() {
        const run = pendingQuickPositionRun(session, companyId);
        if (run === null) return;
        setQuickCreateOpen(false);
        setQuickRun(run);
      },
    }),
    [session, authority, companyId],
  );

  useEffect(() => {
    if (pendingQuickPositionRun(session, companyId) !== null) return;
    keepQuickPositionProgress(session, authority, companyId, {
      checkpoint: quickCreateCheckpoint,
      draft: quickCreateDraft,
    });
  }, [session, authority, companyId, quickCreateCheckpoint, quickCreateDraft]);

  useEffect(() => {
    const positionId = quickCreateCheckpoint.positionId;
    if (
      quickCreateOpen ||
      quickRunPending ||
      positionId === null ||
      quickCreateCheckpoint.jdSaved
    ) {
      return;
    }
    const records = [
      ...(position?.id === positionId ? [position] : []),
      ...(page?.items.filter((item) => item.id === positionId) ?? []),
    ];
    const reason = records.some((item) => item.archived_at !== null)
      ? "Vị trí vừa tạo đã được lưu trữ."
      : records.some((item) => item.current_jd_id !== null)
        ? "Vị trí vừa tạo đã có mô tả công việc."
        : null;
    if (reason === null) return;
    keepQuickPositionProgress(session, authority, companyId, null);
    setQuickCreateCheckpoint(createQuickCreateCheckpoint());
    setQuickCreateDraft(null);
    setDroppedQuickProgress(reason);
  }, [
    session,
    authority,
    companyId,
    quickCreateOpen,
    quickRunPending,
    quickCreateCheckpoint,
    position,
    page,
  ]);

  const takeQuickHandoff = useCallback(
    (onMount: boolean): boolean => {
      const handoff = consumeQuickPositionHandoff(authority, companyId);
      if (!handoff) return false;
      const restoredSnapshot = onMount ? restoredRef.current : undefined;
      const hasRestoredDirty = restoredSnapshot
        ? restoredSnapshot.dirty
        : dirtyRef.current || aiDraftRef.current !== null;
      if (selectionLockedRef.current || hasRestoredDirty) {
        onStatusReset();
        setDeferredQuickNotice({
          message: handoff.message,
          positionId: handoff.positionId,
        });
        return true;
      }
      resetEditorState();
      setDeferredQuickNotice(null);
      onSelectPosition(handoff.positionId);
      onStatusReset();
      onSuccess(handoff.message);
      focusSelectedHeadingRef.current = true;
      return true;
    },
    [
      authority,
      companyId,
      restoredRef,
      dirtyRef,
      selectionLockedRef,
      aiDraftRef,
      focusSelectedHeadingRef,
      resetEditorState,
      onSelectPosition,
      onStatusReset,
      onSuccess,
    ],
  );

  useEffect(() => {
    takeQuickHandoff(true);
  }, [takeQuickHandoff]);

  useEffect(() => {
    if (quickRun === null) return;
    let active = true;
    void quickRun.then((created) => {
      if (!active) return;
      const kept = keptQuickPositionProgress(session, companyId);
      setQuickCreateCheckpoint(
        kept?.checkpoint ?? createQuickCreateCheckpoint(),
      );
      setQuickCreateDraft(kept?.draft ?? null);
      setQuickRunFailure(quickPositionFailure(session, companyId));
      setQuickRun(null);
      onRefresh();
      if (created === null || staffAuthorityKey(session) !== authority) return;
      if (!takeQuickHandoff(false)) {
        onStatusReset();
        onSuccess(
          created.companyId !== companyId && created.companyName !== ""
            ? `${createdQuickPositionMessage(created)} Vị trí thuộc công ty ${created.companyName}.`
            : createdQuickPositionMessage(created),
        );
      }
    });
    return () => {
      active = false;
    };
  }, [
    quickRun,
    session,
    authority,
    companyId,
    onRefresh,
    onStatusReset,
    onSuccess,
    takeQuickHandoff,
  ]);

  useEffect(() => {
    return () => {
      if (!authority || staffAuthorityKey(session) !== authority) {
        clearQuickPositionHandoff();
      }
    };
  }, [session, authority]);

  function openQuickCreate() {
    if (busy || uncertain || quickRunPending) return;
    keepQuickPositionFailure(session, authority, companyId, null);
    setQuickRunFailure(null);
    setDroppedQuickProgress(null);
    setQuickCreateOpen(true);
  }

  function handleQuickPartialClose(nextCheckpoint: QuickCreateCheckpoint) {
    keepQuickPositionProgress(session, authority, companyId, {
      checkpoint: nextCheckpoint,
      draft: quickCreateDraft,
    });
    setQuickCreateCheckpoint(nextCheckpoint);
    setQuickCreateOpen(false);
    if (
      nextCheckpoint.companyId !== null ||
      nextCheckpoint.positionId !== null
    ) {
      onRefresh();
    }
  }

  function handleQuickOpenCreatedCompany(targetCompanyId: string) {
    keepQuickPositionProgress(session, authority, companyId, null);
    setQuickCreateOpen(false);
    setQuickCreateCheckpoint(createQuickCreateCheckpoint());
    setQuickCreateDraft(null);
    if (targetCompanyId === companyId) {
      onRefresh();
      return;
    }
    if (typeof window !== "undefined") {
      const section = appearance === "reference" ? "positions" : "companies";
      window.location.hash = `#${section}/${encodeURIComponent(targetCompanyId)}`;
    }
  }

  function handleQuickCreated(created: QuickPositionCreated) {
    keepQuickPositionProgress(session, authority, companyId, null);
    setQuickCreateOpen(false);
    setQuickCreateCheckpoint(createQuickCreateCheckpoint());
    setQuickCreateDraft(null);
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
      resetEditorState();
      setDeferredQuickNotice(null);
      onStatusReset();
      onSuccess(createdMessage);
      onSelectPosition(created.positionId);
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
      });
    }
    if (typeof window !== "undefined") {
      const section = appearance === "reference" ? "positions" : "companies";
      window.location.hash = `#${section}/${encodeURIComponent(created.companyId)}`;
    }
  }

  function handleOpenDeferredPosition() {
    if (!deferredQuickNotice) return;
    const { positionId, message: noticeMessage } = deferredQuickNotice;
    if (choose(positionId)) {
      setDeferredQuickNotice(null);
      onSuccess(noticeMessage);
      focusSelectedHeadingRef.current = true;
    }
  }

  return {
    quickCreateOpen,
    setQuickCreateOpen,
    quickCreateCheckpoint,
    setQuickCreateCheckpoint,
    quickCreateDraft,
    setQuickCreateDraft,
    quickRunPending,
    quickRunFailure,
    droppedQuickProgress,
    deferredQuickNotice,
    setDeferredQuickNotice,
    quickProgressStore,
    openQuickCreate,
    handleQuickPartialClose,
    handleQuickOpenCreatedCompany,
    handleQuickCreated,
    handleOpenDeferredPosition,
  };
}
