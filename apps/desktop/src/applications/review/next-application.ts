import { ReportRepository, type ReportRow } from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { getBoard, type BoardRow } from "../../screening/client";
import { pendingRows } from "../../screening/matching";

export type NextApplication = {
  applicationId: string;
  candidateName: string | null;
};

export function nextBoardRow(
  rows: readonly BoardRow[],
  currentId: string,
): NextApplication | null {
  for (const row of pendingRows(rows)) {
    if (row.application_id === currentId) continue;
    if (row.confirmed_elsewhere != null) continue;
    if (row.candidate_name == null) continue;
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
    if (row.application_id === currentId) continue;
    if (row.assessment != null) continue;
    if (row.candidate_name == null) continue;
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
  const rows = await new ReportRepository(session).rows(
    { companyId: null, positionId: current.positionId },
    { signal },
  );
  return nextReportRow(rows, current.applicationId);
}
