import { useEffect, useState } from "react";
import {
  ReportRepository,
  ReportRequestError,
  type ReportRow,
} from "@cv/api-client/report";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconUsers } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import { openUnfilteredCandidates } from "./candidates/list-memory";
import {
  EmptyApplicationsNotice,
  UNREAD_APPLICATIONS_MESSAGE,
} from "./overview/empty-applications";
import { ReportList } from "./reports/list";
import { useReportRows } from "./reports/use-rows";

export const REVIEW_LIST_MEMORY_KEY = "review.list";

type LockedCheck =
  | { kind: "loading" }
  | { kind: "ready"; count: number }
  | { kind: "failed"; message: string };

/** The review route without an application: every application, each one a link to its review. */
export function ReviewStart({
  session,
  openCandidates,
  openPositions,
}: {
  session: MemorySessionState | undefined;
  openCandidates: () => void;
  openPositions: () => void;
}) {
  const { state, retry } = useReportRows(session, null);
  const [lockedState, setLockedState] = useState<{
    rows: ReportRow[];
    result: LockedCheck;
  } | null>(null);

  const emptyRows =
    state.kind === "ready" && state.rows.length === 0 ? state.rows : null;

  useEffect(() => {
    if (!session || emptyRows === null) return;
    const controller = new AbortController();
    const repo = new ReportRepository(session);
    void repo
      .summary({ companyId: null, positionId: null }, controller.signal)
      .then(
        (summary) => {
          if (controller.signal.aborted) return;
          setLockedState({
            rows: emptyRows,
            result: { kind: "ready", count: summary.locked_by_consent },
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setLockedState({
            rows: emptyRows,
            result: {
              kind: "failed",
              message:
                error instanceof ReportRequestError
                  ? error.detail
                  : UNREAD_APPLICATIONS_MESSAGE,
            },
          });
        },
      );
    return () => {
      controller.abort();
    };
  }, [session, emptyRows]);

  const locked: LockedCheck =
    lockedState !== null && lockedState.rows === emptyRows
      ? lockedState.result
      : { kind: "loading" };

  const errorMessage =
    state.kind === "failed"
      ? state.message
      : emptyRows !== null && locked.kind === "failed"
        ? locked.message
        : null;

  return (
    <section
      data-cv-screen=""
      aria-label="Chọn hồ sơ để chấm điểm"
      className="space-y-3"
    >
      <Card>
        <CardHeader className="flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
            Chọn hồ sơ để chấm điểm
          </h2>
          <Button variant="outline" onClick={openCandidates}>
            <IconUsers className="size-4" aria-hidden="true" />
            Mở danh sách ứng viên
          </Button>
        </CardHeader>

        <CardContent className="space-y-3.5">
          {(state.kind === "loading" ||
            (emptyRows !== null && locked.kind === "loading")) && (
            <p
              role="status"
              className="m-0 rounded-[var(--radius)] border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground"
            >
              Đang tải hồ sơ ứng tuyển…
            </p>
          )}

          {errorMessage !== null && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft p-4"
            >
              <p className="m-0 text-sm font-medium text-destructive-soft-fg">
                {errorMessage}
              </p>
              <Button variant="outline" onClick={retry}>
                Thử lại
              </Button>
            </div>
          )}

          {emptyRows !== null && locked.kind === "ready" && (
            <EmptyApplicationsNotice
              lockedByConsent={locked.count}
              onOpenCandidates={() => {
                openUnfilteredCandidates(session, openCandidates);
              }}
              onOpenPositions={openPositions}
            />
          )}

          {state.kind === "ready" && state.rows.length > 0 && (
            <ReportList
              session={session}
              memoryKey={REVIEW_LIST_MEMORY_KEY}
              rows={state.rows}
              showPosition
              label="Hồ sơ ứng tuyển có thể chấm điểm"
              initialFilter="pending"
              comparable
            />
          )}
        </CardContent>
      </Card>
    </section>
  );
}
