import { useRef, type ReactNode } from "react";
import { cn } from "@cv/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";

export function CandidateDialog({
  title,
  children,
  onClose,
  pending = false,
  size = "default",
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  pending?: boolean | undefined;
  size?: "default" | "wide" | undefined;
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
        data-cv-screen=""
        showCloseButton={false}
        className={cn(
          "candidate-dialog max-w-none max-h-[calc(100dvh-2rem)] scroll-pb-24",
          size === "wide"
            ? "w-[min(72rem,calc(100vw-2rem))]"
            : "w-[min(48rem,calc(100vw-2rem))]",
        )}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
        // A click beside the form must not drop what was typed; Esc and Hủy still close.
        onInteractOutside={(event) => {
          event.preventDefault();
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
