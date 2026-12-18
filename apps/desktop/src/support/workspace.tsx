import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button, StateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button as DialogButton } from "@cv/ui/reference/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/reference/components/ui/dialog";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
import { formatTimestamp } from "../format";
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
  type SupportMessagesViewState as ControllerMessagesViewState,
  type SupportScrollPlan,
  type SupportThreadsViewState,
} from "./controller";
import {
  SUPPORT_BODY_MAX_CHARS,
  classifyComposerKeyDown,
  filterRecruitersForNewChat,
  formatReferenceDisplay,
  nextFocusTargetAfterDelete,
  scrollTopAfterPrepend,
  senderDisplayName,
  validateChatBody,
  type DeleteFocusTarget,
  type StaffAccess,
  type StaffRecord,
  type SupportMessageRecord,
} from "./model";
import "./style.css";

export type { LoadStatus, SupportComposerViewState, SupportThreadsViewState };

export type SupportMessagesViewState = Omit<
  ControllerMessagesViewState,
  "announcementNonce"
> &
  Readonly<{ announcementNonce?: number | undefined }>;

export type SupportViewActions = Readonly<{
  onRetryAccess?: (() => void) | undefined;
  onRetryThreads?: (() => void) | undefined;
  onSelectThread?: ((staffUserId: string) => void) | undefined;
  onOpenNewChat?: (() => void) | undefined;
  onLoadOlder?: (() => void) | undefined;
  onRetryMessages?: (() => void) | undefined;
  onStreamScroll?: (() => void) | undefined;
  onJumpToLatest?: (() => void) | undefined;
  onDraftChange?: ((value: string) => void) | undefined;
  onComposerKeyDown?:
    ((event: KeyboardEvent<HTMLTextAreaElement>) => void) | undefined;
  onSend?: (() => void) | undefined;
  onRequestDelete?: ((message: SupportMessageRecord) => void) | undefined;
}>;

export type SupportViewProps = Readonly<{
  accessState: "loading" | "ready" | "denied" | "error";
  accessErrorMessage?: string | undefined;
  canManage: boolean;
  canWrite: boolean;
  canPickNewStaff: boolean;
  viewerUserId: string;
  activeThreadId: string | null;
  activePartnerLoginName: string | null;
  activeThreadIsActive: boolean;
  blocked: boolean;
  threads: SupportThreadsViewState;
  messages: SupportMessagesViewState;
  composer: SupportComposerViewState;
  muteControl?: ReactNode | undefined;
  streamRef?: RefObject<HTMLDivElement | null> | undefined;
  composerRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  actions?: SupportViewActions | undefined;
}>;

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

