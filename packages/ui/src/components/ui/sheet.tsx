"use client";

import * as React from "react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { IconX } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { Button } from "./button";

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;

export function SheetContent({
  className,
  children,
  side = "right",
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "left" | "right";
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-[#080c18]/60 backdrop-blur-[2px] duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none" />
      <SheetPrimitive.Content
        data-slot="cv-sheet-content"
        className={cn(
          "fixed inset-y-0 z-50 flex h-full w-[min(92vw,30rem)] flex-col gap-4 overflow-y-auto overscroll-contain border-border bg-popover p-6 text-popover-foreground shadow-[var(--shadow-dialog,0_12px_32px_rgb(14_20_43/0.18))] duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out motion-reduce:animate-none",
          side === "right"
            ? "right-0 border-l data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right"
            : "left-0 border-r data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left",
          className,
        )}
        {...props}
      >
        {children}
        <SheetPrimitive.Close asChild>
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-3 right-3 z-20"
            aria-label="Đóng bảng phụ"
          >
            <IconX className="size-4" aria-hidden="true" />
          </Button>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

export function SheetHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="cv-sheet-header"
      className={cn(
        "flex flex-col gap-1.5 border-b border-border pb-4 pr-10",
        className,
      )}
      {...props}
    />
  );
}

export function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="cv-sheet-title"
      data-cv-primitive=""
      className={cn("text-lg font-semibold text-foreground", className)}
      {...props}
    />
  );
}

export function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="cv-sheet-description"
      data-cv-primitive=""
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}
