import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import {
  SupportWorkspaceView,
  type SupportMessagesViewState,
  type SupportViewActions,
  type SupportViewProps,
} from "./chat-view";
import {
  SupportApiError,
  deleteSupportMessage,
  listAllStaffUsers,
  listSupportMessages,
  listSupportThreads,
  markSupportThreadRead,
  sendSupportMessage,
} from "./client";
import {
  EMPTY_MESSAGES_STATE,
  SupportController,
  createSupportController,
  type LoadStatus,
  type SupportApiClient,
  type SupportComposerViewState,
  type SupportControllerContext,
  type SupportControllerState,
  type SupportThreadsViewState,
} from "./controller";
import { SupportDeleteDialog, SupportPickerDialog } from "./dialogs";
import {
  classifyComposerKeyDown,
  filterRecruitersForNewChat,
  resolveSupportThreadActivityStatus,
  type StaffAccess,
  type StaffRecord,
  type SupportMessageRecord,
} from "./model";
import { useMessageFocus, type SupportMessageFocus } from "./use-message-focus";

export {
  SupportWorkspaceView,
  type LoadStatus,
  type SupportComposerViewState,
  type SupportMessagesViewState,
  type SupportThreadsViewState,
  type SupportViewActions,
  type SupportViewProps,
};

const isAbortError = (err: unknown): boolean =>
  err instanceof DOMException && err.name === "AbortError";

