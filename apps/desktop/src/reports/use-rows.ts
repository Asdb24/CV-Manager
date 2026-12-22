import { useEffect, useMemo, useState } from "react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportRow,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";

export type ReportRows =
  | { kind: "loading" }
  | { kind: "ready"; rows: ReportRow[] }
  | { kind: "failed"; message: string };

/** Every application of a position (or of every readable position), and a way to read again. */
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
    if (!repository) return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    repository
      .rows({ companyId: null, positionId }, { signal: controller.signal })
      .then(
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
  }, [repository, positionId, attempt]);
  return {
    state,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}
