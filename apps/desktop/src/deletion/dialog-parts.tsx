import { useId, useRef, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { focusScreenHeading } from "../focus";
import { DELETE_CONFIRMATION } from "./run";

export function DeleteDialog({
  title,
  description,
  busy,
  className,
  onClose,
  children,
}: {
  title: string;
  description: string;
  busy: boolean;
  className?: string | undefined;
  onClose: () => void;
  children: ReactNode;
}) {
  const opener = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );

  return (
    <Dialog
      open={true}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        data-cv-screen=""
        className={className ? `${className} max-w-lg` : "max-w-lg"}
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = opener.current;
          if (
            target instanceof HTMLElement &&
            target.isConnected &&
            target !== document.body &&
            !("disabled" in target && target.disabled === true)
          ) {
            target.focus();
          } else {
            focusScreenHeading();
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

export function DeleteTargetList({
  label,
  items,
}: {
  label: string;
  items: readonly { id: string; text: string }[];
}) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={label}
      className="max-h-48 overflow-y-auto rounded-[var(--radius)] border border-border bg-muted/40 px-3 py-2 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ul className="m-0 list-disc space-y-1 pl-5 text-sm text-foreground">
        {items.map((item) => (
          <li key={item.id}>{item.text}</li>
        ))}
      </ul>
    </div>
  );
}

export function ConfirmDeleteField({
  value,
  onChange,
  readOnly = false,
}: {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean | undefined;
}) {
  const inputId = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={inputId}>Nhập {DELETE_CONFIRMATION} để xác nhận</Label>
      <Input
        id={inputId}
        autoComplete="off"
        value={value}
        readOnly={readOnly}
        onChange={(event) => {
          if (!readOnly) onChange(event.target.value);
        }}
      />
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="m-0 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft px-3 py-2 text-sm font-medium text-destructive-soft-fg"
    >
      {children}
    </p>
  );
}