function ThreadListPane({
  threads,
  activeThreadId,
  canPickNewStaff,
  actions,
}: Pick<
  SupportViewProps,
  "threads" | "activeThreadId" | "canPickNewStaff" | "actions"
>) {
  return (
    <aside
      className="support-threads-pane"
      aria-label="Danh sách cuộc trò chuyện"
    >
      <div className="support-threads-header">
        <h2>Cuộc trò chuyện</h2>
        {canPickNewStaff && actions?.onOpenNewChat && (
          <Button
            appearance="outline"
            className="support-new-chat-btn"
            onClick={actions.onOpenNewChat}
          >
            Nhắn cho nhân viên
          </Button>
        )}
      </div>
      {threads.status === "loading" && threads.items.length === 0 ? (
        <div className="support-thread-pane-state">
          <StateNotice kind="loading" title="Đang tải cuộc trò chuyện…" />
        </div>
      ) : threads.status === "error" && threads.items.length === 0 ? (
        <div className="support-thread-pane-state">
          <StateNotice
            kind="error"
            title="Chưa tải được danh sách cuộc trò chuyện."
          >
            {actions?.onRetryThreads && (
              <Button appearance="outline" onClick={actions.onRetryThreads}>
                Thử lại
              </Button>
            )}
          </StateNotice>
        </div>
      ) : threads.items.length === 0 ? (
        <div className="support-thread-pane-state">
          <StateNotice
            kind="empty"
            title="Chưa có cuộc trò chuyện nào với nhân viên."
          />
        </div>
      ) : (
        <ul className="support-thread-list">
          {threads.items.map((thread) => (
            <li key={thread.staff_user_id}>
              <button
                type="button"
                className="support-thread-item"
                aria-current={
                  thread.staff_user_id === activeThreadId ? "true" : undefined
                }
                onClick={() => {
                  actions?.onSelectThread?.(thread.staff_user_id);
                }}
              >
                <div className="support-thread-top">
                  <span className="support-thread-name">
                    {senderDisplayName(thread.login_name)}
                  </span>
                  <span className="support-thread-badges">
                    {!thread.active && (
                      <Badge variant="outline">Ngừng hoạt động</Badge>
                    )}
                    {thread.unread > 0 && (
                      <Badge variant="default">{thread.unread}</Badge>
                    )}
                  </span>
                </div>
                {thread.last_message_preview && (
                  <p className="support-thread-preview">
                    {thread.last_message_preview}
                  </p>
                )}
                {thread.last_message_at && (
                  <span className="support-thread-time">
                    {formatTimestamp(thread.last_message_at)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

export function SupportWorkspaceView(props: SupportViewProps) {
  const composerId = useId();
  const hintId = useId();
  const blockedNoteId = useId();
  const inactiveNoteId = useId();
  const errorNoteId = useId();
  const { actions, composer, messages } = props;
  const validation = useMemo(
    () => validateChatBody(composer.draft),
    [composer.draft],
  );
  const showDraftError =
    !validation.ok &&
    validation.reason !== "empty" &&
    composer.draft.length > 0;
  const sendBlocked =
    composer.sending ||
    props.blocked ||
    !props.activeThreadIsActive ||
    !validation.ok;
  const composerDescribedBy = [
    hintId,
    props.blocked ? blockedNoteId : null,
    !props.activeThreadIsActive ? inactiveNoteId : null,
    composer.error || showDraftError ? errorNoteId : null,
  ]
    .filter(Boolean)
    .join(" ");

  if (props.accessState === "loading") {
    return (
      <section className="support-workspace" aria-label="Tin nhắn hỗ trợ">
        <StateNotice
          kind="loading"
          title="Đang kiểm tra quyền truy cập Tin nhắn…"
        />
      </section>
    );
  }
  if (props.accessState === "denied") {
    return (
      <section className="support-workspace" aria-label="Tin nhắn hỗ trợ">
        <StateNotice
          kind="denied"
          title="Bạn chưa được cấp quyền truy cập mục Tin nhắn."
        />
      </section>
    );
  }
  if (props.accessState === "error") {
    return (
      <section className="support-workspace" aria-label="Tin nhắn hỗ trợ">
        <StateNotice
          kind="error"
          title={
            props.accessErrorMessage || "Chưa kiểm tra được quyền truy cập."
          }
        >
          {actions?.onRetryAccess && (
            <Button appearance="outline" onClick={actions.onRetryAccess}>
              Thử lại
            </Button>
          )}
        </StateNotice>
      </section>
    );
  }

  const headerTitle = props.canManage
    ? props.activeThreadId
      ? props.activePartnerLoginName
        ? senderDisplayName(props.activePartnerLoginName)
        : "Cuộc trò chuyện"
      : "Chọn cuộc trò chuyện"
    : "Hỗ trợ quản trị viên";

  return (
    <section className="support-workspace" aria-label="Tin nhắn hỗ trợ">
      <div
        className={
          props.canManage ? "support-layout has-threads" : "support-layout"
        }
      >
        {props.canManage && (
          <ThreadListPane
            threads={props.threads}
            activeThreadId={props.activeThreadId}
            canPickNewStaff={props.canPickNewStaff}
            actions={actions}
          />
        )}
        <div className="support-chat-pane">
          <header className="support-thread-header">
            <div>
              <h2>{headerTitle}</h2>
              {props.canManage &&
                props.activeThreadId &&
                !props.activeThreadIsActive && (
                  <p className="support-thread-meta-sub">
                    Tài khoản đã ngừng hoạt động
                  </p>
                )}
            </div>
            {props.muteControl}
          </header>

          {!props.activeThreadId ? (
            <div className="support-stream">
              <StateNotice
                kind="empty"
                title={
                  props.canPickNewStaff
                    ? "Chọn một cuộc trò chuyện bên trái hoặc bấm Nhắn cho nhân viên."
                    : "Chọn một cuộc trò chuyện bên trái để bắt đầu."
                }
              />
            </div>
          ) : (
            <>
              <div
                ref={props.streamRef}
                className="support-stream"
                onScroll={actions?.onStreamScroll}
              >
                <div className="sr-only" aria-live="polite" aria-atomic="true">
                  <span key={messages.announcementNonce ?? 0}>
                    {messages.announcement}
                  </span>
                </div>
                {messages.status === "loading" &&
                messages.items.length === 0 ? (
                  <StateNotice kind="loading" title="Đang tải tin nhắn…" />
                ) : messages.status === "error" &&
                  messages.items.length === 0 ? (
                  <StateNotice
                    kind="error"
                    title={messages.error || "Chưa tải được tin nhắn."}
                  >
                    {actions?.onRetryMessages && (
                      <Button
                        appearance="outline"
                        onClick={actions.onRetryMessages}
                      >
                        Thử lại
                      </Button>
                    )}
                  </StateNotice>
                ) : (
                  <>
                    {messages.hasMore && actions?.onLoadOlder && (
                      <div className="support-load-older">
                        <Button
                          appearance="outline"
                          disabledFocusable={messages.loadingMore}
                          onClick={actions.onLoadOlder}
                        >
                          {messages.loadingMore
                            ? "Đang tải tin cũ…"
                            : "Xem tin cũ hơn"}
                        </Button>
                      </div>
                    )}
                    {messages.items.length === 0 ? (
                      <StateNotice
                        kind="empty"
                        title="Chưa có tin nhắn nào. Nhập nội dung bên dưới để gửi tin đầu tiên."
                      />
                    ) : (
                      messages.items.map((msg) => {
                        const own = msg.author_id === props.viewerUserId;
                        const refDisplay = formatReferenceDisplay(
                          msg.reference,
                        );
                        return (
                          <article
                            key={msg.id}
                            tabIndex={-1}
                            data-message-id={msg.id}
                            className={
                              own
                                ? "support-message-card is-own"
                                : "support-message-card"
                            }
                          >
                            <div className="support-message-head">
                              <div className="support-message-author">
                                <span>
                                  {senderDisplayName(msg.author_login_name)}
                                </span>
                                <Badge variant="outline">
                                  {msg.author_side === "admin"
                                    ? "Quản trị viên"
                                    : "Nhân viên"}
                                </Badge>
                                <span className="support-message-time">
                                  {formatTimestamp(msg.created_at)}
                                </span>
                              </div>
                              {props.canManage && actions?.onRequestDelete && (
                                <Button
                                  appearance="subtle"
                                  size="small"
                                  className="support-delete-btn"
                                  onClick={() => {
                                    actions.onRequestDelete?.(msg);
                                  }}
                                >
                                  Xóa tin
                                </Button>
                              )}
                            </div>
                            <p className="support-message-body">{msg.body}</p>
                            {refDisplay?.state === "unavailable" && (
                              <p className="support-reference-unavailable">
                                {refDisplay.text}
                              </p>
                            )}
                            {refDisplay?.state === "visible" && (
                              <a
                                className="support-reference-link"
                                href={refDisplay.href}
                              >
                                Hồ sơ: {refDisplay.candidateName} ·{" "}
                                {refDisplay.positionTitle}
                              </a>
                            )}
                          </article>
                        );
                      })
                    )}
                  </>
                )}
              </div>

              {messages.hasNewBelow && (
                <div className="support-new-below-bar">
                  <button
                    type="button"
                    className="support-new-below-btn"
                    onClick={actions?.onJumpToLatest}
                  >
                    Có tin mới
                  </button>
                </div>
              )}

              {props.canWrite && (
                <form
                  className="support-composer"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!sendBlocked) actions?.onSend?.();
                  }}
                >
                  {(composer.error || showDraftError) && (
                    <p
                      id={errorNoteId}
                      className="support-composer-error"
                      role="alert"
                    >
                      {composer.error ||
                        (!validation.ok ? validation.message : "")}
                    </p>
                  )}
                  {props.blocked && (
                    <p id={blockedNoteId} className="support-composer-error">
                      Mất kết nối máy chủ, tạm thời chưa gửi được tin mới.
                    </p>
                  )}
                  {!props.activeThreadIsActive && (
                    <p id={inactiveNoteId} className="support-composer-hint">
                      Tài khoản này đã ngừng hoạt động nên không thể gửi tin
                      mới.
                    </p>
                  )}
                  <label className="sr-only" htmlFor={composerId}>
                    Nội dung tin nhắn
                  </label>
                  <Textarea
                    id={composerId}
                    ref={props.composerRef}
                    rows={3}
                    value={composer.draft}
                    readOnly={!props.activeThreadIsActive}
                    placeholder="Nhập tin nhắn trao đổi…"
                    aria-describedby={composerDescribedBy}
                    aria-invalid={
                      showDraftError || !!composer.error || undefined
                    }
                    onChange={(event) => {
                      actions?.onDraftChange?.(event.target.value);
                    }}
                    onKeyDown={actions?.onComposerKeyDown}
                  />
                  <div className="support-composer-footer">
                    <p id={hintId} className="support-composer-hint">
                      Không ghi thông tin cá nhân của ứng viên ·{" "}
                      {validation.length}/
                      {SUPPORT_BODY_MAX_CHARS.toLocaleString("vi-VN")} ký tự
                    </p>
                    <Button
                      appearance="primary"
                      type="submit"
                      disabledFocusable={sendBlocked}
                    >
                      {composer.sending ? "Đang gửi…" : "Gửi"}
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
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
  const isNearBottomRef = useRef(true);
  const controllerRef = useRef<SupportController | null>(null);
  const scrollPlanCounterRef = useRef(0);
  const pendingScrollPlanRef = useRef<{
    plan: SupportScrollPlan;
    seq: number;
  } | null>(null);

  const dialogOpenerRef = useRef<HTMLElement | null>(null);
  const focusAfterDeleteRef = useRef<DeleteFocusTarget | null>(null);
  const focusComposerAfterPickerRef = useRef(false);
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
      getVisibilityState: () =>
        typeof document !== "undefined" ? document.visibilityState : "visible",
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
    pickerOpenRef.current = false;
    pickerGenRef.current += 1;
    pickerCtrlRef.current?.abort();
    pickerCtrlRef.current = null;
    setPickerDialog({ open: false, status: "idle", users: [] });
    setDeleteDialog({ target: null, deleting: false, error: "" });
  }, [authority]);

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
  const activeThreadIsActive = activeSummary ? activeSummary.active : true;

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
        <div className="support-action-notice">
          <StateNotice kind="info" title={ctrlState.actionNotice} />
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
        activeThreadIsActive={activeThreadIsActive}
        blocked={blocked}
        threads={ctrlState.threads}
        messages={ctrlState.messages}
        composer={ctrlState.composer}
        muteControl={muteControl}
        streamRef={streamRef}
        composerRef={composerRef}
        actions={{
          onRetryAccess: () => {
            void onAccessRecheckRef.current();
          },
          onRetryThreads: () => {
            void controllerRef.current?.loadThreads(false);
          },
          onSelectThread: (id) => {
            setDraftPartner(null);
            onSelectThread(id);
          },
          onOpenNewChat: () => {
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

      <Dialog
        open={deleteDialog.target !== null}
        onOpenChange={(open) => {
          if (!open && !deleteDialog.deleting) {
            setDeleteDialog({ target: null, deleting: false, error: "" });
          }
        }}
      >
        <DialogContent
          showCloseButton={!deleteDialog.deleting}
          onEscapeKeyDown={(event) => {
            if (deleteDialog.deleting) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (deleteDialog.deleting) event.preventDefault();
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
        >
          <DialogHeader>
            <DialogTitle>Xóa tin nhắn?</DialogTitle>
            <DialogDescription>
              Tin nhắn này sẽ bị xóa khỏi cuộc trò chuyện và không thể khôi
              phục.
            </DialogDescription>
          </DialogHeader>
          {deleteDialog.error && (
            <p className="support-composer-error" role="alert">
              {deleteDialog.error}
            </p>
          )}
          <DialogFooter>
            <DialogButton
              type="button"
              variant="outline"
              aria-disabled={deleteDialog.deleting || undefined}
              onClick={() => {
                if (!deleteDialog.deleting) {
                  setDeleteDialog({ target: null, deleting: false, error: "" });
                }
              }}
            >
              Hủy
            </DialogButton>
            <DialogButton
              type="button"
              variant="destructive"
              aria-disabled={deleteDialog.deleting || undefined}
              onClick={() => {
                if (!deleteDialog.deleting) {
                  void handleConfirmDelete();
                }
              }}
            >
              {deleteDialog.deleting ? "Đang xóa…" : "Xóa tin"}
            </DialogButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pickerDialog.open}
        onOpenChange={(open) => {
          if (!open) closePickerDialog();
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const opener = dialogOpenerRef.current;
            dialogOpenerRef.current = null;
            if (focusComposerAfterPickerRef.current) {
              focusComposerAfterPickerRef.current = false;
              composerRef.current?.focus();
              return;
            }
            if (opener && opener.isConnected) {
              opener.focus();
            } else {
              composerRef.current?.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Nhắn cho nhân viên</DialogTitle>
            <DialogDescription>
              Chọn tài khoản nhân viên tuyển dụng đang hoạt động để mở khung
              soạn tin.
            </DialogDescription>
          </DialogHeader>
          {pickerDialog.status === "loading" && (
            <StateNotice kind="loading" title="Đang tải danh sách nhân viên…" />
          )}
          {pickerDialog.status === "error" && (
            <StateNotice
              kind="error"
              title="Chưa tải được danh sách nhân viên."
            >
              <DialogButton
                type="button"
                variant="outline"
                onClick={() => {
                  void loadNewChatUsers();
                }}
              >
                Thử lại
              </DialogButton>
            </StateNotice>
          )}
          {pickerDialog.status === "ready" &&
            recruiterGroups.withoutThread.length === 0 &&
            recruiterGroups.withThread.length === 0 && (
              <StateNotice
                kind="empty"
                title="Không có nhân viên tuyển dụng nào đang hoạt động."
              />
            )}
          {pickerDialog.status === "ready" &&
            (recruiterGroups.withoutThread.length > 0 ||
              recruiterGroups.withThread.length > 0) && (
              <div>
                {[
                  {
                    key: "new",
                    label: "Chưa có cuộc trò chuyện",
                    badge: "Cuộc trò chuyện mới",
                    variant: "outline" as const,
                    rows: recruiterGroups.withoutThread.map((u) => ({
                      userId: u.user_id,
                      loginName: u.login_name,
                      isNew: true,
                    })),
                  },
                  {
                    key: "existing",
                    label: "Đã có cuộc trò chuyện",
                    badge: "Mở lại",
                    variant: "secondary" as const,
                    rows: recruiterGroups.withThread.map(
                      ({ user, thread }) => ({
                        userId: thread.staff_user_id,
                        loginName: user.login_name,
                        isNew: false,
                      }),
                    ),
                  },
                ]
                  .filter((group) => group.rows.length > 0)
                  .map((group) => (
                    <div key={group.key}>
                      <p className="support-picker-section-label">
                        {group.label}
                      </p>
                      <ul className="support-picker-list">
                        {group.rows.map((row) => (
                          <li key={row.userId}>
                            <button
                              type="button"
                              className="support-picker-item"
                              onClick={() => {
                                setDraftPartner(
                                  row.isNew
                                    ? {
                                        userId: row.userId,
                                        loginName: row.loginName,
                                      }
                                    : null,
                                );
                                if (row.isNew) {
                                  focusComposerAfterPickerRef.current = true;
                                }
                                closePickerDialog();
                                onSelectThread(row.userId);
                              }}
                            >
                              <span>{senderDisplayName(row.loginName)}</span>
                              <Badge variant={group.variant}>
                                {group.badge}
                              </Badge>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            )}
          <DialogFooter>
            <DialogButton
              type="button"
              variant="outline"
              onClick={closePickerDialog}
            >
              Đóng
            </DialogButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
