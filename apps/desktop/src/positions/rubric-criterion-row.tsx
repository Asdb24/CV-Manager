import { useId, type ReactNode } from "react";
import { IconArrowUp, IconTrash } from "@tabler/icons-react";
import type { Criterion } from "@cv/api-client/position";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { FoldButton } from "../fold-button";
import { decimalInput, isExactDecimal } from "./exact-decimal";

/** Required fields still blank or invalid on a criterion, in plain Vietnamese. */
export function criterionGaps(
  criterion: Criterion,
  decimalCharacters: number,
): string[] {
  const gaps: string[] = [];
  if (!criterion.title.trim()) gaps.push("tên tiêu chí");
  if (!isExactDecimal(decimalInput(criterion.weight), decimalCharacters)) {
    gaps.push("trọng số");
  }
  if (!criterion.description.trim()) gaps.push("yêu cầu công việc");
  if (!criterion.evidence_requirement.trim()) gaps.push("bằng chứng");
  if (criterion.source_ids.length === 0) gaps.push("nguồn");
  for (const level of [1, 2, 3, 4, 5]) {
    const anchor = criterion.levels.find((item) => item.level === level);
    if (!anchor || !anchor.description.trim()) {
      gaps.push(`mô tả mức ${String(level)}`);
    }
  }
  return gaps;
}

export function RubricCriterionRow({
  index,
  criterion,
  decimalCharacters,
  importanceLabel,
  open,
  seen,
  disabled,
  onToggle,
  onMoveUp,
  onRemove,
  foldRef,
  removeRef,
  children,
}: {
  index: number;
  criterion: Criterion;
  decimalCharacters: number;
  importanceLabel?: string | undefined;
  open: boolean;
  seen: boolean;
  disabled: boolean;
  onToggle: () => void;
  onMoveUp: () => void;
  onRemove: () => void;
  foldRef?: ((node: HTMLButtonElement | null) => void) | undefined;
  removeRef?: ((node: HTMLButtonElement | null) => void) | undefined;
  children: ReactNode;
}) {
  const idPrefix = useId();
  const panelId = `${idPrefix}-body`;
  const headingTitle = criterion.title.trim() || "Tiêu chí chưa đặt tên";
  const criterionName =
    criterion.title.trim() || `tiêu chí ${String(index + 1)}`;
  const gaps = criterionGaps(criterion, decimalCharacters);

  return (
    <section className="grid min-w-0 overflow-hidden rounded-[var(--radius-card,0.75rem)] border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
        <FoldButton
          ref={foldRef}
          open={open}
          onToggle={onToggle}
          controls={panelId}
          data-fold="criterion-row"
          className="min-w-0 flex-1 py-1"
        >
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate">{headingTitle}</span>
            {importanceLabel && (
              <span className="text-xs font-normal text-muted-foreground">
                {importanceLabel}
              </span>
            )}
            <Badge variant="secondary" size="sm">
              {criterion.weight === "" ? (
                "Chưa nhập trọng số"
              ) : (
                <span className="font-mono tabular-nums">
                  {criterion.weight}%
                </span>
              )}
            </Badge>
            {criterion.mandatory && (
              <Badge variant="warning" size="sm">
                Bắt buộc
              </Badge>
            )}
            {!seen && (
              <Badge variant="outline" size="sm">
                Chưa xem
              </Badge>
            )}
          </span>
        </FoldButton>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Đưa lên — ${criterionName}`}
            disabled={disabled || index === 0}
            onClick={onMoveUp}
          >
            <IconArrowUp className="size-4" aria-hidden="true" />
            Đưa lên
          </Button>
          <Button
            ref={removeRef}
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Bỏ tiêu chí — ${criterionName}`}
            disabled={disabled}
            onClick={onRemove}
          >
            <IconTrash className="size-4" aria-hidden="true" />
            Bỏ tiêu chí
          </Button>
        </div>
      </div>

      {gaps.length > 0 && (
        <p className="m-0 border-t border-border/60 bg-muted/15 px-3.5 py-2 text-xs text-muted-foreground">
          Còn thiếu: {gaps.join(", ")}
        </p>
      )}

      <div id={panelId} hidden={!open}>
        {open ? (
          <div className="border-t border-border p-4">{children}</div>
        ) : null}
      </div>
    </section>
  );
}
