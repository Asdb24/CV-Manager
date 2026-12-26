"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { cn } from "../../lib/utils";

const toggleGroupItemVariants = cva(
  "relative inline-flex max-w-full min-w-11 shrink cursor-pointer items-center justify-center gap-1.5 rounded-none border border-transparent px-3 text-center text-sm font-medium whitespace-normal break-words text-muted-foreground transition-[color,background-color,border-color,box-shadow] motion-reduce:transition-none first:rounded-l-[calc(var(--radius,0.5rem)-1px)] last:rounded-r-[calc(var(--radius,0.5rem)-1px)] hover:bg-accent hover:text-accent-foreground focus-visible:z-20 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent data-[state=on]:z-10 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:font-semibold data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary-hover data-[state=on]:cv-selected-pill-25d [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline:
          "border-[color:var(--control-border,var(--input))] bg-card text-foreground",
      },
      size: {
        default: "min-h-11 px-3.5 pt-2 pb-2.5",
        sm: "relative min-h-9 min-w-11 px-2.5 py-1 text-[0.8125rem] after:content-[''] after:absolute after:-inset-x-[1px] after:-inset-y-[5px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ToggleGroupStyle = VariantProps<typeof toggleGroupItemVariants>;

const ToggleGroupContext = React.createContext<ToggleGroupStyle>({
  variant: "default",
  size: "default",
});

export function ToggleGroup({
  className,
  variant = "default",
  size = "default",
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> & ToggleGroupStyle) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="cv-toggle-group"
      data-variant={variant}
      data-size={size}
      className={cn(
        "group/toggle-group inline-flex w-fit max-w-full items-stretch divide-x divide-border overflow-visible rounded-[var(--radius,0.5rem)] border border-[color:var(--control-border,var(--input))] bg-card shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))]",
        className,
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  );
}

export function ToggleGroupItem({
  className,
  variant,
  size,
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> & ToggleGroupStyle) {
  const context = React.useContext(ToggleGroupContext);
  const resolvedVariant = variant ?? context.variant ?? "default";
  const resolvedSize = size ?? context.size ?? "default";
  return (
    <ToggleGroupPrimitive.Item
      data-slot="cv-toggle-group-item"
      data-cv-primitive=""
      className={cn(
        toggleGroupItemVariants({
          variant: resolvedVariant,
          size: resolvedSize,
        }),
        className,
      )}
      {...props}
    >
      {props.asChild ? (
        children
      ) : (
        <span className="relative z-[1] inline-flex items-center justify-center gap-[inherit] leading-snug">
          {children}
        </span>
      )}
    </ToggleGroupPrimitive.Item>
  );
}

export { toggleGroupItemVariants };
