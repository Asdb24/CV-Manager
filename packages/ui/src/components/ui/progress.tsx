"use client";

import * as React from "react";
import { Progress as ProgressPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

export function Progress({
  className,
  value,
  max,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  // Radix defaults to 100 and treats values outside the range as indeterminate.
  // Finite guards keep nonfinite inputs out of ARIA values and CSS transforms.
  const resolvedMax =
    typeof max === "number" && Number.isFinite(max) && max > 0 ? max : 100;
  const resolvedValue =
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= resolvedMax
      ? value
      : null;
  const percentage =
    resolvedValue === null ? 0 : (resolvedValue / resolvedMax) * 100;

  return (
    <ProgressPrimitive.Root
      data-slot="cv-progress"
      value={resolvedValue}
      max={resolvedMax}
      className={cn(
        "relative h-2.5 w-full overflow-hidden rounded-[var(--radius-badge,0.25rem)] border border-border bg-muted",
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="cv-progress-indicator"
        className="h-full bg-primary transition-transform motion-reduce:transition-none"
        style={{ transform: `translateX(-${String(100 - percentage)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}
