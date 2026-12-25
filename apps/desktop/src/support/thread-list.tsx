import type { RefObject } from "react";
import { IconMessages, IconPlus } from "@tabler/icons-react";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { cn } from "@cv/ui/lib/utils";
import { formatTimestamp } from "../format";
import type { SupportThreadsViewState } from "./controller";
import { senderDisplayName } from "./model";

export type ThreadListActions = Readonly<{
  onRetryThreads?: (() => void) | undefined;
  onSelectThread?: ((staffUserId: string) => void) | undefined;
  onOpenNewChat?: (() => void) | undefined;
}>;

export function ThreadListPane({
  threads,
  activeThreadId,
  canPickNewStaff,
  mobileHidden = false,
  headingRef,
  actions,
}: {
  threads: SupportThreadsViewState;
  activeThreadId: string | null;
  canPickNewStaff: boolean;
  mobileHidden?: boolean | undefined;
  headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  actions?: ThreadListActions | undefined;
}) {
  return (
    <aside
      className={cn(
        "support-threads-pane flex min-h-0 min-w-0 flex-col border-b border-border bg-muted/25 lg:border-r lg:border-b-0",
        mobileHidden && "hidden lg:flex",
      )}
      aria-label="Danh sách cuộc trò chuyện"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-3">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="m-0 flex items-center gap-2 text-sm font-semibold text-foreground outline-none focus-visible:rounded-[var(--radius)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <IconMessages
            className="size-4 shrink-0 text-[var(--brand-text)]"
            aria-hidden="true"
          />
          Cuộc trò chuyện
        </h2>
        {canPickNewStaff && actions?.onOpenNewChat && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={actions.onOpenNewChat}
          >
            <IconPlus className="size-4" aria-hidden="true" />
            Nhắn cho nhân viên
          </Button>
        )}
      </div>

      {threads.status === "loading" && threads.items.length === 0 ? (
        <div className="p-3">
          <UiStateNotice
            kind="loading"
            title="Đang tải cuộc trò chuyện…"
            className="my-0"
          />
        </div>
      ) : threads.status === "error" && threads.items.length === 0 ? (
        <div className="p-3">
          <UiStateNotice
            kind="error"
            title="Chưa tải được danh sách cuộc trò chuyện."
            className="my-0"
            action={
              actions?.onRetryThreads ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={actions.onRetryThreads}
                >
                  Thử lại
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : threads.items.length === 0 ? (
        <div className="p-3">
          <UiStateNotice
            kind="empty"
            title={
              canPickNewStaff
                ? "Chưa có cuộc trò chuyện nào. Bấm Nhắn cho nhân viên để bắt đầu."
                : "Chưa có cuộc trò chuyện nào."
            }
            className="my-0"
          />
        </div>
      ) : (
        <ul className="m-0 flex-1 min-h-0 list-none space-y-1.5 overflow-y-auto p-2.5">
          {threads.items.map((thread) => {
            const selected = thread.staff_user_id === activeThreadId;
            return (
              <li key={thread.staff_user_id}>
                <button
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  className={cn(
                    "flex min-h-11 w-full cursor-pointer flex-col gap-1 rounded-[var(--radius)] border px-3 py-2.5 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring motion-reduce:transition-none",
                    selected
                      ? "cv-selected-25d border-[color:var(--selected-border,var(--primary))] border-l-4 border-l-primary bg-accent text-accent-foreground"
                      : "border-transparent bg-transparent text-foreground hover:border-border hover:bg-card",
                  )}
                  onClick={() => {
                    actions?.onSelectThread?.(thread.staff_user_id);
                  }}
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold text-foreground">
                      {senderDisplayName(thread.login_name)}
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      {!thread.active && (
                        <Badge variant="outline" size="sm">
                          Ngừng hoạt động
                        </Badge>
                      )}
                      {thread.unread > 0 && (
                        <Badge variant="default" size="compact">
                          {thread.unread}
                        </Badge>
                      )}
                    </span>
                  </div>
                  {thread.last_message_preview && (
                    <p className="m-0 line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground">
                      {thread.last_message_preview}
                    </p>
                  )}
                  {thread.last_message_at && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatTimestamp(thread.last_message_at)}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