export function SupportWorkspace({
  session,
  accessSnapshot,
  accessState,
  accessErrorMessage,
  selectedThreadId,
  onSelectThread,
  blocked,
  onAccessRecheck,
  onUnreadChanged,
  livePollTick = 0,
  muteControl,
}: {
  session: MemorySessionState;
  accessSnapshot: StaffAccess | null;
  accessState: "loading" | "ready" | "denied" | "error";
  accessErrorMessage?: string | undefined;
  selectedThreadId: string | null;
  onSelectThread: (
    staffUserId: string | null,
    options?: { replace?: boolean },
  ) => void;
  blocked: boolean;
  onAccessRecheck: () => Promise<boolean>;
  onUnreadChanged?: (() => void) | undefined;
  livePollTick?: number | undefined;
  muteControl?: ReactNode | undefined;
}) {
  const authority = staffAuthorityKey(session) ?? "";
  const viewerUserId = session.identity()?.user_id ?? "";
  const permissions = accessSnapshot?.permissions ?? [];
  const canManage = permissions.includes("support.manage");
  const canRead = canManage || permissions.includes("support.read");
  const canWrite = canManage || permissions.includes("support.write");
  const canPickNewStaff = canManage && permissions.includes("staff.manage");
  const resolvedAccess: SupportViewProps["accessState"] =
    accessState === "ready" ? (canRead ? "ready" : "denied") : accessState;

  const [ctrlState, setCtrlState] = useState<SupportControllerState>(() => ({
    activeThreadId: canManage
      ? selectedThreadId
      : viewerUserId
        ? viewerUserId
        : null,
    threads: { status: "idle", items: [] },
    messages: EMPTY_MESSAGES_STATE,
    draftByThread: {},
    sendingByThread: {},
    sendErrorByThread: {},
    composer: { draft: "", sending: false, error: "" },
    actionNotice: "",
    nextBefore: null,
  }));
  const [mobileShowList, setMobileShowList] = useState(!selectedThreadId);
  const [draftPartner, setDraftPartner] = useState<{
    userId: string;
    loginName: string;
  } | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<{
    target: SupportMessageRecord | null;
    deleting: boolean;
    error: string;
  }>({ target: null, deleting: false, error: "" });
  const [pickerDialog, setPickerDialog] = useState<{
    open: boolean;
    status: LoadStatus;
    users: StaffRecord[];
  }>({ open: false, status: "idle", users: [] });

  const controllerRef = useRef<SupportController | null>(null);
  const focusRef = useRef<SupportMessageFocus | null>(null);
  const pickerCtrlRef = useRef<AbortController | null>(null);
  const pickerGenRef = useRef(0);
  const pickerOpenRef = useRef(false);

  const onSelectThreadRef = useRef(onSelectThread);
  onSelectThreadRef.current = onSelectThread;
  const onAccessRecheckRef = useRef(onAccessRecheck);
  onAccessRecheckRef.current = onAccessRecheck;
  const onUnreadChangedRef = useRef(onUnreadChanged);
  onUnreadChangedRef.current = onUnreadChanged;

  const apiClient = useMemo<SupportApiClient>(
    () => ({
      listThreads: (signal) => listSupportThreads(session, signal),
      listMessages: (staffUserId, options, signal) =>
        listSupportMessages(session, staffUserId, options, signal),
      sendMessage: (staffUserId, body, idempotencyKey, signal) =>
        sendSupportMessage(session, staffUserId, body, idempotencyKey, signal),
      markRead: (staffUserId, throughSeq, signal) =>
        markSupportThreadRead(session, staffUserId, throughSeq, signal),
      deleteMessage: (messageId, idempotencyKey, signal) =>
        deleteSupportMessage(session, messageId, idempotencyKey, signal),
    }),
    [session],
  );

  const context = useMemo<SupportControllerContext>(
    () => ({
      authority,
      viewerUserId,
      accessState: resolvedAccess,
      canManage,
      canRead,
      canWrite,
      selectedThreadId,
      blocked,
    }),
    [
      authority,
      viewerUserId,
      resolvedAccess,
      canManage,
      canRead,
      canWrite,
      selectedThreadId,
      blocked,
    ],
  );
  const contextRef = useRef(context);
  contextRef.current = context;

  useEffect(() => {
    const controller = createSupportController({
      client: apiClient,
      getVisibilityState: () => {
        if (focusRef.current) return focusRef.current.getVisibilityState();
        return typeof document !== "undefined"
          ? document.visibilityState
          : "visible";
      },
      getIsNearBottom: () => focusRef.current?.getIsNearBottom() ?? true,
      captureStreamScrollHeight: () =>
        focusRef.current?.captureStreamScrollHeight() ?? null,
      captureStreamScrollTop: () =>
        focusRef.current?.captureStreamScrollTop() ?? null,
      onStateChange: (nextState) => {
        setCtrlState(nextState);
      },
      onSelectThread: (staffUserId, options) => {
        onSelectThreadRef.current(staffUserId, options);
      },
      onAccessProblem: (status, notice) => {
        if (status === 401 || status === 403) {
          void onAccessRecheckRef.current();
        }
        if (status === 403 && notice) {
          controller.setActionNotice(notice);
        }
      },
      onUnreadChanged: () => {
        onUnreadChangedRef.current?.();
      },
      onScrollPlan: (plan) => {
        focusRef.current?.scheduleScrollPlan(plan);
      },
      onFocusAfterSend: () => {
        focusRef.current?.focusComposer();
      },
    });
    controllerRef.current = controller;
    controller.syncContext(contextRef.current);
    return () => {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      controller.dispose();
    };
  }, [apiClient]);

  useEffect(() => {
    controllerRef.current?.syncContext(context);
  }, [context]);

  useEffect(() => {
    setDraftPartner(null);
    setMobileShowList(true);
    focusRef.current?.clearPendingComposerFocus();
    pickerOpenRef.current = false;
    pickerGenRef.current += 1;
    pickerCtrlRef.current?.abort();
    pickerCtrlRef.current = null;
    setPickerDialog({ open: false, status: "idle", users: [] });
    setDeleteDialog({ target: null, deleting: false, error: "" });
  }, [authority]);

  useEffect(() => {
    if (selectedThreadId) {
      setMobileShowList(false);
    }
  }, [selectedThreadId]);

  useEffect(() => {
    return () => {
      pickerOpenRef.current = false;
      pickerCtrlRef.current?.abort();
      pickerCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (livePollTick === 0 || resolvedAccess !== "ready") return;
    controllerRef.current?.pollTick();
  }, [livePollTick, resolvedAccess]);

  useEffect(() => {
    if (typeof document === "undefined" || !ctrlState.activeThreadId) return;
    const onVis = () => {
      if (document.visibilityState === "visible") {
        controllerRef.current?.handleVisibilityVisible();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [ctrlState.activeThreadId]);

  const activeThreadId = ctrlState.activeThreadId;
  const activeSummary = useMemo(
    () =>
      ctrlState.threads.items.find((t) => t.staff_user_id === activeThreadId) ??
      null,
    [ctrlState.threads.items, activeThreadId],
  );
  const activePartnerLoginName =
    activeSummary?.login_name ??
    (draftPartner?.userId === activeThreadId ? draftPartner.loginName : null);
  const activeThreadStatus = resolveSupportThreadActivityStatus({
    canManage,
    activeThreadId,
    activeSummary,
    threadsStatus: ctrlState.threads.status,
    messagesStatus: ctrlState.messages.status,
  });

  const focus = useMessageFocus({
    resolvedAccess,
    selectedThreadId,
    activeThreadId,
    activeThreadStatus,
    threadsStatus: ctrlState.threads.status,
    messagesStatus: ctrlState.messages.status,
    messagesItems: ctrlState.messages.items,
    onStreamNearBottomChange: (nearBottom) => {
      controllerRef.current?.handleStreamScroll(nearBottom);
    },
  });
  focusRef.current = focus;

  const handleConfirmDelete = async () => {
    const target = deleteDialog.target;
    const targetThreadId = activeThreadId;
    const ctrl = controllerRef.current;
    if (!target || deleteDialog.deleting || !targetThreadId || !ctrl) return;
    const beforeItems = ctrl.getState().messages.items;
    setDeleteDialog({ target, deleting: true, error: "" });
    const res = await ctrl.deleteMessage(targetThreadId, target.id);
    if (res.ok) {
      focus.rememberFocusAfterDelete(beforeItems, target.id);
      setDeleteDialog({ target: null, deleting: false, error: "" });
      return;
    }
    setDeleteDialog({
      target,
      deleting: false,
      error: res.error,
    });
  };

  const closePickerDialog = () => {
    pickerOpenRef.current = false;
    pickerGenRef.current += 1;
    pickerCtrlRef.current?.abort();
    pickerCtrlRef.current = null;
    setPickerDialog({ open: false, status: "idle", users: [] });
  };

  const isPickerRunActive = (ctrl: AbortController, gen: number): boolean =>
    !ctrl.signal.aborted &&
    gen === pickerGenRef.current &&
    pickerOpenRef.current;

  const loadNewChatUsers = async () => {
    if (!accessSnapshot) return;
    pickerCtrlRef.current?.abort();
    const gen = ++pickerGenRef.current;
    const ctrl = new AbortController();
    pickerCtrlRef.current = ctrl;
    pickerOpenRef.current = true;
    setPickerDialog({ open: true, status: "loading", users: [] });
    try {
      const users = await listAllStaffUsers(
        session,
        accessSnapshot.constraints.page_size,
        accessSnapshot.constraints.staff_limit,
        ctrl.signal,
      );
      if (!isPickerRunActive(ctrl, gen)) {
        return;
      }
      setPickerDialog((prev) =>
        prev.open ? { open: true, status: "ready", users } : prev,
      );
    } catch (err) {
      if (isAbortError(err) || !isPickerRunActive(ctrl, gen)) {
        return;
      }
      if (
        err instanceof SupportApiError &&
        (err.status === 401 || err.status === 403)
      ) {
        void onAccessRecheckRef.current();
      }
      setPickerDialog((prev) =>
        prev.open ? { open: true, status: "error", users: [] } : prev,
      );
    } finally {
      if (pickerCtrlRef.current === ctrl) {
        pickerCtrlRef.current = null;
      }
    }
  };

  const recruiterGroups = useMemo(
    () =>
      filterRecruitersForNewChat(pickerDialog.users, ctrlState.threads.items),
    [pickerDialog.users, ctrlState.threads.items],
  );

  return (
    <>
      {ctrlState.actionNotice && (
        <div data-cv-screen="" className="mb-3">
          <UiStateNotice
            kind="info"
            title={ctrlState.actionNotice}
            className="my-0"
          />
        </div>
      )}

      <SupportWorkspaceView
        accessState={resolvedAccess}
        accessErrorMessage={accessErrorMessage}
        canManage={canManage}
        canWrite={canWrite}
        canPickNewStaff={canPickNewStaff}
        viewerUserId={viewerUserId}
        activeThreadId={activeThreadId}
        activePartnerLoginName={activePartnerLoginName}
        activeThreadStatus={activeThreadStatus}
        blocked={blocked}
        threads={ctrlState.threads}
        messages={ctrlState.messages}
        composer={ctrlState.composer}
        mobileShowList={mobileShowList}
        muteControl={muteControl}
        streamRef={focus.streamRef}
        composerRef={focus.composerRef}
        threadListHeadingRef={focus.threadListHeadingRef}
        chatHeadingRef={focus.chatHeadingRef}
        actions={{
          onRetryAccess: () => {
            void onAccessRecheckRef.current();
          },
          onRetryThreads: () => {
            void controllerRef.current?.loadThreads(false);
          },
          onSelectThread: (id) => {
            focus.clearPendingComposerFocus();
            setDraftPartner(null);
            setMobileShowList(false);
            onSelectThread(id);
            focus.focusChatHeadingIfListHidden();
          },
          onBackToThreads: () => {
            setMobileShowList(true);
            focus.focusThreadListHeading();
          },
          onOpenNewChat: () => {
            focus.clearPendingComposerFocus();
            if (!pickerOpenRef.current) {
              focus.captureDialogOpener();
            }
            void loadNewChatUsers();
          },
          onLoadOlder: () => {
            void controllerRef.current?.loadOlder(true);
          },
          onRetryMessages: () => {
            if (activeThreadId) {
              void controllerRef.current?.loadLatestMessages(
                activeThreadId,
                true,
              );
            }
          },
          onStreamScroll: focus.onStreamScroll,
          onJumpToLatest: () => {
            controllerRef.current?.jumpToLatest();
          },
          onDraftChange: (next) => {
            controllerRef.current?.setDraft(next);
          },
          onComposerKeyDown: (event) => {
            if (
              classifyComposerKeyDown({
                key: event.key,
                shiftKey: event.shiftKey,
                isComposing: event.nativeEvent.isComposing,
              }) === "send"
            ) {
              event.preventDefault();
              void controllerRef.current?.send();
            }
          },
          onSend: () => {
            void controllerRef.current?.send();
          },
          onRequestDelete: (msg) => {
            focus.captureDialogOpener();
            setDeleteDialog({ target: msg, deleting: false, error: "" });
          },
        }}
      />

      <SupportDeleteDialog
        target={deleteDialog.target}
        deleting={deleteDialog.deleting}
        error={deleteDialog.error}
        onCancel={() => {
          setDeleteDialog({ target: null, deleting: false, error: "" });
        }}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
        onCloseAutoFocus={focus.onDeleteDialogCloseAutoFocus}
      />

      <SupportPickerDialog
        open={pickerDialog.open}
        status={pickerDialog.status}
        withoutThread={recruiterGroups.withoutThread}
        withThread={recruiterGroups.withThread}
        onRetry={() => {
          void loadNewChatUsers();
        }}
        onPick={(row) => {
          setDraftPartner(
            row.isNew ? { userId: row.userId, loginName: row.loginName } : null,
          );
          focus.preparePickerPick(row.userId, row.isNew);
          setMobileShowList(false);
          closePickerDialog();
          onSelectThread(row.userId);
        }}
        onClose={closePickerDialog}
        onCloseAutoFocus={focus.onPickerDialogCloseAutoFocus}
      />
    </>
  );
}
