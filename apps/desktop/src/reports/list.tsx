import {
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
} from "react";
import { IconSearch } from "@tabler/icons-react";
import type { ReportRow } from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { cn } from "@cv/ui/lib/utils";
import { candidateName } from "../applications/blind";
import { useBlindScoring } from "../applications/review/blind-pane";
import { CompareBar, useCompareSelection } from "../compare/selection";
import { useScreenMemory } from "../screen-memory";
import { ShowMoreRows, useMoreFocus } from "../screening/show-more";
import { filterRows, rowCounts, type RowFilter } from "./row-filter";
import { orderedReportRows, ReportTable } from "./table";

export const ROWS_STEP = 25;

export type ReportListState = {
  filter: RowFilter;
  term: string;
  blind: boolean;
};

const FILTERS: readonly { value: RowFilter; label: string }[] = [
  { value: "pending", label: "Chờ chấm" },
  { value: "scored", label: "Đã chấm" },
  { value: "all", label: "Tất cả" },
];

/** Search, status filter, pagination and opt-in comparison controls around `ReportTable`. */
export function ReportList({
  session,
  memoryKey,
  rows,
  showPosition,
  label,
  initialFilter,
  comparable,
  compareOpenByDefault = false,
  compareMemoryKey,
}: {
  session: MemorySessionState | undefined;
  memoryKey: string;
  rows: ReportRow[];
  showPosition: boolean;
  label: string;
  initialFilter: RowFilter;
  comparable: boolean;
  compareOpenByDefault?: boolean | undefined;
  compareMemoryKey?: string | undefined;
}): JSX.Element {
  const searchId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const radioRefs = useRef<Record<RowFilter, HTMLButtonElement | null>>({
    pending: null,
    scored: null,
    all: null,
  });
  const blindOn = useBlindScoring();
  const [state, setState] = useScreenMemory<ReportListState>(
    session,
    memoryKey,
    { filter: initialFilter, term: "", blind: blindOn },
  );
  const term = state.blind === blindOn ? state.term : "";
  const counts = useMemo(() => rowCounts(rows), [rows]);
  const filtered = useMemo(
    () =>
      filterRows(rows, state.filter, term, (row) =>
        candidateName(row, blindOn, ""),
      ),
    [rows, state.filter, term, blindOn],
  );
  const ordered = useMemo(() => orderedReportRows(filtered), [filtered]);
  const filterKey = JSON.stringify([memoryKey, state.filter, term]);
  const [paging, setPaging] = useState<{ key: string; limit: number }>({
    key: filterKey,
    limit: ROWS_STEP,
  });
  if (paging.key !== filterKey) {
    setPaging({ key: filterKey, limit: ROWS_STEP });
  }
  const limit = paging.key === filterKey ? paging.limit : ROWS_STEP;
  const shownCount = Math.min(filtered.length, limit);
  const focusMore = useMoreFocus(containerRef, limit);

  const { chosen, select, refused, clear } = useCompareSelection(
    rows,
    comparable
      ? {
          session,
          key: compareMemoryKey ?? `compare.chosen:${memoryKey}`,
        }
      : undefined,
  );
  const [comparing, setComparing] = useState(chosen.length > 0);
  const canCompare = comparable && rows.length >= 2;
  const showCompareToggle = canCompare && !compareOpenByDefault;
  const showCompare = canCompare && (compareOpenByDefault || comparing);
  const emptyText =
    state.filter === "pending" && term.trim() === ""
      ? "Không còn hồ sơ chờ chấm."
      : "Không có hồ sơ nào khớp.";
  const statusText =
    filtered.length > 0
      ? `Đang hiện ${String(shownCount)} trên ${String(filtered.length)} hồ sơ`
      : emptyText;

  function handleFilterKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % FILTERS.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + FILTERS.length) % FILTERS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = FILTERS.length - 1;
    }
    if (nextIndex === null) return;
    const nextFilter = FILTERS[nextIndex];
    if (!nextFilter) return;
    event.preventDefault();
    setState((prev) => ({ ...prev, filter: nextFilter.value }));
    radioRefs.current[nextFilter.value]?.focus();
  }

  return (
    <div ref={containerRef} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1.5 sm:max-w-sm">
          <Label htmlFor={searchId}>Tìm theo tên ứng viên</Label>
          <div className="relative flex min-w-0 items-center">
            <IconSearch
              className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id={searchId}
              aria-label="Tìm theo tên ứng viên"
              autoComplete="off"
              placeholder="Tìm theo tên ứng viên"
              value={term}
              onChange={(event) => {
                const nextTerm = event.target.value;
                setState((prev) => ({
                  ...prev,
                  term: nextTerm,
                  blind: blindOn,
                }));
              }}
              className="pl-9"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Lọc theo trạng thái chấm"
            className="inline-flex flex-wrap items-center gap-1 rounded-[var(--radius)] border border-border bg-muted/50 p-1"
          >
            {FILTERS.map((item, index) => {
              const active = state.filter === item.value;
              return (
                <Button
                  key={item.value}
                  ref={(node) => {
                    radioRefs.current[item.value] = node;
                  }}
                  type="button"
                  role="radio"
                  size="sm"
                  variant={active ? "default" : "ghost"}
                  aria-checked={active}
                  data-state={active ? "on" : "off"}
                  tabIndex={active ? 0 : -1}
                  className={cn(active && "cv-selected-pill-25d")}
                  onClick={() => {
                    setState((prev) => ({ ...prev, filter: item.value }));
                  }}
                  onKeyDown={(event) => {
                    handleFilterKeyDown(event, index);
                  }}
                >
                  {item.label} ({String(counts[item.value])})
                </Button>
              );
            })}
          </div>
          {showCompareToggle && (
            <Button
              type="button"
              variant={comparing ? "default" : "outline"}
              size="sm"
              aria-pressed={comparing}
              onClick={() => {
                setComparing((on) => !on);
              }}
            >
              So sánh ứng viên
            </Button>
          )}
        </div>
      </div>

      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3",
          filtered.length === 0 &&
            "rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-4",
        )}
      >
        <p
          role="status"
          className="m-0 text-sm text-muted-foreground tabular-nums"
        >
          {statusText}
        </p>
        {filtered.length === 0 &&
          (state.filter !== "all" || term.trim() !== "") && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setState({ filter: "all", term: "", blind: blindOn });
                radioRefs.current.all?.focus();
              }}
            >
              Xem tất cả
            </Button>
          )}
      </div>

      {showCompare && (
        <CompareBar chosen={chosen} clear={clear} refused={refused} />
      )}

      {filtered.length > 0 && (
        <>
          <ReportTable
            rows={filtered}
            showPosition={showPosition}
            label={label}
            select={showCompare ? select : undefined}
            limit={limit}
          />
          <ShowMoreRows
            remaining={filtered.length - shownCount}
            stepSize={ROWS_STEP}
            verb="Xem thêm"
            onMore={() => {
              const firstNew = ordered[limit];
              focusMore(
                firstNew
                  ? `[data-report-open="${firstNew.application_id.replace(/["\\]/gu, "\\$&")}"]`
                  : null,
              );
              setPaging({ key: filterKey, limit: limit + ROWS_STEP });
            }}
          />
        </>
      )}
    </div>
  );
}
