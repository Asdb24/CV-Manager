import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { ApplyProposalsDialog } from "./apply-proposals-dialog";
import type { BoardRow } from "./client";

/**
 * Selection across all eligible pending rows of one screening run (including rows
 * hidden by "Hiện thêm" or collapsed groups). Preserves selection by `application_id`
 * across board polls and drops rows that are no longer eligible.
 */
export function useBoardSelection(
  runId: string,
  eligible: readonly BoardRow[],
  loaded: boolean,
) {
  const [state, setState] = useState<{
    runId: string;
    ids: ReadonlySet<string>;
  }>(() => ({ runId, ids: new Set() }));

  const eligibleIds = useMemo(
    () => new Set(eligible.map((row) => row.application_id)),
    [eligible],
  );

  const selectedIds = useMemo(() => {
    if (state.runId !== runId || state.ids.size === 0) {
      return new Set<string>();
    }
    const next = new Set<string>();
    for (const id of state.ids) {
      if (eligibleIds.has(id)) next.add(id);
    }
    return next;
  }, [state, runId, eligibleIds]);

  useEffect(() => {
    if (!loaded) return;
    setState((prev) => {
      if (prev.runId !== runId) {
        return { runId, ids: new Set() };
      }
      if (prev.ids.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev.ids) {
        if (eligibleIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? { runId, ids: next } : prev;
    });
  }, [loaded, runId, eligibleIds]);

  const selectedRows = useMemo(
    () => eligible.filter((row) => selectedIds.has(row.application_id)),
    [eligible, selectedIds],
  );

  const allState: boolean | "indeterminate" =
    eligible.length === 0 || selectedRows.length === 0
      ? false
      : selectedRows.length === eligible.length
        ? true
        : "indeterminate";

  const toggleRow = useCallback(
    (applicationId: string, checked: boolean) => {
      setState((prev) => {
        const base = prev.runId === runId ? prev.ids : new Set<string>();
        if (base.has(applicationId) === checked) {
          return prev.runId === runId ? prev : { runId, ids: base };
        }
        const next = new Set(base);
        if (checked) next.add(applicationId);
        else next.delete(applicationId);
        return { runId, ids: next };
      });
    },
    [runId],
  );

  const toggleAll = useCallback(
    (checked: boolean) => {
      setState({
        runId,
        ids: checked
          ? new Set(eligible.map((row) => row.application_id))
          : new Set(),
      });
    },
    [runId, eligible],
  );

  const remove = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      setState((prev) => {
        if (prev.runId !== runId || prev.ids.size === 0) return prev;
        let changed = false;
        const next = new Set(prev.ids);
        for (const id of ids) {
          if (next.delete(id)) changed = true;
        }
        return changed ? { runId, ids: next } : prev;
      });
    },
    [runId],
  );

  return {
    selectedIds,
    selectedRows,
    allState,
    toggleRow,
    toggleAll,
    remove,
  };
}

export type BoardSelection = ReturnType<typeof useBoardSelection>;

/**
 * Selection toolbar directly above the pending table (visible for writers when n > 0)
 * plus the bulk-apply dialog (kept mounted while open even if board reloads to n = 0).
 */
export function BoardBulkApply({
  session,
  runId,
  canWrite,
  blocked,
  eligibleCount,
  closeReadingCount,
  selection,
  pendingHeadingRef,
  onReload,
}: {
  session: MemorySessionState;
  runId: string;
  canWrite: boolean;
  blocked: boolean;
  eligibleCount: number;
  /** Rows with a proposal that staff must open one by one. */
  closeReadingCount: number;
  selection: BoardSelection;
  pendingHeadingRef: RefObject<HTMLHeadingElement | null>;
  onReload: () => void;
}) {
  const checkboxId = useId();
  const applyButtonRef = useRef<HTMLButtonElement>(null);
  const [applyTargets, setApplyTargets] = useState<readonly BoardRow[] | null>(
    null,
  );
  useEffect(() => {
    setApplyTargets(null);
  }, [runId]);

  const showBar = canWrite && eligibleCount > 0;
  if (!showBar && applyTargets === null) return null;

  return (
    <>
      {showBar && (
        <div
          role="region"
          aria-label="Áp dụng đề xuất AI hàng loạt"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/40 px-3.5 py-2 text-sm"
        >
          <label
            htmlFor={checkboxId}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 font-medium text-foreground"
          >
            <Checkbox
              id={checkboxId}
              aria-label={`Chọn tất cả (${String(eligibleCount)})`}
              checked={selection.allState}
              onCheckedChange={() => {
                selection.toggleAll(selection.allState !== true);
              }}
            />
            <span>Chọn tất cả ({String(eligibleCount)})</span>
          </label>
          {closeReadingCount > 0 && (
            <p className="m-0 min-w-0 flex-1 text-xs text-muted-foreground">
              {`${String(closeReadingCount)} hồ sơ có nhãn “Nên đọc kỹ” cần mở từng hồ sơ để chấm.`}
            </p>
          )}
          <Button
            ref={applyButtonRef}
            type="button"
            size="sm"
            disabled={selection.selectedRows.length === 0 || blocked}
            onClick={() => {
              if (selection.selectedRows.length > 0) {
                setApplyTargets(selection.selectedRows);
              }
            }}
          >
            Áp dụng đề xuất AI ({String(selection.selectedRows.length)})
          </Button>
        </div>
      )}
      {applyTargets !== null && (
        <ApplyProposalsDialog
          session={session}
          runId={runId}
          targets={applyTargets}
          returnFocusTo={applyButtonRef}
          fallbackFocusTo={pendingHeadingRef}
          onComplete={(result) => {
            selection.remove([
              ...result.saved.map((item) => item.application_id),
              ...result.skipped.map((item) => item.target.application_id),
            ]);
            onReload();
          }}
          onClose={() => {
            setApplyTargets(null);
          }}
        />
      )}
    </>
  );
}
