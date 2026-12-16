"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="cv-card"
      className={cn(
        "flex flex-col rounded-[var(--radius-card,0.75rem)] border border-border bg-card text-card-foreground shadow-[var(--shadow-card,0_1px_3px_rgb(14_20_43/0.08))]",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="cv-card-header"
      className={cn("flex flex-col gap-1.5 px-5 pt-5 pb-3", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.ComponentProps<"h3">) {
  return (
    <h3
      data-slot="cv-card-title"
      data-cv-primitive=""
      className={cn(
        "text-base font-semibold leading-snug text-card-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="cv-card-description"
      data-cv-primitive=""
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export function CardContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="cv-card-content"
      className={cn("px-5 pb-5", className)}
      {...props}
    />
  );
}

export function CardFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="cv-card-footer"
      className={cn(
        "flex items-center justify-between gap-3 border-t border-border px-5 py-3.5",
        className,
      )}
      {...props}
    />
  );
}
