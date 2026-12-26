import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { IconSpeakerphone } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { Textarea } from "@cv/ui/components/ui/textarea";
import { cn } from "@cv/ui/lib/utils";
import { FoldButton } from "../fold-button";
import { formatTimestamp } from "../format";
import { senderDisplayName } from "../support/model";
import {
  ANNOUNCEMENT_BODY_MAX_CHARS,
  ANNOUNCEMENT_TITLE_MAX_CHARS,
  validateAnnouncementBody,
  validateAnnouncementTitle,
  type AnnouncementRecord,
} from "./model";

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

export function AnnouncementsWorkspaceView(props: AnnouncementsViewProps) {
  const titleId = useId();
  const bodyId = useId();
  const titleHintId = useId();
  const bodyHintId = useId();
  const composeErrorId = useId();
  const composeBlockedId = useId();
  const composeSubmitHintId = useId();
  const composePanelId = useId();
  const archivedToggleId = useId();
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

  const hasComposeActivity =
    compose.title !== "" ||
    compose.body !== "" ||
    compose.submitting ||
    composeErrMsg !== "" ||
    Boolean(props.publishStatus);
  const [composeOpen, setComposeOpen] = useState(hasComposeActivity);
  const prevComposeActivity = useRef(hasComposeActivity);
  const prevComposeError = useRef(compose.error);
  const prevPublishNonce = useRef(props.publishStatusNonce);

  useEffect(() => {
    if (
      (hasComposeActivity && !prevComposeActivity.current) ||
      (compose.error !== "" && compose.error !== prevComposeError.current) ||
      (Boolean(props.publishStatus) &&
        props.publishStatusNonce !== prevPublishNonce.current)
    ) {
      setComposeOpen(true);
    }
    prevComposeActivity.current = hasComposeActivity;
    prevComposeError.current = compose.error;
    prevPublishNonce.current = props.publishStatusNonce;
  }, [
    hasComposeActivity,
    compose.error,
    props.publishStatus,
    props.publishStatusNonce,
  ]);

  if (props.accessState === "loading") {
    return (
      <section
        data-cv-screen=""
        aria-label="Thông báo chung"
        className="min-w-0"
      >
        <UiStateNotice
          kind="loading"
          title="Đang kiểm tra quyền xem Thông báo chung…"
        />
      </section>
    );
  }
  if (props.accessState === "denied") {
    return (
      <section
        data-cv-screen=""
        aria-label="Thông báo chung"
        className="min-w-0"
      >
        <UiStateNotice
          kind="denied"
          title="Bạn chưa được cấp quyền xem Thông báo chung."
        />
      </section>
    );
  }
  if (props.accessState === "error") {
    return (
      <section
        data-cv-screen=""
        aria-label="Thông báo chung"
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

  const refreshDisabled =
    props.listState === "loading" || Boolean(props.refreshing);

  return (
    <section
      data-cv-screen=""
      aria-label="Thông báo chung"
      className="min-w-0 space-y-5"
    >
      {props.canManage && (
        <Card>
          <CardHeader className={cn(!composeOpen && "py-1.5")}>
            <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
              <FoldButton
                open={composeOpen}
                onToggle={() => {
                  setComposeOpen((open) => !open);
                }}
                controls={composePanelId}
                className="w-full text-base font-semibold text-card-foreground"
              >
                <span className="flex items-center gap-2">
                  <IconSpeakerphone
                    className="size-4 text-[var(--brand-text)]"
                    aria-hidden="true"
                  />
                  Đăng thông báo mới
                </span>
              </FoldButton>
            </h2>
          </CardHeader>
          {!composeOpen && props.publishStatus && (
            <CardContent className="pt-0">
              <p
                role="status"
                className="m-0 rounded-[var(--radius)] border border-success/45 bg-success-soft px-3.5 py-2.5 text-sm font-medium text-success"
              >
                <span key={props.publishStatusNonce ?? 0}>
                  {props.publishStatus}
                </span>
              </p>
            </CardContent>
          )}
          <div id={composePanelId} hidden={!composeOpen}>
            {composeOpen && (
              <CardContent>
                <form
                  className="space-y-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!publishDisabled) actions?.onPublish?.();
                  }}
                >
                  {composeErrMsg && (
                    <p
                      id={composeErrorId}
                      role="alert"
                      className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
                    >
                      {composeErrMsg}
                    </p>
                  )}
                  {props.blocked && (
                    <p
                      id={composeBlockedId}
                      className="m-0 rounded-[var(--radius)] border border-warning/45 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-foreground"
                    >
                      Mất kết nối máy chủ, tạm thời chưa đăng được thông báo
                      mới.
                    </p>
                  )}
                  {props.publishStatus && (
                    <p
                      role="status"
                      className="m-0 rounded-[var(--radius)] border border-success/45 bg-success-soft px-3.5 py-2.5 text-sm font-medium text-success"
                    >
                      <span key={props.publishStatusNonce ?? 0}>
                        {props.publishStatus}
                      </span>
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor={titleId}>Tiêu đề</Label>
                    <Input
                      id={titleId}
                      value={compose.title}
                      readOnly={compose.submitting}
                      placeholder="Nhập tiêu đề thông báo…"
                      aria-describedby={titleDescribedBy}
                      aria-invalid={
                        showTitleErr || !!compose.error || undefined
                      }
                      onChange={(event) => {
                        actions?.onTitleChange?.(event.target.value);
                      }}
                    />
                    <p
                      id={titleHintId}
                      className="m-0 text-xs text-muted-foreground tabular-nums"
                    >
                      {titleCheck.length}/{ANNOUNCEMENT_TITLE_MAX_CHARS} ký tự
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={bodyId}>Nội dung</Label>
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
                    <p
                      id={bodyHintId}
                      className="m-0 text-xs text-muted-foreground tabular-nums"
                    >
                      {bodyCheck.length}/
                      {ANNOUNCEMENT_BODY_MAX_CHARS.toLocaleString("vi-VN")} ký
                      tự
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
                    <span
                      id={composeSubmitHintId}
                      className="text-xs text-muted-foreground"
                    >
                      {submitHintText}
                    </span>
                    <Button
                      type="submit"
                      aria-describedby={
                        publishDisabled && !compose.submitting
                          ? composeSubmitHintId
                          : undefined
                      }
                      aria-disabled={publishDisabled || undefined}
                    >
                      {compose.submitting ? "Đang đăng…" : "Đăng thông báo"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            )}
          </div>
        </Card>
      )}

      {(props.canManage || actions?.onRefresh) && (
        <div className="announcements-toolbar flex flex-wrap items-center justify-between gap-3">
          {props.canManage ? (
            <div className="flex items-center gap-3">
              <Checkbox
                id={archivedToggleId}
                checked={props.includeArchived}
                onCheckedChange={(checked) => {
                  actions?.onToggleArchived?.(checked === true);
                }}
              />
              <Label
                htmlFor={archivedToggleId}
                className="cursor-pointer font-medium"
              >
                Hiện thông báo đã lưu trữ
              </Label>
            </div>
          ) : (
            <span />
          )}
          {actions?.onRefresh && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={refreshDisabled || undefined}
              onClick={() => {
                if (!refreshDisabled) actions.onRefresh?.();
              }}
            >
              {props.refreshing ? "Đang tải lại…" : "Tải lại"}
            </Button>
          )}
        </div>
      )}

      <h2
        ref={props.listHeadingRef}
        tabIndex={-1}
        className="sr-only focus:not-sr-only focus:mb-2 focus:inline-block focus:rounded-[var(--radius)] focus:bg-card focus:px-2.5 focus:py-1 focus:text-base focus:font-semibold focus:text-foreground focus:outline-[3px] focus:outline-offset-2 focus:outline-ring"
      >
        Danh sách thông báo chung
      </h2>

      {props.listState === "loading" && props.items.length === 0 ? (
        <UiStateNotice kind="loading" title="Đang tải thông báo chung…" />
      ) : props.listState === "error" && props.items.length === 0 ? (
        <UiStateNotice
          kind="error"
          title={props.listError || "Chưa tải được thông báo chung."}
          action={
            actions?.onRetryList ? (
              <Button
                type="button"
                variant="outline"
                onClick={actions.onRetryList}
              >
                Thử lại
              </Button>
            ) : undefined
          }
        />
      ) : props.items.length === 0 ? (
        <UiStateNotice kind="empty" title="Chưa có thông báo chung nào." />
      ) : (
        <div ref={props.listRef} className="space-y-4">
          {props.listState === "error" && (
            <UiStateNotice
              kind="error"
              title={props.listError || "Chưa tải được thông báo chung."}
              className="my-0"
              action={
                actions?.onRetryList ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={actions.onRetryList}
                  >
                    Thử lại
                  </Button>
                ) : undefined
              }
            />
          )}

          {props.items.map((item) => {
            const unread = item.read_at === null && item.archived_at === null;
            const markReadDisabled = props.blocked || props.markingId !== null;
            return (
              <article
                key={item.id}
                tabIndex={-1}
                data-announcement-id={item.id}
                className={cn(
                  "rounded-[var(--radius-card)] border border-border bg-card p-5 shadow-[var(--shadow-card)] outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring",
                  unread && "border-l-4 border-l-primary",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="m-0 min-w-0 break-words text-base font-semibold leading-snug text-card-foreground">
                    {item.title}
                  </h3>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {unread && (
                      <Badge variant="accent" size="sm">
                        Chưa đọc
                      </Badge>
                    )}
                    {item.archived_at && (
                      <Badge variant="outline" size="sm">
                        Đã lưu trữ
                      </Badge>
                    )}
                  </div>
                </div>

                <p className="m-0 mt-1.5 text-xs text-muted-foreground tabular-nums">
                  {senderDisplayName(item.author_login_name)} ·{" "}
                  {formatTimestamp(item.created_at)}
                  {item.read_at
                    ? ` · Đã đọc lúc ${formatTimestamp(item.read_at)}`
                    : ""}
                  {props.canManage && item.recipient_count !== null
                    ? ` · ${String(item.read_count ?? 0)}/${String(item.recipient_count)} người đã đọc`
                    : ""}
                </p>

                <p className="m-0 mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                  {item.body}
                </p>

                {(item.read_at === null || props.canManage) && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                    <div>
                      {item.read_at === null && (
                        <Button
                          type="button"
                          aria-disabled={markReadDisabled || undefined}
                          onClick={() => {
                            if (!markReadDisabled) actions?.onMarkRead?.(item);
                          }}
                        >
                          Đã đọc
                        </Button>
                      )}
                    </div>
                    {props.canManage && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            actions?.onOpenReceipts?.(item);
                          }}
                        >
                          Xem ai đã đọc
                        </Button>
                        {item.archived_at === null && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-disabled={props.blocked || undefined}
                            onClick={() => {
                              if (!props.blocked) {
                                actions?.onRequestConfirm?.("archive", item);
                              }
                            }}
                          >
                            Lưu trữ
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:bg-destructive-soft hover:text-destructive-soft-fg"
                          aria-disabled={props.blocked || undefined}
                          onClick={() => {
                            if (!props.blocked) {
                              actions?.onRequestConfirm?.("delete", item);
                            }
                          }}
                        >
                          Xóa vĩnh viễn
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {props.hasMore && actions?.onLoadMore && (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="outline"
                aria-disabled={props.loadingMore || undefined}
                onClick={() => {
                  if (!props.loadingMore) actions.onLoadMore?.();
                }}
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
