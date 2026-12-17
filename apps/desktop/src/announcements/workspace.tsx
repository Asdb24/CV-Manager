import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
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
import { Input } from "@cv/ui/reference/components/ui/input";
import { Textarea } from "@cv/ui/reference/components/ui/textarea";
import { formatTimestamp, staffRoleLabel } from "../format";
import { SupportApiError } from "../support/client";
import { senderDisplayName, type StaffAccess } from "../support/model";
import {
  archiveAnnouncement,
  createAnnouncement,
  deleteAnnouncement,
  listAnnouncementReceipts,
  listAnnouncements,
  markAnnouncementRead,
} from "./client";
import {
  AnnouncementsController,
  createAnnouncementsController,
  type AnnouncementsApiClient,
  type AnnouncementsControllerContext,
  type AnnouncementsControllerState,
} from "./controller";
import {
  ANNOUNCEMENT_BODY_MAX_CHARS,
  ANNOUNCEMENT_TITLE_MAX_CHARS,
  validateAnnouncementBody,
  validateAnnouncementTitle,
  type AnnouncementFocusTarget,
  type AnnouncementReceipt,
  type AnnouncementRecord,
} from "./model";
import "./style.css";

export type AnnouncementsViewProps = Readonly<{
  accessState: "loading" | "ready" | "denied" | "error";
  accessErrorMessage?: string | undefined;
  canManage: boolean;
  includeArchived: boolean;
  blocked: boolean;
  listState: "loading" | "ready" | "error";
  refreshing?: boolean | undefined;
  listError: string;
  items: readonly AnnouncementRecord[];
  hasMore: boolean;
  loadingMore: boolean;
  markingId: string | null;
  compose: Readonly<{
    title: string;
    body: string;
    submitting: boolean;
    error: string;
  }>;
  publishStatus?: string | undefined;
  publishStatusNonce?: number | undefined;
  listHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  listRef?: RefObject<HTMLDivElement | null> | undefined;
  actions?: Readonly<{
    onRetryAccess?: () => void;
    onRetryList?: () => void;
    onRefresh?: () => void;
    onToggleArchived?: (checked: boolean) => void;
    onTitleChange?: (value: string) => void;
    onBodyChange?: (value: string) => void;
    onPublish?: () => void;
    onMarkRead?: (item: AnnouncementRecord) => void;
    onOpenReceipts?: (item: AnnouncementRecord) => void;
    onRequestConfirm?: (
      kind: "archive" | "delete",
      item: AnnouncementRecord,
    ) => void;
    onLoadMore?: () => void;
  }>;
}>;

const isAbortError = (err: unknown): boolean =>
  err instanceof DOMException && err.name === "AbortError";

function findAnnouncementCard(
  container: HTMLElement | null,
  announcementId: string,
): HTMLElement | null {
  if (!container) return null;
  const cards = container.querySelectorAll<HTMLElement>(
    "[data-announcement-id]",
  );
  return (
    [...cards].find((el) => el.dataset.announcementId === announcementId) ??
    null
  );
}

function focusAnnouncementTarget(
  listEl: HTMLElement | null,
  headingEl: HTMLHeadingElement | null,
  target: AnnouncementFocusTarget | null,
): void {
  if (target?.kind === "announcement") {
    const card = findAnnouncementCard(listEl, target.id);
    if (card) {
      card.focus();
      return;
    }
  }
  const firstCard = listEl?.querySelector<HTMLElement>(
    "[data-announcement-id]",
  );
  if (target?.kind !== "heading" && firstCard) {
    firstCard.focus();
    return;
  }
  headingEl?.focus();
}

