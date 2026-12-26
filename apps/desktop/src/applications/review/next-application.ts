import {
  BEFORE_ROWS_WITHOUT_TOTAL,
  ReportRepository,
  type ReportCursor,
  type ReportRow,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { getBoard, type BoardRow } from "../../screening/client";
import { pendingRows } from "../../screening/matching";

export type NextApplication = {
  applicationId: string;
  candidateName: string | null;
};

type ScorableRow = Pick<
  ReportRow,
  "application_id" | "candidate_name" | "rubric_version" | "stage"
>;

function isNextCandidate(row: ScorableRow, currentId: string): boolean {
  return (
    row.application_id !== currentId &&
    row.candidate_name !== null &&
    row.rubric_version !== null &&
    row.stage !== "hired" &&
    row.stage !== "not_continuing"
  );
}

export function nextBoardRow(
  rows: readonly BoardRow[],
  currentId: string,
): NextApplication | null {
  for (const row of pendingRows(rows)) {
    if (row.confirmed_elsewhere != null) continue;
    if (!isNextCandidate(row, currentId)) continue;
    return {
      applicationId: row.application_id,
      candidateName: row.candidate_name,
    };
  }
  return null;
}

export function nextReportRow(
  rows: readonly ReportRow[],
  currentId: string,
): NextApplication | null {
  for (const row of rows) {
    if (row.assessment !== null) continue;
    if (!isNextCandidate(row, currentId)) continue;
    return {
      applicationId: row.application_id,
      candidateName: row.candidate_name,
    };
  }
  return null;
}

export async function findNextApplication(
  session: MemorySessionState,
  current: { applicationId: string; positionId: string },
  runId: string | null,
  signal: AbortSignal,
): Promise<NextApplication | null> {
  if (runId !== null) {
    const board = await getBoard(session, runId, signal);
    return nextBoardRow(board.items, current.applicationId);
  }
  const repository = new ReportRepository(session);
  const scope = { companyId: null, positionId: current.positionId };
  let after: ReportCursor | null = BEFORE_ROWS_WITHOUT_TOTAL;
  while (after) {
    const page = await repository.page(scope, { after, signal });
    const match = nextReportRow(page.items, current.applicationId);
    if (match !== null) return match;
    after = page.next_after;
  }
  return null;
}
