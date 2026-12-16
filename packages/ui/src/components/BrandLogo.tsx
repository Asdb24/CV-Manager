"use client";

import { cn } from "../lib/utils";

export interface BrandLogoProps {
  size?: "sm" | "md";
  className?: string | undefined;
}

/** Official CV Manager ("Hồ sơ - Vành mở") geometric hexagonal open-ring logo mark. */
export function BrandLogo({ size = "sm", className }: BrandLogoProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center rounded-[var(--radius,0.5rem)] bg-[var(--brand-mark,#1e49c9)] text-white shadow-[var(--shadow-xs,0_1px_2px_rgb(14_20_43/0.08))]",
        size === "sm" ? "size-9" : "size-10",
        className,
      )}
    >
      <svg
        viewBox="0 0 100 100"
        fill="currentColor"
        className={size === "sm" ? "size-6" : "size-7"}
        aria-hidden="true"
        focusable="false"
      >
        <path d="m50 8 36 20v42L68 80V38L50 28 32 38v20l18 10 10-6v22l-10 6-36-20V28Z" />
      </svg>
    </span>
  );
}
