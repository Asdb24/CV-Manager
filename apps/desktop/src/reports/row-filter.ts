// Pure filtering and counting rules shared by application tables and the overview queue.
// Type imports from @cv/api-client only so Node can run this module directly in tests.
import type { ReportRow } from "@cv/api-client/report";
import { unmarked } from "../applications/blind";

export type RowFilter = "pending" | "scored" | "all";

/**
 * Waiting for a complete score: either not assessed yet, or assessed with a weighted
 * Unknown criterion so there is no total yet. Matches the Overview "Chờ chấm" count.
 */
export function isPendingRow(row: ReportRow): boolean {
  return !row.assessment || row.assessment.total === null;
}

/** Whether the row has a finished AI proposal waiting for a first staff assessment. */
export function hasPendingAiProposal(
  row: Pick<ReportRow, "ai_job_state" | "assessment">,
): boolean {
  return row.ai_job_state === "completed" && !row.assessment;
}

export function rowCounts(
  rows: readonly ReportRow[],
): Record<RowFilter, number> {
  let pending = 0;
  let scored = 0;
  for (const row of rows) {
    if (isPendingRow(row)) pending += 1;
    else scored += 1;
  }
  return { pending, scored, all: rows.length };
}

function normalized(text: string): string {
  return unmarked(text.normalize("NFC")).toLowerCase();
}

/**
 * Filters rows by scoring status and the visible candidate name (diacritic- and
 * case-insensitive), preserving the server's order.
 */
export function filterRows(
  rows: readonly ReportRow[],
  filter: RowFilter,
  term: string,
  nameOf: (row: ReportRow) => string,
): ReportRow[] {
  const needle = normalized(term.trim());
  return rows.filter((row) => {
    if (filter === "pending" && !isPendingRow(row)) return false;
    if (filter === "scored" && isPendingRow(row)) return false;
    if (needle === "") return true;
    return normalized(nameOf(row)).includes(needle);
  });
}
