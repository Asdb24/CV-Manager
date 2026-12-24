import { useId } from "react";
import type { Policy } from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { policyCutoffs, policySentence } from "./rubric-policy";

function barPolicySummary(policy: Policy | null): string {
  if (!policy) return "Chưa khai báo chính sách khuyến nghị.";
  if (policyCutoffs(policy) !== null || policy.intervals.length === 0) {
    return policySentence(policy);
  }
  return "Chính sách dùng các khoảng riêng.";
}

export function RubricBar({
  total,
  policy,
  disabled,
  conflict,
  hasProblems,
  approvalBlocker,
  lastResult = null,
  onSave,
}: {
  total: string | null;
  policy: Policy | null;
  disabled: boolean;
  conflict: boolean;
  hasProblems: boolean;
  approvalBlocker: string | null;
  lastResult?: string | null | undefined;
  onSave: (status: "draft" | "approved") => void;
}) {
  const idPrefix = useId();
  const blockerId = `${idPrefix}-approve-blocker`;
  const draftDisabled = disabled || conflict || hasProblems;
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
            {barPolicySummary(policy)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={draftDisabled}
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
            aria-describedby={approvalBlocker ? blockerId : undefined}
            onClick={() => {
              if (!approveDisabled) onSave("approved");
            }}
          >
            Duyệt bộ tiêu chí mới
          </Button>
        </div>
      </div>

      {approvalBlocker && (
        <p id={blockerId} className="m-0 text-sm text-muted-foreground">
          {approvalBlocker}
        </p>
      )}

      {lastResult && (
        <p className="m-0 text-xs text-muted-foreground">{lastResult}</p>
      )}
    </div>
  );
}
