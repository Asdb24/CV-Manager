import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import type { LoadStatus } from "./controller";
import {
  senderDisplayName,
  type StaffRecord,
  type SupportMessageRecord,
  type SupportThreadSummary,
} from "./model";

export function SupportDeleteDialog({
  target,
  deleting,
  error,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: {
  target: SupportMessageRecord | null;
  deleting: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !deleting) onCancel();
      }}
    >
      <DialogContent
        data-cv-screen=""
        showCloseButton={!deleting}
        onEscapeKeyDown={(event) => {
          if (deleting) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (deleting) event.preventDefault();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>Xóa tin nhắn?</DialogTitle>
          <DialogDescription>
            Tin nhắn này sẽ bị xóa khỏi cuộc trò chuyện và không thể khôi phục.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            aria-disabled={deleting || undefined}
            onClick={() => {
              if (!deleting) onCancel();
            }}
          >
            Hủy
          </Button>
          <Button
            type="button"
            variant="destructive"
            aria-disabled={deleting || undefined}
            onClick={() => {
              if (!deleting) onConfirm();
            }}
          >
            {deleting ? "Đang xóa…" : "Xóa tin"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function pickerDisplayLabel(
  loginName: string,
  displayName: string | null | undefined,
): { primary: string; secondary: string | null } {
  const trimmedLogin = loginName.trim();
  const name = displayName?.trim();
  if (name) {
    return {
      primary: name,
      secondary: trimmedLogin && trimmedLogin !== name ? trimmedLogin : null,
    };
  }
  return { primary: senderDisplayName(loginName), secondary: null };
}

export function SupportPickerDialog({
  open,
  status,
  withoutThread,
  withThread,
  onRetry,
  onPick,
  onClose,
  onCloseAutoFocus,
}: {
  open: boolean;
  status: LoadStatus;
  withoutThread: readonly StaffRecord[];
  withThread: readonly Readonly<{
    user: StaffRecord;
    thread: SupportThreadSummary;
  }>[];
  onRetry: () => void;
  onPick: (row: { userId: string; loginName: string; isNew: boolean }) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const groups = [
    {
      key: "new",
      label: "Chưa có cuộc trò chuyện",
      badge: "Cuộc trò chuyện mới",
      variant: "outline" as const,
      rows: withoutThread.map((u) => ({
        userId: u.user_id,
        loginName: u.login_name,
        label: pickerDisplayLabel(u.login_name, u.display_name),
        isNew: true,
      })),
    },
    {
      key: "existing",
      label: "Đã có cuộc trò chuyện",
      badge: "Mở lại",
      variant: "secondary" as const,
      rows: withThread.map(({ user, thread }) => ({
        userId: thread.staff_user_id,
        loginName: user.login_name,
        label: pickerDisplayLabel(user.login_name, user.display_name),
        isNew: false,
      })),
    },
  ].filter((group) => group.rows.length > 0);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent data-cv-screen="" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>Nhắn cho nhân viên</DialogTitle>
          <DialogDescription>
            Chọn tài khoản nhân viên tuyển dụng đang hoạt động để mở khung soạn
            tin.
          </DialogDescription>
        </DialogHeader>

        {status === "loading" && (
          <UiStateNotice
            kind="loading"
            title="Đang tải danh sách nhân viên…"
            className="my-0"
          />
        )}
        {status === "error" && (
          <UiStateNotice
            kind="error"
            title="Chưa tải được danh sách nhân viên."
            className="my-0"
            action={
              <Button type="button" variant="outline" onClick={onRetry}>
                Thử lại
              </Button>
            }
          />
        )}
        {status === "ready" && groups.length === 0 && (
          <UiStateNotice
            kind="empty"
            title="Không có nhân viên tuyển dụng nào đang hoạt động."
            className="my-0"
          />
        )}
        {status === "ready" && groups.length > 0 && (
          <div className="max-h-80 space-y-4 overflow-y-auto overscroll-contain pr-1">
            {groups.map((group) => (
              <div key={group.key} className="space-y-1.5">
                <p className="m-0 text-xs font-semibold text-muted-foreground">
                  {group.label}
                </p>
                <ul className="m-0 list-none space-y-1.5 p-0">
                  {group.rows.map((row) => (
                    <li key={row.userId}>
                      <button
                        type="button"
                        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-card px-3.5 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
                        onClick={() => {
                          onPick({
                            userId: row.userId,
                            loginName: row.loginName,
                            isNew: row.isNew,
                          });
                        }}
                      >
                        <span className="min-w-0 truncate">
                          {row.label.primary}
                          {row.label.secondary && (
                            <span className="font-normal text-muted-foreground">
                              {" "}
                              ({row.label.secondary})
                            </span>
                          )}
                        </span>
                        <Badge variant={group.variant} size="sm">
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
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
