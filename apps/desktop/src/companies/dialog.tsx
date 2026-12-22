import { useRef, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";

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
  const opener = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="company-dialog max-w-lg"
        onCloseAutoFocus={(event) => {
          if (
            opener.current instanceof HTMLElement &&
            opener.current.isConnected
          ) {
            event.preventDefault();
            opener.current.focus();
          }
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
  const opener = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="cv-dialog company-dialog w-[min(44rem,calc(100vw-2rem))] max-w-none max-h-[calc(100dvh-2rem)] [&_.cv-dialog-actions]:sticky [&_.cv-dialog-actions]:bottom-0 [&_.cv-dialog-actions]:bg-popover"
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (pending) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (
            opener.current instanceof HTMLElement &&
            opener.current.isConnected
          ) {
            event.preventDefault();
            opener.current.focus();
          }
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
