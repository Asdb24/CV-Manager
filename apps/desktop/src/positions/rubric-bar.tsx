import { useId } from "react";
import type { Policy } from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { policySentence } from "./rubric-policy";

export function RubricBar({
  total,
  policy,
  disabled,
  conflict,
  sendBlocker,
  approvalBlocker,
  lastResult = null,
  onSave,
}: {
  total: string | null;
  policy: Policy | null;
  disabled: boolean;
  conflict: boolean;
  sendBlocker: string | null;
  approvalBlocker: string | null;
  lastResult?: string | null | undefined;
  onSave: (status: "draft" | "approved") => void;
}) {
  const idPrefix = useId();
  const blockerId = `${idPrefix}-blocker`;
  const blockerText = sendBlocker ?? approvalBlocker;
  const draftDisabled = disabled || conflict || sendBlocker !== null;
  const approveDisabled = draftDisabled || approvalBlocker !== null;

  return (
    <div className="sticky bottom-0 z-10 grid gap-2.5 rounded-[var(--radius-card,0.75rem)] border border-border bg-card/95 p-3.5 shadow-sm backdrop-blur-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
          <Badge variant={total === "100" ? "success" : "warning"}>
            Tổng trọng số:{" "}
            <span className="font-mono tabular-nums">{total ?? "—"}/100</span>
          </Badge>
          <p className="m-0 min-w-0 text-xs text-muted-foreground">
            {policy
              ? policySentence(policy)
              : "Chưa khai báo chính sách khuyến nghị."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={draftDisabled}
            aria-describedby={sendBlocker ? blockerId : undefined}
            onClick={() => {
              if (!draftDisabled) onSave("draft");
            }}
          >
            Lưu nháp bộ tiêu chí
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={approveDisabled}
            aria-describedby={blockerText ? blockerId : undefined}
            onClick={() => {
              if (!approveDisabled) onSave("approved");
            }}
          >
            Duyệt bộ tiêu chí mới
          </Button>
        </div>
      </div>

      {blockerText && (
        <p id={blockerId} className="m-0 text-sm text-muted-foreground">
          {blockerText}
        </p>
      )}

      {lastResult && (
        <p className="m-0 text-xs text-muted-foreground">{lastResult}</p>
      )}
    </div>
  );
}
