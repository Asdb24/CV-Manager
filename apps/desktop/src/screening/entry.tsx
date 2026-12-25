import { useEffect, useId, useState } from "react";
import { IconUpload } from "@tabler/icons-react";
import type { MemorySessionState } from "@cv/api-client/session";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent } from "@cv/ui/components/ui/card";
import { clientConfiguration } from "../client-configuration";
import { formatTimestamp } from "../format";
import {
  positionReadinessReason,
  type PositionReadiness,
} from "../positions/readiness";
import { SYNTHETIC_ONLY } from "../refresh";
import { listRuns, type ScreeningRun } from "./client";
import { IntakeDialog } from "./intake-dialog";
import { IntakeError } from "./orchestrator";

const configuration = clientConfiguration();

/** "Nạp CV" on a position: open a batch, and the position's earlier runs. */
export function ScreeningEntry({
  session,
  positionId,
  positionTitle,
  canIntake,
  readiness,
  intakeOpen,
  onIntakeOpenChange,
}: {
  session: MemorySessionState;
  positionId: string;
  positionTitle: string;
  canIntake: boolean;
  readiness: PositionReadiness;
  intakeOpen: boolean;
  onIntakeOpenChange: (open: boolean) => void;
}) {
  const reasonId = useId();
  const [runs, setRuns] = useState<ScreeningRun[] | null>(null);
  const [message, setMessage] = useState("");
  const notReadyReason = positionReadinessReason(readiness);

  useEffect(() => {
    setMessage("");
    const controller = new AbortController();
    void listRuns(session, positionId, controller.signal).then(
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
    <Card data-cv-screen="">
      <CardContent className="pt-4 pb-4">
        <section
          className="grid min-w-0 gap-3"
          aria-labelledby={`screening-${positionId}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid min-w-0 flex-[1_1_18rem] gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  id={`screening-${positionId}`}
                  className="m-0 text-base font-semibold text-foreground"
                >
                  Nạp CV
                </h3>
                {runs !== null && runs.length > 0 && (
                  <Badge variant="secondary" size="sm">
                    <span className="font-mono tabular-nums">
                      {runs.length}
                    </span>{" "}
                    lượt
                  </Badge>
                )}
              </div>
              <p className="m-0 text-sm text-muted-foreground">
                Thả nhiều CV một lần: ứng dụng tạo ứng viên, hồ sơ ứng tuyển,
                đọc CV và xếp hàng cho AI đọc từng hồ sơ. Nhân viên vẫn chấm và
                quyết định.
              </p>
            </div>
            {canIntake && (
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  data-next-step-target=""
                  disabled={notReadyReason !== null}
                  aria-describedby={notReadyReason ? reasonId : undefined}
                  onClick={() => {
                    if (notReadyReason === null) onIntakeOpenChange(true);
                  }}
                >
                  <IconUpload className="size-4" aria-hidden="true" />
                  Nạp CV
                </Button>
                {notReadyReason && (
                  <p
                    id={reasonId}
                    className="m-0 max-w-md text-sm text-muted-foreground"
                  >
                    {notReadyReason}
                  </p>
                )}
              </div>
            )}
          </div>

          {message && (
            <UiStateNotice kind="error" className="my-0" title={message} />
          )}

          {runs && runs.length > 0 && (
            <ul
              className="m-0 grid list-none divide-y divide-border rounded-[var(--radius,0.5rem)] border border-border bg-muted/20 p-0"
              aria-label="Các lượt sàng lọc trước"
            >
              {runs.map((run) => (
                <li
                  key={run.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                >
                  <a
                    href={`#screening/${encodeURIComponent(run.id)}`}
                    className="font-semibold text-[var(--brand-text,#123fc4)] underline underline-offset-4"
                  >
                    {run.title}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    tiêu chí phiên bản {run.rubric_version} ·{" "}
                    {formatTimestamp(run.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {intakeOpen && notReadyReason === null && (
            <IntakeDialog
              session={session}
              positionId={positionId}
              positionTitle={positionTitle}
              progressIntervalMs={configuration.company_ui.session_recheck_ms}
              syntheticAttestation={SYNTHETIC_ONLY}
              onClose={() => {
                onIntakeOpenChange(false);
              }}
              onStarted={(runId) => {
                onIntakeOpenChange(false);
                window.location.hash = `screening/${encodeURIComponent(runId)}`;
              }}
            />
          )}
        </section>
      </CardContent>
    </Card>
  );
}
