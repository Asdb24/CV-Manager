import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { CompareBar, useCompareSelection } from "../compare/selection";
import { ReportTable } from "./table";
import { useReportRows } from "./use-rows";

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
  const { state, retry } = useReportRows(session, positionId);
  const { chosen, select, refused, clear } = useCompareSelection(
    state.kind === "ready" ? state.rows : [],
  );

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
          <Button variant="outline" onClick={retry}>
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
          <>
            {state.rows.length >= 2 && (
              <CompareBar chosen={chosen} clear={clear} refused={refused} />
            )}
            <ReportTable
              rows={state.rows}
              showPosition={false}
              label={`Hồ sơ ứng tuyển vào vị trí ${positionTitle}`}
              select={state.rows.length >= 2 ? select : undefined}
            />
          </>
        ))}
    </section>
  );
}
