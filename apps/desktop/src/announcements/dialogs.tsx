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
import { formatTimestamp, staffRoleLabel } from "../format";
import { senderDisplayName } from "../support/model";
import type { AnnouncementReceipt, AnnouncementRecord } from "./model";

export function AnnouncementReceiptsDialog({
  target,
  status,
  items,
  onRetry,
  onClose,
  onCloseAutoFocus,
}: {
  target: AnnouncementRecord | null;
  status: "idle" | "loading" | "ready" | "error" | "not_found";
  items: readonly AnnouncementReceipt[];
  onRetry: (item: AnnouncementRecord) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="w-[min(36rem,calc(100vw-2rem))] max-w-none"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>Xem ai đã đọc</DialogTitle>
          <DialogDescription>
            {target?.title ?? "Danh sách tài khoản nhận thông báo."}
          </DialogDescription>
        </DialogHeader>

        {status === "loading" && (
          <UiStateNotice
            kind="loading"
            title="Đang tải danh sách đã đọc…"
            className="my-0"
          />
        )}
        {status === "not_found" && (
          <UiStateNotice
            kind="info"
            title="Thông báo này đã bị xóa hoặc không còn tồn tại."
            className="my-0"
          />
        )}
        {status === "error" && (
          <UiStateNotice
            kind="error"
            title="Chưa tải được danh sách đã đọc."
            className="my-0"
            action={
              target ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    onRetry(target);
                  }}
                >
                  Thử lại
                </Button>
              ) : undefined
            }
          />
        )}
        {status === "ready" &&
          (items.length === 0 ? (
            <UiStateNotice
              kind="empty"
              title="Chưa có người nhận nào khác."
              className="my-0"
            />
          ) : (
            <ul className="m-0 max-h-80 list-none divide-y divide-border overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-border bg-card p-0">
              {items.map((r) => (
                <li
                  key={r.user_id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <strong className="block truncate text-sm font-semibold text-foreground">
                      {senderDisplayName(r.login_name)}
                    </strong>
                    <p className="m-0 text-xs text-muted-foreground">
                      {staffRoleLabel(r.role)}
                    </p>
                  </div>
                  <Badge
                    variant={r.read_at ? "success" : "outline"}
                    size="sm"
                    className="tabular-nums"
                  >
                    {r.read_at ? formatTimestamp(r.read_at) : "Chưa đọc"}
                  </Badge>
                </li>
              ))}
            </ul>
          ))}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AnnouncementConfirmDialog({
  dialog,
  blocked,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: {
  dialog: {
    kind: "archive" | "delete";
    target: AnnouncementRecord;
    pending: boolean;
    error: string;
  } | null;
  blocked: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const pending = dialog?.pending === true;
  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
    >
      <DialogContent
        data-cv-screen=""
        showCloseButton={!pending}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>
            {dialog?.kind === "delete"
              ? "Xóa vĩnh viễn thông báo?"
              : "Lưu trữ thông báo?"}
          </DialogTitle>
          <DialogDescription>
            {dialog?.kind === "delete"
              ? "Thông báo sẽ bị xóa vĩnh viễn và không thể khôi phục."
              : "Thông báo đã lưu trữ sẽ ẩn khỏi danh sách chính của nhân viên."}
          </DialogDescription>
        </DialogHeader>

        {blocked && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            Mất kết nối máy chủ, tạm thời chưa thực hiện được thao tác này.
          </p>
        )}
        {dialog?.error && (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3.5 py-2.5 text-sm font-medium text-destructive-soft-fg"
          >
            {dialog.error}
          </p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            aria-disabled={pending || undefined}
            onClick={() => {
              if (!pending) onCancel();
            }}
          >
            Hủy
          </Button>
          <Button
            type="button"
            variant={dialog?.kind === "delete" ? "destructive" : "default"}
            aria-disabled={pending || blocked || undefined}
            onClick={() => {
              if (!pending && !blocked) onConfirm();
            }}
          >
            {pending
              ? "Đang xử lý…"
              : dialog?.kind === "delete"
                ? "Xóa vĩnh viễn"
                : "Lưu trữ"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
