import { useId, useRef } from "react";
import type { Position } from "@cv/api-client/position";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { RestoreDialog } from "../companies/dialog";

function RenamePositionDialog({
  position,
  title,
  titleMaxLength,
  busy,
  disabled,
  onTitleChange,
  onClose,
  onSubmit,
}: {
  position: Position;
  title: string;
  titleMaxLength?: number | undefined;
  busy: boolean;
  disabled: boolean;
  onTitleChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const renameInputId = useId();
  const openerRef = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-w-lg"
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (
            openerRef.current instanceof HTMLElement &&
            openerRef.current.isConnected
          ) {
            event.preventDefault();
            openerRef.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Đổi tên vị trí</DialogTitle>
          <DialogDescription>
            Cập nhật tên hiển thị của vị trí ở phiên bản{" "}
            {String(position.revision)}.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!disabled && title.trim() !== "") {
              onSubmit();
            }
          }}
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={renameInputId}>Tên vị trí để sửa</Label>
            <Input
              id={renameInputId}
              value={title}
              maxLength={titleMaxLength}
              disabled={disabled}
              onChange={(event) => {
                onTitleChange(event.target.value);
              }}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Đóng
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                onTitleChange(position.title);
              }}
            >
              Dùng tên đã lưu
            </Button>
            <Button type="submit" disabled={disabled || !title.trim()}>
              Lưu tên
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ArchivePositionDialog({
  busy,
  disabled,
  onClose,
  onConfirm,
}: {
  busy: boolean;
  disabled: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const openerRef = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-w-lg"
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (
            openerRef.current instanceof HTMLElement &&
            openerRef.current.isConnected
          ) {
            event.preventDefault();
            openerRef.current.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Lưu trữ vị trí</DialogTitle>
          <DialogDescription>
            Vị trí sẽ ngừng nhận chỉnh sửa; lịch sử được giữ lại.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onClose}
          >
            Giữ vị trí hoạt động
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={disabled}
            onClick={onConfirm}
          >
            Xác nhận lưu trữ vị trí
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PositionWorkspaceDialogs({
  position,
  canWrite,
  archived,
  busy,
  uncertain,
  loading,
  conflict,
  disabled,
  message,
  hasPendingCommand,
  restoreAsked,
  jdAsked,
  renameOpen,
  archiveDialogOpen,
  title,
  titleMaxLength,
  onTitleChange,
  onCloseRestore,
  onConfirmRestore,
  onCloseJdAsked,
  onConfirmJdAsked,
  onCloseRename,
  onSubmitRename,
  onCloseArchiveDialog,
  onConfirmArchive,
}: {
  position: Position | null;
  canWrite: boolean;
  archived: boolean;
  busy: boolean;
  uncertain: boolean;
  loading: boolean;
  conflict: boolean;
  disabled: boolean;
  message: string;
  hasPendingCommand: boolean;
  restoreAsked: boolean;
  jdAsked: "draft" | "approved" | null;
  renameOpen: boolean;
  archiveDialogOpen: boolean;
  title: string;
  titleMaxLength?: number | undefined;
  onTitleChange: (value: string) => void;
  onCloseRestore: () => void;
  onConfirmRestore: () => void;
  onCloseJdAsked: () => void;
  onConfirmJdAsked: (status: "draft" | "approved") => void;
  onCloseRename: () => void;
  onSubmitRename: () => void;
  onCloseArchiveDialog: () => void;
  onConfirmArchive: () => void;
}) {
  if (!position) return null;

  return (
    <>
      {restoreAsked && (
        <RestoreDialog
          title="Khôi phục vị trí"
          description={`Xác nhận khôi phục ${position.title} ở phiên bản ${String(position.revision)}. Hồ sơ ứng tuyển liên quan giữ trạng thái riêng.`}
          onClose={onCloseRestore}
        >
          {busy && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Đang chờ máy chủ xác nhận. Có thể đóng hộp thoại và tiếp tục thao
              tác sau.
            </p>
          )}
          {uncertain && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Chưa xác nhận kết quả. Thử lại dùng đúng nội dung và khóa của lần
              gửi trước.
            </p>
          )}
          {message && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
            >
              {message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCloseRestore}>
              Đóng
            </Button>
            <Button
              type="button"
              disabled={
                !canWrite ||
                busy ||
                loading ||
                conflict ||
                archived ||
                !position.archived_at
              }
              onClick={onConfirmRestore}
            >
              {busy
                ? "Đang khôi phục…"
                : uncertain && hasPendingCommand
                  ? "Thử lại cùng thao tác"
                  : "Xác nhận khôi phục vị trí"}
            </Button>
          </DialogFooter>
        </RestoreDialog>
      )}

      {jdAsked && (
        <RestoreDialog
          title={jdAsked === "draft" ? "Lưu nháp JD" : "Duyệt JD mới"}
          description="Bộ tiêu chí đang dùng được duyệt theo JD hiện tại. Sau khi lưu JD mới, vị trí sẽ không còn bộ tiêu chí hiện hành và không nhận hồ sơ ứng tuyển mới cho tới khi bạn duyệt một bộ tiêu chí theo JD mới."
          onClose={onCloseJdAsked}
        >
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCloseJdAsked}>
              Giữ JD hiện tại
            </Button>
            <Button
              type="button"
              disabled={disabled}
              onClick={() => {
                onConfirmJdAsked(jdAsked);
              }}
            >
              {jdAsked === "draft" ? "Vẫn lưu nháp JD" : "Vẫn duyệt JD mới"}
            </Button>
          </DialogFooter>
        </RestoreDialog>
      )}

      {renameOpen && (
        <RenamePositionDialog
          position={position}
          title={title}
          titleMaxLength={titleMaxLength}
          busy={busy}
          disabled={disabled}
          onTitleChange={onTitleChange}
          onClose={onCloseRename}
          onSubmit={onSubmitRename}
        />
      )}

      {archiveDialogOpen && !position.archived_at && (
        <ArchivePositionDialog
          busy={busy}
          disabled={disabled}
          onClose={onCloseArchiveDialog}
          onConfirm={onConfirmArchive}
        />
      )}
    </>
  );
}
