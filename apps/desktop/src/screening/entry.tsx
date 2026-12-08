import { useEffect, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/reference/components/ui/button";
import { formatTimestamp } from "../format";
import { SYNTHETIC_ONLY } from "../refresh";
import { clientConfiguration } from "../client-configuration";
import { listRuns, type ScreeningRun } from "./client";
import { IntakeDialog } from "./intake-dialog";
import { IntakeError } from "./orchestrator";
import "./style.css";

const configuration = clientConfiguration();

/** "Sàng lọc lô" on a position: open a batch, and the position's earlier runs. */
export function ScreeningEntry({
  session,
  positionId,
  positionTitle,
  canIntake,
}: {
  session: MemorySessionState;
  positionId: string;
  positionTitle: string;
  canIntake: boolean;
}) {
  const [runs, setRuns] = useState<ScreeningRun[] | null>(null);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    listRuns(session, positionId, controller.signal).then(
      (items) => {
        setRuns(items);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setRuns([]);
        setMessage(
          error instanceof IntakeError
            ? error.message
            : "Chưa đọc được các lượt sàng lọc trước.",
        );
      },
    );
    return () => {
      controller.abort();
    };
  }, [session, positionId]);

  return (
    <section
      className="staff-job-section screening-section"
      aria-labelledby={`screening-${positionId}`}
    >
      <h3 id={`screening-${positionId}`}>Sàng lọc lô</h3>
      <div className="screening-entry">
        <p className="screening-muted">
          Thả nhiều CV một lần: ứng dụng tạo ứng viên, hồ sơ ứng tuyển, đọc CV
          và xếp hàng cho AI đọc từng hồ sơ. Nhân viên vẫn chấm và quyết định.
        </p>
        {canIntake && (
          <Button
            onClick={() => {
              setOpen(true);
            }}
          >
            Sàng lọc lô
          </Button>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      {runs && runs.length > 0 && (
        <ul className="screening-runs" aria-label="Các lượt sàng lọc trước">
          {runs.map((run) => (
            <li key={run.id}>
              <a href={`#screening/${encodeURIComponent(run.id)}`}>
                {run.title}
              </a>{" "}
              <span className="screening-muted">
                · tiêu chí phiên bản {run.rubric_version} ·{" "}
                {formatTimestamp(run.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <IntakeDialog
          session={session}
          positionId={positionId}
          positionTitle={positionTitle}
          maxFiles={configuration.screening.max_files_per_batch}
          progressIntervalMs={configuration.company_ui.session_recheck_ms}
          syntheticAttestation={SYNTHETIC_ONLY}
          onClose={() => {
            setOpen(false);
          }}
          onStarted={(runId) => {
            setOpen(false);
            window.location.hash = `screening/${encodeURIComponent(runId)}`;
          }}
        />
      )}
    </section>
  );
}
