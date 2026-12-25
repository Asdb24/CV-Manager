import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { CompareBar, useCompareSelection } from "../compare/selection";
import { ReportTable } from "./table";
import { useReportRows } from "./use-rows";

/** The "Hồ sơ" tab of a position: its applications, sorted by confirmed total. */
export function PositionApplications({
  session,
  positionId,
  positionTitle,
  canIntake = false,
}: {
  session: MemorySessionState;
  positionId: string;
  positionTitle: string;
  canIntake?: boolean | undefined;
}) {
  const { state, retry } = useReportRows(session, positionId);
  const { chosen, select, refused, clear } = useCompareSelection(
    state.kind === "ready" ? state.rows : [],
  );

  return (
    <section
      data-cv-screen=""
      className="staff-job-section flex min-w-0 flex-col gap-3"
    >
      <h3 className="m-0 text-base font-semibold text-foreground">
        Hồ sơ gắn với vị trí
      </h3>
      {state.kind === "loading" && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          Đang tải hồ sơ ứng tuyển…
        </p>
      )}
      {state.kind === "failed" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-destructive/35 bg-destructive-soft px-4 py-3.5 text-destructive-soft-fg"
        >
          <p className="m-0 text-sm font-medium">{state.message}</p>
          <Button variant="outline" onClick={retry}>
            Thử lại
          </Button>
        </div>
      )}
      {state.kind === "ready" &&
        (state.rows.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">
            {canIntake
              ? "Chưa có hồ sơ nào. Bấm Nạp CV ở trên để đưa nhiều tệp PDF vào cùng lúc."
              : "Chưa có hồ sơ nào."}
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