export function AnnouncementsWorkspaceView(props: AnnouncementsViewProps) {
  const titleId = useId();
  const bodyId = useId();
  const titleHintId = useId();
  const bodyHintId = useId();
  const composeErrorId = useId();
  const composeBlockedId = useId();
  const composeSubmitHintId = useId();
  const { actions, compose } = props;

  const titleCheck = useMemo(
    () => validateAnnouncementTitle(compose.title),
    [compose.title],
  );
  const bodyCheck = useMemo(
    () => validateAnnouncementBody(compose.body),
    [compose.body],
  );
  const showTitleErr =
    !titleCheck.ok && titleCheck.reason !== "empty" && compose.title.length > 0;
  const showBodyErr =
    !bodyCheck.ok && bodyCheck.reason !== "empty" && compose.body.length > 0;
  const composeErrMsg =
    compose.error ||
    (!titleCheck.ok && titleCheck.reason !== "empty" && compose.title.length > 0
      ? titleCheck.message
      : !bodyCheck.ok && bodyCheck.reason !== "empty" && compose.body.length > 0
        ? bodyCheck.message
        : "");
  const publishDisabled =
    compose.submitting || props.blocked || !titleCheck.ok || !bodyCheck.ok;
  const missingRequiredFields =
    (!titleCheck.ok && titleCheck.reason === "empty") ||
    (!bodyCheck.ok && bodyCheck.reason === "empty");
  const submitHintText =
    missingRequiredFields && !compose.submitting && !props.blocked
      ? "Nhập tiêu đề và nội dung để đăng thông báo."
      : "Gửi tới toàn bộ tài khoản đang hoạt động";

  const titleDescribedBy = [
    titleHintId,
    props.blocked ? composeBlockedId : null,
    compose.error || showTitleErr ? composeErrorId : null,
  ]
    .filter(Boolean)
    .join(" ");
  const bodyDescribedBy = [
    bodyHintId,
    props.blocked ? composeBlockedId : null,
    compose.error || showBodyErr ? composeErrorId : null,
  ]
    .filter(Boolean)
    .join(" ");

  if (props.accessState === "loading") {
    return (
      <section className="announcements-workspace" aria-label="Thông báo chung">
        <StateNotice
          kind="loading"
          title="Đang kiểm tra quyền xem Thông báo chung…"
        />
      </section>
    );
  }
  if (props.accessState === "denied") {
    return (
      <section className="announcements-workspace" aria-label="Thông báo chung">
        <StateNotice
          kind="denied"
          title="Bạn chưa được cấp quyền xem Thông báo chung."
        />
      </section>
    );
  }
  if (props.accessState === "error") {
    return (
      <section className="announcements-workspace" aria-label="Thông báo chung">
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

  return (
    <section className="announcements-workspace" aria-label="Thông báo chung">
      {props.canManage && (
        <form
          className="announcements-compose-card"
          onSubmit={(event) => {
            event.preventDefault();
            if (!publishDisabled) actions?.onPublish?.();
          }}
        >
          <h2>Đăng thông báo mới</h2>
          {composeErrMsg && (
            <p id={composeErrorId} className="announcements-error" role="alert">
              {composeErrMsg}
            </p>
          )}
          {props.blocked && (
            <p id={composeBlockedId} className="announcements-error">
              Mất kết nối máy chủ, tạm thời chưa đăng được thông báo mới.
            </p>
          )}
          {props.publishStatus && (
            <p className="announcements-hint" role="status">
              <span key={props.publishStatusNonce ?? 0}>
                {props.publishStatus}
              </span>
            </p>
          )}
          <div>
            <label htmlFor={titleId}>Tiêu đề</label>
            <Input
              id={titleId}
              value={compose.title}
              readOnly={compose.submitting}
              placeholder="Nhập tiêu đề thông báo…"
              aria-describedby={titleDescribedBy}
              aria-invalid={showTitleErr || !!compose.error || undefined}
              onChange={(event) => {
                actions?.onTitleChange?.(event.target.value);
              }}
            />
            <p id={titleHintId} className="announcements-hint">
              {titleCheck.length}/{ANNOUNCEMENT_TITLE_MAX_CHARS} ký tự
            </p>
          </div>
          <div>
            <label htmlFor={bodyId}>Nội dung</label>
            <Textarea
              id={bodyId}
              rows={4}
              value={compose.body}
              readOnly={compose.submitting}
              placeholder="Nhập nội dung thông báo gửi tới nhân viên…"
              aria-describedby={bodyDescribedBy}
              aria-invalid={showBodyErr || !!compose.error || undefined}
              onChange={(event) => {
                actions?.onBodyChange?.(event.target.value);
              }}
            />
            <p id={bodyHintId} className="announcements-hint">
              {bodyCheck.length}/
              {ANNOUNCEMENT_BODY_MAX_CHARS.toLocaleString("vi-VN")} ký tự
            </p>
          </div>
          <div className="announcements-compose-footer">
            <span id={composeSubmitHintId} className="announcements-hint">
              {submitHintText}
            </span>
            <Button
              appearance="primary"
              type="submit"
              aria-describedby={
                publishDisabled && !compose.submitting
                  ? composeSubmitHintId
                  : undefined
              }
              disabledFocusable={publishDisabled}
            >
              {compose.submitting ? "Đang đăng…" : "Đăng thông báo"}
            </Button>
          </div>
        </form>
      )}

      {(props.canManage || actions?.onRefresh) && (
        <div className="announcements-toolbar">
          {props.canManage && (
            <label className="announcements-filter-toggle">
              <input
                type="checkbox"
                checked={props.includeArchived}
                onChange={(event) => {
                  actions?.onToggleArchived?.(event.target.checked);
                }}
              />
              <span>Hiện thông báo đã lưu trữ</span>
            </label>
          )}
          {actions?.onRefresh && (
            <Button
              appearance="outline"
              disabledFocusable={
                props.listState === "loading" || Boolean(props.refreshing)
              }
              onClick={actions.onRefresh}
            >
              {props.refreshing ? "Đang tải lại…" : "Tải lại"}
            </Button>
          )}
        </div>
      )}

      <h2
        ref={props.listHeadingRef}
        tabIndex={-1}
        className="announcements-list-heading"
      >
        Danh sách thông báo chung
      </h2>

      {props.listState === "loading" && props.items.length === 0 ? (
        <StateNotice kind="loading" title="Đang tải thông báo chung…" />
      ) : props.listState === "error" && props.items.length === 0 ? (
        <StateNotice
          kind="error"
          title={props.listError || "Chưa tải được thông báo chung."}
        >
          {actions?.onRetryList && (
            <Button appearance="outline" onClick={actions.onRetryList}>
              Thử lại
            </Button>
          )}
        </StateNotice>
      ) : props.items.length === 0 ? (
        <StateNotice kind="empty" title="Chưa có thông báo chung nào." />
      ) : (
        <div ref={props.listRef} className="announcements-list">
          {props.listState === "error" && (
            <StateNotice
              kind="error"
              title={props.listError || "Chưa tải được thông báo chung."}
            >
              {actions?.onRetryList && (
                <Button appearance="outline" onClick={actions.onRetryList}>
                  Thử lại
                </Button>
              )}
            </StateNotice>
          )}
          {props.items.map((item) => {
            const unread = item.read_at === null && item.archived_at === null;
            return (
              <article
                key={item.id}
                tabIndex={-1}
                data-announcement-id={item.id}
                className={
                  unread ? "announcements-card is-unread" : "announcements-card"
                }
              >
                <div className="announcements-card-head">
                  <h3 className="announcements-card-title">{item.title}</h3>
                  <div className="announcements-card-badges">
                    {unread && <Badge variant="default">Chưa đọc</Badge>}
                    {item.archived_at && (
                      <Badge variant="outline">Đã lưu trữ</Badge>
                    )}
                  </div>
                </div>
                <p className="announcements-meta">
                  {senderDisplayName(item.author_login_name)} ·{" "}
                  {formatTimestamp(item.created_at)}
                  {item.read_at
                    ? ` · Đã đọc lúc ${formatTimestamp(item.read_at)}`
                    : ""}
                  {props.canManage && item.recipient_count !== null
                    ? ` · ${String(item.read_count ?? 0)}/${String(item.recipient_count)} người đã đọc`
                    : ""}
                </p>
                <p className="announcements-body">{item.body}</p>
                <div className="announcements-card-actions">
                  <div>
                    {item.read_at === null && (
                      <Button
                        appearance="primary"
                        disabledFocusable={
                          props.blocked || props.markingId !== null
                        }
                        onClick={() => {
                          actions?.onMarkRead?.(item);
                        }}
                      >
                        Đã đọc
                      </Button>
                    )}
                  </div>
                  {props.canManage && (
                    <div className="announcements-manage-actions">
                      <Button
                        appearance="outline"
                        onClick={() => {
                          actions?.onOpenReceipts?.(item);
                        }}
                      >
                        Xem ai đã đọc
                      </Button>
                      {item.archived_at === null && (
                        <Button
                          appearance="outline"
                          disabledFocusable={props.blocked}
                          onClick={() => {
                            actions?.onRequestConfirm?.("archive", item);
                          }}
                        >
                          Lưu trữ
                        </Button>
                      )}
                      <Button
                        appearance="subtle"
                        disabledFocusable={props.blocked}
                        onClick={() => {
                          actions?.onRequestConfirm?.("delete", item);
                        }}
                      >
                        Xóa vĩnh viễn
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
          {props.hasMore && actions?.onLoadMore && (
            <div className="announcements-load-more">
              <Button
                appearance="outline"
                disabledFocusable={props.loadingMore}
                onClick={actions.onLoadMore}
              >
                {props.loadingMore ? "Đang tải thêm…" : "Xem thông báo cũ hơn"}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function AnnouncementsWorkspace({
  session,
  accessSnapshot,
  accessState,
  accessErrorMessage,
  blocked,
  onAccessRecheck,
  onUnreadChanged,
  unreadAnnouncementsCount,
}: {
  session: MemorySessionState;
  accessSnapshot: StaffAccess | null;
  accessState: "loading" | "ready" | "denied" | "error";
  accessErrorMessage?: string | undefined;
  blocked: boolean;
  onAccessRecheck: () => Promise<boolean>;
  onUnreadChanged?: (() => void) | undefined;
  unreadAnnouncementsCount?: number | undefined;
}) {
  const authority = staffAuthorityKey(session) ?? "";
  const permissions = accessSnapshot?.permissions ?? [];
  const canRead = permissions.includes("announcement.read");
  const canManage = permissions.includes("announcement.manage");
  const resolvedAccess: AnnouncementsViewProps["accessState"] =
    accessState === "ready" ? (canRead ? "ready" : "denied") : accessState;

  const [ctrlState, setCtrlState] = useState<AnnouncementsControllerState>(
    () => ({
      includeArchived: false,
      listState: "loading",
      refreshing: false,
      listError: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      markingId: null,
      notice: "",
      compose: { title: "", body: "", submitting: false, error: "" },
      publishStatus: "",
      publishStatusNonce: 0,
    }),
  );

  const [receiptsDialog, setReceiptsDialog] = useState<{
    target: AnnouncementRecord | null;
    status: "idle" | "loading" | "ready" | "error" | "not_found";
    items: AnnouncementReceipt[];
  }>({ target: null, status: "idle", items: [] });

  const [confirmDialog, setConfirmDialog] = useState<{
    kind: "archive" | "delete";
    target: AnnouncementRecord;
    pending: boolean;
    error: string;
  } | null>(null);

  const controllerRef = useRef<AnnouncementsController | null>(null);
  const listHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const dialogOpenerRef = useRef<HTMLElement | null>(null);
  const focusAfterRemovalRef = useRef<AnnouncementFocusTarget | null>(null);

  const receiptsCtrlRef = useRef<AbortController | null>(null);
  const receiptsGenRef = useRef(0);
  const receiptsOpenRef = useRef(false);

  const onAccessRecheckRef = useRef(onAccessRecheck);
  onAccessRecheckRef.current = onAccessRecheck;
  const onUnreadChangedRef = useRef(onUnreadChanged);
  onUnreadChangedRef.current = onUnreadChanged;

  const apiClient = useMemo<AnnouncementsApiClient>(
    () => ({
      list: (options, signal) => listAnnouncements(session, options, signal),
      create: (payload, idempotencyKey, signal) =>
        createAnnouncement(session, payload, idempotencyKey, signal),
      markRead: (announcementId, signal) =>
        markAnnouncementRead(session, announcementId, signal),
      listReceipts: (announcementId, signal) =>
        listAnnouncementReceipts(session, announcementId, signal),
      archive: (announcementId, idempotencyKey, signal) =>
        archiveAnnouncement(session, announcementId, idempotencyKey, signal),
      remove: (announcementId, idempotencyKey, signal) =>
        deleteAnnouncement(session, announcementId, idempotencyKey, signal),
    }),
    [session],
  );

  const context = useMemo<AnnouncementsControllerContext>(
    () => ({
      authority,
      accessState: resolvedAccess,
      canRead,
      canManage,
      blocked,
      unreadAnnouncementsCount,
    }),
    [
      authority,
      resolvedAccess,
      canRead,
      canManage,
      blocked,
      unreadAnnouncementsCount,
    ],
  );
  const contextRef = useRef(context);
  contextRef.current = context;

  useEffect(() => {
    const controller = createAnnouncementsController({
      client: apiClient,
      onStateChange: (next) => {
        setCtrlState(next);
      },
      onAccessProblem: (status) => {
        if (status === 401 || status === 403) {
          void onAccessRecheckRef.current();
        }
      },
      onUnreadChanged: () => {
        onUnreadChangedRef.current?.();
      },
      onFocusAnnouncement: (announcementId) => {
        requestAnimationFrame(() => {
          focusAnnouncementTarget(
            listRef.current,
            listHeadingRef.current,
            announcementId
              ? { kind: "announcement", id: announcementId }
              : { kind: "heading" },
          );
        });
      },
      onFocusAfterRemoval: (target) => {
        requestAnimationFrame(() => {
          focusAnnouncementTarget(
            listRef.current,
            listHeadingRef.current,
            target,
          );
        });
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
    receiptsOpenRef.current = false;
    receiptsGenRef.current += 1;
    receiptsCtrlRef.current?.abort();
    receiptsCtrlRef.current = null;
    setReceiptsDialog({ target: null, status: "idle", items: [] });
    setConfirmDialog(null);
  }, [authority]);

  useEffect(() => {
    return () => {
      receiptsOpenRef.current = false;
      receiptsCtrlRef.current?.abort();
      receiptsCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!canManage && confirmDialog && !confirmDialog.pending) {
      setConfirmDialog(null);
    }
  }, [canManage, confirmDialog]);

  const closeReceiptsDialog = () => {
    receiptsOpenRef.current = false;
    receiptsGenRef.current += 1;
    receiptsCtrlRef.current?.abort();
    receiptsCtrlRef.current = null;
    setReceiptsDialog({ target: null, status: "idle", items: [] });
  };

  const isReceiptsRunActive = (ctrl: AbortController, gen: number): boolean =>
    !ctrl.signal.aborted &&
    gen === receiptsGenRef.current &&
    receiptsOpenRef.current;

  const loadReceipts = async (item: AnnouncementRecord) => {
    receiptsCtrlRef.current?.abort();
    const gen = ++receiptsGenRef.current;
    const ctrl = new AbortController();
    receiptsCtrlRef.current = ctrl;
    receiptsOpenRef.current = true;
    setReceiptsDialog({ target: item, status: "loading", items: [] });
    try {
      const res = await listAnnouncementReceipts(session, item.id, ctrl.signal);
      if (!isReceiptsRunActive(ctrl, gen)) return;
      setReceiptsDialog((prev) =>
        prev.target
          ? { target: item, status: "ready", items: res.items }
          : prev,
      );
    } catch (err: unknown) {
      if (isAbortError(err) || !isReceiptsRunActive(ctrl, gen)) return;
      if (err instanceof SupportApiError) {
        if (err.status === 404) {
          focusAfterRemovalRef.current =
            controllerRef.current?.removeAnnouncementLocally(item.id) ?? null;
          setReceiptsDialog((prev) =>
            prev.target
              ? { target: item, status: "not_found", items: [] }
              : prev,
          );
          return;
        }
        if (err.status === 401 || err.status === 403) {
          void onAccessRecheckRef.current();
        }
      }
      setReceiptsDialog((prev) =>
        prev.target ? { target: item, status: "error", items: [] } : prev,
      );
    } finally {
      if (receiptsCtrlRef.current === ctrl) {
        receiptsCtrlRef.current = null;
      }
    }
  };

  const handleConfirmAction = async () => {
    const ctrl = controllerRef.current;
    if (!confirmDialog || confirmDialog.pending || blocked || !ctrl) return;
    const { kind, target } = confirmDialog;
    setConfirmDialog({ ...confirmDialog, pending: true, error: "" });
    const res = await ctrl.confirmArchiveOrDelete(kind, target);
    if (res.ok) {
      focusAfterRemovalRef.current = res.focusTarget;
      setConfirmDialog(null);
      return;
    }
    setConfirmDialog((prev) =>
      prev ? { ...prev, pending: false, error: res.error } : null,
    );
  };

  return (
    <>
      <div
        className={
          ctrlState.notice
            ? "announcements-notice"
            : "announcements-notice-empty"
        }
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {ctrlState.notice ? (
          <StateNotice kind="info" title={ctrlState.notice} live={false} />
        ) : null}
      </div>
      <AnnouncementsWorkspaceView
        accessState={resolvedAccess}
        accessErrorMessage={accessErrorMessage}
        canManage={canManage}
        includeArchived={ctrlState.includeArchived}
        blocked={blocked}
        listState={ctrlState.listState}
        refreshing={ctrlState.refreshing}
        listError={ctrlState.listError}
        items={ctrlState.items}
        hasMore={ctrlState.hasMore}
        loadingMore={ctrlState.loadingMore}
        markingId={ctrlState.markingId}
        compose={ctrlState.compose}
        publishStatus={ctrlState.publishStatus}
        publishStatusNonce={ctrlState.publishStatusNonce}
        listHeadingRef={listHeadingRef}
        listRef={listRef}
        actions={{
          onRetryAccess: () => {
            void onAccessRecheckRef.current();
          },
          onRetryList: () => {
            controllerRef.current?.refresh();
          },
          onRefresh: () => {
            controllerRef.current?.refresh();
          },
          onToggleArchived: (checked) => {
            controllerRef.current?.setIncludeArchived(checked);
          },
          onTitleChange: (val) => {
            controllerRef.current?.setTitle(val);
          },
          onBodyChange: (val) => {
            controllerRef.current?.setBody(val);
          },
          onPublish: () => {
            void controllerRef.current?.publish();
          },
          onMarkRead: (item) => {
            void controllerRef.current?.markRead(item);
          },
          onOpenReceipts: (item) => {
            if (!receiptsOpenRef.current) {
              dialogOpenerRef.current =
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null;
            }
            void loadReceipts(item);
          },
          onRequestConfirm: (kind, item) => {
            if (blocked) return;
            dialogOpenerRef.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            setConfirmDialog({ kind, target: item, pending: false, error: "" });
          },
          onLoadMore: () => {
            void controllerRef.current?.loadMore(true);
          },
        }}
      />

      <Dialog
        open={receiptsDialog.target !== null}
        onOpenChange={(open) => {
          if (!open) closeReceiptsDialog();
        }}
      >
        <DialogContent
          className="announcements-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const removalTarget = focusAfterRemovalRef.current;
            focusAfterRemovalRef.current = null;
            const opener = dialogOpenerRef.current;
            dialogOpenerRef.current = null;
            if (removalTarget) {
              focusAnnouncementTarget(
                listRef.current,
                listHeadingRef.current,
                removalTarget,
              );
              return;
            }
            if (opener && opener.isConnected) {
              opener.focus();
            } else {
              listHeadingRef.current?.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Xem ai đã đọc</DialogTitle>
            <DialogDescription>
              {receiptsDialog.target?.title ??
                "Danh sách tài khoản nhận thông báo."}
            </DialogDescription>
          </DialogHeader>
          {receiptsDialog.status === "loading" && (
            <StateNotice kind="loading" title="Đang tải danh sách đã đọc…" />
          )}
          {receiptsDialog.status === "not_found" && (
            <StateNotice
              kind="info"
              title="Thông báo này đã bị xóa hoặc không còn tồn tại."
            />
          )}
          {receiptsDialog.status === "error" && (
            <StateNotice kind="error" title="Chưa tải được danh sách đã đọc.">
              {receiptsDialog.target && (
                <DialogButton
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (receiptsDialog.target) {
                      void loadReceipts(receiptsDialog.target);
                    }
                  }}
                >
                  Thử lại
                </DialogButton>
              )}
            </StateNotice>
          )}
          {receiptsDialog.status === "ready" &&
            (receiptsDialog.items.length === 0 ? (
              <StateNotice kind="empty" title="Chưa có người nhận nào khác." />
            ) : (
              <ul className="announcements-receipts-list">
                {receiptsDialog.items.map((r) => (
                  <li key={r.user_id} className="announcements-receipt-row">
                    <div>
                      <strong>{senderDisplayName(r.login_name)}</strong>
                      <p className="announcements-meta">
                        {staffRoleLabel(r.role)}
                      </p>
                    </div>
                    <Badge variant={r.read_at ? "default" : "outline"}>
                      {r.read_at ? formatTimestamp(r.read_at) : "Chưa đọc"}
                    </Badge>
                  </li>
                ))}
              </ul>
            ))}
          <DialogFooter>
            <DialogButton
              type="button"
              variant="outline"
              onClick={closeReceiptsDialog}
            >
              Đóng
            </DialogButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmDialog !== null}
        onOpenChange={(open) => {
          if (!open && !confirmDialog?.pending) setConfirmDialog(null);
        }}
      >
        <DialogContent
          className="announcements-dialog"
          showCloseButton={!confirmDialog?.pending}
          onEscapeKeyDown={(event) => {
            if (confirmDialog?.pending) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (confirmDialog?.pending) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const removalTarget = focusAfterRemovalRef.current;
            focusAfterRemovalRef.current = null;
            const opener = dialogOpenerRef.current;
            dialogOpenerRef.current = null;
            if (removalTarget) {
              focusAnnouncementTarget(
                listRef.current,
                listHeadingRef.current,
                removalTarget,
              );
              return;
            }
            if (opener && opener.isConnected) {
              opener.focus();
            } else {
              listHeadingRef.current?.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {confirmDialog?.kind === "delete"
                ? "Xóa vĩnh viễn thông báo?"
                : "Lưu trữ thông báo?"}
            </DialogTitle>
            <DialogDescription>
              {confirmDialog?.kind === "delete"
                ? "Thông báo sẽ bị xóa vĩnh viễn và không thể khôi phục."
                : "Thông báo đã lưu trữ sẽ ẩn khỏi danh sách chính của nhân viên."}
            </DialogDescription>
          </DialogHeader>
          {blocked && (
            <p className="announcements-error" role="alert">
              Mất kết nối máy chủ, tạm thời chưa thực hiện được thao tác này.
            </p>
          )}
          {confirmDialog?.error && (
            <p className="announcements-error" role="alert">
              {confirmDialog.error}
            </p>
          )}
          <DialogFooter>
            <DialogButton
              type="button"
              variant="outline"
              aria-disabled={confirmDialog?.pending || undefined}
              onClick={() => {
                if (!confirmDialog?.pending) setConfirmDialog(null);
              }}
            >
              Hủy
            </DialogButton>
            <DialogButton
              type="button"
              variant={
                confirmDialog?.kind === "delete" ? "destructive" : "default"
              }
              aria-disabled={confirmDialog?.pending || blocked || undefined}
              onClick={() => {
                if (!confirmDialog?.pending && !blocked) {
                  void handleConfirmAction();
                }
              }}
            >
              {confirmDialog?.pending
                ? "Đang xử lý…"
                : confirmDialog?.kind === "delete"
                  ? "Xóa vĩnh viễn"
                  : "Lưu trữ"}
            </DialogButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
