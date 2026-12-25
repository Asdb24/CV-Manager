import { useState } from "react";
import type { ReportRow } from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import type { RowSelection } from "../reports/table";
import { useScreenMemory } from "../screen-memory";
import {
  compareHash,
  MAX_COMPARED,
  MIN_COMPARED,
  refusalText,
  selectionBlock,
} from "./model";

/**
 * The rows ticked for comparison among `rows`. A row that is no longer listed drops out, so
 * a reload never compares an application the list does not show.
 */
export function useCompareSelection(
  rows: readonly ReportRow[],
  memory?: { session: MemorySessionState | undefined; key: string } | undefined,
) {
  const [ids, setIds] = useScreenMemory<string[]>(
    memory?.session,
    memory?.key ?? "",
    [],
  );
  // Why the last row ticked could not join; the bar says it, so it is read without a title.
  const [refused, setRefused] = useState<string | null>(null);
  const chosen = ids
    .map((id) => rows.find((row) => row.application_id === id))
    .filter((row): row is ReportRow => row !== undefined);
  const select: RowSelection = {
    chosen: (row) => chosen.includes(row),
    block: (row) => selectionBlock(chosen, row),
    toggle: (row, on) => {
      const kept = chosen.map((item) => item.application_id);
      const block = on ? selectionBlock(chosen, row) : null;
      setRefused(block === null ? null : refusalText(block));
      setIds(
        on
          ? block === null
            ? [...kept, row.application_id]
            : kept
          : kept.filter((id) => id !== row.application_id),
      );
    },
  };
  return {
    chosen,
    select,
    refused,
    clear: () => {
      setIds([]);
      setRefused(null);
    },
  };
}

/** "So sánh N hồ sơ": opens the comparison once two to four rows of one position are ticked. */
export function CompareBar({
  chosen,
  clear,
  refused = null,
}: {
  chosen: readonly ReportRow[];
  clear: () => void;
  /** Why the last row ticked could not join (useCompareSelection's `refused`). */
  refused?: string | null | undefined;
}) {
  const count = chosen.length;
  const ready = count >= MIN_COMPARED;
  const href = `#${compareHash(
    chosen[0]?.position_id ?? null,
    chosen.map((row) => row.application_id),
  )}`;
  return (
    <div
      className="sticky top-[72px] z-[12] mt-2 mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-card)] border border-border bg-card px-4 py-3 shadow-[var(--shadow-card)]"
      role="group"
      aria-label="So sánh hồ sơ"
    >
      <p
        className="m-0 flex-[1_1_18rem] text-sm text-muted-foreground"
        aria-live="polite"
      >
        {count === 0
          ? `Đánh dấu ${String(MIN_COMPARED)}–${String(MAX_COMPARED)} người để so sánh.`
          : `Đã chọn ${String(count)}/${String(MAX_COMPARED)} hồ sơ${ready ? "." : `, chọn thêm ít nhất ${String(MIN_COMPARED - count)} hồ sơ.`}`}
        {refused && ` ${refused}`}
      </p>
      {ready ? (
        <Button asChild>
          <a href={href}>So sánh {count} hồ sơ</a>
        </Button>
      ) : (
        <Button disabled>So sánh {count} hồ sơ</Button>
      )}
      {count > 0 && (
        <Button variant="ghost" onClick={clear}>
          Bỏ chọn
        </Button>
      )}
    </div>
  );
}
