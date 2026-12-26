import { useRef, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { cn } from "@cv/ui/lib/utils";
import { restoreDialogFocus } from "../focus";

export function AccountDialog({
  title,
  pending,
  onClose,
  className,
  children,
}: {
  title: string;
  pending: boolean;
  onClose: () => void;
  className?: string | undefined;
  children: ReactNode;
}) {
  const openerRef = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const dialogRef = useRef<HTMLDivElement>(null);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        ref={dialogRef}
        data-cv-screen=""
        showCloseButton={false}
        className={cn(
          "w-[min(36rem,calc(100vw-2rem))] max-w-none max-h-[calc(100dvh-2rem)]",
          className,
        )}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        // A click beside the form must not drop what was typed; Esc and Hủy still close.
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          restoreDialogFocus(event, openerRef.current, dialogRef.current);
        }}
      >
        <DialogHeader className="pr-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
