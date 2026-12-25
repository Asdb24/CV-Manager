import { useRef, useState } from "react";
import type {
  ApplicationRepository,
  ApplicationRequestError,
} from "@cv/api-client/application";
import type { Position } from "@cv/api-client/position";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { isPositionReadyForIntake } from "../positions/all-positions-client";
import { CompanyPositionFields } from "./company-position-fields";

export function CreateApplicationDialog({
  session,
  repository,
  pending,
  locked,
  error,
  onClose,
  onRetry,
  onSubmit,
  onRestoreFocus,
  onOpenPositions,
}: {
  session: MemorySessionState;
  repository: ApplicationRepository;
  pending: boolean;
  locked: boolean;
  error: ApplicationRequestError | null;
  onClose: () => void;
  onRetry: () => void;
  onSubmit: (positionId: string) => void;
  onRestoreFocus: () => void;
  onOpenPositions?: (() => void) | undefined;
}) {
  const [selectedPosition, setSelectedPosition] = useState<Position | null>(
    null,
  );
  const invoker = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const leavingRef = useRef(false);
  const canSubmit =
    selectedPosition !== null && isPositionReadyForIntake(selectedPosition);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className="max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto font-sans text-sm leading-[1.6] [&_[data-slot=cv-dialog-footer]]:flex-wrap [&_:is(p,label,h2)]:[overflow-wrap:anywhere]"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (leavingRef.current) return;
          if (
            invoker.current instanceof HTMLElement &&
            invoker.current.isConnected &&
            !invoker.current.matches(":disabled")
          )
            invoker.current.focus();
          else onRestoreFocus();
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Đưa ứng viên vào vị trí</DialogTitle>
          <DialogDescription>
            Chọn vị trí ứng viên muốn ứng tuyển.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            if (locked) onRetry();
            else if (selectedPosition !== null && canSubmit)
              onSubmit(selectedPosition.id);
          }}
        >
          <CompanyPositionFields
            session={session}
            repository={repository}
            disabled={locked || pending}
            onSelectPosition={setSelectedPosition}
            onOpenPositions={() => {
              if (pending) return;
              leavingRef.current = true;
              onClose();
              if (onOpenPositions) onOpenPositions();
              else window.location.hash = "positions";
            }}
            hideReadError={Boolean(error)}
          />
          {error && (
            <p
              role="alert"
              className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
            >
              {error.record.message}
            </p>
          )}
          {locked && !pending && (
            <p role="status">
              Kết quả lần gửi trước chưa rõ. Thử lại sẽ xác nhận lần gửi đó.
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              Đóng
            </Button>
            <Button type="submit" disabled={pending || (!locked && !canSubmit)}>
              {pending
                ? "Đang lưu…"
                : locked
                  ? "Thử lại thao tác"
                  : "Đưa vào vị trí"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
