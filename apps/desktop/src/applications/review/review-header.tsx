import type { Application } from "@cv/api-client/application";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconArrowLeft } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import type { Candidate } from "../../candidates/client";
import { BLIND_NOTE, blindAlias } from "../blind";
import { reportCodes, type IntegrityReport } from "../integrity";
import { IntegrityBadge } from "../integrity-badge";
import { useSavedAssessmentPrint } from "../print-sheet";
import type { TimelineReport } from "../timeline";
import { BlindToggle } from "./blind-pane";
import { FairnessCheckButton } from "./fairness-dialog";
import { InterviewKitButton } from "./interview-kit-print";
import { ReportPrintButton } from "./report-print";

export type ReviewHeaderTarget = {
  application: Pick<
    Application,
    "id" | "position_title" | "company_name" | "stage_label"
  >;
  candidate: Pick<Candidate, "id" | "display_name">;
  canWriteBase: boolean;
};

function ReviewPrintGroup({
  session,
  applicationId,
  candidateName,
  positionTitle,
  companyName,
  stageLabel,
  blindOn,
  timelineReport,
  integrityReport,
  reportsLoading,
}: {
  session: MemorySessionState;
  applicationId: string;
  candidateName: string;
  positionTitle: string;
  companyName: string;
  stageLabel: string;
  blindOn: boolean;
  timelineReport: TimelineReport | null;
  integrityReport: IntegrityReport | null;
  reportsLoading: boolean;
}) {
  const print = useSavedAssessmentPrint({
    session,
    applicationId,
    blindOn,
  });
  return (
    <>
      <InterviewKitButton
        print={print}
        candidateName={candidateName}
        positionTitle={positionTitle}
        companyName={companyName}
        stageLabel={stageLabel}
        blindOn={blindOn}
        timelineReport={timelineReport}
        integrityReport={integrityReport}
        reportsLoading={reportsLoading}
      />
      <ReportPrintButton
        print={print}
        candidateName={candidateName}
        positionTitle={positionTitle}
        companyName={companyName}
        stageLabel={stageLabel}
      />
      {print.portal}
    </>
  );
}

/**
 * Top bar of the application review screen: title, stage, blind toggle, CV check badge,
 * fairness check, print report and the back link.
 */
export function ReviewHeader({
  session,
  loaded,
  runId = null,
  blocked,
  blindOn,
  timelineReport,
  integrityReport,
  reportsLoading = false,
  onOpenIntegrity,
}: {
  session: MemorySessionState;
  loaded: ReviewHeaderTarget | null;
  runId?: string | null | undefined;
  blocked: boolean;
  blindOn: boolean;
  timelineReport: TimelineReport | null;
  integrityReport: IntegrityReport | null;
  reportsLoading?: boolean;
  onOpenIntegrity: () => void;
}) {
  const backHref = runId
    ? `#screening/${encodeURIComponent(runId)}`
    : "#review";
  const backLabel = runId ? "Về lượt sàng lọc" : "Về danh sách chấm điểm";
  const displayName = loaded
    ? blindOn
      ? blindAlias(loaded.application.id)
      : loaded.candidate.display_name?.trim() || "Ứng viên chưa có tên hiển thị"
    : null;

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-[var(--radius-card)] border border-border bg-card px-4 py-3 shadow-[var(--shadow-card)]">
      <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            tabIndex={-1}
            className="m-0 text-lg font-bold leading-[1.3] text-foreground"
          >
            Đánh giá hồ sơ
          </h1>
          {loaded && (
            <Badge variant="secondary" className="whitespace-nowrap">
              {loaded.application.stage_label}
            </Badge>
          )}
        </div>
        {loaded && displayName !== null && (
          <p className="m-0 text-[0.8125rem] leading-[1.45] text-muted-foreground">
            <a
              href={`#candidates/${encodeURIComponent(loaded.candidate.id)}`}
              aria-label={`Mở hồ sơ ứng viên ${displayName}`}
              className="font-semibold text-foreground underline-offset-4 hover:text-[var(--brand-text)] hover:underline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {displayName}
            </a>{" "}
            · {loaded.application.position_title} ·{" "}
            {loaded.application.company_name} · Giai đoạn:{" "}
            {loaded.application.stage_label}
          </p>
        )}
        {blindOn && (
          <p className="m-0 text-xs font-medium text-[var(--brand-text)]">
            {BLIND_NOTE}
          </p>
        )}
      </div>
      <div className="flex min-w-0 max-w-full flex-[0_1_auto] flex-wrap items-center gap-2">
        {loaded && integrityReport && (
          <IntegrityBadge
            summary={{
              count: integrityReport.items.length,
              codes: reportCodes(integrityReport),
            }}
            onOpen={onOpenIntegrity}
          />
        )}
        <BlindToggle />
        {loaded && (
          <FairnessCheckButton
            session={session}
            applicationId={loaded.application.id}
            canWrite={!blocked && loaded.canWriteBase}
          />
        )}
        {loaded && displayName !== null && (
          <ReviewPrintGroup
            session={session}
            applicationId={loaded.application.id}
            candidateName={displayName}
            positionTitle={loaded.application.position_title}
            companyName={loaded.application.company_name}
            stageLabel={loaded.application.stage_label}
            blindOn={blindOn}
            timelineReport={timelineReport}
            integrityReport={integrityReport}
            reportsLoading={reportsLoading}
          />
        )}
        <Button variant="outline" size="sm" asChild>
          <a href={backHref}>
            <IconArrowLeft className="size-4" aria-hidden="true" />
            {backLabel}
          </a>
        </Button>
      </div>
    </header>
  );
}
