"use client";

import * as React from "react";
import { Accordion as AccordionPrimitive } from "radix-ui";
import { IconChevronDown } from "@tabler/icons-react";
import { cn } from "../../lib/utils";

export const Accordion = AccordionPrimitive.Root;

export function AccordionItem({
  className,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Item>) {
  return (
    <AccordionPrimitive.Item
      data-slot="cv-accordion-item"
      className={cn(
        "rounded-[var(--radius-card,0.75rem)] border border-border bg-card shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))]",
        className,
      )}
      {...props}
    />
  );
}

export function AccordionTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Trigger>) {
  return (
    <AccordionPrimitive.Header
      data-slot="cv-accordion-header"
      data-cv-primitive=""
      className="flex"
    >
      <AccordionPrimitive.Trigger
        data-slot="cv-accordion-trigger"
        data-cv-primitive=""
        className={cn(
          "flex min-h-12 flex-1 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-foreground transition-colors hover:bg-accent/45 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none [&[data-state=open]>svg]:rotate-180",
          className,
        )}
        {...props}
      >
        {children}
        <IconChevronDown
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  );
}

export function AccordionContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Content>) {
  return (
    <AccordionPrimitive.Content
      data-slot="cv-accordion-content"
      className={cn(
        "overflow-hidden border-t border-border px-4 py-3.5 text-sm",
        className,
      )}
      {...props}
    >
      {children}
    </AccordionPrimitive.Content>
  );
}
