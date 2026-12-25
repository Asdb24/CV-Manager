import type { Application } from "@cv/api-client/application";
import type { StaffAccess } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconArrowLeft } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import type { Candidate } from "../../candidates/client";
import { consentLeft } from "../../format";
import { blindAlias } from "../blind";
import { reportCodes, type IntegrityReport } from "../integrity";
import { IntegrityBadge } from "../integrity-badge";
import { useSavedAssessmentPrint } from "../print-sheet";
import type { TimelineReport } from "../timeline";
import { BlindNotice, BlindToggle } from "./blind-pane";
import { InterviewKitButton } from "./interview-kit-print";
import { ReportPrintButton } from "./report-print";
import { StageControl } from "./stage-control";

export type ReviewHeaderTarget = {
  application: Application;
  candidate: Candidate;
  access: StaffAccess;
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
 * Top bar of the application review screen: title, stage control, blind toggle, CV check
 * badge, print actions and the back link.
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
  onMoved,
  onAccessLost,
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
  onMoved: (application: Application) => void;
  onAccessLost?: (() => void) | undefined;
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
  const left =
    loaded &&
    loaded.candidate.consent_status === "active" &&
    loaded.candidate.consent_expires_at
      ? consentLeft(loaded.candidate.consent_expires_at, Date.now())
      : null;

  return (
    <header className="flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-border bg-card px-4 py-3 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              tabIndex={-1}
              className="m-0 text-lg font-bold leading-[1.3] text-foreground"
            >
              Chấm điểm
            </h1>
            {loaded && (
              <StageControl
                session={session}
                application={loaded.application}
                candidate={loaded.candidate}
                access={loaded.access}
                blocked={blocked}
                onMoved={onMoved}
                onAccessLost={onAccessLost}
              />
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
              {loaded.application.company_name}
            </p>
          )}
          {left?.ending && (
            <p className="m-0 text-xs font-medium text-warning">
              Đồng ý của ứng viên {left.text}. Gia hạn trong hồ sơ ứng viên
              trước khi hết hạn.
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
          {!blindOn && <BlindToggle />}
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
      </div>
      <BlindNotice on={blindOn} />
    </header>
  );
}
