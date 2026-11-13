"use client";

import * as React from "react";
import { cn } from "cn";
import { Progress as ProgressPrimitive } from "radix-ui";

function Progress({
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
      data-slot="progress"
      value={resolvedValue}
      max={resolvedMax}
      className={cn(
        "relative flex h-2 w-full items-center overflow-x-hidden rounded-2xl bg-muted",
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="size-full flex-1 bg-primary transition-transform motion-reduce:transition-none"
        style={{ transform: `translateX(-${String(100 - percentage)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
