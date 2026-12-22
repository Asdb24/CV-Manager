import { useEffect, useMemo, useState } from "react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportRow,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { stageLabels } from "../applications/commands";

export type ReportRows =
  | { kind: "loading" }
  | { kind: "ready"; rows: ReportRow[] }
  | { kind: "failed"; message: string };

async function loadAssignedRows(
  session: MemorySessionState,
  positionId: string | null,
  signal: AbortSignal,
): Promise<ReportRow[]> {
  const runsRes = await session.client().GET("/staff/v1/screening-runs", {
    params: { query: positionId ? { position_id: positionId } : {} },
    signal,
  });
  if (!runsRes.response.ok || !runsRes.data) {
    throw new Error("ASSIGNED_RUNS_READ_FAILED");
  }
  const runs = runsRes.data.items;
  if (runs.length === 0) return [];

  const seen = new Map<string, ReportRow>();
  const boards = await Promise.allSettled(
    runs.map((run) =>
      session.client().GET("/staff/v1/screening-runs/{run_id}/board", {
        params: { path: { run_id: run.id } },
        signal,
      }),
    ),
  );
  for (const settled of boards) {
    if (settled.status !== "fulfilled") continue;
    const res = settled.value;
    if (!res.response.ok || !res.data) continue;
    const { run, items } = res.data;
    for (const item of items) {
      if (seen.has(item.application_id)) continue;
      const confirmed = item.confirmed;
      seen.set(item.application_id, {
        application_id: item.application_id,
        application_revision: item.application_revision,
        candidate_id: item.candidate_id,
        candidate_name: item.candidate_name ?? null,
        company_id: run.company_id,
        company_name: "",
        position_id: run.position_id,
        position_title: run.position_title,
        stage: item.stage,
        stage_label: stageLabels[item.stage],
        rubric_version: item.rubric_version ?? run.rubric_version,
        score_group:
          confirmed && confirmed.total !== null ? "scored" : "insufficient",
        assessment: confirmed
          ? {
              revision: confirmed.revision,
              total: confirmed.total,
              exact_total: confirmed.exact_total,
              recommendation: confirmed.recommendation,
              mandatory: "not_required",
              rubric_version: confirmed.rubric_version,
              assessed_at: confirmed.assessed_at,
              ai_assisted: confirmed.ai_assisted,
            }
          : null,
        ai_job_state: item.ai_job?.state ?? null,
      });
    }
  }
  return [...seen.values()];
}

/**
 * Every application of a position (or of every readable position), and a way to read again.
 * Uses `ReportRepository` for Admin (`report.export`) and assigned screening run boards
 * for Recruiter (`application.read.assigned`) without hitting 403 report endpoints.
 */
export function useReportRows(
  session: MemorySessionState | undefined,
  positionId: string | null,
): { state: ReportRows; retry: () => void } {
  const repository = useMemo(
    () => (session ? new ReportRepository(session) : null),
    [session],
  );
  const [state, setState] = useState<ReportRows>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!session || !repository) return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    const role = session.identity()?.role;
    const reader =
      role === "recruiter"
        ? loadAssignedRows(session, positionId, controller.signal)
        : repository.rows(
            { companyId: null, positionId },
            { signal: controller.signal },
          );
    reader.then(
      (rows) => {
        if (!controller.signal.aborted) setState({ kind: "ready", rows });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          kind: "failed",
          message:
            error instanceof ReportRequestError
              ? error.detail
              : "Chưa đọc được danh sách hồ sơ. Kiểm tra kết nối rồi thử lại.",
        });
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, repository, positionId, attempt]);
  return {
    state,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}
