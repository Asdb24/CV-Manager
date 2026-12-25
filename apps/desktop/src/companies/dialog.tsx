import { useRef, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { restoreDialogFocus } from "../focus";

export function RestoreDialog({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const opener = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const dialog = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={dialog}
        data-cv-screen=""
        className="company-dialog max-w-lg"
        onCloseAutoFocus={(event) => {
          restoreDialogFocus(event, opener.current, dialog.current);
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function CompanyDialog({
  title,
  children,
  onClose,
  pending,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  pending: boolean;
}) {
  const opener = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  const dialog = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        ref={dialog}
        data-cv-screen=""
        showCloseButton={false}
        className="company-dialog w-[min(44rem,calc(100vw-2rem))] max-w-none max-h-[calc(100dvh-2rem)]"
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        // A click beside the form must not drop what was typed; Esc and Hủy still close.
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          restoreDialogFocus(event, opener.current, dialog.current);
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
