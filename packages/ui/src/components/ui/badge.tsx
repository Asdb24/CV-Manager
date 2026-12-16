"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center rounded-[var(--radius-badge,0.25rem)] border font-semibold whitespace-nowrap [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-primary bg-primary text-primary-foreground",
        secondary: "border-border bg-muted text-foreground",
        outline: "border-input bg-card text-foreground",
        accent:
          "border-[color:var(--brand-mark,#1e49c9)]/30 bg-accent text-accent-foreground",
        success: "border-success/45 bg-success-soft text-success",
        warning: "border-warning/45 bg-warning-soft text-warning",
        destructive:
          "border-destructive/35 bg-destructive-soft text-destructive-soft-fg",
        estimate: "border-dashed border-input bg-muted text-muted-foreground",
        ghost:
          "border-transparent bg-transparent text-foreground hover:bg-accent hover:text-accent-foreground",
        link: "border-transparent bg-transparent text-[var(--brand-text,#123fc4)] underline-offset-4 hover:underline",
      },
      size: {
        default:
          "gap-1.5 px-2 py-0.5 text-xs leading-5 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "gap-1 px-1.5 py-0 text-xs leading-5 [&_svg:not([class*='size-'])]:size-3",
        compact:
          "h-5 min-w-5 justify-center gap-0.5 px-1 py-0 text-xs leading-none [&_svg:not([class*='size-'])]:size-2.5",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
    },
  },
);

export type BadgeProps = React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    asChild?: boolean;
  };

export function Badge({
  className,
  variant = "secondary",
  size = "default",
  asChild = false,
  ...props
}: BadgeProps) {
  if (asChild) {
    return (
      <Slot.Root
        data-slot="cv-badge"
        data-cv-primitive=""
        data-variant={variant ?? "secondary"}
        data-size={size ?? "default"}
        className={cn(badgeVariants({ variant, size }), className)}
        {...props}
      />
    );
  }
  return (
    <span
      data-slot="cv-badge"
      data-cv-primitive=""
      data-variant={variant ?? "secondary"}
      data-size={size ?? "default"}
      className={cn(badgeVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { badgeVariants };
