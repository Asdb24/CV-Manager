import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { focusLost } from "../focus";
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
  type SupportScrollPlan,
  type SupportThreadsViewState,
} from "./controller";
import { SupportDeleteDialog, SupportPickerDialog } from "./dialogs";
import {
  classifyComposerKeyDown,
  filterRecruitersForNewChat,
  nextFocusTargetAfterDelete,
  resolveSupportThreadActivityStatus,
  scrollTopAfterPrepend,
  type DeleteFocusTarget,
  type StaffAccess,
  type StaffRecord,
  type SupportMessageRecord,
} from "./model";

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

function findMessageCard(
  container: HTMLElement | null,
  messageId: string,
): HTMLElement | null {
  if (!container) return null;
  const cards = container.querySelectorAll<HTMLElement>("[data-message-id]");
  return [...cards].find((el) => el.dataset.messageId === messageId) ?? null;
}

function focusMessageCardOrComposer(
  container: HTMLElement | null,
  messageId: string | null,
  composer: HTMLTextAreaElement | null,
  preventScroll = false,
): void {
  if (messageId) {
    const card = findMessageCard(container, messageId);
    if (card) {
      card.focus({ preventScroll });
      return;
    }
  }
  const fallback = container?.querySelector<HTMLElement>("[data-message-id]");
  if (fallback) {
    fallback.focus({ preventScroll });
    return;
  }
  composer?.focus();
}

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
  const [scrollPlanSeq, setScrollPlanSeq] = useState(0);

  const streamRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const threadListHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const chatHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const isNearBottomRef = useRef(true);
  const controllerRef = useRef<SupportController | null>(null);
  const scrollPlanCounterRef = useRef(0);
  const pendingScrollPlanRef = useRef<{
    plan: SupportScrollPlan;
    seq: number;
  } | null>(null);

  const dialogOpenerRef = useRef<HTMLElement | null>(null);
  const focusAfterDeleteRef = useRef<DeleteFocusTarget | null>(null);
  const pendingComposerFocusRef = useRef<{
    threadId: string;
    waitingForClose: boolean;
  } | null>(null);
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
        // One column with the list in front: the messages are on screen for nobody, so an
        // arrival must stay unread.
        if (streamRef.current?.clientHeight === 0) return "hidden";
        return typeof document !== "undefined"
          ? document.visibilityState
          : "visible";
      },
      getIsNearBottom: () => isNearBottomRef.current,
      captureStreamScrollHeight: () => streamRef.current?.scrollHeight ?? null,
      captureStreamScrollTop: () => streamRef.current?.scrollTop ?? null,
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
        if (plan.kind === "bottom") {
          isNearBottomRef.current = true;
        }
        scrollPlanCounterRef.current += 1;
        pendingScrollPlanRef.current = {
          plan,
          seq: scrollPlanCounterRef.current,
        };
        setScrollPlanSeq(scrollPlanCounterRef.current);
      },
      onFocusAfterSend: () => {
        composerRef.current?.focus();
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
    pendingComposerFocusRef.current = null;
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

  // Someone at the newest message stays there when the frame changes size: the pane comes back
  // from behind the list, a notice or a taller composer takes room, or the window shrinks.
  useEffect(() => {
    const el = streamRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight === 0 || !isNearBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
      controllerRef.current?.handleStreamScroll(true);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [ctrlState.activeThreadId, resolvedAccess]);

  useLayoutEffect(() => {
    const entry = pendingScrollPlanRef.current;
    const el = streamRef.current;
    if (!entry || !el) return;
    pendingScrollPlanRef.current = null;
    if (entry.plan.kind === "bottom") {
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      if (entry.plan.focusNewestMessage) {
        const cards = el.querySelectorAll<HTMLElement>("[data-message-id]");
        const newest = cards[cards.length - 1];
        if (newest) newest.focus();
      }
      return;
    }
    if (entry.plan.beforeScrollHeight !== null) {
      el.scrollTop = scrollTopAfterPrepend(
        entry.plan.beforeScrollTop,
        entry.plan.beforeScrollHeight,
        el.scrollHeight,
      );
    }
    if (entry.plan.focusMessageId) {
      focusMessageCardOrComposer(
        el,
        entry.plan.focusMessageId,
        composerRef.current,
        true,
      );
    }
  }, [ctrlState.messages.items, scrollPlanSeq]);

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
  const activeThreadStateRef = useRef({
    activeThreadId,
    activeThreadStatus,
    messagesStatus: ctrlState.messages.status,
    threadsStatus: ctrlState.threads.status,
  });
  activeThreadStateRef.current = {
    activeThreadId,
    activeThreadStatus,
    messagesStatus: ctrlState.messages.status,
    threadsStatus: ctrlState.threads.status,
  };

  useEffect(() => {
    const pending = pendingComposerFocusRef.current;
    if (!pending || pending.waitingForClose) return;
    if (
      activeThreadId === selectedThreadId &&
      activeThreadId !== pending.threadId
    ) {
      pendingComposerFocusRef.current = null;
      return;
    }
    if (activeThreadId !== pending.threadId) return;
    if (activeThreadStatus === "active") {
      pendingComposerFocusRef.current = null;
      if (
        typeof document !== "undefined" &&
        (document.activeElement === chatHeadingRef.current ||
          focusLost(document.activeElement, document.body))
      ) {
        composerRef.current?.focus();
      }
      return;
    }
    if (
      activeThreadStatus === "inactive" ||
      ctrlState.messages.status === "error" ||
      ctrlState.threads.status === "error"
    ) {
      pendingComposerFocusRef.current = null;
      if (
        typeof document !== "undefined" &&
        focusLost(document.activeElement, document.body)
      ) {
        chatHeadingRef.current?.focus();
      }
    }
  }, [
    activeThreadId,
    activeThreadStatus,
    selectedThreadId,
    ctrlState.messages.status,
    ctrlState.threads.status,
  ]);

  const handleConfirmDelete = async () => {
    const target = deleteDialog.target;
    const targetThreadId = activeThreadId;
    const ctrl = controllerRef.current;
    if (!target || deleteDialog.deleting || !targetThreadId || !ctrl) return;
    const beforeItems = ctrl.getState().messages.items;
    setDeleteDialog({ target, deleting: true, error: "" });
    const res = await ctrl.deleteMessage(targetThreadId, target.id);
    if (res.ok) {
      focusAfterDeleteRef.current = nextFocusTargetAfterDelete(
        beforeItems,
        target.id,
      );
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
        streamRef={streamRef}
        composerRef={composerRef}
        threadListHeadingRef={threadListHeadingRef}
        chatHeadingRef={chatHeadingRef}
        actions={{
          onRetryAccess: () => {
            void onAccessRecheckRef.current();
          },
          onRetryThreads: () => {
            void controllerRef.current?.loadThreads(false);
          },
          onSelectThread: (id) => {
            pendingComposerFocusRef.current = null;
            setDraftPartner(null);
            setMobileShowList(false);
            onSelectThread(id);
            requestAnimationFrame(() => {
              // One column: the button just pressed is hidden with the list.
              if (threadListHeadingRef.current?.offsetParent === null)
                chatHeadingRef.current?.focus();
            });
          },
          onBackToThreads: () => {
            setMobileShowList(true);
            requestAnimationFrame(() => {
              threadListHeadingRef.current?.focus();
            });
          },
          onOpenNewChat: () => {
            pendingComposerFocusRef.current = null;
            if (!pickerOpenRef.current) {
              dialogOpenerRef.current =
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null;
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
          onStreamScroll: () => {
            const el = streamRef.current;
            if (!el) return;
            const nearBottom =
              el.scrollHeight - el.scrollTop - el.clientHeight <= 64;
            isNearBottomRef.current = nearBottom;
            controllerRef.current?.handleStreamScroll(nearBottom);
          },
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
            dialogOpenerRef.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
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
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = focusAfterDeleteRef.current;
          focusAfterDeleteRef.current = null;
          const opener = dialogOpenerRef.current;
          dialogOpenerRef.current = null;
          if (target) {
            if (target.kind === "composer") {
              composerRef.current?.focus();
            } else {
              focusMessageCardOrComposer(
                streamRef.current,
                target.id,
                composerRef.current,
              );
            }
            return;
          }
          if (opener && opener.isConnected) {
            opener.focus();
          } else {
            composerRef.current?.focus();
          }
        }}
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
          pendingComposerFocusRef.current = row.isNew
            ? { threadId: row.userId, waitingForClose: true }
            : null;
          setMobileShowList(false);
          closePickerDialog();
          onSelectThread(row.userId);
        }}
        onClose={closePickerDialog}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const opener = dialogOpenerRef.current;
          dialogOpenerRef.current = null;
          const pending = pendingComposerFocusRef.current;
          if (pending) {
            const current = activeThreadStateRef.current;
            if (
              current.activeThreadId === pending.threadId &&
              current.activeThreadStatus === "active"
            ) {
              pendingComposerFocusRef.current = null;
              (composerRef.current ?? chatHeadingRef.current)?.focus();
              return;
            }
            if (
              current.activeThreadId === pending.threadId &&
              (current.activeThreadStatus === "inactive" ||
                current.messagesStatus === "error" ||
                current.threadsStatus === "error")
            ) {
              pendingComposerFocusRef.current = null;
              chatHeadingRef.current?.focus();
              return;
            }
            pending.waitingForClose = false;
            chatHeadingRef.current?.focus();
            return;
          }
          // In one column the opener is still there but hidden with the list.
          if (opener?.isConnected && opener.offsetParent !== null) {
            opener.focus();
          } else {
            (composerRef.current ?? chatHeadingRef.current)?.focus();
          }
        }}
      />
    </>
  );
}
