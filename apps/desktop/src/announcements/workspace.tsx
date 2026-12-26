import { useEffect, useMemo, useRef, useState } from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { focusLost } from "../focus";
import { SupportApiError } from "../support/client";
import type { StaffAccess } from "../support/model";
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
  AnnouncementConfirmDialog,
  AnnouncementReceiptsDialog,
} from "./dialogs";
import type {
  AnnouncementFocusTarget,
  AnnouncementReceipt,
  AnnouncementRecord,
} from "./model";
import {
  AnnouncementsWorkspaceView,
  type AnnouncementsViewProps,
} from "./view";

export { AnnouncementsWorkspaceView, type AnnouncementsViewProps };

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
          if (!focusLost(document.activeElement, document.body)) return;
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

  const handleDialogCloseAutoFocus = (event: Event) => {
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
  };

  return (
    <>
      <div
        data-cv-screen=""
        className={ctrlState.notice ? "mb-3" : "sr-only"}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {ctrlState.notice ? (
          <UiStateNotice
            kind="info"
            title={ctrlState.notice}
            live={false}
            className="my-0"
          />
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

      <AnnouncementReceiptsDialog
        target={receiptsDialog.target}
        status={receiptsDialog.status}
        items={receiptsDialog.items}
        onRetry={(item) => {
          void loadReceipts(item);
        }}
        onClose={closeReceiptsDialog}
        onCloseAutoFocus={handleDialogCloseAutoFocus}
      />

      <AnnouncementConfirmDialog
        dialog={confirmDialog}
        blocked={blocked}
        onCancel={() => {
          setConfirmDialog(null);
        }}
        onConfirm={() => {
          void handleConfirmAction();
        }}
        onCloseAutoFocus={handleDialogCloseAutoFocus}
      />
    </>
  );
}
