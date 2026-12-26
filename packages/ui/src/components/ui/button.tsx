"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  "inline-flex max-w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[var(--radius,0.5rem)] border border-transparent text-center text-sm font-semibold whitespace-normal break-words transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out active:translate-y-px active:scale-[0.985] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none motion-reduce:active:transform-none select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))] hover:bg-primary-hover",
        secondary:
          "bg-secondary text-secondary-foreground shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))] hover:opacity-90",
        outline:
          "border-[color:var(--control-border,var(--input))] bg-card text-foreground shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))] hover:border-input hover:bg-accent hover:text-accent-foreground",
        ghost: "text-foreground hover:bg-accent hover:text-accent-foreground",
        destructive:
          "bg-destructive text-destructive-foreground shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))] hover:opacity-90",
        link: "text-[var(--brand-text,#123fc4)] underline-offset-4 hover:underline",
      },
      size: {
        default: "min-h-[44px] px-4 py-2",
        xs: "relative min-h-8 gap-1 px-2.5 py-1 text-xs after:content-[''] after:absolute after:-inset-[7px] [&_svg:not([class*='size-'])]:size-3.5",
        sm: "relative min-h-9 min-w-11 px-3 py-1 text-[0.8125rem] after:content-[''] after:absolute after:-inset-x-[1px] after:-inset-y-[5px]",
        lg: "min-h-12 px-5 py-2.5 text-base",
        icon: "size-11 p-0",
        "icon-xs":
          "relative size-8 min-h-8 p-0 after:content-[''] after:absolute after:-inset-[7px] [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm":
          "relative size-9 min-h-9 p-0 after:content-[''] after:absolute after:-inset-[5px]",
        "icon-lg": "size-12 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  };

export function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  type = "button",
  ...props
}: ButtonProps) {
  if (asChild) {
    return (
      <Slot.Root
        data-slot="cv-button"
        data-cv-primitive=""
        data-variant={variant}
        data-size={size}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  }
  return (
    <button
      type={type}
      data-slot="cv-button"
      data-cv-primitive=""
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { buttonVariants };
