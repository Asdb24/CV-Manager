"use client";

import * as React from "react";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

export function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="cv-switch"
      data-cv-primitive=""
      className={cn(
        "peer relative inline-flex h-6 min-h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-input bg-muted p-0.5 transition-colors after:content-[''] after:absolute after:-inset-y-3 after:-inset-x-[2px] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none data-[state=checked]:border-primary data-[state=checked]:bg-primary disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="cv-switch-thumb"
        className={cn(
          "pointer-events-none block size-4 rounded-full bg-foreground shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))] transition-transform motion-reduce:transition-none data-[state=checked]:translate-x-5 data-[state=checked]:bg-primary-foreground",
        )}
      />
    </SwitchPrimitive.Root>
  );
}
