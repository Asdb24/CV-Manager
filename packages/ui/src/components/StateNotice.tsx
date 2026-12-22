"use client";

import type { ReactNode } from "react";
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconCircleX,
  IconInfoCircle,
  IconLoader2,
  IconLock,
} from "@tabler/icons-react";
import { cn } from "../lib/utils";

export type StateNoticeKind =
  "info" | "loading" | "empty" | "error" | "denied" | "conflict" | "success";

export interface StateNoticeProps {
  kind: StateNoticeKind;
  title: string;
  children?: ReactNode;
  preview?: boolean;
  /**
   * False when a status line that stays in the page already says this: a notice mounted
   * together with its text is not read reliably, and saying it twice is noise.
   */
  live?: boolean;
  className?: string | undefined;
  action?: ReactNode;
}

export function StateNotice({
  kind,
  title,
  children,
  preview = false,
  live = true,
  className,
  action,
}: StateNoticeProps) {
  const Icon =
    kind === "success"
      ? IconCircleCheck
      : kind === "denied"
        ? IconLock
        : kind === "error"
          ? IconCircleX
          : kind === "conflict"
            ? IconAlertTriangle
            : kind === "loading"
              ? IconLoader2
              : IconInfoCircle;
  const isDanger = kind === "error" || kind === "denied" || kind === "conflict";
  return (
    <section
      className={cn(
        "my-4 flex items-start gap-3 rounded-[var(--radius,0.5rem)] border border-border border-l-[3px] bg-muted/60 p-4 [overflow-wrap:anywhere]",
        isDanger
          ? "border-l-destructive"
          : "border-l-[color:var(--ring,var(--primary))]",
        className,
      )}
      role={!live ? undefined : isDanger ? "alert" : "status"}
      aria-live={live ? "polite" : undefined}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "mt-0.5 size-5 shrink-0",
          kind === "loading" && "motion-safe:animate-spin",
          kind === "success" && "text-success",
          isDanger && "text-destructive",
        )}
      />
      <div className="min-w-0 flex-1">
        <strong className="font-semibold text-foreground">
          {preview ? `Ví dụ: ${title}` : title}
        </strong>
        {children && (
          <div className="mt-1 text-muted-foreground">{children}</div>
        )}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </section>
  );
}
