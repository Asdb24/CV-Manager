"use client";

import * as React from "react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { IconCheck, IconMinus } from "@tabler/icons-react";
import { cn } from "../../lib/utils";

export function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="cv-checkbox"
      data-cv-primitive=""
      className={cn(
        "peer group/checkbox relative inline-flex size-6 min-h-6 min-w-6 shrink-0 cursor-pointer after:absolute after:-inset-3 after:content-[''] items-center justify-center rounded-[var(--radius-badge,0.25rem)] border-2 border-input bg-card text-primary-foreground transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center text-current">
        {/* Radix shows the indicator for both checked and "indeterminate"; the root's
            data-state picks the mark, so a partly selected box shows a dash, not a tick. */}
        <IconCheck
          className="size-4 stroke-[2.5] group-data-[state=indeterminate]/checkbox:hidden"
          aria-hidden="true"
        />
        <IconMinus
          className="hidden size-4 stroke-[2.5] group-data-[state=indeterminate]/checkbox:block"
          aria-hidden="true"
        />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
