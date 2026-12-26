import {
  useId,
  useMemo,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { IconArrowDown, IconArrowLeft, IconHistory } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { cn } from "@cv/ui/lib/utils";
import { candidateName } from "../applications/blind";
import { useBlindScoring } from "../applications/review/blind-pane";
import { formatTimestamp } from "../format";
import type {
  SupportComposerViewState,
  SupportMessagesViewState as ControllerMessagesViewState,
  SupportThreadsViewState,
} from "./controller";
import {
  SUPPORT_BODY_MAX_CHARS,
  formatReferenceDisplay,
  senderDisplayName,
  validateChatBody,
  type SupportMessageRecord,
  type SupportThreadActivityStatus,
} from "./model";
import { ThreadListPane } from "./thread-list";

export type SupportMessagesViewState = Omit<
  ControllerMessagesViewState,
  "announcementNonce"
> &
  Readonly<{ announcementNonce?: number | undefined }>;

export type SupportViewActions = Readonly<{
  onRetryAccess?: (() => void) | undefined;
  onRetryThreads?: (() => void) | undefined;
  onSelectThread?: ((staffUserId: string) => void) | undefined;
  onBackToThreads?: (() => void) | undefined;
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
  activeThreadStatus: SupportThreadActivityStatus;
  blocked: boolean;
  threads: SupportThreadsViewState;
  messages: SupportMessagesViewState;
  composer: SupportComposerViewState;
  mobileShowList?: boolean | undefined;
  muteControl?: ReactNode | undefined;
  streamRef?: RefObject<HTMLDivElement | null> | undefined;
  composerRef?: RefObject<HTMLTextAreaElement | null> | undefined;
  threadListHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  chatHeadingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  actions?: SupportViewActions | undefined;
}>;

export function SupportWorkspaceView(props: SupportViewProps) {
  const blindOn = useBlindScoring();
  const composerId = useId();
  const hintId = useId();
  const blockedNoteId = useId();
  const inactiveNoteId = useId();
  const errorNoteId = useId();
  const { actions, composer, messages } = props;
  const threadStatus = props.activeThreadStatus;
  const isThreadActive = threadStatus === "active";
  const verifyingThreadStatus =
    props.threads.status !== "error" &&
    messages.status !== "error" &&
    (props.threads.status === "loading" ||
      props.threads.status === "idle" ||
      messages.status === "loading" ||
      messages.status === "idle");
  const validation = useMemo(
    () => validateChatBody(composer.draft),
    [composer.draft],
  );
  const showDraftError =
    !validation.ok &&
    validation.reason !== "empty" &&
    composer.draft.length > 0;
  const sendBlocked =
    composer.sending || props.blocked || !isThreadActive || !validation.ok;
  const composerDescribedBy = [
    hintId,
    props.blocked ? blockedNoteId : null,
    threadStatus === "inactive" ? inactiveNoteId : null,
    composer.error || showDraftError ? errorNoteId : null,
  ]
    .filter(Boolean)
    .join(" ");

  if (props.accessState === "loading") {
    return (
      <section
        data-cv-screen=""
        aria-label="Tin nhắn hỗ trợ"
        className="min-w-0"
      >
        <UiStateNotice
          kind="loading"
          title="Đang kiểm tra quyền truy cập Tin nhắn…"
        />
      </section>
    );
  }
  if (props.accessState === "denied") {
    return (
      <section
        data-cv-screen=""
        aria-label="Tin nhắn hỗ trợ"
        className="min-w-0"
      >
        <UiStateNotice
          kind="denied"
          title="Bạn chưa được cấp quyền truy cập mục Tin nhắn."
        />
      </section>
    );
  }
  if (props.accessState === "error") {
    return (
      <section
        data-cv-screen=""
        aria-label="Tin nhắn hỗ trợ"
        className="min-w-0"
      >
        <UiStateNotice
          kind="error"
          title={
            props.accessErrorMessage || "Chưa kiểm tra được quyền truy cập."
          }
          action={
            actions?.onRetryAccess ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={actions.onRetryAccess}
              >
                Thử lại
              </Button>
            ) : undefined
          }
        />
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
  const showListOnMobile =
    props.canManage && (props.mobileShowList ?? !props.activeThreadId);

  return (
    <section data-cv-screen="" aria-label="Tin nhắn hỗ trợ" className="min-w-0">
      <div
        className={cn(
          "grid h-[calc(100dvh-13.5rem)] min-h-[26rem] min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-card)]",
          props.canManage
            ? "grid-cols-1 lg:grid-cols-[17rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)]"
            : "grid-cols-1",
        )}
      >
        {props.canManage && (
          <ThreadListPane
            threads={props.threads}
            activeThreadId={props.activeThreadId}
            canPickNewStaff={props.canPickNewStaff}
            mobileHidden={!showListOnMobile}
            headingRef={props.threadListHeadingRef}
            actions={actions}
          />
        )}

        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col bg-background/40",
            showListOnMobile && "hidden lg:flex",
          )}
        >
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              {props.canManage && actions?.onBackToThreads && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="lg:hidden"
                  onClick={actions.onBackToThreads}
                >
                  <IconArrowLeft className="size-4" aria-hidden="true" />
                  Quay lại
                </Button>
              )}
              <div className="min-w-0">
                <h2
                  ref={props.chatHeadingRef}
                  tabIndex={-1}
                  className="m-0 truncate text-base font-semibold leading-snug text-foreground"
                >
                  {headerTitle}
                </h2>
                {props.canManage &&
                  props.activeThreadId &&
                  threadStatus === "inactive" && (
                    <p className="m-0 text-xs text-muted-foreground">
                      Tài khoản đã ngừng hoạt động
                    </p>
                  )}
                {props.canManage &&
                  props.activeThreadId &&
                  threadStatus === "unknown" && (
                    <p className="m-0 text-xs text-muted-foreground">
                      {verifyingThreadStatus
                        ? "Đang xác nhận trạng thái tài khoản…"
                        : "Chưa xác nhận được trạng thái tài khoản"}
                    </p>
                  )}
              </div>
            </div>
            {props.muteControl}
          </header>

          {!props.activeThreadId ? (
            <div className="flex flex-1 min-h-0 flex-col justify-center p-4">
              <UiStateNotice
                kind="empty"
                title={
                  props.canPickNewStaff
                    ? "Chọn một cuộc trò chuyện bên trái hoặc bấm Nhắn cho nhân viên."
                    : "Chọn một cuộc trò chuyện bên trái để bắt đầu."
                }
                className="my-0"
              />
            </div>
          ) : (
            <>
              <div
                ref={props.streamRef}
                className="flex flex-1 min-h-0 flex-col gap-3 overflow-y-auto p-4"
                onScroll={actions?.onStreamScroll}
              >
                <div className="sr-only" aria-live="polite" aria-atomic="true">
                  <span key={messages.announcementNonce ?? 0}>
                    {messages.announcement}
                  </span>
                </div>

                {messages.status === "loading" &&
                messages.items.length === 0 ? (
                  <UiStateNotice
                    kind="loading"
                    title="Đang tải tin nhắn…"
                    className="my-0"
                  />
                ) : messages.status === "error" &&
                  messages.items.length === 0 ? (
                  <UiStateNotice
                    kind="error"
                    title={messages.error || "Chưa tải được tin nhắn."}
                    className="my-0"
                    action={
                      actions?.onRetryMessages ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={actions.onRetryMessages}
                        >
                          Thử lại
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <>
                    {messages.hasMore && actions?.onLoadOlder && (
                      <div className="flex justify-center">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-disabled={messages.loadingMore || undefined}
                          onClick={() => {
                            if (!messages.loadingMore) {
                              actions.onLoadOlder?.();
                            }
                          }}
                        >
                          <IconHistory className="size-4" aria-hidden="true" />
                          {messages.loadingMore
                            ? "Đang tải tin cũ…"
                            : "Xem tin cũ hơn"}
                        </Button>
                      </div>
                    )}

                    {messages.items.length === 0 ? (
                      <UiStateNotice
                        kind="empty"
                        title={
                          props.canWrite && isThreadActive
                            ? "Chưa có tin nhắn nào. Nhập nội dung bên dưới để gửi tin đầu tiên."
                            : "Chưa có tin nhắn nào."
                        }
                        className="my-0"
                      />
                    ) : (
                      messages.items.map((msg) => {
                        const own = msg.author_id === props.viewerUserId;
                        const refDisplay = formatReferenceDisplay(
                          msg.reference,
                          (reference) =>
                            candidateName(
                              reference,
                              blindOn,
                              "Ứng viên (không hiện tên)",
                            ),
                        );
                        return (
                          <article
                            key={msg.id}
                            tabIndex={-1}
                            data-message-id={msg.id}
                            className={cn(
                              "w-full max-w-[min(42rem,90%)] rounded-[var(--radius-card)] border px-4 py-3 shadow-[var(--shadow-xs)] outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring",
                              own
                                ? "ml-auto border-[var(--brand-mark)]/35 bg-accent text-accent-foreground"
                                : "mr-auto border-border bg-card text-foreground",
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-foreground">
                                  {senderDisplayName(msg.author_login_name)}
                                </span>
                                <Badge
                                  variant={
                                    msg.author_side === "admin"
                                      ? "accent"
                                      : "outline"
                                  }
                                  size="sm"
                                >
                                  {msg.author_side === "admin"
                                    ? "Quản trị viên"
                                    : "Nhân viên"}
                                </Badge>
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {formatTimestamp(msg.created_at)}
                                </span>
                              </div>
                              {props.canManage && actions?.onRequestDelete && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  className="text-destructive hover:bg-destructive-soft hover:text-destructive-soft-fg"
                                  onClick={() => {
                                    actions.onRequestDelete?.(msg);
                                  }}
                                >
                                  Xóa tin
                                </Button>
                              )}
                            </div>

                            <p className="m-0 mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                              {msg.body}
                            </p>

                            {refDisplay?.state === "unavailable" && (
                              <p className="m-0 mt-2.5 rounded-[var(--radius)] border border-dashed border-border bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                                {refDisplay.text}
                              </p>
                            )}
                            {refDisplay?.state === "visible" && (
                              <a
                                href={refDisplay.href}
                                className="mt-2.5 inline-flex min-h-11 items-center rounded-[var(--radius)] border border-border bg-card px-3 py-2 text-xs font-semibold text-[var(--brand-text)] underline-offset-4 hover:bg-accent hover:underline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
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
                <div className="shrink-0 border-t border-border bg-muted/40 px-4 py-2 text-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={actions?.onJumpToLatest}
                  >
                    <IconArrowDown className="size-4" aria-hidden="true" />
                    Có tin mới
                  </Button>
                </div>
              )}

              {props.canWrite &&
                (threadStatus === "unknown" ? (
                  <div className="shrink-0 space-y-2 border-t border-border bg-card p-3.5">
                    <p
                      role="status"
                      className="m-0 text-xs text-muted-foreground"
                    >
                      {verifyingThreadStatus
                        ? "Đang xác nhận trạng thái tài khoản…"
                        : "Chưa xác nhận được tài khoản còn hoạt động nên chưa mở khung gửi tin."}
                    </p>
                    {props.threads.status === "error" &&
                      actions?.onRetryThreads && (
                        <div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={actions.onRetryThreads}
                          >
                            Tải lại danh sách
                          </Button>
                        </div>
                      )}
                  </div>
                ) : (
                  <form
                    className="shrink-0 space-y-2.5 border-t border-border bg-card p-3.5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!sendBlocked) actions?.onSend?.();
                    }}
                  >
                    {(composer.error || showDraftError) && (
                      <p
                        id={errorNoteId}
                        role="alert"
                        className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-xs font-medium text-destructive-soft-fg"
                      >
                        {composer.error ||
                          (!validation.ok ? validation.message : "")}
                      </p>
                    )}
                    {props.blocked && (
                      <p
                        id={blockedNoteId}
                        className="m-0 rounded-[var(--radius)] border border-warning/45 bg-warning-soft px-3 py-2 text-xs font-medium text-foreground"
                      >
                        Mất kết nối máy chủ, tạm thời chưa gửi được tin mới.
                      </p>
                    )}
                    {threadStatus === "inactive" && (
                      <p
                        id={inactiveNoteId}
                        className="m-0 text-xs text-muted-foreground"
                      >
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
                      readOnly={threadStatus === "inactive"}
                      placeholder="Nhập tin nhắn trao đổi…"
                      aria-describedby={composerDescribedBy}
                      aria-invalid={
                        showDraftError || !!composer.error || undefined
                      }
                      className="min-h-[4.75rem] max-h-36 resize-y"
                      onChange={(event) => {
                        actions?.onDraftChange?.(event.target.value);
                      }}
                      onKeyDown={actions?.onComposerKeyDown}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p
                        id={hintId}
                        className="m-0 text-xs text-muted-foreground tabular-nums"
                      >
                        Không ghi thông tin cá nhân của ứng viên ·{" "}
                        {validation.length}/
                        {SUPPORT_BODY_MAX_CHARS.toLocaleString("vi-VN")} ký tự
                      </p>
                      <Button
                        type="submit"
                        aria-disabled={sendBlocked || undefined}
                      >
                        {composer.sending ? "Đang gửi…" : "Gửi"}
                      </Button>
                    </div>
                  </form>
                ))}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
