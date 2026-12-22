"use client";

import * as React from "react";
import { IconHelpCircle } from "@tabler/icons-react";
import { cn } from "../../lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface InfoHintProps {
  label: string;
  children: React.ReactNode;
  align?: "start" | "center" | "end";
  className?: string;
}

export function InfoHint({
  label,
  children,
  align = "start",
  className,
}: InfoHintProps): React.JSX.Element {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="cv-info-hint-trigger"
          data-cv-primitive=""
          aria-label={label}
          className={cn(
            "relative inline-flex size-6 min-h-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 text-muted-foreground transition-colors after:content-[''] after:absolute after:-inset-2.5 hover:bg-muted hover:text-foreground focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
            className,
          )}
        >
          <IconHelpCircle aria-hidden="true" className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        data-cv-screen=""
        align={align}
        className="w-72 text-xs leading-relaxed text-popover-foreground"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
