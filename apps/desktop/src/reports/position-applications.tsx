import { useEffect, useMemo, useState } from "react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportRow,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { ReportTable } from "./table";

type State =
  | { kind: "loading" }
  | { kind: "ready"; rows: ReportRow[] }
  | { kind: "failed"; message: string };

/** The "Hồ sơ" tab of a position: its applications, sorted by confirmed total. */
export function PositionApplications({
  session,
  positionId,
  positionTitle,
}: {
  session: MemorySessionState;
  positionId: string;
  positionTitle: string;
}) {
  const repository = useMemo(() => new ReportRepository(session), [session]);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    repository
      .rows({ companyId: null, positionId }, { signal: controller.signal })
      .then(
        (rows) => {
          setState({ kind: "ready", rows });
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

  return (
    <section className="staff-job-section report-position-applications">
      <h3>Hồ sơ gắn với vị trí</h3>
      {state.kind === "loading" && (
        <p role="status" className="detail-muted">
          Đang tải hồ sơ ứng tuyển…
        </p>
      )}
      {state.kind === "failed" && (
        <div role="alert" className="report-failure">
          <p>{state.message}</p>
          <Button
            variant="outline"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            Thử lại
          </Button>
        </div>
      )}
      {state.kind === "ready" &&
        (state.rows.length === 0 ? (
          <p className="detail-muted">
            Chưa có hồ sơ ứng tuyển nào vào vị trí này. Tạo hồ sơ ứng tuyển từ
            trang của ứng viên.
          </p>
        ) : (
          <ReportTable
            rows={state.rows}
            showPosition={false}
            label={`Hồ sơ ứng tuyển vào vị trí ${positionTitle}`}
          />
        ))}
    </section>
  );
}
