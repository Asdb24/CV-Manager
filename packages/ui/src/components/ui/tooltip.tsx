"use client";

import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="cv-tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 max-w-xs rounded-[var(--radius,0.5rem)] border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground shadow-[var(--shadow-card,0_1px_3px_rgb(14_20_43/0.08))]",
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
