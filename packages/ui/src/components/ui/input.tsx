"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export function Input({
  className,
  type = "text",
  ...props
}: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="cv-input"
      data-cv-primitive=""
      className={cn(
        "flex min-h-11 w-full min-w-0 rounded-[var(--radius,0.5rem)] border border-input bg-[var(--input-bg,var(--background))] px-3 py-2 text-base text-foreground shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))] transition-colors placeholder:text-muted-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-65 aria-invalid:border-destructive sm:text-sm",
        className,
      )}
      {...props}
    />
  );
}
