import { useRef, useState } from "react";
import type { Application } from "@cv/api-client/application";
import type { MemorySessionState } from "@cv/api-client/session";
import { IconArrowLeft } from "@tabler/icons-react";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import type { Candidate } from "../../candidates/client";
import { BLIND_NOTE, blindAlias } from "../blind";
import { reportCodes, type IntegrityReport } from "../integrity";
import { IntegrityBadge } from "../integrity-badge";
import { BlindToggle } from "./blind-pane";
import { FairnessCheckButton } from "./fairness-dialog";
import { ReportPrintButton } from "./report-print";

export type ReviewHeaderTarget = {
  application: Pick<
    Application,
    "id" | "position_title" | "company_name" | "stage_label"
  >;
  candidate: Pick<Candidate, "id" | "display_name">;
  canWriteBase: boolean;
};

/**
 * Top bar of the application review screen: title, stage, blind toggle, CV check badge,
 * fairness check, print report and the back link (with a confirmation when unsaved scoring
 * changes exist).
 */
export function ReviewHeader({
  session,
  loaded,
  candidateId,
  blocked,
  blindOn,
  integrityReport,
  dirty,
  onOpenIntegrity,
}: {
  session: MemorySessionState;
  loaded: ReviewHeaderTarget | null;
  candidateId: string | null;
  blocked: boolean;
  blindOn: boolean;
  integrityReport: IntegrityReport | null;
  dirty: boolean;
  onOpenIntegrity: () => void;
}) {
  const [confirmLeave, setConfirmLeave] = useState(false);
  const backLinkRef = useRef<HTMLAnchorElement>(null);
  const leavingRef = useRef(false);
  const backHref = candidateId
    ? `#candidates/${encodeURIComponent(candidateId)}`
    : "#review";
  const backLabel = candidateId ? "Về hồ sơ ứng viên" : "Về danh sách đánh giá";
  const displayName = loaded
    ? blindOn
      ? blindAlias(loaded.application.id)
      : (loaded.candidate.display_name ?? "Ứng viên chưa có tên hiển thị")
    : null;

  return (
    <>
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
              <strong className="font-semibold text-foreground">
                {displayName}
              </strong>{" "}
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
            <ReportPrintButton
              session={session}
              applicationId={loaded.application.id}
              candidateName={displayName}
              positionTitle={loaded.application.position_title}
              companyName={loaded.application.company_name}
              stageLabel={loaded.application.stage_label}
            />
          )}
          <Button variant="outline" size="sm" asChild>
            <a
              ref={backLinkRef}
              href={backHref}
              onClick={(event) => {
                if (!dirty) return;
                event.preventDefault();
                leavingRef.current = false;
                setConfirmLeave(true);
              }}
            >
              <IconArrowLeft className="size-4" aria-hidden="true" />
              {backLabel}
            </a>
          </Button>
        </div>
      </header>
      <Dialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <DialogContent
          data-cv-screen=""
          onCloseAutoFocus={(event) => {
            if (!leavingRef.current && backLinkRef.current?.isConnected) {
              event.preventDefault();
              backLinkRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Bản nháp đánh giá chưa lưu</DialogTitle>
            <DialogDescription>
              Bạn đang có thay đổi chấm điểm chưa lưu. Nếu rời màn hình ngay lúc
              này, các mức chưa lưu sẽ bị bỏ.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setConfirmLeave(false);
              }}
            >
              Ở lại tiếp tục chấm
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                leavingRef.current = true;
                setConfirmLeave(false);
                window.location.hash = backHref;
              }}
            >
              Rời màn hình
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
